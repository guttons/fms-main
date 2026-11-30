import { useState, useEffect } from 'react';
import { serverTimeService, MaldivesTimeParts, ServerTimeSyncStatus } from '../services/serverTimeService';

export interface ServerClockSnapshot {
  now: Date;
  epochMs: number;
  mvtDate: string;
  mvtTime: string;
  mvtTimeWithSeconds: string;
  mvtDisplayDate: string;
  mvtParts: MaldivesTimeParts;
  syncStatus: ServerTimeSyncStatus;
}

function buildSnapshot(): ServerClockSnapshot {
  const epochMs = serverTimeService.getServerEpochMs();
  const now = new Date(epochMs);
  const mvtParts = serverTimeService.getMaldivesParts(epochMs);
  return {
    now,
    epochMs,
    mvtDate: serverTimeService.formatMaldivesDate(epochMs),
    mvtTime: serverTimeService.formatMaldivesTime(epochMs, false),
    mvtTimeWithSeconds: serverTimeService.formatMaldivesTime(epochMs, true),
    mvtDisplayDate: serverTimeService.formatDisplayDate(epochMs, true),
    mvtParts,
    syncStatus: serverTimeService.getSyncStatus(),
  };
}

/**
 * Visibility-aware React hook bound to the authoritative MACL FMS Main Server Clock
 * (pinned to Indian/Maldives UTC+5). Pauses ticking while the browser tab is hidden
 * and snaps back immediately on visibility restore or NTP resync.
 */
export function useServerClock(intervalMs: number = 1000): ServerClockSnapshot {
  const [snapshot, setSnapshot] = useState<ServerClockSnapshot>(() => buildSnapshot());

  useEffect(() => {
    const refresh = () => setSnapshot(buildSnapshot());

    const unsub = serverTimeService.subscribe(refresh);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refresh();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refresh();
    }, Math.max(500, intervalMs));

    return () => {
      clearInterval(timer);
      unsub();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [intervalMs]);

  return snapshot;
}
