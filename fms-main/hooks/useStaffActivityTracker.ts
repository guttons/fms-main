import { useEffect, useRef, useCallback, useState } from 'react';
import { supabase } from '../supabase';
import { User } from '../types';
import { activityLogService, LogModule, LogAction } from '../services/activityLogService';
import { serverTimeService } from '../services/serverTimeService';
import { getClaimedEquipmentId, getClaimedAt, CLAIM_CHANGED_EVENT } from '../services/equipmentClaimService';
import { isInsideVelana, haversineMeters, MAX_TRUSTED_ACCURACY_M, detectAirportZone } from '../services/geofenceService';

export { detectAirportZone };

interface UseStaffActivityTrackerParams {
  user: User | null;
  isAuthenticated: boolean;
  skipLifecycle?: boolean;
}

// Remote staff tracking enabled now that migrations are applied in Supabase
export const ENABLE_REMOTE_STAFF_TRACKING = true;

// Prompt cooldown after the user clicks "Remind Me Later" or closes the modal (24 hours)
const PROMPT_DISMISS_COOLDOWN_MS = 24 * 60 * 60 * 1000;
// Reject OS-cached geolocation fixes older than 2 minutes (prevents stale home/yesterday fixes on wake)
const MAX_GPS_FIX_AGE_MS = 2 * 60 * 1000;

// Shared presence listener registry so StaffTracker can read live presence from the
// exact same 'fms_staff_presence' channel without destroying App's subscription on unmount.
const presenceListeners = new Set<(state: Record<string, any[]>) => void>();
let presenceSyncBound = false;

export const subscribeStaffPresence = (cb: (state: Record<string, any[]>) => void) => {
  const ch = supabase.channel('fms_staff_presence');
  if (!presenceSyncBound) {
    presenceSyncBound = true;
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState() as Record<string, any[]>;
      presenceListeners.forEach(fn => fn(state));
    });
  }
  presenceListeners.add(cb);
  // Emit current presence state immediately
  try {
    const initial = ch.presenceState() as Record<string, any[]>;
    if (initial && Object.keys(initial).length > 0) cb(initial);
  } catch { /* ignore */ }
  return () => {
    presenceListeners.delete(cb);
  };
};

// Shared singleton location state across hook instances (App.tsx root + StaffTracker.tsx)
// so there is only ONE active watchPosition and both views always stay in sync.
type PermissionStateValue = 'granted' | 'prompt' | 'denied' | 'unsupported' | 'unknown';
interface SharedLocationState {
  userId: string | null;
  isTrackingLocation: boolean;
  showLocationPrompt: boolean;
  isRequestingLocation: boolean;
  currentLocation: any | null;
  permissionState: PermissionStateValue;
  locationError: string | null;
}

const sharedState: SharedLocationState = {
  userId: null,
  isTrackingLocation: false,
  showLocationPrompt: false,
  isRequestingLocation: false,
  currentLocation: null,
  permissionState: 'unknown',
  locationError: null,
};

const sharedListeners = new Set<() => void>();
let sharedWatchId: number | null = null;
let sharedLastGood: { lat: number; lng: number; accuracy: number; t: number } | null = null;
let sharedLastFixAt = 0;
let sharedLastHistoryAt = 0;
let sharedLastInside: boolean | null = null;

const notifyShared = () => {
  sharedListeners.forEach(fn => fn());
};

const patchShared = (patch: Partial<SharedLocationState>) => {
  Object.assign(sharedState, patch);
  notifyShared();
};

const clearSharedWatch = () => {
  if (sharedWatchId !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
    navigator.geolocation.clearWatch(sharedWatchId);
  }
  sharedWatchId = null;
};

const getPrefKey = (uid: string | null) => `fms_location_pref_${uid}`;
const getDismissKey = (uid: string | null) => `fms_location_prompt_dismissed_at_${uid}`;

