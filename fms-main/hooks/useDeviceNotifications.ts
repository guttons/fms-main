import { useState, useEffect, useCallback, useRef } from 'react';
import { Alert, User } from '../types';
import { supabaseService } from '../services/supabaseService';
import {
  ensurePushSubscription,
  getPushSubscription,
  sendNativeNotification,
  unsubscribeFromWebPush,
} from '../utils/pwa';
import {
  parseNotificationIntent,
  ParsedNotificationIntent,
  resolveAlertRoute,
} from '../utils/notificationRouting';

interface UseDeviceNotificationsOptions {
  user: User | null;
  alerts: Alert[];
  onNotificationIntent: (intent: ParsedNotificationIntent) => void;
  onRefreshAlerts?: () => Promise<void> | void;
}

const SEEN_STORAGE_PREFIX = 'fms_seen_native_alert_ids_';
const MAX_SEEN_IDS = 300;

function loadSeenAlertIds(userId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${SEEN_STORAGE_PREFIX}${userId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function persistSeenAlertIds(userId: string, seen: Set<string>): void {
  try {
    const arr = Array.from(seen).slice(-MAX_SEEN_IDS);
    localStorage.setItem(`${SEEN_STORAGE_PREFIX}${userId}`, JSON.stringify(arr));
  } catch {}
}

/**
 * End-to-end device push notification lifecycle hook for MACL FMS:
 * - Permission & PushManager registration via VAPID public key
 * - Automatic subscription re-sync on sign-in, tab refocus (visibilitychange), and SW updates (controllerchange)
 * - Clean unsubscribe & DB deletion on sign-out
 * - Seen-ID persistence per user in localStorage for foreground fallback notifications without reload duplicates
 * - Closed-app URL query intent & open-app Service Worker `NOTIFICATION_CLICKED` deep-link + full-screen handoff
 */
export function useDeviceNotifications({
  user,
  alerts,
  onNotificationIntent,
  onRefreshAlerts,
}: UseDeviceNotificationsOptions) {
  const [isPushSupported] = useState<boolean>(
    () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  );
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  );
  const [isPushSubscribed, setIsPushSubscribed] = useState<boolean>(false);
  const [isPushLoading, setIsPushLoading] = useState<boolean>(false);
  const [showPushBanner, setShowPushBanner] = useState<boolean>(false);

  const intentCallbackRef = useRef(onNotificationIntent);
  intentCallbackRef.current = onNotificationIntent;

  const refreshAlertsRef = useRef(onRefreshAlerts);
  refreshAlertsRef.current = onRefreshAlerts;

  const seenIdsRef = useRef<Set<string>>(new Set());
  const hasSeededInitialSeenRef = useRef<boolean>(false);

  // Sync current device subscription to PostgreSQL (only if permission is already granted)
  const syncPushSubscription = useCallback(async (requestPermission = false): Promise<boolean> => {
    if (!user || !isPushSupported) return false;

    try {
      const vapidKey = await supabaseService.getVapidPublicKey();
      const sub = await ensurePushSubscription(vapidKey, requestPermission);

      if (typeof Notification !== 'undefined') {
        setPermission(Notification.permission);
      }

      if (sub) {
        const saved = await supabaseService.savePushSubscription(
          user.id,
          user.name,
          user.role,
          sub,
          navigator.userAgent
        );
        setIsPushSubscribed(true);
        setShowPushBanner(false);
        return saved;
      }

      setIsPushSubscribed(false);
      return false;
    } catch (err) {
      console.warn('[useDeviceNotifications] syncPushSubscription warning:', err);
      return false;
    }
  }, [user, isPushSupported]);

  // Explicit Enable action (from Banner or Settings drawer)
  const enablePushNotifications = useCallback(async (): Promise<{ success: boolean; message: string }> => {
    if (!user) return { success: false, message: 'Sign in required.' };
    if (!isPushSupported) {
      return {
        success: false,
        message: 'Push notifications require installing FMS to your Home Screen (iOS 16.4+) or using a supported browser.',
      };
    }

    setIsPushLoading(true);
    try {
      const ok = await syncPushSubscription(true);
      if (ok) {
        await sendNativeNotification(
          'MACL FMS Alerts Active',
          'You will receive lock-screen operational & flight alerts even when the app is closed.',
          { url: '/?view=dashboard', tag: 'fms-push-enabled' }
        );
        return { success: true, message: 'Native push notifications enabled on this device!' };
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'denied') {
        return {
          success: false,
          message: 'Notifications are blocked in browser/OS settings. Enable them in Site Settings to receive alerts.',
        };
      }
      return { success: false, message: 'Could not enable push notifications on this device.' };
    } finally {
      setIsPushLoading(false);
    }
  }, [user, isPushSupported, syncPushSubscription]);

  // Explicit Disable action (from Settings drawer)
  const disablePushNotifications = useCallback(async (): Promise<{ success: boolean; message: string }> => {
    setIsPushLoading(true);
    try {
      const sub = await getPushSubscription();
      if (sub?.endpoint) {
        await supabaseService.deletePushSubscription(sub.endpoint);
      }
      await unsubscribeFromWebPush();
      setIsPushSubscribed(false);
      return { success: true, message: 'Native push notifications disabled for this device.' };
    } catch (err) {
      console.error('[useDeviceNotifications] disablePushNotifications error:', err);
      return { success: false, message: 'Failed to disable push notifications.' };
    } finally {
      setIsPushLoading(false);
    }
  }, []);

  // Delete device subscription on logout so the next shift operator on a shared tablet does not receive prior user's alerts
  const removePushSubscriptionOnLogout = useCallback(async (): Promise<void> => {
    try {
      const sub = await getPushSubscription();
      if (sub?.endpoint) {
        await supabaseService.deletePushSubscription(sub.endpoint);
      }
      await unsubscribeFromWebPush();
      setIsPushSubscribed(false);
    } catch (err) {
      console.warn('[useDeviceNotifications] Logout push cleanup warning:', err);
    }
  }, []);

  const dismissPushBanner = useCallback(() => {
    setShowPushBanner(false);
    try {
      sessionStorage.setItem('fms_push_banner_dismissed', 'true');
    } catch {}
  }, []);

  // 1. Auto-sync subscription on sign-in, tab refocus (visibilitychange), and SW updates (controllerchange)
  useEffect(() => {
    if (!user || !isPushSupported) {
      setIsPushSubscribed(false);
      return;
    }

    let mounted = true;

    const initCheck = async () => {
      const currentPerm = typeof Notification !== 'undefined' ? Notification.permission : 'default';
      if (mounted) setPermission(currentPerm);

      if (currentPerm === 'granted') {
        await syncPushSubscription(false);
      } else {
        const sub = await getPushSubscription();
        if (mounted) {
          setIsPushSubscribed(!!sub);
          const dismissed = sessionStorage.getItem('fms_push_banner_dismissed');
          if (!sub && !dismissed && currentPerm !== 'denied') {
            setTimeout(() => {
              if (mounted) setShowPushBanner(true);
            }, 1800);
          }
        }
      }
    };

    void initCheck();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          void syncPushSubscription(false);
        }
        // Pull fresh alerts immediately when waking up from background
        if (refreshAlertsRef.current) {
          void refreshAlertsRef.current();
        }
      }
    };

    const handleControllerChange = () => {
      console.log('[useDeviceNotifications] Service Worker updated; re-syncing push subscription...');
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        void syncPushSubscription(false);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    navigator.serviceWorker?.addEventListener('controllerchange', handleControllerChange);

    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      navigator.serviceWorker?.removeEventListener('controllerchange', handleControllerChange);
    };
  }, [user?.id, isPushSupported, syncPushSubscription]);

  // 2. Listen for Service Worker `NOTIFICATION_CLICKED` messages AND cold-start URL query deep-links
  useEffect(() => {
    if (!user) return;

    // Cold launch from closed PWA (`clients.openWindow('/?view=...&alertId=...&fullscreen=1')`)
    const initialIntent = parseNotificationIntent(window.location.search);
    if (initialIntent) {
      intentCallbackRef.current(initialIntent);
      try {
        const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
        window.history.replaceState(window.history.state, '', cleanUrl || '/');
      } catch {}
    }

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'NOTIFICATION_CLICKED' && event.data?.data) {
        const intent = parseNotificationIntent(event.data.data);
        if (intent) {
          intentCallbackRef.current(intent);
        }
      }
    };

    const handleFallbackClick = (event: Event) => {
      const customEvent = event as CustomEvent<Record<string, any>>;
      const intent = parseNotificationIntent(customEvent?.detail);
      if (intent) {
        intentCallbackRef.current(intent);
      }
    };

    navigator.serviceWorker?.addEventListener('message', handleSwMessage);
    window.addEventListener('fms:notification-clicked', handleFallbackClick);

    return () => {
      navigator.serviceWorker?.removeEventListener('message', handleSwMessage);
      window.removeEventListener('fms:notification-clicked', handleFallbackClick);
    };
  }, [user?.id]);

  // 3. Foreground fallback sync: persist seen IDs per user so reloads never re-fire native notifications
  useEffect(() => {
    if (!user) {
      hasSeededInitialSeenRef.current = false;
      seenIdsRef.current = new Set();
      return;
    }

    if (!hasSeededInitialSeenRef.current) {
      const persisted = loadSeenAlertIds(user.id);
      (alerts || []).forEach((a) => {
        if (a?.id) persisted.add(a.id);
      });
      seenIdsRef.current = persisted;
      persistSeenAlertIds(user.id, persisted);
      hasSeededInitialSeenRef.current = true;
      return;
    }

    let mutated = false;
    (alerts || []).forEach((alert) => {
      if (!alert?.id || seenIdsRef.current.has(alert.id)) return;
      seenIdsRef.current.add(alert.id);
      mutated = true;

      if (alert.acknowledged) return;
      if (alert.senderId && alert.senderId === user.id) return;

      // Fire native OS notification fallback when tab is hidden or user opted in
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        const route = resolveAlertRoute(alert);
        void sendNativeNotification(route.title, alert.message, {
          url: route.url,
          alertId: alert.id,
          alertType: alert.alertType,
          targetView: route.targetView,
          requiresFullscreen: route.requiresFullscreen,
          flightNumber: route.flightNumber,
          vehicleId: route.vehicleId,
        });
      }
    });

    if (mutated) {
      persistSeenAlertIds(user.id, seenIdsRef.current);
    }
  }, [alerts, user]);

  return {
    isPushSupported,
    permission,
    isPushSubscribed,
    isPushLoading,
    showPushBanner,
    enablePushNotifications,
    disablePushNotifications,
    removePushSubscriptionOnLogout,
    dismissPushBanner,
    syncPushSubscription,
  };
}
