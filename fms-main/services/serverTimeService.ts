/**
 * MACL Fuel Management System - Authoritative Server Time Service
 * 
 * Provides centralized, tamper-resistant time synchronization across all operational
 * modules (IntoPlane fueling logs, alert dispatches, shift briefing, delay records,
 * forecasting, finance invoices, and audit trails).
 * 
 * Uses Network Time Protocol (NTP) round-trip time (RTT) compensation, passive drift
 * alignment from API `X-Server-Time-Ms` response headers, and high-resolution monotonic
 * clock (`performance.now()`) to prevent local client clock manipulation, timezone
 * shifts, or device clock skew from corrupting operational records.
 */

import { supabase } from '../supabase';

const DEFAULT_PROD_API_URL = 'https://fms-bigquery-api-808402455416.us-central1.run.app';
const SYNC_INTERVAL_MS = 5 * 60 * 1000; // Resync every 5 minutes
const FETCH_TIMEOUT_MS = 5000;
const MALDIVES_OFFSET_MS = 5 * 3600 * 1000; // Indian/Maldives is permanently UTC+5 (no DST)
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_UPPER = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function resolveServerTimeApiBase(): string {
  const envUrl = import.meta.env.VITE_BIGQUERY_API_URL;
  const isLocalhost = typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  if (isLocalhost && envUrl && envUrl.includes('localhost')) {
    return envUrl.replace(/\/$/, '');
  }
  if (envUrl && !envUrl.includes('localhost')) {
    return envUrl.replace(/\/$/, '');
  }
  return DEFAULT_PROD_API_URL;
}

export interface MaldivesTimeParts {
  year: number;
  month: number; // 1-12
  day: number;   // 1-31
  hour: number;  // 0-23
  minute: number;// 0-59
  second: number;// 0-59
  dayOfWeek: number; // 0 (Sun) - 6 (Sat)
}

export type ServerTimeSource = 'api' | 'header' | 'rpc' | 'http-date' | 'cached' | 'unsynced';

export interface ServerTimeSyncStatus {
  synchronized: boolean;
  offsetMs: number;
  lastSyncedAtMs: number;
  rttMs: number;
  source: ServerTimeSource;
}

class ServerTimeService {
  private serverOffsetMs: number = 0;
  private monotonicBaseClientMs: number = 0;
  private wallBaseClientMs: number = 0;
  private monotonicBaseServerMs: number = 0;
  private lastSyncedAtMs: number = 0;
  private lastRttMs: number = 0;
  private syncSource: ServerTimeSource = 'unsynced';
  private isInitialized: boolean = false;
  private isSyncing: boolean = false;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private listeners: Set<(date: Date) => void> = new Set();

  constructor() {
    // Load last known offset from local storage if available
    try {
      const savedOffset = localStorage.getItem('fms_server_time_offset_ms');
      if (savedOffset !== null) {
        const parsed = parseInt(savedOffset, 10);
        if (Number.isFinite(parsed)) {
          this.serverOffsetMs = parsed;
          this.syncSource = 'cached';
        }
      }
    } catch {
      this.serverOffsetMs = 0;
    }
  }

