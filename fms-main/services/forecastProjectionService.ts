import { supabaseService } from './supabaseService';
import { serverTimeService } from './serverTimeService';

export type ProjectionPeriod = 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type NonScheduledChannelKey = 'marineLoading' | 'adhocMovements' | 'seaplane';
export type SingleDayProjectionMode = 'ADD' | 'OVERRIDE';

export interface ChannelProjectionSetting {
  mode: 'AUTO' | 'MANUAL';
  totalLiters: number;
  period: ProjectionPeriod;
}

export interface SingleDayProjectionEntry {
  id: string;
  date: string; // YYYY-MM-DD (MVT)
  channel: NonScheduledChannelKey;
  liters: number;
  mode: SingleDayProjectionMode; // ADD = add on top of recurring baseline; OVERRIDE = replace day's channel total
  notes?: string;
  createdBy?: string;
  createdAt?: string;
}

export interface ForecastManualProjections {
  marineLoading: ChannelProjectionSetting;
  adhocMovements: ChannelProjectionSetting;
  seaplane: ChannelProjectionSetting;
  singleDayProjections: SingleDayProjectionEntry[];
  updatedAt?: string;
  updatedBy?: string;
}

export const MANUAL_PROJ_STORAGE_KEY = 'fms_forecast_manual_projections_v1';
export const MANUAL_PROJECTIONS_EVENT = 'fms:manual-projections-updated';

export const DEFAULT_MANUAL_PROJECTIONS: ForecastManualProjections = {
  marineLoading: { mode: 'AUTO', totalLiters: 0, period: 'MONTHLY' },
  adhocMovements: { mode: 'AUTO', totalLiters: 1500000, period: 'MONTHLY' },
  seaplane: { mode: 'AUTO', totalLiters: 3450000, period: 'MONTHLY' },
  singleDayProjections: [],
};

export function periodDivisor(period: ProjectionPeriod): number {
  if (period === 'WEEKLY') return 7;
  if (period === 'MONTHLY') return 30;
  return 1;
}

export function getChannelRecurringDailyLiters(
  setting: ChannelProjectionSetting,
  autoDailyFallback: number
): number {
  if (setting.mode === 'MANUAL') {
    return Math.max(0, Math.round((Number(setting.totalLiters) || 0) / periodDivisor(setting.period)));
  }
  return Math.max(0, Math.round(autoDailyFallback || 0));
}

export function normalizeManualProjections(raw?: Partial<ForecastManualProjections> | null): ForecastManualProjections {
  const src = raw || {};
  const validChannels = new Set<NonScheduledChannelKey>(['marineLoading', 'adhocMovements', 'seaplane']);

  const normalizedSingleDays: SingleDayProjectionEntry[] = Array.isArray(src.singleDayProjections)
    ? src.singleDayProjections
        .filter((e): e is SingleDayProjectionEntry => Boolean(e && typeof e === 'object'))
        .map(e => {
          const channel: NonScheduledChannelKey = validChannels.has(e.channel as NonScheduledChannelKey)
            ? (e.channel as NonScheduledChannelKey)
            : 'marineLoading';
          const mode: SingleDayProjectionMode = e.mode === 'OVERRIDE' ? 'OVERRIDE' : 'ADD';
          const date = String(e.date || '').split('T')[0];
          const liters = Math.max(0, Math.round(Number(e.liters) || 0));
          return {
            id: String(e.id || `sdp-${date}-${channel}-${Math.random().toString(36).slice(2, 7)}`),
            date,
            channel,
            liters,
            mode,
            notes: e.notes ? String(e.notes).trim() : '',
            createdBy: e.createdBy,
            createdAt: e.createdAt,
          };
        })
        .filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.liters > 0)
        .sort((a, b) => a.date.localeCompare(b.date) || a.channel.localeCompare(b.channel))
    : [];

  return {
    marineLoading: { ...DEFAULT_MANUAL_PROJECTIONS.marineLoading, ...(src.marineLoading || {}) },
    adhocMovements: { ...DEFAULT_MANUAL_PROJECTIONS.adhocMovements, ...(src.adhocMovements || {}) },
    seaplane: { ...DEFAULT_MANUAL_PROJECTIONS.seaplane, ...(src.seaplane || {}) },
    singleDayProjections: normalizedSingleDays,
    updatedAt: src.updatedAt,
    updatedBy: src.updatedBy,
  };
}

