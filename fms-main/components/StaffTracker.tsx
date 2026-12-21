import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { 
  Users, User as UserIcon, MapPin, Clock, Activity, Search, Filter, 
  Briefcase, ChevronDown, ChevronUp, LogIn, LogOut, Play, CheckCircle, 
  Coffee, Radio, X, ShieldAlert, Navigation, Sparkles, RefreshCw, Check,
  ExternalLink, Droplets, Fuel
} from 'lucide-react';
import { supabase } from '../supabase';
import { useOperationalData } from '../context/OperationalDataContext';
import { User, UserRole, StaffMember, FlightJob, Equipment, FlightLog } from '../types';
import { staffAuthService } from '../services/staffAuthService';
import { supabaseService } from '../services/supabaseService';
import { useStaffActivityTracker, ENABLE_REMOTE_STAFF_TRACKING, subscribeStaffPresence } from '../hooks/useStaffActivityTracker';
import { haptic } from '../utils/haptics';
import { serverTimeService } from '../services/serverTimeService';
import { AirfieldMiniMap } from './AirfieldMiniMap';
import { LiveStaffMap } from './LiveStaffMap';
import { getClaimedAt, useClaimedEquipmentId } from '../services/equipmentClaimService';
import { detectAirportZone, isInsideVelana } from '../services/geofenceService';

interface StaffTrackerProps {
  user: User;
}

const ITP_ROLES = [
  UserRole.ITP_OPERATOR,
  UserRole.ITP_OFFICER,
  UserRole.ITP_HD_OPERATOR,
  UserRole.ITP_SUPERVISOR,
  UserRole.ITP_MANAGER
];

const DEPOT_ROLES = [
  UserRole.DEPOT_OPERATOR,
  UserRole.DEPOT_MANAGER
];

/**
 * Strict staff matching helper across IDs, employee IDs (RC numbers), names, and emails.
 * Avoids false partial matches (e.g. "Mohamed" matching every Maldivian staff).
 */
export const isStaffMatch = (staffMember: any, target?: string | null): boolean => {
  if (!target || !staffMember) return false;
  const t = target.trim().toLowerCase();
  const sId = (staffMember.id || '').trim().toLowerCase();
  const sEmp = (staffMember.employeeId || '').trim().toLowerCase();
  const cleanEmp = sEmp.replace(/^[a-z]-?/i, ''); // "A-6600" -> "6600"
  const cleanTarget = t.replace(/^[a-z]-?/i, '');
  const sName = (staffMember.name || '').trim().toLowerCase();
  const sEmail = (staffMember.email || '').trim().toLowerCase();

  // 1. Direct ID or Employee ID match
  if (t === sId || t === sEmp) return true;
  if (cleanEmp && cleanTarget && cleanEmp === cleanTarget) return true;

  // 2. Direct email match
  if (sEmail && t === sEmail) return true;

  // 3. Direct full name match
  if (sName && t === sName) return true;

  // 4. Tokenized name match: only if sharing at least 2 distinct significant tokens (length >= 3)
  const sTokens = sName.split(/\s+/).filter(tok => tok.length >= 3);
  const tTokens = t.split(/\s+/).filter(tok => tok.length >= 3);
  if (sTokens.length >= 2 && tTokens.length >= 2) {
    const sharedTokens = sTokens.filter(tok => tTokens.includes(tok));
    if (sharedTokens.length >= 2) return true;
  }

  return false;
};

/**
 * Validates whether a flight log occurred on today's operational date
 */
export const isTodayLog = (log: FlightLog, todayDateStr?: string): boolean => {
  if (!log) return false;
  const today = todayDateStr || serverTimeService.getServerDate();
  if (log.operationalDate && log.operationalDate === today) return true;
  if (log.timestampStart && log.timestampStart.startsWith(today)) return true;
  if (log.timestampFinalEnd && log.timestampFinalEnd.startsWith(today)) return true;
  return false;
};

export const getJobDateStr = (job: any): string => {
  if (!job) return '';
  if (job.date) return job.date.split('T')[0];
  if (job.operationalDate) return job.operationalDate.split('T')[0];
  if (job.timestampStart) return job.timestampStart.split('T')[0];
  const match = job.id?.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (match) return match[1];
  return '';
};

export const formatLastOnline = (lastActiveStr?: string | null): string => {
  if (!lastActiveStr) return '';
  const d = new Date(lastActiveStr);
  if (isNaN(d.getTime())) return '';

  const targetDateStr = serverTimeService.formatMaldivesDate(d);
  const todayStr = serverTimeService.getServerDate();
  const yesterdayStr = serverTimeService.getRelativeDate(-1);
  const timeStr = serverTimeService.formatMaldivesTime(d);

  if (targetDateStr === todayStr) {
    return timeStr;
  }

  if (targetDateStr === yesterdayStr) {
    return `Yesterday ${timeStr}`;
  }

  const dayStr = serverTimeService.formatDisplayDate(d, false);
  return `${dayStr} ${timeStr}`;
};

export const formatTimelineTimestamp = (created_at?: string | null): string => {
  if (!created_at) return '';
  const formatted = serverTimeService.formatMaldivesTime(created_at);
  if (formatted) return formatted;
  if (typeof created_at === 'string' && /^\d{1,2}:\d{2}/.test(created_at.trim())) {
    return created_at.trim();
  }
  return '';
};

