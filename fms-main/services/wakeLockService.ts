import { useEffect, useSyncExternalStore } from 'react';

/**
 * Screen Wake Lock manager ("Keep Screen Awake"):
 * Uses the W3C Screen Wake Lock API (Android Chrome & iOS 16.4+ Safari PWAs) so
 * cab-mounted phones/tablets don't auto-lock and pause live GPS streaming.
 *
 * State is shared across System Settings and Staff Tracker via a tiny module store
 * and re-acquired automatically whenever the PWA returns to the foreground.
 */

const PREF_PREFIX = 'fms_keep_awake_';
const listeners = new Set<() => void>();

let sentinel: any = null;
let enabledUserId: string | null = null;
let enabledFlag = false;
let activeFlag = false;
let boundEvents = false;

const emit = () => listeners.forEach(fn => fn());

export const isWakeLockSupported = (): boolean =>
  typeof navigator !== 'undefined' && 'wakeLock' in navigator && typeof (navigator as any).wakeLock?.request === 'function';

const prefKey = (userId: string) => `${PREF_PREFIX}${userId}`;

const acquireLock = async () => {
  if (!enabledFlag || !isWakeLockSupported()) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (sentinel && !sentinel.released) return;
  try {
    const s = await (navigator as any).wakeLock.request('screen');
    sentinel = s;
    activeFlag = true;
    emit();
    s.addEventListener?.('release', () => {
      if (sentinel === s) sentinel = null;
      activeFlag = false;
      emit();
    });
  } catch (err) {
    // Low battery / OS restriction / not in foreground
    activeFlag = false;
    emit();
    console.warn('[WakeLock] Could not acquire screen wake lock:', err);
  }
};

const bindGlobalResume = () => {
  if (boundEvents || typeof document === 'undefined') return;
  boundEvents = true;
  const onResume = () => {
    if (document.visibilityState === 'visible' && enabledFlag) {
      void acquireLock();
    }
  };
  document.addEventListener('visibilitychange', onResume);
  window.addEventListener('pageshow', onResume);
  window.addEventListener('focus', onResume);
};

export const syncWakeLockUser = (userId?: string | null) => {
  bindGlobalResume();
  if (!userId) {
    enabledUserId = null;
    enabledFlag = false;
    void releaseWakeLock(false);
    return;
  }
  if (enabledUserId !== userId) {
    enabledUserId = userId;
    try {
      enabledFlag = localStorage.getItem(prefKey(userId)) === 'on';
    } catch {
      enabledFlag = false;
    }
    emit();
  }
  if (enabledFlag) {
    void acquireLock();
  } else if (sentinel) {
    void releaseWakeLock(false);
  }
};

export const setKeepAwake = async (userId: string, on: boolean) => {
  bindGlobalResume();
  enabledUserId = userId;
  enabledFlag = on;
  try {
    localStorage.setItem(prefKey(userId), on ? 'on' : 'off');
  } catch { /* ignore */ }
  emit();
  if (on) {
    await acquireLock();
  } else {
    await releaseWakeLock(false);
  }
};

export const releaseWakeLock = async (clearFlag = true) => {
  if (clearFlag) enabledFlag = false;
  const current = sentinel;
  sentinel = null;
  activeFlag = false;
  emit();
  if (current && !current.released) {
    try {
      await current.release();
    } catch { /* ignore */ }
  }
};

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

// Snapshot string keeps useSyncExternalStore referentially stable
const getSnapshot = () => `${enabledFlag ? 1 : 0}|${activeFlag ? 1 : 0}`;

export const useKeepAwake = (userId?: string | null) => {
  useEffect(() => {
    syncWakeLockUser(userId);
  }, [userId]);

  const snap = useSyncExternalStore(subscribe, getSnapshot, () => '0|0');
  const [en, act] = snap.split('|');
  const supported = isWakeLockSupported();
  const isEnabled = en === '1';
  const isActive = act === '1';

  const toggle = () => {
    if (!userId || !supported) return;
    void setKeepAwake(userId, !isEnabled);
  };

  return { supported, isEnabled, isActive, toggle };
};