/**
 * Resolves the exact projected volume (in Liters) for a given MVT date and non-scheduled stream.
 * - If one or more OVERRIDE entries exist for (date, channel), their sum replaces the recurring baseline.
 * - Any ADD entries for (date, channel) add on top (so multiple barges or extra charters on the same date sum cleanly).
 * - If no single-day entry exists for that date, falls back to the recurring baseline daily rate.
 */
export function resolveChannelLitersForDate(
  config: ForecastManualProjections,
  dateStr: string,
  channel: NonScheduledChannelKey,
  recurringDailyLiters: number
): { liters: number; hasSingleDayEntry: boolean; entries: SingleDayProjectionEntry[] } {
  const matching = (config.singleDayProjections || []).filter(
    e => e.date === dateStr && e.channel === channel && e.liters > 0
  );

  if (matching.length === 0) {
    return {
      liters: Math.max(0, Math.round(recurringDailyLiters || 0)),
      hasSingleDayEntry: false,
      entries: [],
    };
  }

  const overrides = matching.filter(e => e.mode === 'OVERRIDE');
  const additions = matching.filter(e => e.mode !== 'OVERRIDE');
  const addSum = additions.reduce((s, e) => s + e.liters, 0);

  if (overrides.length > 0) {
    const overrideSum = overrides.reduce((s, e) => s + e.liters, 0);
    return {
      liters: Math.max(0, Math.round(overrideSum + addSum)),
      hasSingleDayEntry: true,
      entries: matching,
    };
  }

  return {
    liters: Math.max(0, Math.round((recurringDailyLiters || 0) + addSum)),
    hasSingleDayEntry: true,
    entries: matching,
  };
}

export function loadCachedManualProjections(): ForecastManualProjections {
  try {
    const saved = localStorage.getItem(MANUAL_PROJ_STORAGE_KEY);
    if (saved) {
      return normalizeManualProjections(JSON.parse(saved));
    }
  } catch {}
  return normalizeManualProjections(DEFAULT_MANUAL_PROJECTIONS);
}

export async function fetchRemoteManualProjections(): Promise<ForecastManualProjections | null> {
  try {
    const remote = await supabaseService.getForecastManualProjections();
    if (remote && (remote.marineLoading || remote.adhocMovements || remote.seaplane || remote.singleDayProjections)) {
      const normalized = normalizeManualProjections(remote);
      try {
        localStorage.setItem(MANUAL_PROJ_STORAGE_KEY, JSON.stringify(normalized));
      } catch {}
      return normalized;
    }
  } catch {}
  return null;
}

export async function saveManualProjectionsAndSync(
  config: ForecastManualProjections,
  updatedBy?: string
): Promise<ForecastManualProjections> {
  const normalized = normalizeManualProjections({
    ...config,
    updatedAt: serverTimeService.getServerIso(),
    updatedBy: updatedBy || config.updatedBy,
  });

  try {
    localStorage.setItem(MANUAL_PROJ_STORAGE_KEY, JSON.stringify(normalized));
  } catch {}

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MANUAL_PROJECTIONS_EVENT, { detail: normalized }));
  }

  await supabaseService.saveForecastManualProjections(normalized);
  return normalized;
}

export function subscribeManualProjections(
  onChange: (next: ForecastManualProjections) => void
): () => void {
  const handleCustom = (ev: Event) => {
    const detail = (ev as CustomEvent).detail;
    if (detail) {
      onChange(normalizeManualProjections(detail));
    }
  };

  const handleStorage = (ev: StorageEvent) => {
    if (ev.key === MANUAL_PROJ_STORAGE_KEY && ev.newValue) {
      try {
        onChange(normalizeManualProjections(JSON.parse(ev.newValue)));
      } catch {}
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(MANUAL_PROJECTIONS_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
  }

  const unsubSupabase = supabaseService.subscribeToAppSettings((key, value) => {
    if (key === 'forecast_manual_projections' && value) {
      const normalized = normalizeManualProjections(value);
      try {
        localStorage.setItem(MANUAL_PROJ_STORAGE_KEY, JSON.stringify(normalized));
      } catch {}
      onChange(normalized);
    }
  });

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(MANUAL_PROJECTIONS_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    }
    unsubSupabase();
  };
}