export const getJobStartTime = (job: any, todayStr: string): string => {
  if (!job) return serverTimeService.getServerIso();
  if (job.timestampStart) {
    const d = new Date(job.timestampStart);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  if (job.startedAt) {
    const d = new Date(job.startedAt);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  if (job.created_at) {
    const d = new Date(job.created_at);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  const timeVal = job.eta || job.sta || job.std;
  if (timeVal && /^\d{1,2}:\d{2}/.test(String(timeVal).trim())) {
    const cleanTime = String(timeVal).trim().length === 5 ? `${String(timeVal).trim()}:00` : String(timeVal).trim();
    const d = new Date(`${todayStr}T${cleanTime}`);
    if (!isNaN(d.getTime())) return d.toISOString();
  }
  return serverTimeService.getServerIso();
};

const LAST_LOC_CACHE_KEY = 'fms_tracker_last_locs_v1';
const SHIFT_LOCATION_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12h: never plot yesterday's stale DB pin on today's shift map
const PRESENCE_STALE_MS = 3 * 60 * 1000; // 3 min max age for a live presence heartbeat
const DB_ONLINE_GRACE_MS = 2 * 60 * 1000; // 2 min grace (down from 15m) for brief Wi-Fi/4G handoffs between 60s heartbeats

const isValidCoordLoc = (loc: any): boolean =>
  Boolean(loc && typeof loc.lat === 'number' && typeof loc.lng === 'number' && Number.isFinite(loc.lat) && Number.isFinite(loc.lng));

const parseLocEpochMs = (loc: any): number => {
  if (!loc?.timestamp) return 0;
  const ms = new Date(loc.timestamp).getTime();
  return Number.isFinite(ms) ? ms : 0;
};

const pickNewestLocation = (...candidates: any[]): any | null => {
  let best: any | null = null;
  let bestTs = -1;
  for (const cand of candidates) {
    if (!isValidCoordLoc(cand)) continue;
    const ts = parseLocEpochMs(cand);
    if (!best || ts > bestTs) {
      best = cand;
      bestTs = ts;
    }
  }
  return best;
};

const isLocationFreshForShift = (loc: any, nowMs: number, todayStr: string): boolean => {
  if (!isValidCoordLoc(loc)) return false;
  const ts = parseLocEpochMs(loc);
  if (ts <= 0) return false;
  const ageMs = nowMs - ts;
  if (ageMs < -5 * 60 * 1000) return false; // reject corrupt future timestamps
  if (ageMs <= SHIFT_LOCATION_MAX_AGE_MS) return true;
  return serverTimeService.formatMaldivesDate(new Date(ts)) === todayStr;
};

export const SHIFTS = ['Morning', 'Evening', 'Night'] as const;
export const ROLE_FILTERS = ['ALL', 'ITP', 'DEPOT', 'ON_JOB', 'ON_BREAK'] as const;

export const StaffTracker: React.FC<StaffTrackerProps> = ({ user }) => {
  const { staff, flightJobs, equipment, flightLogs: contextFlightLogs } = useOperationalData();
  const [remoteFlightLogs, setRemoteFlightLogs] = useState<FlightLog[]>([]);
  const [remoteStaffList, setRemoteStaffList] = useState<StaffMember[]>([]);
  const [onlinePresenceMap, setOnlinePresenceMap] = useState<Map<string, any>>(new Map());
  const [nowTick, setNowTick] = useState(0);
  const lastSeenLocsRef = useRef<Map<string, any>>((() => {
    const map = new Map<string, any>();
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_LOC_CACHE_KEY) || '{}');
      if (saved && typeof saved === 'object') {
        Object.entries(saved).forEach(([k, v]) => {
          if (isValidCoordLoc(v)) map.set(k, v);
        });
      }
    } catch {}
    return map;
  })());
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'ITP' | 'DEPOT' | 'ON_JOB' | 'ON_BREAK'>('ALL');
  const [selectedStaff, setSelectedStaff] = useState<any | null>(null);
  const [activityLogs, setActivityLogs] = useState<any[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [selectedShift, setSelectedShift] = useState<'Morning' | 'Evening' | 'Night'>('Morning');
  const [currentShiftBriefing, setCurrentShiftBriefing] = useState<any>(null);
  const [justEnabledGps, setJustEnabledGps] = useState(false);
  const [currentUserStatus, setCurrentUserStatus] = useState<string>(() => {
    try {
      return localStorage.getItem('fms_staff_status_' + user.id) || 'ONLINE';
    } catch {
      return 'ONLINE';
    }
  });

  // Self activity tracking
  const { 
    updateStatus, 
    startLocationTracking, 
    stopLocationTracking, 
    isTrackingLocation, 
    logActivity,
    currentLocation
  } = useStaffActivityTracker({
    user,
    isAuthenticated: true,
    skipLifecycle: true
  });

  // Access guard: Staff Tracker is visible only to ITP Managers and Admins
  const isAuthorized = user.role === UserRole.ITP_MANAGER || user.role === UserRole.ADMIN;

  // 1. Subscribe to the shared 'fms_staff_presence' channel for instantaneous live GPS/status updates,
  //    plus a separate channel for postgres_changes on public.staff (so unmounting never kills App's presence channel).
  useEffect(() => {
    const unsubPresence = subscribeStaffPresence((state) => {
      const newMap = new Map<string, any>();
      let cacheUpdated = false;

      const setBestPresence = (key: string, p: any) => {
        const existing = newMap.get(key);
        if (!existing) {
          newMap.set(key, p);
          return;
        }
        const existingTs = existing.lastActive ? new Date(existing.lastActive).getTime() : 0;
        const incomingTs = p.lastActive ? new Date(p.lastActive).getTime() : 0;
        // Prefer whichever presence entry has a newer timestamp (and preserve newest location across tabs)
        const bestLoc = pickNewestLocation(p.location, existing.location);
        newMap.set(key, {
          ...(incomingTs >= existingTs ? p : existing),
          location: bestLoc,
        });
      };

      const rememberLoc = (key: string, loc: any) => {
        if (!key || !isValidCoordLoc(loc)) return;
        const prev = lastSeenLocsRef.current.get(key);
        if (!prev || parseLocEpochMs(loc) >= parseLocEpochMs(prev)) {
          lastSeenLocsRef.current.set(key, loc);
          cacheUpdated = true;
        }
      };

      Object.values(state).forEach((presences: any) => {
        if (Array.isArray(presences)) {
          presences.forEach((p: any) => {
            if (p.id) {
              setBestPresence(p.id, p);
              if (p.location) rememberLoc(p.id, p.location);
            }
            if (p.employeeId) {
              setBestPresence(p.employeeId, p);
              if (p.location) rememberLoc(p.employeeId, p.location);
            }
          });
        }
      });

      if (cacheUpdated) {
        try {
          const obj: Record<string, any> = {};
          const nowMs = serverTimeService.getServerEpochMs();
          lastSeenLocsRef.current.forEach((val, key) => {
            if (nowMs - parseLocEpochMs(val) <= SHIFT_LOCATION_MAX_AGE_MS) {
              obj[key] = val;
            }
          });
          localStorage.setItem(LAST_LOC_CACHE_KEY, JSON.stringify(obj));
        } catch {}
      }

      setOnlinePresenceMap(newMap);
    });

    const dbChannel = supabase
      .channel('fms_staff_db_changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff' },
        async () => {
          try {
            const fresh = await supabaseService.getStaff(true);
            if (fresh && fresh.length > 0) setRemoteStaffList(fresh);
          } catch (e) {
            console.warn('[StaffTracker] Realtime staff update failed:', e);
          }
        }
      )
      .subscribe();

    return () => {
      unsubPresence();
      supabase.removeChannel(dbChannel);
    };
  }, []);

  // 2. Poll Supabase staff table every 10 seconds as a reliable background fallback
  const fetchFreshStaff = useCallback(async () => {
    try {
      const fresh = await supabaseService.getStaff(true);
      if (fresh && fresh.length > 0) {
        setRemoteStaffList(fresh);
      }
    } catch (err) {
      console.warn('[StaffTracker] Remote staff poll:', err);
    }
  }, []);

  useEffect(() => {
    fetchFreshStaff();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetchFreshStaff();
      setNowTick(t => t + 1);
    }, 15000);
    return () => clearInterval(interval);
  }, [fetchFreshStaff]);

  // Fetch today's flight logs from Supabase API to ensure completed liters and flight counts are 100% accurate
  const loadTodayFlightLogs = useCallback(async () => {
    try {
      const todayStr = serverTimeService.getServerDate();
      const res = await supabaseService.getFlightLogs({ 
        startDate: todayStr, 
        endDate: todayStr,
        limit: 200 
      });
      if (res && res.logs && res.logs.length > 0) {
        setRemoteFlightLogs(res.logs);
      }
    } catch (err) {
      console.warn('[StaffTracker] Failed to load remote flight logs:', err);
    }
  }, []);

  useEffect(() => {
    loadTodayFlightLogs();
  }, [loadTodayFlightLogs]);

  // Combined flight logs (context + remote)
  const allFlightLogs = useMemo(() => {
    const combined = [...(contextFlightLogs || []), ...(remoteFlightLogs || [])];
    const seen = new Set<string>();
    return combined.filter(log => {
      const key = log.id || `${log.flightNumber}-${log.timestampStart || log.operationalDate}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [contextFlightLogs, remoteFlightLogs]);

  const isSupervisorOrAdmin = useMemo(() => {
    return [
      UserRole.ADMIN,
      UserRole.ITP_MANAGER,
      UserRole.DEPOT_MANAGER,
      UserRole.ITP_SUPERVISOR,
      UserRole.ITP_OFFICER
    ].includes(user.role);
  }, [user.role]);

  // Compute enriched staff data with real-time multi-device sync and today-only metrics
  const myClaimedEq = useClaimedEquipmentId(user.id);
  const [updatingBreakId, setUpdatingBreakId] = useState<string | null>(null);

  const handleToggleStaffBreak = useCallback(async (target: any) => {
    if (!target || target.liveStatus === 'ON_JOB') return;
    // When ending Break, return to ONLINE only if the staff member actually has live presence (or is self);
    // otherwise return to OFFLINE so toggling Break never fakes an offline staff member as ONLINE.
    const targetHasPresence = Boolean(
      target.id === user.id ||
      onlinePresenceMap.get(target.id) ||
      (target.employeeId ? onlinePresenceMap.get(target.employeeId) : null)
    );
    const nextStatus = target.liveStatus === 'ON_BREAK'
      ? (targetHasPresence ? 'ONLINE' : 'OFFLINE')
      : 'ON_BREAK';
    haptic('TAP');
    setUpdatingBreakId(target.id);

    // Optimistic local state update for instant UI & map feedback
    setRemoteStaffList(prev =>
      prev.map((row: any) =>
        row.id === target.id
          ? { ...row, current_status: nextStatus, currentStatus: nextStatus }
          : row
      )
    );
    setSelectedStaff((prev: any) =>
      prev && prev.id === target.id
        ? { ...prev, liveStatus: nextStatus, current_status: nextStatus, currentStatus: nextStatus }
        : prev
    );

    if (target.id === user.id) {
      setCurrentUserStatus(nextStatus);
      updateStatus(nextStatus);
    }

    try {
      if (ENABLE_REMOTE_STAFF_TRACKING) {
        // IMPORTANT: Do NOT overwrite target's last_active_at when a manager toggles their Break status!
        await supabase
          .from('staff')
          .update({ current_status: nextStatus })
          .eq('id', target.id);
        await supabase.from('staff_activity_log').insert([{
          staff_id: target.id,
          activity_type: 'STATUS_CHANGE',
          activity_data: { status: nextStatus, setBy: user.name, setById: user.id }
        }]);
      }
    } catch (err) {
      console.warn('[StaffTracker] Failed to update staff break status:', err);
    } finally {
      setUpdatingBreakId(null);
    }
  }, [user.id, user.name, updateStatus, onlinePresenceMap]);
  const enrichedStaff = useMemo(() => {
    const effectiveStaff = remoteStaffList.length > 0 ? remoteStaffList : staff;
    const todayStr = serverTimeService.getServerDate();

    return effectiveStaff.map((s: any) => {
      // Check active in-progress job (STRICTLY TODAY — ignore previous dates & non-in-progress)
      const activeJob = flightJobs.find(j => {
        if (j.status !== 'IN_PROGRESS') return false;
        const jobDate = getJobDateStr(j);
        if (jobDate && jobDate !== todayStr) return false;
        return isStaffMatch(s, j.assignedTo) || isStaffMatch(s, j.assignedOfficer);
      }) || null;

      // Find vehicle assigned
      let activeVehicle: Equipment | null = null;
      if (activeJob && activeJob.vehicleId) {
        activeVehicle = equipment.find(e => e.id === activeJob.vehicleId || e.name === activeJob.vehicleId) || null;
      }

      // Today's completed flight operations (STRICTLY TODAY — no mock/historical logs)
      const matchedFlightLogs = allFlightLogs.filter(log => {
        return (
          isTodayLog(log, todayStr) &&
          (
            isStaffMatch(s, log.operatorId) ||
            isStaffMatch(s, log.operatorName) ||
            isStaffMatch(s, log.officer) ||
            isStaffMatch(s, log.tacticalOperator)
          )
        );
      });

      const matchedCompletedJobs = flightJobs.filter(j => {
        return (
          j.status === 'COMPLETED' &&
          (isStaffMatch(s, j.assignedTo) || isStaffMatch(s, j.assignedOfficer))
        );
      });

      // Deduplicate completed flight numbers
      const completedFlightNumbers = new Set<string>();
      let totalVolumeLitersToday = 0;

      matchedFlightLogs.forEach(log => {
        if (log.flightNumber) completedFlightNumbers.add(log.flightNumber);
        totalVolumeLitersToday += Number(log.volume || (log as any).grossLiters || (log as any).quantity || 0);
      });

      matchedCompletedJobs.forEach(job => {
        if (job.flightNumber && !completedFlightNumbers.has(job.flightNumber)) {
          completedFlightNumbers.add(job.flightNumber);
          totalVolumeLitersToday += Number((job as any).volume || (job as any).grossLiters || (job as any).quantity || 0);
        }
      });

      const completedJobsTodayCount = completedFlightNumbers.size;

      // Real-time presence from other devices (verify freshness so zombie connections expire cleanly)
      const nowMs = serverTimeService.getServerEpochMs();
      const presence = onlinePresenceMap.get(s.id) || (s.employeeId ? onlinePresenceMap.get(s.employeeId) : null);
      const presenceAgeMs = presence?.lastActive ? nowMs - new Date(presence.lastActive).getTime() : 0;
      const hasLivePresence = Boolean(presence && presenceAgeMs >= -60_000 && presenceAgeMs <= PRESENCE_STALE_MS);

      const dbStatus = s.current_status || s.currentStatus || 'OFFLINE';
      const dbLastActive = s.last_active_at || s.lastActiveAt || null;
      const lastActive = (hasLivePresence && presence?.lastActive) ? presence.lastActive : dbLastActive;

      // Short 2-min DB grace window (covers Wi-Fi/4G handoffs between 60s heartbeats, never 15 min!)
      let isRecentlyActiveDb = false;
      if (dbLastActive) {
        const diffMs = nowMs - new Date(dbLastActive).getTime();
        isRecentlyActiveDb = diffMs >= -60_000 && diffMs <= DB_ONLINE_GRACE_MS;
      }

      const isUserActive = Boolean(
        hasLivePresence ||
        s.id === user.id ||
        (isRecentlyActiveDb && ['ONLINE', 'IDLE'].includes(dbStatus))
      );

      // Determine live duty status accurately:
      // 1. Active in-progress flight job today for an actually active user -> ON_JOB
      // 2. Manager-set ON_BREAK in Supabase -> ON_BREAK (persists even if phone is locked)
      // 3. Live Realtime Presence -> ONLINE / presence.status
      // 4. Logged-in self -> currentUserStatus
      // 5. Recent DB heartbeat (<2 min) with ONLINE/IDLE -> dbStatus
      // 6. Otherwise -> OFFLINE
      let liveStatus = 'OFFLINE';
      if (activeJob && isUserActive) {
        liveStatus = 'ON_JOB';
      } else if (dbStatus === 'ON_BREAK') {
        liveStatus = 'ON_BREAK';
      } else if (hasLivePresence) {
        liveStatus = presence.status || 'ONLINE';
      } else if (s.id === user.id) {
        liveStatus = currentUserStatus;
      } else if (isRecentlyActiveDb && ['ONLINE', 'IDLE'].includes(dbStatus)) {
        liveStatus = dbStatus;
      } else {
        liveStatus = 'OFFLINE';
      }

      // Pick the NEWEST location across self live GPS, active Presence, cached today Presence, and DB.
      // Never revert backward to yesterday's DB location when a phone locks and Presence drops!
      const cachedLoc = lastSeenLocsRef.current.get(s.id) || (s.employeeId ? lastSeenLocsRef.current.get(s.employeeId) : null);
      const dbLoc = s.current_location || s.currentLocation || null;
      const newestRawLoc = pickNewestLocation(
        s.id === user.id ? currentLocation : null,
        presence?.location,
        cachedLoc,
        dbLoc
      );

      // Only show locations from today's shift (within 12h or today's Maldives date) on the live map & cards;
      // yesterday's stale DB location (e.g. from home) is excluded so it never misleads supervisors.
      const isFreshLoc = newestRawLoc && (hasLivePresence || s.id === user.id || isLocationFreshForShift(newestRawLoc, nowMs, todayStr));
      const loc = isFreshLoc
        ? {
            ...newestRawLoc,
            zone: detectAirportZone(newestRawLoc.lat, newestRawLoc.lng),
            inside_airport: isInsideVelana(newestRawLoc.lat, newestRawLoc.lng),
          }
        : null;

      // Determine latest active timestamp across presence, DB fields, and today's completed flight logs
      let latestActiveTimestamp = lastActive || s.last_login_at || s.lastLoginAt || null;
      if (!latestActiveTimestamp && matchedFlightLogs.length > 0) {
        const sortedLogs = [...matchedFlightLogs].sort((a, b) => {
          const tA = new Date(a.timestampFinalEnd || a.timestampStart || 0).getTime();
          const tB = new Date(b.timestampFinalEnd || b.timestampStart || 0).getTime();
          return tB - tA;
        });
        if (sortedLogs[0]) {
          latestActiveTimestamp = sortedLogs[0].timestampFinalEnd || sortedLogs[0].timestampStart || null;
        }
      }

      let timeSince = '';
      let lastOnlineText = '';

      if (hasLivePresence || s.id === user.id) {
        timeSince = 'Active now';
        lastOnlineText = 'Active now';
      } else if (latestActiveTimestamp) {
        const diffMs = Math.max(0, nowMs - new Date(latestActiveTimestamp).getTime());
        const diffMins = Math.floor(diffMs / 60000);
        if (diffMins < 1) {
          timeSince = 'Just now';
        } else if (diffMins < 60) {
          timeSince = `${diffMins}m ago`;
        } else {
          timeSince = `${Math.floor(diffMins / 60)}h ${diffMins % 60}m ago`;
        }
        lastOnlineText = formatLastOnline(latestActiveTimestamp);
      } else {
        timeSince = 'Offline';
        lastOnlineText = 'Offline';
      }

      return {
        ...s,
        liveStatus,
        hasLivePresence,
        activeJob,
        activeVehicle,
        // Equipment the person is operating: live scan claim (presence) > own claim > DB vehicle > active job
        // Keeping the DB fallback ensures the unit stays visible at its last known spot (marked stale after 3 min)
        // if the operator locks their phone and Realtime Presence momentarily drops.
        claimedVehicleId:
          (hasLivePresence ? (presence.vehicleId || null) : null) ||
          (s.id === user.id ? myClaimedEq : null) ||
          (s.currentVehicleId || s.current_vehicle_id || null) ||
          (liveStatus === 'ON_JOB' ? (activeJob?.vehicleId || null) : null),
        claimedVehicleAt:
          (hasLivePresence && presence?.vehicleId ? (presence.vehicleClaimedAt || presence.lastActive || null) : null) ||
          (s.id === user.id && myClaimedEq ? getClaimedAt(user.id) : null) ||
          s.last_active_at ||
          s.lastActiveAt ||
          null,
        claimedFromScan: Boolean(
          (hasLivePresence && presence.vehicleId) ||
          (s.id === user.id && myClaimedEq) ||
          s.currentVehicleId ||
          s.current_vehicle_id
        ),
        completedJobsTodayCount,
        totalVolumeToday: totalVolumeLitersToday,
        current_location: loc,
        timeSince,
        lastOnlineText
      };
    });
  }, [remoteStaffList, staff, flightJobs, equipment, allFlightLogs, onlinePresenceMap, user.id, currentLocation, currentUserStatus, myClaimedEq, nowTick]);

  // Keep the open dossier modal synced with live status & location updates
  const activeSelectedStaff = useMemo(() => {
    if (!selectedStaff) return null;
    return enrichedStaff.find((x: any) => x.id === selectedStaff.id) || selectedStaff;
  }, [enrichedStaff, selectedStaff]);

  // Load shift briefing data for selected shift (Morning, Evening, Night)
  useEffect(() => {
    let isCancelled = false;
    const todayStr = serverTimeService.getServerDate();

    try {
      const local = localStorage.getItem(`fms_briefing_info_${todayStr}_${selectedShift}`);
      if (local) {
        const parsed = JSON.parse(local);
        if (parsed && !isCancelled) setCurrentShiftBriefing(parsed);
      }
    } catch {}

    supabaseService.getShiftBriefingInfo(todayStr, selectedShift).then(data => {
      if (data && !isCancelled) {
        setCurrentShiftBriefing(data);
      }
    }).catch(err => {
      console.warn('[StaffTracker] Briefing fetch error:', err);
    });

    const channel = supabase
      .channel(`staff_tracker_briefing_sync_${selectedShift}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shift_briefing_info' }, () => {
        supabaseService.getShiftBriefingInfo(todayStr, selectedShift).then(data => {
          if (data && !isCancelled) setCurrentShiftBriefing(data);
        });
      })
      .subscribe();

    return () => {
      isCancelled = true;
      supabase.removeChannel(channel);
    };
  }, [selectedShift]);

  const briefedStaffIds = useMemo(() => {
    const ids = new Set<string>();
    if (!currentShiftBriefing || !currentShiftBriefing.staffAssignments) return ids;
    const s = currentShiftBriefing.staffAssignments;

    const addVal = (val: any) => {
      if (!val) return;
      if (typeof val === 'string' && val.trim()) ids.add(val.trim().toLowerCase());
      else if (typeof val === 'object' && val.id) ids.add(String(val.id).trim().toLowerCase());
    };

    const addArr = (arr: any) => {
      if (Array.isArray(arr)) arr.forEach(addVal);
    };

    addArr(s.activeOperators);
    addArr(s.activeOfficers);
    addArr(s.hydrantOpsOfficers);
    addArr(s.dutySupervisors);
    addVal(s.dutySupervisor);
    addArr(s.shiftInCharges);
    addVal(s.shiftInCharge);
    addArr(s.attendees);

    if (s.staffStatuses && typeof s.staffStatuses === 'object') {
      Object.keys(s.staffStatuses).forEach(k => addVal(k));
    }

    if (s.frozenFlights) {
      const flights = [
        ...(s.frozenFlights.intl || []),
        ...(s.frozenFlights.domestic || []),
        ...(s.frozenFlights.adhoc || [])
      ];
      flights.forEach((f: any) => {
        if (f.assignedTo) addVal(f.assignedTo);
        if (f.assignedOfficer) addVal(f.assignedOfficer);
      });
    }

    if (Array.isArray(s.adhocFlights)) {
      s.adhocFlights.forEach((f: any) => {
        if (f.assignedTo) addVal(f.assignedTo);
        if (f.assignedOfficer) addVal(f.assignedOfficer);
      });
    }

    return ids;
  }, [currentShiftBriefing]);

  const isStaffBriefed = useCallback((s: any) => {
    if (briefedStaffIds.size === 0) return false;
    const sId = (s.id || '').trim().toLowerCase();
    const sEmp = (s.employeeId || '').trim().toLowerCase();
    const cleanEmp = sEmp.replace(/^[a-z]-?/i, '');
    const sName = (s.name || '').trim().toLowerCase();

    if (sId && briefedStaffIds.has(sId)) return true;
    if (sEmp && briefedStaffIds.has(sEmp)) return true;
    if (cleanEmp && briefedStaffIds.has(cleanEmp)) return true;
    if (sName && briefedStaffIds.has(sName)) return true;

    for (const bId of briefedStaffIds) {
      if (isStaffMatch(s, bId)) return true;
    }
    return false;
  }, [briefedStaffIds]);

  // Filter staff based on shift briefing so tracker cards & stats reflect the active shift
  const shiftStaff = useMemo(() => {
    return enrichedStaff.filter((s: any) => {
      const isItp = ITP_ROLES.includes(s.role as UserRole);
      const isDepot = DEPOT_ROLES.includes(s.role as UserRole);

      // If user selected DEPOT tab in roleFilter
      if (roleFilter === 'DEPOT') {
        return isDepot;
      }

      // For ITP staff: strictly require being part of the selected shift's briefing
      if (isItp) {
        return isStaffBriefed(s);
      }

      // If other roles exist, include only if briefed
      return isStaffBriefed(s);
    });
  }, [enrichedStaff, isStaffBriefed, roleFilter]);

  const filteredStaff = useMemo(() => {
    return shiftStaff.filter((s: any) => {
      // Role & status filter
      if (roleFilter === 'ITP' && !ITP_ROLES.includes(s.role as UserRole)) return false;
      if (roleFilter === 'DEPOT' && !DEPOT_ROLES.includes(s.role as UserRole)) return false;
      if (roleFilter === 'ON_JOB' && s.liveStatus !== 'ON_JOB') return false;
      if (roleFilter === 'ON_BREAK' && s.liveStatus !== 'ON_BREAK') return false;

      // Search
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const matchName = s.name.toLowerCase().includes(term);
        const matchId = (s.employeeId || '').toLowerCase().includes(term);
        const matchFlight = s.activeJob?.flightNumber?.toLowerCase().includes(term);
        const matchStand = s.activeJob?.stand?.toLowerCase().includes(term);
        const matchZone = (s.current_location?.zone || '').toLowerCase().includes(term);
        if (!matchName && !matchId && !matchFlight && !matchStand && !matchZone) return false;
      }
      return true;
    }).sort((a: any, b: any) => {
      const order: Record<string, number> = { 'ON_JOB': 1, 'ONLINE': 2, 'IDLE': 3, 'ON_BREAK': 4, 'OFFLINE': 5 };
      const aVal = order[a.liveStatus] || 99;
      const bVal = order[b.liveStatus] || 99;
      if (aVal !== bVal) return aVal - bVal;
      return a.name.localeCompare(b.name);
    });
  }, [shiftStaff, roleFilter, searchTerm]);

  const stats = useMemo(() => {
    let onDuty = 0, onJob = 0, idle = 0, onBreak = 0, offline = 0;
    shiftStaff.forEach((s: any) => {
      if (['ONLINE', 'ON_JOB', 'IDLE', 'ON_BREAK'].includes(s.liveStatus)) onDuty++;
      if (s.liveStatus === 'ON_JOB') onJob++;
      if (s.liveStatus === 'IDLE' || s.liveStatus === 'ONLINE') idle++;
      if (s.liveStatus === 'ON_BREAK') onBreak++;
      if (s.liveStatus === 'OFFLINE') offline++;
    });
    return { onDuty, onJob, idle, onBreak, offline };
  }, [shiftStaff]);

  // Fetch real activity timeline for selected staff member
  useEffect(() => {
    if (selectedStaff) {
      const fetchLogs = async () => {
        setIsLoadingLogs(true);
        try {
          const todayMvtStartIso = serverTimeService.toMaldivesIso(serverTimeService.getServerDate(), '00:00:00');
          
          const timeline: any[] = [];

          // 1. Read local activity logs if present
          try {
            const local = localStorage.getItem(`fms_staff_activity_${selectedStaff.id}`);
            if (local) {
              const parsed = JSON.parse(local);
              if (Array.isArray(parsed)) timeline.push(...parsed);
            }
          } catch (_) {}

          // 2. Query staff_activity_log from Supabase only if remote tracking is enabled
          if (ENABLE_REMOTE_STAFF_TRACKING) {
            const staffIdentifiers = [selectedStaff.id, selectedStaff.employeeId].filter(Boolean);
            const { data: dbLogs, error: dbError } = await supabase
              .from('staff_activity_log')
              .select('*')
              .in('staff_id', staffIdentifiers)
              .gte('created_at', todayMvtStartIso)
              .order('created_at', { ascending: false });

            if (!dbError && dbLogs && dbLogs.length > 0) {
              timeline.push(...dbLogs);
            }
          }

          // 2. Add real completed operations from today's flight logs
          const todayStr = serverTimeService.getServerDate();
          const staffLogs = allFlightLogs.filter(log => 
            isTodayLog(log, todayStr) && (
              isStaffMatch(selectedStaff, log.operatorId) ||
              isStaffMatch(selectedStaff, log.operatorName) ||
              isStaffMatch(selectedStaff, log.officer) ||
              isStaffMatch(selectedStaff, log.tacticalOperator)
            )
          );

          staffLogs.forEach(log => {
            const vol = Number(log.volume || (log as any).grossLiters || 0);
            const logRawTime = log.timestampFinalEnd || log.timestampStart || log.operationalDate;
            let logIso = serverTimeService.getServerIso();
            if (logRawTime) {
              const d = new Date(logRawTime);
              if (!isNaN(d.getTime())) logIso = d.toISOString();
              else if (/^\d{1,2}:\d{2}/.test(String(logRawTime).trim())) {
                const clean = String(logRawTime).trim().length === 5 ? `${String(logRawTime).trim()}:00` : String(logRawTime).trim();
                const d2 = new Date(`${todayStr}T${clean}`);
                if (!isNaN(d2.getTime())) logIso = d2.toISOString();
              }
            }
            timeline.push({
              id: `log-complete-${log.id || log.flightNumber}-${log.timestampStart}`,
              activity_type: 'JOB_COMPLETE',
              activity_data: { 
                description: `Completed fueling flight ${log.flightNumber} at Stand ${log.stand || 'Apron'} • ${vol.toLocaleString()} L dispensed` 
              },
              created_at: logIso
            });
          });

          // 3. Add active in-progress job if currently refueling
          if (selectedStaff.activeJob && selectedStaff.liveStatus === 'ON_JOB') {
            const startTimeIso = getJobStartTime(selectedStaff.activeJob, todayStr);
            timeline.push({
              id: `active-${selectedStaff.activeJob.id}`,
              activity_type: 'JOB_START',
              activity_data: { 
                description: `Commenced fueling flight ${selectedStaff.activeJob.flightNumber} at Stand ${selectedStaff.activeJob.stand || 'N/A'}` 
              },
              created_at: startTimeIso
            });
          }

          // 4. Add location fix if staff member shared location
          if (selectedStaff.current_location) {
            timeline.push({
              id: `loc-${selectedStaff.id}`,
              activity_type: 'LOCATION_SHARED',
              activity_data: { 
                description: `Airfield positioning active at ${selectedStaff.current_location.zone || 'Velana Airfield'} (±${selectedStaff.current_location.accuracy || 5}m)` 
              },
              created_at: selectedStaff.current_location.timestamp || serverTimeService.getServerIso()
            });
          }

          // 5. Add login event ONLY if staff member is online/on duty today, using real last active time
          const hasLogin = timeline.some(t => t.activity_type === 'LOGIN');
          if (!hasLogin && ['ONLINE', 'ON_JOB', 'ON_BREAK'].includes(selectedStaff.liveStatus)) {
            const rawLogin = selectedStaff.last_active_at || selectedStaff.lastActiveAt;
            let loginIso = serverTimeService.getServerIso();
            if (rawLogin) {
              const d = new Date(rawLogin);
              if (!isNaN(d.getTime())) loginIso = d.toISOString();
            }
            timeline.push({
              id: `login-${selectedStaff.id}`,
              activity_type: 'LOGIN',
              activity_data: { 
                description: `Signed in for shift duty (${selectedShift} Shift)` 
              },
              created_at: loginIso
            });
          }

          // Sort chronologically descending
          timeline.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

          setActivityLogs(timeline);
        } catch (e) {
          console.warn('[StaffTracker] Activity logs fetch:', e);
        } finally {
          setIsLoadingLogs(false);
        }
      };
      fetchLogs();
    }
  }, [selectedStaff, allFlightLogs, selectedShift]);

  const handleSelfStatusChange = async (newStatus: string) => {
    haptic('TAP');
    setCurrentUserStatus(newStatus);
    try {
      localStorage.setItem('fms_staff_status_' + user.id, newStatus);
    } catch (e) {}
    await updateStatus(newStatus);
    await logActivity('STATUS_CHANGE', { newStatus });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'ON_JOB': return 'bg-blue-500';
      case 'ONLINE': return 'bg-emerald-500';
      case 'IDLE': return 'bg-emerald-500';
      case 'ON_BREAK': return 'bg-amber-500';
      case 'OFFLINE': return 'bg-slate-400 opacity-60';
      default: return 'bg-slate-400';
    }
  };

  const getLogIcon = (type: string) => {
    switch (type) {
      case 'LOGIN': return <LogIn className="w-3.5 h-3.5 text-emerald-500" />;
      case 'LOGOUT': return <LogOut className="w-3.5 h-3.5 text-slate-400" />;
      case 'STATUS_CHANGE': return <Radio className="w-3.5 h-3.5 text-amber-500" />;
      case 'JOB_START': return <Play className="w-3.5 h-3.5 text-blue-500" />;
      case 'JOB_COMPLETE': return <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />;
      case 'LOCATION_SHARED':
      case 'LOCATION_UPDATE': return <Navigation className="w-3.5 h-3.5 text-primary" />;
      default: return <Activity className="w-3.5 h-3.5 text-primary" />;
    }
  };

  if (!isAuthorized) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-surface">
        <div className="w-16 h-16 rounded-3xl bg-error/10 border border-error/20 flex items-center justify-center text-error mb-4">
          <ShieldAlert className="w-8 h-8 text-error" />
        </div>
        <h2 className="text-xl font-[900] uppercase text-on-surface tracking-tight">Access Restricted</h2>
        <p className="text-xs text-on-surface-dim mt-2 max-w-sm">
          The Individual Staff Tracker is an executive supervisory module restricted to ITP Managers and System Administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-full bg-surface p-3 sm:p-6 lg:p-8 pb-24">
      
      {/* ─────────────────────────────────────────────────────────────────
          HEADER BAR
         ───────────────────────────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6 pb-5 sm:pb-6 border-b border-outline">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl kinetic-gradient text-white shadow-premium flex items-center justify-center shrink-0">
            <Users className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-[900] text-on-surface tracking-tighter uppercase leading-tight mb-1">
              INDIVIDUAL STAFF <span className="font-medium italic text-primary">TRACKER</span>
            </h1>
            <p className="text-xs text-on-surface-dim font-bold uppercase tracking-wider">
              Real-time Personnel Airfield Positioning, Duty Status & Flight Dispensing Records
            </p>
          </div>
        </div>

        {/* Global Controls */}
        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          {/* Shift Selector with animated kinetic slider */}
          <div className="relative grid grid-cols-3 bg-surface-container-low p-1 rounded-xl border border-outline w-full sm:w-[280px] h-[38px] shadow-xs">
            <div 
              className="absolute top-1 bottom-1 rounded-lg kinetic-gradient transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium will-change-transform"
              style={{
                width: 'calc((100% - 8px) / 3)',
                left: '4px',
                transform: `translateX(${SHIFTS.indexOf(selectedShift) * 100}%)`
              }}
            />
            {SHIFTS.map(shift => (
              <button
                key={shift}
                type="button"
                onClick={() => { haptic('TAP'); setSelectedShift(shift); }}
                className={`relative z-10 flex items-center justify-center rounded-lg text-[11px] font-black uppercase tracking-[0.1em] transition-colors duration-300 active:scale-95 cursor-pointer select-none ${
                  selectedShift === shift 
                    ? 'text-white' 
                    : 'text-on-surface-dim opacity-70 hover:opacity-100'
                }`}
              >
                {shift}
              </button>
            ))}
          </div>
          
          {/* Search */}
          <div className="relative flex-1 md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-dim opacity-50" />
            <input 
              type="text"
              placeholder="SEARCH STAFF, FLIGHT, STAND, ZONE..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              className="w-full bg-surface border border-outline rounded-xl pl-9 pr-4 py-2 text-xs uppercase tracking-wider focus:border-primary outline-none transition-colors placeholder:text-on-surface-dim/40"
            />
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────
          MY DUTY STATUS WIDGET (Self-Tracking for Logged-In User)
         ───────────────────────────────────────────────────────────────── */}
      <div className="bg-surface border border-outline rounded-2xl p-4 mb-5 shadow-sm">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div className="flex items-center gap-3">
            <div className="relative">
              <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center text-primary font-black text-sm border border-primary/20">
                {user.name.slice(0, 2).toUpperCase()}
              </div>
              <div className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-surface ${currentUserStatus === 'ON_BREAK' ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`}></div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black text-on-surface uppercase">{user.name}</span>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-primary/10 text-primary font-bold uppercase tracking-wider">
                  You ({user.role.replace(/_/g, ' ')})
                </span>
              </div>
              <p className="text-[10px] text-on-surface-dim font-mono mt-0.5 flex items-center gap-2 flex-wrap">
                <span>Shift: {selectedShift}</span>
                <span>•</span>
                <span>Status: <strong className={currentUserStatus === 'ON_BREAK' ? "text-amber-500 uppercase" : "text-emerald-500 uppercase"}>
                  {currentUserStatus === 'ON_BREAK' ? 'On Break' : 'On Duty'}
                </strong></span>
                {currentLocation?.zone && (
                  <>
                    <span>•</span>
                    <span className="text-primary font-bold flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-primary" />{' '}
                      {typeof currentLocation.lat === 'number' && typeof currentLocation.lng === 'number'
                        ? detectAirportZone(currentLocation.lat, currentLocation.lng)
                        : currentLocation.zone}
                      {typeof currentLocation.accuracy === 'number' && (
                        <span className={currentLocation.accuracy <= 20 ? 'text-emerald-500' : currentLocation.accuracy <= 50 ? 'text-amber-500' : 'text-red-500'}>
                          {' '}±{currentLocation.accuracy}m{currentLocation.accuracy > 50 ? ' – weak: turn on Precise Location / go outdoors' : ''}
                        </span>
                      )}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          {/* Quick status actions */}
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleSelfStatusChange('ONLINE')}
              className={`px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 ${
                currentUserStatus !== 'ON_BREAK'
                  ? 'bg-emerald-500 text-white shadow-md ring-2 ring-emerald-400/40 hover:bg-emerald-600'
                  : 'bg-surface-container-high/40 hover:bg-surface-container text-on-surface-dim hover:text-on-surface border border-outline font-bold'
              }`}
            >
              <div className={`w-2 h-2 rounded-full ${currentUserStatus !== 'ON_BREAK' ? 'bg-white animate-pulse' : 'bg-emerald-500/50'}`}></div>
              Available
            </button>
            <button
              type="button"
              onClick={() => {
                haptic('TAP');
                if (isTrackingLocation) {
                  stopLocationTracking();
                  setJustEnabledGps(false);
                } else {
                  startLocationTracking();
                  setJustEnabledGps(true);
                  setTimeout(() => setJustEnabledGps(false), 1000);
                }
              }}
              className={`px-3.5 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer hover:scale-105 active:scale-95 ${
                isTrackingLocation 
                  ? 'kinetic-gradient text-white shadow-premium' 
                  : 'bg-surface-container-high/40 text-on-surface-dim hover:text-on-surface border border-outline hover:bg-surface-container font-bold'
              }`}
            >
              <Navigation className={`w-3.5 h-3.5 ${justEnabledGps ? 'animate-spin' : ''}`} />
              {isTrackingLocation ? 'GPS Active' : 'Enable GPS'}
            </button>
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────
          STATS BAR & ROLE FILTERS
         ───────────────────────────────────────────────────────────────── */}
      <div className="flex flex-col md:flex-row justify-between gap-4 mb-5">
        <div className="flex gap-2 p-2 bg-surface/60 backdrop-blur-md rounded-2xl border border-outline overflow-x-auto custom-scrollbar">
          <div className="px-4 py-1.5 flex flex-col items-center justify-center border-r border-outline flex-shrink-0">
            <span className="text-xl font-black text-on-surface">{stats.onDuty}</span>
            <span className="text-[9px] text-on-surface-dim uppercase tracking-wider">On Duty</span>
          </div>
          <div className="px-4 py-1.5 flex flex-col items-center justify-center border-r border-outline flex-shrink-0">
            <span className="text-xl font-black text-blue-500">{stats.onJob}</span>
            <span className="text-[9px] text-on-surface-dim uppercase tracking-wider">On Flight Job</span>
          </div>
          <div className="px-4 py-1.5 flex flex-col items-center justify-center border-r border-outline flex-shrink-0">
            <span className="text-xl font-black text-emerald-500">{stats.idle}</span>
            <span className="text-[9px] text-on-surface-dim uppercase tracking-wider">Idle / Avail</span>
          </div>
          <div className="px-4 py-1.5 flex flex-col items-center justify-center border-r border-outline flex-shrink-0">
            <span className="text-xl font-black text-amber-500">{stats.onBreak}</span>
            <span className="text-[9px] text-on-surface-dim uppercase tracking-wider">On Break</span>
          </div>
          <div className="px-4 py-1.5 flex flex-col items-center justify-center flex-shrink-0">
            <span className="text-xl font-black text-slate-400">{stats.offline}</span>
            <span className="text-[9px] text-on-surface-dim uppercase tracking-wider">Offline</span>
          </div>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
          <Filter className="w-3.5 h-3.5 text-on-surface-dim flex-shrink-0" />
          <div className="relative grid grid-cols-5 bg-surface-container-low p-1 rounded-xl border border-outline flex-shrink-0 min-w-[350px] sm:min-w-[420px] h-[38px] shadow-xs">
            <div 
              className="absolute top-1 bottom-1 rounded-lg kinetic-gradient transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] shadow-premium will-change-transform"
              style={{
                width: 'calc((100% - 8px) / 5)',
                left: '4px',
                transform: `translateX(${ROLE_FILTERS.indexOf(roleFilter) * 100}%)`
              }}
            />
            {ROLE_FILTERS.map(role => (
              <button
                key={role}
                type="button"
                onClick={() => { haptic('TAP'); setRoleFilter(role); }}
                className={`relative z-10 flex items-center justify-center px-2 text-[10px] font-black uppercase tracking-wider rounded-lg transition-colors duration-300 cursor-pointer select-none active:scale-95 ${
                  roleFilter === role 
                    ? 'text-white' 
                    : 'text-on-surface-dim opacity-70 hover:opacity-100'
                }`}
              >
                {role.replace('_', ' ')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────
          STAFF GRID
         ───────────────────────────────────────────────────────────────── */}
      <div className="flex-1 min-h-0">
        {isSupervisorOrAdmin && (
          <div className="mb-4">
            <LiveStaffMap staff={filteredStaff} equipment={equipment} flightJobs={flightJobs} selectedId={selectedStaff?.id} onSelect={(s) => setSelectedStaff(s)} />
          </div>
        )}
        {filteredStaff.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-on-surface-dim border border-dashed border-outline rounded-3xl p-6 text-center">
            <Users className="w-12 h-12 mb-3 opacity-20 text-primary" />
            <p className="uppercase tracking-widest text-xs font-black text-on-surface">
              {briefedStaffIds.size === 0 && roleFilter !== 'DEPOT'
                ? `No staff briefed for ${selectedShift} shift yet`
                : 'No staff matching current filter'}
            </p>
            {briefedStaffIds.size === 0 && roleFilter !== 'DEPOT' && (
              <p className="text-[11px] text-on-surface-dim mt-1 max-w-sm">
                Staff assigned in the Shift Briefing module for {selectedShift} shift will appear here.
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
            {filteredStaff.map((s: any) => (
              <div 
                key={s.id}
                onClick={() => { haptic('TAP'); setSelectedStaff(s); }}
                className={`group cursor-pointer relative bg-surface border border-outline rounded-2xl p-4 shadow-sm hover:border-primary/50 hover:shadow-md transition-all ${
                  s.liveStatus === 'ON_JOB' ? 'border-blue-500/40' : ''
                }`}
              >
                {s.liveStatus === 'ON_JOB' && (
                  <div className="absolute left-0 top-0 bottom-0 w-1 bg-blue-500 rounded-l-2xl"></div>
                )}

                <div className="flex justify-between items-start mb-3">
                  <div className="flex items-center gap-3">
                    <div className="relative flex-shrink-0">
                      {s.avatar ? (
                        <img src={s.avatar} alt={s.name} className="w-11 h-11 rounded-xl border border-outline object-cover" />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-primary/10 flex items-center justify-center text-primary font-black text-xs border border-primary/20">
                          {s.employeeId ? s.employeeId.replace('A-', '') : 'ST'}
                        </div>
                      )}
                      
                      {/* Status Indicator Dot */}
                      <div className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-surface ${getStatusColor(s.liveStatus)} ${
                        ['ONLINE', 'ON_JOB'].includes(s.liveStatus) ? 'animate-pulse' : ''
                      }`}></div>
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-black uppercase tracking-wider text-xs text-on-surface truncate group-hover:text-primary transition-colors">
                        {s.name}
                      </h3>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="text-[10px] text-on-surface-dim font-mono">{s.employeeId}</span>
                        <span className="text-[8px] px-1.5 py-0.5 rounded bg-surface-dim border border-outline uppercase font-bold text-on-surface-dim">
                          {s.role.replace('ITP_', '').replace('DEPOT_', '').replace(/_/g, ' ')}
                        </span>
                      </div>
                    </div>
                  </div>
                  {isSupervisorOrAdmin && s.liveStatus !== 'ON_JOB' && (
                    <button
                      type="button"
                      disabled={updatingBreakId === s.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleStaffBreak(s);
                      }}
                      title={s.liveStatus === 'ON_BREAK' ? 'End break (return to Available)' : 'Set staff status to On Break'}
                      className={`shrink-0 px-2 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider border transition-all flex items-center gap-1 cursor-pointer active:scale-95 disabled:opacity-50 ${
                        s.liveStatus === 'ON_BREAK'
                          ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm hover:bg-amber-400'
                          : 'bg-surface-dim text-on-surface-dim border-outline hover:border-amber-500/50 hover:text-amber-500'
                      }`}
                    >
                      <Coffee className="w-3 h-3" />
                      <span>{s.liveStatus === 'ON_BREAK' ? 'On Break' : 'Break'}</span>
                    </button>
                  )}
                </div>

                {/* Status Specific Content */}
                <div className="mt-2 space-y-2">
                  {s.liveStatus === 'ON_JOB' && s.activeJob ? (
                    <div className="bg-blue-500/10 border border-blue-500/30 rounded-xl p-2.5">
                      <div className="flex items-center justify-between text-blue-500 mb-1">
                        <span className="flex items-center gap-1 text-[9px] font-black uppercase tracking-widest">
                          <Radio className="w-3 h-3 animate-pulse" /> Current Flight
                        </span>
                        <span className="text-[9px] font-mono font-bold">{s.activeJob.stand || 'Stand ?'}</span>
                      </div>
                      <div className="flex justify-between items-baseline">
                        <div className="text-xs font-black tracking-wider text-on-surface">{s.activeJob.flightNumber}</div>
                        <div className="text-[10px] font-bold text-blue-500">{s.activeVehicle?.name || 'Hydrant Dispenser'}</div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider">
                      <span className={s.liveStatus === 'OFFLINE' ? 'text-slate-400' : s.liveStatus === 'ON_BREAK' ? 'text-amber-500' : 'text-emerald-500'}>
                        {s.liveStatus.replace('_', ' ')}
                      </span>
                      <span className="text-[10px] text-on-surface-dim font-normal">
                        {s.completedJobsTodayCount > 0 
                          ? `${s.completedJobsTodayCount} flights • ${s.totalVolumeToday.toLocaleString()} L` 
                          : 'No flights today'}
                      </span>
                    </div>
                  )}

                  {/* Location Chip if available */}
                  {s.current_location?.zone && (
                    <div className="flex items-center gap-1 text-[9px] font-bold text-primary bg-primary/10 px-2 py-0.5 rounded-md w-fit max-w-full">
                      <MapPin className="w-3 h-3 text-primary shrink-0" />
                      <span className="truncate">{s.current_location.zone}</span>{s.current_location.inside_airport === false && <span className="text-amber-500 shrink-0">⚠</span>}
                    </div>
                  )}
                  
                  <div className="flex items-center justify-between text-[9px] text-on-surface-dim pt-2 border-t border-outline">
                    <span className="flex items-center gap-1.5 truncate pr-2">
                      <Clock className="w-3 h-3 text-on-surface-dim/70 shrink-0" />
                      {(s.hasLivePresence || s.id === user.id) && (s.liveStatus === 'ONLINE' || s.liveStatus === 'ON_JOB') ? (
                        <span className="text-emerald-500 font-bold">Active now</span>
                      ) : s.lastOnlineText && s.lastOnlineText !== 'Offline' && s.lastOnlineText !== 'Active now' ? (
                        <span className="truncate">Last online: <strong className="text-on-surface font-mono font-bold">{s.lastOnlineText}</strong></span>
                      ) : (
                        <span>{s.timeSince || 'Offline'}</span>
                      )}
                    </span>
                    <span className="text-primary font-bold group-hover:underline shrink-0">Track Dossier →</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ─────────────────────────────────────────────────────────────────
          INDIVIDUAL STAFF DOSSIER & TRACKING INSPECTOR MODAL
         ───────────────────────────────────────────────────────────────── */}
      {activeSelectedStaff && (
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setSelectedStaff(null); }}
        >
          <div className="bg-surface border border-outline rounded-[32px] w-full max-w-lg overflow-hidden shadow-2xl flex flex-col max-h-[90dvh]" onClick={e => e.stopPropagation()}>
            
            {/* Modal Header */}
            <div className="p-5 border-b border-outline bg-surface-dim/40 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="relative">
                  {activeSelectedStaff.avatar ? (
                    <img src={activeSelectedStaff.avatar} alt="" className="w-12 h-12 rounded-2xl border border-outline object-cover" />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary font-black text-sm border border-primary/20">
                      {activeSelectedStaff.employeeId?.replace('A-', '') || 'ST'}
                    </div>
                  )}
                  <div className={`absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-surface ${getStatusColor(activeSelectedStaff.liveStatus)}`}></div>
                </div>
                <div>
                  <h3 className="font-black text-base uppercase text-on-surface tracking-tight leading-tight">
                    {activeSelectedStaff.name}
                  </h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-xs text-on-surface-dim font-mono">{activeSelectedStaff.employeeId}</span>
                    <span className="text-[9px] px-2 py-0.5 rounded bg-surface border border-outline uppercase font-bold text-on-surface-dim">
                      {activeSelectedStaff.designation || activeSelectedStaff.role.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>
              </div>

              <button 
                onClick={() => setSelectedStaff(null)}
                className="w-11 h-11 rounded-xl bg-surface-dim border border-outline flex items-center justify-center text-on-surface-dim hover:text-on-surface transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 custom-scrollbar flex-1">
              
              {/* Live Duty & Assignment Summary */}
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-surface-dim rounded-2xl border border-outline">
                  <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-wider block mb-1">
                    Live Duty Status
                  </span>
                  <div className="flex items-center gap-2">
                    <div className={`w-2.5 h-2.5 rounded-full ${getStatusColor(activeSelectedStaff.liveStatus)}`}></div>
                    <span className="text-xs font-black text-on-surface uppercase">
                      {activeSelectedStaff.liveStatus.replace('_', ' ')}
                    </span>
                  </div>
                  <span className="text-[9px] text-on-surface-dim block mt-1">
                    {(activeSelectedStaff.hasLivePresence || activeSelectedStaff.id === user.id) && (activeSelectedStaff.liveStatus === 'ONLINE' || activeSelectedStaff.liveStatus === 'ON_JOB')
                      ? 'Active now'
                      : activeSelectedStaff.lastOnlineText && activeSelectedStaff.lastOnlineText !== 'Offline' && activeSelectedStaff.lastOnlineText !== 'Active now'
                        ? `Last online: ${activeSelectedStaff.lastOnlineText}`
                        : (activeSelectedStaff.timeSince || 'Offline')}
                  </span>
                  {isSupervisorOrAdmin && activeSelectedStaff.liveStatus !== 'ON_JOB' && (
                    <button
                      type="button"
                      disabled={updatingBreakId === activeSelectedStaff.id}
                      onClick={() => handleToggleStaffBreak(activeSelectedStaff)}
                      className={`mt-2 w-full py-1.5 px-2.5 rounded-xl text-[9px] font-black uppercase tracking-wider border transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 disabled:opacity-50 ${
                        activeSelectedStaff.liveStatus === 'ON_BREAK'
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35 hover:bg-emerald-500/25'
                          : 'bg-amber-500/15 text-amber-400 border-amber-500/35 hover:bg-amber-500/25'
                      }`}
                    >
                      <Coffee className="w-3 h-3" />
                      <span>{activeSelectedStaff.liveStatus === 'ON_BREAK' ? 'End Break' : 'Set On Break'}</span>
                    </button>
                  )}
                </div>

                <div className="p-3 bg-surface-dim rounded-2xl border border-outline">
                  <span className="text-[9px] font-black text-on-surface-dim uppercase tracking-wider block mb-1">
                    Shift Activity Today
                  </span>
                  <div className="flex items-baseline gap-1">
                    <span className="text-lg font-black text-on-surface">{activeSelectedStaff.completedJobsTodayCount}</span>
                    <span className="text-[10px] text-on-surface-dim font-bold">flights completed</span>
                  </div>
                  <span className="text-[9px] text-primary font-mono font-bold block mt-0.5">
                    {activeSelectedStaff.totalVolumeToday.toLocaleString()} LITRES dispensed
                  </span>
                </div>
              </div>

              {/* Airfield Positioning Section */}
              {activeSelectedStaff.current_location ? (
                <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl">
                  <div className="flex items-center justify-between text-emerald-500 text-[10px] font-black uppercase tracking-wider mb-2">
                    <span className="flex items-center gap-1.5">
                      <Navigation className="w-3.5 h-3.5" /> {activeSelectedStaff.hasLivePresence || activeSelectedStaff.id === user.id ? 'Live Airfield Location' : 'Last Known Shift Location'}
                    </span>
                    {activeSelectedStaff.current_location.inside_airport === false ? (
                      <span className="bg-amber-500/20 text-amber-500 px-2 py-0.5 rounded text-[8.5px]">Outside Velana</span>
                    ) : (
                      <span className="bg-emerald-500/20 px-2 py-0.5 rounded text-[8.5px]">Inside Velana</span>
                    )}
                  </div>
                  <p className="text-xs font-black text-on-surface uppercase mb-1">
                    {activeSelectedStaff.current_location.zone || 'Velana Airfield'}
                  </p>
                  <div className="flex items-center justify-between text-[9px] text-on-surface-dim font-mono">
                    <span>
                      {activeSelectedStaff.current_location.lat?.toFixed(4)}, {activeSelectedStaff.current_location.lng?.toFixed(4)}
                    </span>
                    <span>Accuracy: ±{activeSelectedStaff.current_location.accuracy || 5}m{activeSelectedStaff.current_location.trusted === false ? ' (weak)' : ''}</span>
                  </div>
                  <div className="mt-3">
                    <AirfieldMiniMap staff={filteredStaff} selectedId={activeSelectedStaff.id} />
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-surface-dim/40 border border-dashed border-outline rounded-2xl text-center text-[10px] font-bold text-on-surface-dim opacity-60">
                  Airfield location not shared for today's shift yet
                </div>
              )}

              {/* Current Active Assignment */}
              {activeSelectedStaff.activeJob && activeSelectedStaff.liveStatus === 'ON_JOB' ? (
                <div className="p-4 bg-blue-500/10 border border-blue-500/30 rounded-2xl">
                  <div className="flex items-center justify-between text-blue-500 text-[10px] font-black uppercase tracking-wider mb-2">
                    <span className="flex items-center gap-1.5"><Radio className="w-3.5 h-3.5 animate-pulse" /> Active Refueling Job</span>
                    <span>Status: {activeSelectedStaff.activeJob.status}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[9px] text-on-surface-dim block uppercase">Flight</span>
                      <span className="font-black text-on-surface">{activeSelectedStaff.activeJob.flightNumber}</span>
                    </div>
                    <div>
                      <span className="text-[9px] text-on-surface-dim block uppercase">Stand / Bay</span>
                      <span className="font-black text-on-surface">{activeSelectedStaff.activeJob.stand || 'Stand ?'}</span>
                    </div>
                    <div>
                      <span className="text-[9px] text-on-surface-dim block uppercase">Aircraft Reg</span>
                      <span className="font-mono font-bold text-on-surface">{activeSelectedStaff.activeJob.aircraftReg || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-[9px] text-on-surface-dim block uppercase">Vehicle Assigned</span>
                      <span className="font-bold text-blue-500">{activeSelectedStaff.activeVehicle?.name || activeSelectedStaff.activeJob.vehicleId || 'N/A'}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 bg-surface-dim/60 border border-dashed border-outline rounded-2xl text-center text-xs text-on-surface-dim">
                  {activeSelectedStaff.liveStatus === 'OFFLINE'
                    ? 'Currently offline — no active flight refueling assignment'
                    : activeSelectedStaff.liveStatus === 'ON_BREAK'
                      ? 'Currently on break — no active flight refueling assignment'
                      : 'Currently available — no active flight refueling assignment'}
                </div>
              )}

              {/* Activity Timeline */}
              <div>
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-[10px] font-black text-on-surface-dim uppercase tracking-wider flex items-center gap-1.5">
                    <Activity className="w-3.5 h-3.5 text-primary" /> Today's Activity Timeline
                  </h4>
                  <span className="text-[9px] font-mono text-on-surface-dim">
                    {serverTimeService.formatDisplayDate()} (MVT)
                  </span>
                </div>

                {isLoadingLogs ? (
                  <div className="py-8 flex justify-center">
                    <RefreshCw className="w-5 h-5 text-primary animate-spin" />
                  </div>
                ) : activityLogs.length === 0 ? (
                  <div className="p-6 text-center bg-surface-dim/50 rounded-2xl border border-dashed border-outline">
                    <Clock className="w-6 h-6 text-on-surface-dim opacity-30 mx-auto mb-2" />
                    <p className="text-xs font-bold text-on-surface-dim uppercase tracking-wider">
                      No operations recorded for today's shift
                    </p>
                    <p className="text-[10px] text-on-surface-dim opacity-50 mt-1">
                      Staff member has not performed any flight fuelings or logged in yet.
                    </p>
                  </div>
                ) : (
                  <div className="relative border-l border-outline ml-3 pl-5 space-y-4">
                    {activityLogs.map((log, idx) => (
                      <div key={log.id || idx} className="relative">
                        <div className="absolute -left-[27px] w-5 h-5 rounded-full bg-surface border border-outline flex items-center justify-center shadow-xs">
                          {getLogIcon(log.activity_type)}
                        </div>
                        <div className="flex flex-col">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold uppercase tracking-wider text-on-surface">
                              {log.activity_type.replace(/_/g, ' ')}
                            </span>
                            <span className="text-[9px] font-mono text-on-surface-dim">
                              {formatTimelineTimestamp(log.created_at)}
                            </span>
                          </div>
                          <p className="text-[11px] text-on-surface-dim mt-0.5">
                            {log.activity_data?.description || JSON.stringify(log.activity_data || {})}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-outline bg-surface-dim/20 flex justify-end">
              <button
                onClick={() => setSelectedStaff(null)}
                className="py-2.5 px-6 rounded-xl kinetic-gradient text-white text-xs font-black uppercase tracking-wider shadow-premium hover:scale-[1.02] active:scale-95 transition-all cursor-pointer"
              >
                Close Dossier
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