  /**
   * Initializes time synchronization and sets up auto-resync.
   */
  public async init(): Promise<void> {
    if (this.isInitialized) return;
    this.isInitialized = true;

    await this.syncTime();

    // Resync when browser regains network connectivity
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('[ServerTime] Network reconnected; resynchronizing clock...');
        void this.syncTime();
      });
    }

    // Resync immediately when mobile/tablet PWA wakes from sleep or background
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void this.syncTime();
        }
      });
    }

    // Periodic synchronization
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void this.syncTime();
      }
    }, SYNC_INTERVAL_MS);
  }

  /**
   * Passive drift synchronization from API `X-Server-Time-Ms` response headers.
   * Keeps the clock aligned during normal API traffic with zero extra network calls.
   */
  public syncFromResponseHeader(serverEpochMs: number, estimatedRttMs = 0): void {
    if (!Number.isFinite(serverEpochMs) || serverEpochMs < 1_600_000_000_000) return;

    const clientNow = Date.now();
    const monotonicNow = typeof performance !== 'undefined' ? performance.now() : 0;
    const adjustedServer = serverEpochMs + Math.floor(Math.max(0, Math.min(estimatedRttMs, 4000)) / 2);
    const newOffset = adjustedServer - clientNow;

    // Update immediately if unsynced or if drift exceeds 1.5 seconds
    const isInitial = this.monotonicBaseServerMs === 0;
    const drift = Math.abs(newOffset - this.serverOffsetMs);
    if (isInitial || drift > 1500) {
      this.serverOffsetMs = newOffset;
      this.monotonicBaseClientMs = monotonicNow;
      this.wallBaseClientMs = clientNow;
      this.monotonicBaseServerMs = adjustedServer;
      this.lastSyncedAtMs = adjustedServer;
      if (estimatedRttMs > 0) this.lastRttMs = estimatedRttMs;
      if (this.syncSource === 'unsynced' || this.syncSource === 'cached') {
        this.syncSource = 'header';
      }
      try {
        localStorage.setItem('fms_server_time_offset_ms', this.serverOffsetMs.toString());
      } catch {}
      this.notifyListeners();
    } else {
      this.lastSyncedAtMs = adjustedServer;
    }
  }

  /**
   * Performs high-precision clock synchronization with the main server.
   */
  public async syncWithServer(): Promise<boolean> {
    return this.syncTime();
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  public async syncTime(): Promise<boolean> {
    if (this.isSyncing) return false;
    this.isSyncing = true;

    const clientStart = Date.now();

    try {
      let serverEpoch: number | null = null;
      let resolvedSource: ServerTimeSource = this.syncSource;

      // 1. Primary: Query Express Cloud Run / Main Server API `/server-time`
      const primaryBase = resolveServerTimeApiBase();
      const candidates = [`${primaryBase}/server-time`];
      if (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
        candidates.push('/api/bq/server-time');
      }

      for (const endpoint of candidates) {
        if (serverEpoch) break;
        try {
          const response = await this.fetchWithTimeout(endpoint, {
            method: 'GET',
            cache: 'no-store',
          });
          if (response.ok) {
            const headerTime = Number(response.headers.get('X-Server-Time-Ms'));
            const data = await response.json().catch(() => null);
            if (data && typeof data.epochMs === 'number') {
              serverEpoch = data.epochMs;
              resolvedSource = 'api';
            } else if (data && data.serverTime) {
              serverEpoch = new Date(data.serverTime).getTime();
              resolvedSource = 'api';
            } else if (Number.isFinite(headerTime) && headerTime > 1_600_000_000_000) {
              serverEpoch = headerTime;
              resolvedSource = 'header';
            }
          }
        } catch {
          // Try next endpoint / fallback
        }
      }

      // 2. Secondary Fallback: Supabase RPC `get_server_time`
      if (!serverEpoch) {
        try {
          const { data, error } = await supabase.rpc('get_server_time');
          if (!error && data && data.epochMs) {
            serverEpoch = Number(data.epochMs);
            resolvedSource = 'rpc';
          }
        } catch {
          // Fall through to HTTP Date header fallback
        }
      }

      // 3. Tertiary Fallback: HTTP Date Header from Supabase REST endpoint
      if (!serverEpoch) {
        try {
          const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
          const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://pzyrstehoesmhwkhtoxd.supabase.co';
          if (anonKey && supabaseUrl) {
            const headStart = Date.now();
            const res = await this.fetchWithTimeout(`${supabaseUrl}/rest/v1/equipment?select=id&limit=1`, {
              method: 'HEAD',
              cache: 'no-store',
              headers: {
                'apikey': anonKey,
                'Authorization': `Bearer ${anonKey}`,
              }
            });
            const serverDateHeader = res.headers.get('date');
            if (serverDateHeader) {
              serverEpoch = new Date(serverDateHeader).getTime() + 500 + Math.floor((Date.now() - headStart) / 2);
              resolvedSource = 'http-date';
            }
          }
        } catch {}
      }

      if (serverEpoch && !isNaN(serverEpoch)) {
        const clientEnd = Date.now();
        const monotonicEnd = typeof performance !== 'undefined' ? performance.now() : 0;
        const rtt = Math.max(0, clientEnd - clientStart);

        // NTP formula: Server time estimated at clientEnd is serverEpoch + RTT / 2
        const estimatedServerNow = serverEpoch + Math.floor(rtt / 2);
        this.serverOffsetMs = estimatedServerNow - clientEnd;
        this.monotonicBaseClientMs = monotonicEnd;
        this.wallBaseClientMs = clientEnd;
        this.monotonicBaseServerMs = estimatedServerNow;
        this.lastSyncedAtMs = estimatedServerNow;
        this.lastRttMs = rtt;
        this.syncSource = resolvedSource;

        try {
          localStorage.setItem('fms_server_time_offset_ms', this.serverOffsetMs.toString());
        } catch {}

        console.log(
          `[ServerTime] Synchronized (${resolvedSource}). RTT: ${rtt}ms, Offset: ${this.serverOffsetMs}ms, ` +
          `Server UTC: ${new Date(estimatedServerNow).toISOString()} (MVT Date: ${this.getServerDate()})`
        );

        this.notifyListeners();
        this.isSyncing = false;
        return true;
      }

      console.warn('[ServerTime] All server time sources unreachable. Using cached offset.');
    } catch (err) {
      console.warn('[ServerTime] Sync failed, maintaining previous offset:', err);
    } finally {
      this.isSyncing = false;
    }

    return false;
  }

  /**
   * Returns authoritative server epoch time in milliseconds.
   * Leverages monotonic performance.now() to prevent client clock tampering,
   * while detecting mobile/tablet sleep drift where performance.now() pauses.
   */
  public getServerEpochMs(): number {
    if (this.monotonicBaseClientMs > 0 && this.monotonicBaseServerMs > 0 && typeof performance !== 'undefined') {
      const monotonicElapsed = performance.now() - this.monotonicBaseClientMs;
      const wallElapsed = Date.now() - this.wallBaseClientMs;
      // If tablet slept and performance.now() paused relative to wall clock (>5s divergence),
      // use wall clock + serverOffsetMs and trigger an immediate background resync.
      if (Math.abs(wallElapsed - monotonicElapsed) > 5000) {
        if (!this.isSyncing) {
          void this.syncTime();
        }
        return Date.now() + this.serverOffsetMs;
      }
      return Math.round(this.monotonicBaseServerMs + monotonicElapsed);
    }
    return Date.now() + this.serverOffsetMs;
  }

  /**
   * Returns authoritative server Date instance.
   */
  public getServerTime(): Date {
    return new Date(this.getServerEpochMs());
  }

  /**
   * Returns authoritative server ISO timestamp (UTC), e.g., "2026-09-20T06:55:00.123Z".
   */
  public getServerIso(): string {
    return this.getServerTime().toISOString();
  }

  /**
   * Returns authoritative server date string (YYYY-MM-DD) in Maldives Standard Time (UTC+5).
   */
  public getServerDate(timeZone: string = 'Indian/Maldives'): string {
    if (timeZone === 'Indian/Maldives') {
      const mvtDate = new Date(this.getServerEpochMs() + MALDIVES_OFFSET_MS);
      return mvtDate.toISOString().split('T')[0];
    }
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(this.getServerTime());
    } catch {
      const mvtDate = new Date(this.getServerEpochMs() + MALDIVES_OFFSET_MS);
      return mvtDate.toISOString().split('T')[0];
    }
  }

  /**
   * Returns YYYY-MM-DD in Maldives Standard Time (UTC+5) offset by `daysOffset` days from server time.
   */
  public getRelativeDate(daysOffset: number): string {
    const mvtDate = new Date(this.getServerEpochMs() + MALDIVES_OFFSET_MS + daysOffset * 86400000);
    return mvtDate.toISOString().split('T')[0];
  }

  /**
   * Returns broken-down calendar and clock parts in Maldives Standard Time (UTC+5),
   * completely independent of the client browser's configured OS timezone.
   */
  public getMaldivesParts(epochMs?: number): MaldivesTimeParts {
    const targetEpoch = epochMs !== undefined ? epochMs : this.getServerEpochMs();
    const mvt = new Date(targetEpoch + MALDIVES_OFFSET_MS);
    return {
      year: mvt.getUTCFullYear(),
      month: mvt.getUTCMonth() + 1,
      day: mvt.getUTCDate(),
      hour: mvt.getUTCHours(),
      minute: mvt.getUTCMinutes(),
      second: mvt.getUTCSeconds(),
      dayOfWeek: mvt.getUTCDay(),
    };
  }

  private resolveEpoch(input?: string | number | Date): number | null {
    if (input === undefined || input === null) return this.getServerEpochMs();
    if (typeof input === 'number') return Number.isFinite(input) ? input : null;
    if (input instanceof Date) return isNaN(input.getTime()) ? null : input.getTime();
    const parsed = new Date(input);
    return isNaN(parsed.getTime()) ? null : parsed.getTime();
  }

  /**
   * Formats any timestamp (or current server time) to YYYY-MM-DD in Maldives Standard Time (UTC+5).
   */
  public formatMaldivesDate(input?: string | number | Date): string {
    const epoch = this.resolveEpoch(input);
    if (epoch === null) return '';
    const p = this.getMaldivesParts(epoch);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }

  /**
   * Formats any timestamp (or current server time) to HH:mm or HH:mm:ss in Maldives Standard Time (UTC+5).
   */
  public formatMaldivesTime(input?: string | number | Date, includeSeconds: boolean = false): string {
    if (typeof input === 'string') {
      const trimmed = input.trim();
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
        const parts = trimmed.split(':');
        const hh = parts[0].padStart(2, '0');
        const mm = parts[1].padStart(2, '0');
        return includeSeconds ? `${hh}:${mm}:${(parts[2] || '00').padStart(2, '0')}` : `${hh}:${mm}`;
      }
    }
    const epoch = this.resolveEpoch(input);
    if (epoch === null) return '';
    const p = this.getMaldivesParts(epoch);
    const base = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
    return includeSeconds ? `${base}:${String(p.second).padStart(2, '0')}` : base;
  }

  /**
   * Formats any timestamp (or current server time) to "DD-MMM-YYYY • HH:mm" in Maldives Standard Time (UTC+5).
   */
  public formatMaldivesDateTime(input?: string | number | Date): string {
    const epoch = this.resolveEpoch(input);
    if (epoch === null) return typeof input === 'string' ? input : '';
    const p = this.getMaldivesParts(epoch);
    const day = String(p.day).padStart(2, '0');
    const mon = MONTHS_UPPER[p.month - 1];
    const hh = String(p.hour).padStart(2, '0');
    const mm = String(p.minute).padStart(2, '0');
    return `${day}-${mon}-${p.year} • ${hh}:${mm}`;
  }

  /**
   * Formats server date as human-readable "Thu, 29 Nov 2026" in Maldives Standard Time (UTC+5).
   */
  public formatDisplayDate(input?: string | number | Date, includeWeekday: boolean = true): string {
    const epoch = this.resolveEpoch(input);
    if (epoch === null) return '';
    const p = this.getMaldivesParts(epoch);
    const day = String(p.day).padStart(2, '0');
    const mon = MONTHS_SHORT[p.month - 1];
    return includeWeekday
      ? `${WEEKDAYS_SHORT[p.dayOfWeek]}, ${day} ${mon} ${p.year}`
      : `${day} ${mon} ${p.year}`;
  }

  /**
   * Converts a Maldives operational date (YYYY-MM-DD) and local time (HH:mm or HH:mm:ss)
   * into an authoritative UTC ISO string, immune to client device timezone settings.
   */
  public toMaldivesIso(dateStr: string, timeStr: string): string {
    const cleanDate = (dateStr || this.getServerDate()).trim().split('T')[0];
    const cleanTime = (timeStr || this.getServerTimeString()).trim();
    const normalizedTime = /^\d{2}:\d{2}$/.test(cleanTime) ? `${cleanTime}:00` : cleanTime;
    const parsed = new Date(`${cleanDate}T${normalizedTime}+05:00`);
    if (isNaN(parsed.getTime())) {
      return this.getServerIso();
    }
    return parsed.toISOString();
  }

  /**
   * Formats authoritative server time to HH:mm (24-hour format) in Maldives (UTC+5) or specified timezone.
   */
  public getServerTimeString(timeZone: string = 'Indian/Maldives', hour12: boolean = false): string {
    if (timeZone === 'Indian/Maldives' && !hour12) {
      const { hour, minute } = this.getMaldivesParts();
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }
    try {
      return this.getServerTime().toLocaleTimeString('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hour12
      });
    } catch {
      const { hour, minute } = this.getMaldivesParts();
      return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    }
  }

  /**
   * Returns whether authoritative time has been synchronized with the main server.
   */
  public isSynchronized(): boolean {
    return this.monotonicBaseServerMs > 0;
  }

  /**
   * Returns the offset in milliseconds between server time and client device clock.
   */
  public getOffsetMs(): number {
    return this.serverOffsetMs;
  }

  /**
   * Returns full server clock synchronization telemetry.
   */
  public getSyncStatus(): ServerTimeSyncStatus {
    return {
      synchronized: this.monotonicBaseServerMs > 0,
      offsetMs: this.serverOffsetMs,
      lastSyncedAtMs: this.lastSyncedAtMs,
      rttMs: this.lastRttMs,
      source: this.syncSource,
    };
  }

  /**
   * Subscribe to clock update notifications.
   */
  public subscribe(callback: (date: Date) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  private notifyListeners(): void {
    const current = this.getServerTime();
    this.listeners.forEach(cb => {
      try { cb(current); } catch {}
    });
  }
}

export const serverTimeService = new ServerTimeService();