const isPromptDismissedRecently = (uid: string | null): boolean => {
  if (!uid) return false;
  try {
    if (sessionStorage.getItem('fms_location_prompt_dismissed') === 'true') return true;
    const raw = localStorage.getItem(getDismissKey(uid));
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < PROMPT_DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
};

export const useStaffActivityTracker = ({ user, isAuthenticated, skipLifecycle = false }: UseStaffActivityTrackerParams) => {
  const [, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion(v => v + 1);
    sharedListeners.add(bump);
    return () => {
      sharedListeners.delete(bump);
    };
  }, []);

  const userRef = useRef<User | null>(user);
  userRef.current = user;
  const userId = user?.id ?? null;

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const presenceChannelRef = useRef<any>(null);
  const statusRef = useRef<string>('ONLINE');
  const hasAutoPromptedRef = useRef<boolean>(false);
  const startTrackingRef = useRef<(userInitiated?: boolean | unknown) => void>(() => {});

  // Reset shared location state when switching users or signing out
  useEffect(() => {
    if (!skipLifecycle && sharedState.userId !== userId) {
      clearSharedWatch();
      sharedLastGood = null;
      sharedLastFixAt = 0;
      sharedLastHistoryAt = 0;
      sharedLastInside = null;
      hasAutoPromptedRef.current = false;
      patchShared({
        userId,
        isTrackingLocation: false,
        showLocationPrompt: false,
        isRequestingLocation: false,
        currentLocation: null,
        locationError: null,
      });
    }
  }, [userId, skipLifecycle]);

  const setShowLocationPrompt = useCallback((v: boolean) => {
    patchShared({ showLocationPrompt: v });
  }, []);

  /**
   * Logs an activity to localStorage (and staff_activity_log table if remote tracking is enabled)
   */
  const logActivity = useCallback(async (type: string, data: any = {}) => {
    const u = userRef.current;
    if (!u) return;
    try {
      activityLogService.logAction(u, {
        module: LogModule.AUTH,
        action: type === 'LOGIN' ? LogAction.LOGIN : type === 'LOGOUT' ? LogAction.LOGOUT : type,
        entity_type: 'staff_session',
        entity_id: u.id,
        entity_label: u.name,
        description: type === 'LOGIN'
          ? `Personnel ${u.name} authenticated into FMS session`
          : type === 'LOGOUT'
          ? `Personnel ${u.name} logged out of FMS session`
          : `Personnel activity recorded: ${type}`,
        metadata: data
      });

      const localLogsKey = `fms_staff_activity_${u.id}`;
      const existing = JSON.parse(localStorage.getItem(localLogsKey) || '[]');
      const newEntry = {
        id: `local-${serverTimeService.getServerEpochMs()}-${Math.random().toString(36).substring(2, 6)}`,
        staff_id: u.id,
        activity_type: type,
        activity_data: data,
        created_at: serverTimeService.getServerIso()
      };
      localStorage.setItem(localLogsKey, JSON.stringify([newEntry, ...existing.slice(0, 49)]));

      if (!ENABLE_REMOTE_STAFF_TRACKING) return;

      const { error } = await supabase.from('staff_activity_log').insert([{
        staff_id: u.id,
        activity_type: type,
        activity_data: data
      }]);
      if (error) {
        console.warn('[Staff Tracker] Failed to log activity to Supabase:', error.message || error);
      }
    } catch (error) {
      console.warn('[Tracker] Failed to log activity:', error);
    }
  }, []);

  /**
   * Tracks current user's live presence payload on the shared channel
   */
  const broadcastPresence = useCallback((statusOverride?: string, locationOverride?: any) => {
    const u = userRef.current;
    if (!u) return;
    const ch = presenceChannelRef.current || supabase.channel('fms_staff_presence');
    if (!ch) return;
    ch.track({
      id: u.id,
      employeeId: (u as any).employeeId,
      name: u.name,
      role: u.role,
      status: statusOverride ?? statusRef.current,
      location: locationOverride !== undefined ? locationOverride : sharedState.currentLocation,
      vehicleId: getClaimedEquipmentId(u.id),
      vehicleClaimedAt: getClaimedAt(u.id),
      lastActive: serverTimeService.getServerIso()
    }).catch(() => {});
  }, []);

  /**
   * Updates the staff member's live status and optional job/vehicle assignments
   */
  const updateStatus = useCallback(async (status: string, jobId?: string, vehicleId?: string) => {
    const u = userRef.current;
    if (!u) return;
    statusRef.current = status;
    try {
      activityLogService.logAction(u, {
        module: LogModule.STAFF,
        action: LogAction.STATUS_CHANGE,
        entity_type: 'staff_status',
        entity_id: u.id,
        entity_label: u.name,
        description: `Personnel status changed to ${status}${jobId ? ` (Job: ${jobId})` : ''}${vehicleId ? ` (Vehicle: ${vehicleId})` : ''}`,
        after_state: { status, jobId, vehicleId }
      });

      localStorage.setItem(`fms_staff_status_${u.id}`, status);
      broadcastPresence(status);

      if (!ENABLE_REMOTE_STAFF_TRACKING) return;

      const updates: any = {
        current_status: status,
        last_active_at: serverTimeService.getServerIso()
      };
      if (sharedState.currentLocation) {
        updates.current_location = sharedState.currentLocation;
      }
      if (jobId !== undefined) updates.current_job_id = jobId;
      if (vehicleId !== undefined) updates.current_vehicle_id = vehicleId;

      const { error } = await supabase.from('staff')
        .update(updates)
        .eq('id', u.id);

      if (error) {
        console.warn('[Staff Tracker] Failed to update status in Supabase:', error.message || error);
      }
    } catch (error) {
      console.warn('[Tracker] Failed to update status:', error);
    }
  }, [broadcastPresence]);

  /**
   * Handles saving a received position
   */
  const handlePositionSuccess = useCallback(async (position: GeolocationPosition) => {
    const u = userRef.current;
    if (!u) return;

    // Guard against stale OS-cached fixes (e.g. from home/yesterday delivered right after waking a phone)
    if (typeof position.timestamp === 'number' && Date.now() - position.timestamp > MAX_GPS_FIX_AGE_MS) {
      return;
    }

    let lat = position.coords.latitude;
    let lng = position.coords.longitude;
    const accuracy = Math.round(position.coords.accuracy);

    // Accuracy-weighted smoothing against previous good fix (reduces GPS jitter)
    const prev = sharedLastGood;
    if (prev && accuracy <= MAX_TRUSTED_ACCURACY_M) {
      const moved = haversineMeters(prev.lat, prev.lng, lat, lng);
      if (moved < Math.max(prev.accuracy, accuracy) * 1.5) {
        const w = (1 / (accuracy * accuracy)) / ((1 / (accuracy * accuracy)) + (1 / (prev.accuracy * prev.accuracy)));
        lat = prev.lat + (lat - prev.lat) * w;
        lng = prev.lng + (lng - prev.lng) * w;
      }
    }
    if (accuracy <= MAX_TRUSTED_ACCURACY_M) {
      sharedLastGood = { lat, lng, accuracy, t: Date.now() };
    }

    const insideAirport = isInsideVelana(lat, lng);
    const trusted = accuracy <= MAX_TRUSTED_ACCURACY_M;
    const zone = detectAirportZone(lat, lng);
    const nowIso = serverTimeService.getServerIso();

    const locationData = {
      lat,
      lng,
      accuracy,
      zone,
      inside_airport: insideAirport,
      trusted,
      heading: position.coords.heading ?? null,
      speed: position.coords.speed ?? null,
      timestamp: nowIso
    };

    if (trusted && sharedLastInside !== null && sharedLastInside !== insideAirport) {
      logActivity(insideAirport ? 'GEOFENCE_ENTER' : 'GEOFENCE_EXIT', { zone, accuracy });
    }
    if (trusted) sharedLastInside = insideAirport;

    sharedLastFixAt = Date.now();
    patchShared({
      locationError: null,
      permissionState: 'granted',
      currentLocation: locationData,
      isTrackingLocation: true,
      showLocationPrompt: false,
      isRequestingLocation: false,
    });

    // Broadcast updated location immediately on presence channel
    broadcastPresence(statusRef.current, locationData);

    try {
      localStorage.setItem(`fms_staff_location_${u.id}`, JSON.stringify(locationData));

      // Persist latest location to public.staff (only valid DB columns!)
      if (ENABLE_REMOTE_STAFF_TRACKING) {
        const { error } = await supabase.from('staff').update({
          current_location: locationData,
          last_active_at: nowIso
        }).eq('id', u.id);

        if (error) {
          console.warn('[Staff Tracker] Failed to sync location to Supabase:', error.message || error);
        } else {
          logActivity('LOCATION_SHARED', { zone, accuracy });
          const nowMs = Date.now();
          if (trusted && nowMs - sharedLastHistoryAt >= 60000) {
            sharedLastHistoryAt = nowMs;
            supabase.from('staff_location_history').insert([{
              staff_id: u.id, lat, lng, accuracy_m: accuracy, zone, inside_airport: insideAirport, trusted
            }]).then(() => {}, () => {});
          }
        }
      }
    } catch (err) {
      console.warn('[Tracker] Failed to sync location to database:', err);
    }
  }, [logActivity, broadcastPresence]);

  /**
   * Starts GPS location tracking using Geolocation API.
   * Pass userInitiated = false for automatic background resumes so PERMISSION_DENIED
   * never repeatedly pops the modal when switching tabs or unlocking the phone.
   */
  const startLocationTracking = useCallback((userInitiated: boolean | unknown = true) => {
    const u = userRef.current;
    if (!u) return;
    const isUserInitiated = userInitiated !== false;

    if (!('geolocation' in navigator)) {
      patchShared({
        permissionState: 'unsupported',
        locationError: 'This device/browser does not support GPS location.',
        showLocationPrompt: false,
      });
      return;
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      patchShared({
        locationError: 'Location requires a secure (HTTPS) connection.',
        showLocationPrompt: false,
      });
      return;
    }

    patchShared({ isRequestingLocation: true, locationError: null });
    if (isUserInitiated) {
      try {
        localStorage.setItem(getPrefKey(u.id), 'on');
        localStorage.removeItem(getDismissKey(u.id));
        sessionStorage.removeItem('fms_location_prompt_dismissed');
      } catch {}
    }

    clearSharedWatch();

    // Single watchPosition call: triggers the permission prompt (must run inside a user
    // gesture on iOS) and streams fixes. First fix is accepted fast (<=100m immediately, or
    // any fix after 8s) and immediately upgraded whenever a noticeably tighter fix arrives;
    // afterwards updates are sent on >8m movement, every 15s (good fix), or every 30s fallback.
    let lastSent = 0;
    let lastSentAcc = Infinity;
    let lastSentPos: { lat: number; lng: number } | null = null;
    let gotFirst = false;
    const startedAt = Date.now();

    sharedWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (typeof pos.timestamp === 'number' && Date.now() - pos.timestamp > MAX_GPS_FIX_AGE_MS) {
          return;
        }
        const now = Date.now();
        const acc = pos.coords.accuracy;
        const good = acc <= MAX_TRUSTED_ACCURACY_M;
        const stale = now - lastSent > 30000;
        const muchBetterAcc = acc < lastSentAcc * 0.7 && acc <= 100;
        const movedM = lastSentPos
          ? haversineMeters(lastSentPos.lat, lastSentPos.lng, pos.coords.latitude, pos.coords.longitude)
          : Infinity;

        if (!gotFirst) {
          if (acc > 100 && now - startedAt < 8000) return;
          gotFirst = true;
        } else if (!muchBetterAcc && !(good && (movedM > 8 || now - lastSent >= 15000)) && !stale) {
          return;
        }
        lastSent = now;
        lastSentAcc = acc;
        lastSentPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        handlePositionSuccess(pos);
      },
      (error) => {
        console.warn('[Tracker] Location error:', error);
        if (error.code === error.PERMISSION_DENIED) {
          clearSharedWatch();
          patchShared({
            isRequestingLocation: false,
            permissionState: 'denied',
            isTrackingLocation: false,
            locationError: 'Location permission is blocked. Enable it in your device settings, then try again.',
            // Only open the help modal if the user explicitly tapped Enable/Retry Location!
            ...(isUserInitiated ? { showLocationPrompt: true } : {}),
          });
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          patchShared({
            isRequestingLocation: false,
            locationError: 'GPS signal unavailable. Make sure Location Services / GPS is on.',
          });
        } else {
          patchShared({
            isRequestingLocation: false,
            locationError: 'Timed out getting a GPS fix. Move to an open area and retry.',
          });
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 }
    );
  }, [handlePositionSuccess]);

  startTrackingRef.current = startLocationTracking;

  /**
   * Stops GPS location tracking (user opt-out: remembered, no auto-start next time)
   */
  const stopLocationTracking = useCallback(() => {
    try { localStorage.setItem(getPrefKey(userRef.current?.id ?? null), 'off'); } catch {}
    clearSharedWatch();
    patchShared({
      isTrackingLocation: false,
      isRequestingLocation: false,
      showLocationPrompt: false,
    });
  }, []);

  /**
   * Dismiss the prompt (remembered for 24h in localStorage so it doesn't nag on every focus/reload)
   */
  const dismissLocationPrompt = useCallback(() => {
    const uid = userRef.current?.id ?? null;
    patchShared({ showLocationPrompt: false, isRequestingLocation: false });
    try {
      sessionStorage.setItem('fms_location_prompt_dismissed', 'true');
      if (uid) {
        localStorage.setItem(getDismissKey(uid), String(Date.now()));
        // If permission was denied, stop auto-retrying in background until the user explicitly taps Enable GPS
        if (sharedState.permissionState === 'denied') {
          localStorage.setItem(getPrefKey(uid), 'off');
        }
      }
    } catch {}
  }, []);

  // Main lifecycle (only runs once per userId in root App.tsx; skipLifecycle instances only read shared state)
  useEffect(() => {
    if (!isAuthenticated || !userId) return;

    const channel = supabase.channel('fms_staff_presence', {
      config: { presence: { key: userId } }
    });
    presenceChannelRef.current = channel;

    if (!presenceSyncBound) {
      presenceSyncBound = true;
      channel.on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState() as Record<string, any[]>;
        presenceListeners.forEach(fn => fn(state));
      });
    }

    if (skipLifecycle) {
      return;
    }

    // Flush the latest known location + timestamp to Supabase before phone lock / page hide
    const flushLocationToDb = (markOffline = false) => {
      const u = userRef.current;
      if (!u || !ENABLE_REMOTE_STAFF_TRACKING) return;
      const payload: any = { last_active_at: serverTimeService.getServerIso() };
      if (sharedState.currentLocation) {
        payload.current_location = sharedState.currentLocation;
      }
      if (markOffline) {
        payload.current_status = 'OFFLINE';
      }
      supabase.from('staff').update(payload).eq('id', u.id).then(() => {}, () => {});
    };

    channel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        broadcastPresence(statusRef.current);
      }
    });

    // On mount/login
    logActivity('LOGIN');
    updateStatus('ONLINE');

    // Heartbeat every 60 seconds (only while tab/app is visible):
    // persists BOTH last_active_at AND current_location so DB never falls behind live Presence.
    intervalRef.current = setInterval(async () => {
      const u = userRef.current;
      if (!u) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      broadcastPresence(statusRef.current);

      if (ENABLE_REMOTE_STAFF_TRACKING) {
        const updatePayload: any = { last_active_at: serverTimeService.getServerIso() };
        if (sharedState.currentLocation) {
          updatePayload.current_location = sharedState.currentLocation;
        }
        const { error } = await supabase.from('staff')
          .update(updatePayload)
          .eq('id', u.id);
        if (error) {
          console.warn('[Staff Tracker] Heartbeat update failed:', error.message || error);
        }
      }

      // Wake up stalled mobile GPS watchers if tracking is on and no fix arrived in >45s
      if (
        'geolocation' in navigator &&
        localStorage.getItem(getPrefKey(u.id)) === 'on' &&
        sharedState.permissionState !== 'denied' &&
        Date.now() - sharedLastFixAt > 45000
      ) {
        navigator.geolocation.getCurrentPosition(
          (pos) => handlePositionSuccess(pos),
          () => {},
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
        );
      }
    }, 60 * 1000);

    // Check permission state ONCE on login (prompt at most once per 24h, never nag denied users automatically)
    const maybeAutoPrompt = (permState: PermissionStateValue) => {
      const pref = localStorage.getItem(getPrefKey(userId));
      const dismissed = isPromptDismissedRecently(userId);

      if (permState === 'granted') {
        patchShared({ permissionState: 'granted', showLocationPrompt: false });
        if (pref === 'on' && sharedWatchId === null) {
          startTrackingRef.current(false);
        } else if (pref === null && !dismissed && !hasAutoPromptedRef.current) {
          hasAutoPromptedRef.current = true;
          patchShared({ showLocationPrompt: true });
        }
      } else if (permState === 'denied') {
        clearSharedWatch();
        patchShared({
          permissionState: 'denied',
          isTrackingLocation: false,
          locationError: 'Location permission is blocked. Enable it in your device settings, then try again.',
        });
        // Do NOT auto-pop the modal when denied — user can tap Enable GPS or System Settings anytime
      } else {
        patchShared({ permissionState: permState });
        if (pref !== 'off' && !dismissed && !hasAutoPromptedRef.current) {
          hasAutoPromptedRef.current = true;
          patchShared({ showLocationPrompt: true });
        }
      }
    };

    if (!('geolocation' in navigator)) {
      patchShared({ permissionState: 'unsupported' });
    } else if ('permissions' in navigator) {
      navigator.permissions.query({ name: 'geolocation' as PermissionName }).then((result) => {
        maybeAutoPrompt(result.state as PermissionStateValue);
        result.onchange = () => {
          const st = result.state as PermissionStateValue;
          patchShared({ permissionState: st });
          if (st === 'granted') {
            patchShared({ showLocationPrompt: false, locationError: null });
            if (localStorage.getItem(getPrefKey(userId)) === 'on' && sharedWatchId === null) {
              startTrackingRef.current(false);
            }
          } else if (st === 'denied') {
            clearSharedWatch();
            patchShared({
              isTrackingLocation: false,
              locationError: 'Location permission is blocked. Enable it in your device settings, then try again.',
            });
          }
        };
      }).catch(() => {
        const pref = localStorage.getItem(getPrefKey(userId));
        if (pref === 'on') startTrackingRef.current(false);
        else if (pref !== 'off' && !isPromptDismissedRecently(userId) && !hasAutoPromptedRef.current) {
          hasAutoPromptedRef.current = true;
          patchShared({ showLocationPrompt: true });
        }
      });
    } else {
      const pref = localStorage.getItem(getPrefKey(userId));
      if (pref === 'on') startTrackingRef.current(false);
      else if (pref !== 'off' && !isPromptDismissedRecently(userId) && !hasAutoPromptedRef.current) {
        hasAutoPromptedRef.current = true;
        patchShared({ showLocationPrompt: true });
      }
    }

    const handleBeforeUnload = () => {
      if (presenceChannelRef.current) {
        presenceChannelRef.current.untrack().catch(() => {});
      }
      const u = userRef.current;
      if (u && ENABLE_REMOTE_STAFF_TRACKING) {
        supabase.from('staff_activity_log').insert([{
          staff_id: u.id,
          activity_type: 'LOGOUT',
          activity_data: {}
        }]).then(() => {}, () => {});
        flushLocationToDb(true);
      }
    };

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        // Phone locking / app going to background: flush our latest today GPS fix to Supabase right away
        // so the manager's map keeps the exact last airfield spot instead of falling back to an older DB fix!
        flushLocationToDb(false);
        return;
      }
      // Returning to foreground: re-broadcast presence immediately
      broadcastPresence(statusRef.current);

      if (!('geolocation' in navigator)) return;
      if (localStorage.getItem(getPrefKey(userId)) !== 'on') return;
      if (sharedState.permissionState === 'denied') return;

      // Mobile PWAs suspend watchPosition when screen locks / backgrounded:
      // silently restart the watcher (userInitiated = false -> never pops modal on error)
      if (sharedWatchId === null || !sharedState.currentLocation || Date.now() - sharedLastFixAt > 20000) {
        startTrackingRef.current(false);
      }
    };

    const handlePageHide = () => {
      flushLocationToDb(false);
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('pageshow', handleVisibilityOrFocus);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
      clearSharedWatch();
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('pageshow', handleVisibilityOrFocus);

      if (presenceChannelRef.current) {
        presenceChannelRef.current.untrack().catch(() => {});
        supabase.removeChannel(presenceChannelRef.current);
        presenceChannelRef.current = null;
        presenceSyncBound = false;
      }

      logActivity('LOGOUT');
      updateStatus('OFFLINE');
    };
  }, [isAuthenticated, userId, skipLifecycle, logActivity, updateStatus, broadcastPresence, handlePositionSuccess]);

  // Equipment claim/release (QR scan) -> re-broadcast presence immediately so the live map updates
  useEffect(() => {
    if (!userId || skipLifecycle) return;
    const onClaimChanged = () => {
      broadcastPresence(statusRef.current);
    };
    window.addEventListener(CLAIM_CHANGED_EVENT, onClaimChanged);
    return () => window.removeEventListener(CLAIM_CHANGED_EVENT, onClaimChanged);
  }, [userId, skipLifecycle, broadcastPresence]);

  return {
    logActivity,
    updateStatus,
    startLocationTracking,
    stopLocationTracking,
    isTrackingLocation: sharedState.isTrackingLocation,
    showLocationPrompt: sharedState.showLocationPrompt,
    setShowLocationPrompt,
    dismissLocationPrompt,
    isRequestingLocation: sharedState.isRequestingLocation,
    currentLocation: sharedState.currentLocation,
    permissionState: sharedState.permissionState,
    locationError: sharedState.locationError
  };
};
