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

export const useStaffActivityTracker = ({ user, isAuthenticated, skipLifecycle = false }: UseStaffActivityTrackerParams) => {
  const [isTrackingLocation, setIsTrackingLocation] = useState(false);
  const [showLocationPrompt, setShowLocationPrompt] = useState(false);
  const [isRequestingLocation, setIsRequestingLocation] = useState(false);
  const [currentLocation, setCurrentLocation] = useState<any | null>(null);
  const [permissionState, setPermissionState] = useState<'granted' | 'prompt' | 'denied' | 'unsupported' | 'unknown'>('unknown');
  const [locationError, setLocationError] = useState<string | null>(null);
  const lastGoodRef = useRef<{ lat: number; lng: number; accuracy: number; t: number } | null>(null);
  const lastHistoryRef = useRef<number>(0);
  const startTrackingRef = useRef<() => void>(() => {});
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = user?.id ?? null;
  const prefKey = () => `fms_location_pref_${userIdRef.current}`;
  const lastInsideRef = useRef<boolean | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const intervalRef = useRef<NodeJS.Timeout | null>(null);
  const presenceChannelRef = useRef<any>(null);
  const statusRef = useRef<string>('ONLINE');
  const currentLocationRef = useRef<any>(null);

  useEffect(() => {
    currentLocationRef.current = currentLocation;
  }, [currentLocation]);

  /**
   * Logs an activity to localStorage (and staff_activity_log table if remote tracking is enabled)
   */
  const logActivity = useCallback(async (type: string, data: any = {}) => {
    if (!user) return;
    try {
      // 1. Audit to system_activity_log for rigid security
      activityLogService.logAction(user, {
        module: LogModule.AUTH,
        action: type === 'LOGIN' ? LogAction.LOGIN : type === 'LOGOUT' ? LogAction.LOGOUT : type,
        entity_type: 'staff_session',
        entity_id: user.id,
        entity_label: user.name,
        description: type === 'LOGIN'
          ? `Personnel ${user.name} authenticated into FMS session`
          : type === 'LOGOUT'
          ? `Personnel ${user.name} logged out of FMS session`
          : `Personnel activity recorded: ${type}`,
        metadata: data
      });

      // Always store locally for timeline and audit
      const localLogsKey = `fms_staff_activity_${user.id}`;
      const existing = JSON.parse(localStorage.getItem(localLogsKey) || '[]');
      const newEntry = {
        id: `local-${serverTimeService.getServerEpochMs()}-${Math.random().toString(36).substring(2, 6)}`,
        staff_id: user.id,
        activity_type: type,
        activity_data: data,
        created_at: serverTimeService.getServerIso()
      };
      localStorage.setItem(localLogsKey, JSON.stringify([newEntry, ...existing.slice(0, 49)]));

      if (!ENABLE_REMOTE_STAFF_TRACKING) return;

      const { error } = await supabase.from('staff_activity_log').insert([{ 
        staff_id: user.id, 
        activity_type: type, 
        activity_data: data 
      }]);
      if (error) {
        console.warn('[Staff Tracker] Failed to log activity to Supabase:', error.message || error);
      }
    } catch (error) {
      console.warn('[Tracker] Failed to log activity:', error);
    }
  }, [user]);

  /**
   * Updates the staff member's live status and optional job/vehicle assignments
   */
  const updateStatus = useCallback(async (status: string, jobId?: string, vehicleId?: string) => {
    if (!user) return;
    statusRef.current = status;
    try {
      // Audit status change
      activityLogService.logAction(user, {
        module: LogModule.STAFF,
        action: LogAction.STATUS_CHANGE,
        entity_type: 'staff_status',
        entity_id: user.id,
        entity_label: user.name,
        description: `Personnel status changed to ${status}${jobId ? ` (Job: ${jobId})` : ''}${vehicleId ? ` (Vehicle: ${vehicleId})` : ''}`,
        after_state: { status, jobId, vehicleId }
      });

      // Always persist current status to localStorage for instant local access
      localStorage.setItem(`fms_staff_status_${user.id}`, status);

      // Broadcast real-time presence immediately to all connected devices
      if (presenceChannelRef.current) {
        presenceChannelRef.current.track({
          id: user.id,
          name: user.name,
          role: user.role,
          status,
          location: currentLocationRef.current,
          vehicleId: getClaimedEquipmentId(user.id),
          vehicleClaimedAt: getClaimedAt(user.id),
          lastActive: serverTimeService.getServerIso()
        }).catch(() => {});
      }

      if (!ENABLE_REMOTE_STAFF_TRACKING) return;

      const updates: any = { 
        current_status: status, 
        last_active_at: serverTimeService.getServerIso() 
      };
      if (jobId !== undefined) updates.current_job_id = jobId;
      if (vehicleId !== undefined) updates.current_vehicle_id = vehicleId;

      const { error } = await supabase.from('staff')
        .update(updates)
        .eq('id', user.id);

      if (error) {
        console.warn('[Staff Tracker] Failed to update status in Supabase:', error.message || error);
      }
    } catch (error) {
      console.warn('[Tracker] Failed to update status:', error);
    }
  }, [user]);

  /**
   * Handles saving a received position
   */
  const handlePositionSuccess = useCallback(async (position: GeolocationPosition) => {
    if (!user) return;
    let lat = position.coords.latitude;
    let lng = position.coords.longitude;
    const accuracy = Math.round(position.coords.accuracy);

    // Accuracy-weighted smoothing against previous good fix (reduces GPS jitter)
    const prev = lastGoodRef.current;
    if (prev && accuracy <= MAX_TRUSTED_ACCURACY_M) {
      const moved = haversineMeters(prev.lat, prev.lng, lat, lng);
      // Large jumps are real movement; small ones are noise -> blend
      if (moved < Math.max(prev.accuracy, accuracy) * 1.5) {
        const w = (1 / (accuracy * accuracy)) / ((1 / (accuracy * accuracy)) + (1 / (prev.accuracy * prev.accuracy)));
        lat = prev.lat + (lat - prev.lat) * w;
        lng = prev.lng + (lng - prev.lng) * w;
      }
    }
    if (accuracy <= MAX_TRUSTED_ACCURACY_M) {
      lastGoodRef.current = { lat, lng, accuracy, t: Date.now() };
    }

    const insideAirport = isInsideVelana(lat, lng);
    const trusted = accuracy <= MAX_TRUSTED_ACCURACY_M;
    const zone = detectAirportZone(lat, lng);

    const locationData = {
      lat,
      lng,
      accuracy,
      zone,
      inside_airport: insideAirport,
      trusted,
      heading: position.coords.heading ?? null,
      speed: position.coords.speed ?? null,
      timestamp: serverTimeService.getServerIso()
    };

    if (trusted && lastInsideRef.current !== null && lastInsideRef.current !== insideAirport) {
      logActivity(insideAirport ? 'GEOFENCE_ENTER' : 'GEOFENCE_EXIT', { zone, accuracy });
    }
    if (trusted) lastInsideRef.current = insideAirport;
    setLocationError(null);
    setPermissionState('granted');

    setCurrentLocation(locationData);
    currentLocationRef.current = locationData;
    setIsTrackingLocation(true);
    setShowLocationPrompt(false);
    setIsRequestingLocation(false);

    // Broadcast updated location on presence channel
    if (presenceChannelRef.current) {
      presenceChannelRef.current.track({
        id: user.id,
        name: user.name,
        role: user.role,
        status: statusRef.current,
        location: locationData,
        vehicleId: getClaimedEquipmentId(user.id),
          vehicleClaimedAt: getClaimedAt(user.id),
        lastActive: serverTimeService.getServerIso()
      }).catch(() => {});
    }

    try {
      // Save to localStorage for instant local access
      localStorage.setItem(`fms_staff_location_${user.id}`, JSON.stringify(locationData));

      // Update staff record in Supabase if remote tracking is enabled
      if (ENABLE_REMOTE_STAFF_TRACKING) {
        const { error } = await supabase.from('staff').update({ 
          current_location: locationData,
        vehicleId: getClaimedEquipmentId(user.id),
          vehicleClaimedAt: getClaimedAt(user.id),
          last_active_at: serverTimeService.getServerIso() 
        }).eq('id', user.id);

        if (error) {
          console.warn('[Staff Tracker] Failed to sync location to Supabase:', error.message || error);
        } else {
          logActivity('LOCATION_SHARED', { zone, accuracy });
          // Throttled history trail (max 1/min, trusted fixes only); ignore if table not migrated
          const nowMs = Date.now();
          if (trusted && nowMs - lastHistoryRef.current >= 60000) {
            lastHistoryRef.current = nowMs;
            supabase.from('staff_location_history').insert([{
              staff_id: user.id, lat, lng, accuracy_m: accuracy, zone, inside_airport: insideAirport, trusted
            }]).then(() => {}, () => {});
          }
        }
      }
    } catch (err) {
      console.warn('[Tracker] Failed to sync location to database:', err);
    }
  }, [user, logActivity]);

  /**
   * Starts GPS location tracking using Geolocation API
   */
  const startLocationTracking = useCallback(() => {
    if (!user) return;
    if (!('geolocation' in navigator)) {
      setPermissionState('unsupported');
      setLocationError('This device/browser does not support GPS location.');
      setShowLocationPrompt(false);
      return;
    }
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setLocationError('Location requires a secure (HTTPS) connection.');
      setShowLocationPrompt(false);
      return;
    }

    setIsRequestingLocation(true);
    setLocationError(null);
    try { localStorage.setItem(prefKey(), 'on'); } catch {}

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    // Single watchPosition call: triggers the permission prompt (must run inside a user
    // gesture on iOS) and streams fixes. First fix is accepted immediately; afterwards
    // updates are sent when moved >8m or every 15s, and only if accuracy is usable
    // (or no good fix was received for 30s).
    let lastSent = 0;
    let lastSentPos: { lat: number; lng: number } | null = null;
    let gotFirst = false;
    const startedAt = Date.now();

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const now = Date.now();
        const acc = pos.coords.accuracy;
        const good = acc <= MAX_TRUSTED_ACCURACY_M;
        const stale = now - lastSent > 30000;
        const movedM = lastSentPos
          ? haversineMeters(lastSentPos.lat, lastSentPos.lng, pos.coords.latitude, pos.coords.longitude)
          : Infinity;

        if (!gotFirst) {
          // Show something fast, but keep refining until accuracy is good or 40s elapsed
          if (!good && now - startedAt < 40000) return;
          gotFirst = true;
        } else if (!(good && (movedM > 8 || now - lastSent >= 15000)) && !stale) {
          return;
        }
        lastSent = now;
        lastSentPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        handlePositionSuccess(pos);
      },
      (error) => {
        console.warn('[Tracker] Location error:', error);
        setIsRequestingLocation(false);
        setShowLocationPrompt(true); // surface the error/help in the modal (works from any Enable GPS button)
        if (error.code === error.PERMISSION_DENIED) {
          setPermissionState('denied');
          setIsTrackingLocation(false);
          setLocationError('Location permission is blocked. Enable it in your device settings, then try again.');
          if (watchIdRef.current !== null) {
            navigator.geolocation.clearWatch(watchIdRef.current);
            watchIdRef.current = null;
          }
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          setLocationError('GPS signal unavailable. Make sure Location Services / GPS is on.');
        } else {
          setLocationError('Timed out getting a GPS fix. Move to an open area and retry.');
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 }
    );
  }, [user, handlePositionSuccess]);

  startTrackingRef.current = startLocationTracking;

  /**
   * Stops GPS location tracking (user opt-out: remembered, no auto-start next time)
   */
  const stopLocationTracking = useCallback(() => {
    try { localStorage.setItem(prefKey(), 'off'); } catch {}
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsTrackingLocation(false);
  }, []);

  /**
   * Dismiss the prompt for this session
   */
  const dismissLocationPrompt = useCallback(() => {
    setShowLocationPrompt(false);
    sessionStorage.setItem('fms_location_prompt_dismissed', 'true');
  }, []);

  // Check and prompt on login / authentication
  useEffect(() => {
    if (isAuthenticated && user) {
      // Connect to Realtime Presence channel
      const channel = supabase.channel('fms_staff_presence', {
        config: { presence: { key: user.id } }
      });
      presenceChannelRef.current = channel;

      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({
            id: user.id,
            name: user.name,
            role: user.role,
            status: statusRef.current,
            location: currentLocationRef.current,
          vehicleId: getClaimedEquipmentId(user.id),
          vehicleClaimedAt: getClaimedAt(user.id),
            lastActive: serverTimeService.getServerIso()
          }).catch(() => {});
        }
      });

      if (!skipLifecycle) {
        // On mount/login
        logActivity('LOGIN');
        updateStatus('ONLINE');

        // Heartbeat every 60 seconds to update last_active_at and presence
        intervalRef.current = setInterval(async () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          if (presenceChannelRef.current) {
            presenceChannelRef.current.track({
              id: user.id,
              name: user.name,
              role: user.role,
              status: statusRef.current,
              location: currentLocationRef.current,
          vehicleId: getClaimedEquipmentId(user.id),
          vehicleClaimedAt: getClaimedAt(user.id),
              lastActive: serverTimeService.getServerIso()
            }).catch(() => {});
          }

          if (ENABLE_REMOTE_STAFF_TRACKING) {
            const { error } = await supabase.from('staff')
              .update({ last_active_at: serverTimeService.getServerIso() })
              .eq('id', user.id);
            if (error) {
              console.warn('[Staff Tracker] Heartbeat update failed:', error.message || error);
            }
          }
        }, 60 * 1000);
      }

      // Check if location permission is already granted or if we should prompt
      if (!('geolocation' in navigator)) {
        setPermissionState('unsupported');
      } else {
        if ('permissions' in navigator) {
          navigator.permissions.query({ name: 'geolocation' as PermissionName }).then((result) => {
            const apply = () => {
              setPermissionState(result.state as any);
              const pref = localStorage.getItem(prefKey());
              if (result.state === 'granted') {
                setShowLocationPrompt(false);
                // Only resume automatically if the user previously opted in
                if (pref === 'on' && watchIdRef.current === null) startTrackingRef.current();
                else if (pref === null && !sessionStorage.getItem('fms_location_prompt_dismissed')) setShowLocationPrompt(true);
              } else if (result.state === 'denied') {
                setIsTrackingLocation(false);
                setLocationError('Location permission is blocked. Enable it in your device settings, then try again.');
              } else if (pref !== 'off' && !sessionStorage.getItem('fms_location_prompt_dismissed')) {
                setShowLocationPrompt(true);
              }
            };
            apply();
            result.onchange = apply;
          }).catch(() => {
            // Fallback: prompt if not dismissed
            const dismissed = sessionStorage.getItem('fms_location_prompt_dismissed');
            const pref = localStorage.getItem(prefKey()); if (pref === 'on') startTrackingRef.current(); else if (!dismissed && pref !== 'off') setShowLocationPrompt(true);
          });
        } else {
          // Geolocation supported without permissions API
          const dismissed = sessionStorage.getItem('fms_location_prompt_dismissed');
          const pref = localStorage.getItem(prefKey()); if (pref === 'on') startTrackingRef.current(); else if (!dismissed && pref !== 'off') setShowLocationPrompt(true);
        }
      }

      // Handle beforeunload
      const handleBeforeUnload = () => {
        if (presenceChannelRef.current) {
          presenceChannelRef.current.untrack().catch(() => {});
        }
        if (!skipLifecycle && ENABLE_REMOTE_STAFF_TRACKING) {
          supabase.from('staff_activity_log').insert([{ 
            staff_id: user.id, 
            activity_type: 'LOGOUT', 
            activity_data: {} 
          }]).then();
          
          supabase.from('staff').update({ 
            current_status: 'OFFLINE', 
            last_active_at: serverTimeService.getServerIso() 
          }).eq('id', user.id).then();
        }
      };
      
      const handleVisible = () => {
        if (document.visibilityState !== 'visible' || !('geolocation' in navigator)) return;
        if (localStorage.getItem(prefKey()) !== 'on') return;
        // Returning from device settings: retry if tracking isn't currently running
        if (watchIdRef.current === null || !currentLocationRef.current) startTrackingRef.current();
      };
      document.addEventListener('visibilitychange', handleVisible);

      window.addEventListener('beforeunload', handleBeforeUnload);

      // Cleanup on unmount/logout
      return () => {
        if (intervalRef.current) clearInterval(intervalRef.current);
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
        }
        window.removeEventListener('beforeunload', handleBeforeUnload);
        document.removeEventListener('visibilitychange', handleVisible);
        
        if (presenceChannelRef.current) {
          presenceChannelRef.current.untrack().catch(() => {});
          supabase.removeChannel(presenceChannelRef.current);
          presenceChannelRef.current = null;
        }

        if (!skipLifecycle) {
          logActivity('LOGOUT');
          updateStatus('OFFLINE');
        }
      };
    }
  }, [isAuthenticated, user, skipLifecycle, logActivity, updateStatus]);

  // Equipment claim/release (QR scan) -> re-broadcast presence immediately so the live map updates
  useEffect(() => {
    if (!user) return;
    const onClaimChanged = () => {
      presenceChannelRef.current?.track({
        id: user.id,
        name: user.name,
        role: user.role,
        status: statusRef.current,
        location: currentLocationRef.current,
        vehicleId: getClaimedEquipmentId(user.id),
          vehicleClaimedAt: getClaimedAt(user.id),
        lastActive: serverTimeService.getServerIso()
      }).catch(() => {});
    };
    window.addEventListener(CLAIM_CHANGED_EVENT, onClaimChanged);
    return () => window.removeEventListener(CLAIM_CHANGED_EVENT, onClaimChanged);
  }, [user]);

  return {
    logActivity,
    updateStatus,
    startLocationTracking,
    stopLocationTracking,
    isTrackingLocation,
    showLocationPrompt,
    setShowLocationPrompt,
    dismissLocationPrompt,
    isRequestingLocation,
    currentLocation,
    permissionState,
    locationError
  };
};
