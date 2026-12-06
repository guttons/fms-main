/**
 * Dynamically updates the PWA manifest and browser meta-theme to match
 * the current app theme (light/dark). Also switches the home-screen icon
 * between icon-light.svg and icon-dark.svg.
 */
export const updatePWAManifestAndTheme = async (theme: 'light' | 'dark' | 'black') => {
  const isDark          = theme !== 'light';
  const themeColor      = theme === 'light' ? '#f4f6f9' : (theme === 'black' ? '#050505' : '#070d18');
  const backgroundColor = theme === 'light' ? '#f4f6f9' : (theme === 'black' ? '#050505' : '#070d18');
  const iconSrc         = isDark ? '/icon-dark.svg' : '/icon-light.svg';

  // ── 1. meta[name="theme-color"] ─────────────────────────────────────────
  let metaThemeColor = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
  if (!metaThemeColor) {
    metaThemeColor = document.createElement('meta');
    metaThemeColor.setAttribute('name', 'theme-color');
    document.head.appendChild(metaThemeColor);
  }
  metaThemeColor.setAttribute('content', themeColor);

  // ── 2. iOS status bar style ─────────────────────────────────────────────
  let metaAppleStatus = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]') as HTMLMetaElement | null;
  if (!metaAppleStatus) {
    metaAppleStatus = document.createElement('meta');
    metaAppleStatus.setAttribute('name', 'apple-mobile-web-app-status-bar-style');
    document.head.appendChild(metaAppleStatus);
  }
  metaAppleStatus.setAttribute('content', isDark ? 'black-translucent' : 'default');

  // ── 3. apple-touch-icon (for iOS home screen) ───────────────────────────
  let appleTouchIcon = document.querySelector('link[rel="apple-touch-icon"]') as HTMLLinkElement | null;
  if (!appleTouchIcon) {
    appleTouchIcon = document.createElement('link');
    appleTouchIcon.setAttribute('rel', 'apple-touch-icon');
    document.head.appendChild(appleTouchIcon);
  }
  appleTouchIcon.setAttribute('href', '/apple-touch-icon.png');

  // ── 4. Ensure stable static manifest link (WebAPK required) ───────────────
  const manifestLink = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
  if (manifestLink) {
    if (manifestLink.href.startsWith('blob:')) {
      URL.revokeObjectURL(manifestLink.href);
      manifestLink.setAttribute('href', '/manifest.json');
    }
  } else {
    const newManifestLink = document.createElement('link');
    newManifestLink.setAttribute('rel', 'manifest');
    newManifestLink.setAttribute('href', '/manifest.json');
    document.head.appendChild(newManifestLink);
  }
};

/**
 * Request permission for sending native push notifications.
 */
export const requestNotificationPermission = async (): Promise<NotificationPermission> => {
  if (!('Notification' in window)) {
    console.warn('[PWA] Browser does not support desktop notifications');
    return 'default';
  }
  try {
    const permission = await Notification.requestPermission();
    return permission;
  } catch (err) {
    console.error('[PWA] Error requesting notification permission:', err);
    return 'default';
  }
};

export interface NativeNotificationOptions {
  tag?: string;
  url?: string;
  alertId?: string;
  alertType?: string;
  targetView?: string;
  requiresFullscreen?: boolean;
  flightNumber?: string;
  vehicleId?: string;
  requireInteraction?: boolean;
}

/**
 * Triggers a native device notification using Service Worker (or fallback constructor).
 * Uses PNG icons (/icon-192.png) for full Android/iOS OS compatibility and attaches
 * deep-link routing metadata so tapping opens the exact alert or module.
 */
const resolveAlertIcon = (alertType?: string): string => {
  switch (String(alertType || '').toUpperCase()) {
    case 'CREW_ASSIGNED':
    case 'QC_ASSIGNED':
      return '/notif-icons/assigned.png';
    case 'CREW_UNASSIGNED':
      return '/notif-icons/unassigned.png';
    case 'REQUEST_FUELING':
    case 'QC_REVIEW_REQUIRED':
      return '/notif-icons/fuel.png';
    case 'NO_FUEL':
    case 'QC_DEFECT_ALERT':
    case 'QC_REJECTED':
      return '/notif-icons/no-fuel.png';
    case 'ALERT_CANCELLED':
      return '/notif-icons/cancelled.png';
    case 'ETA_5MIN':
    case 'ETA_15MIN':
      return '/notif-icons/eta.png';
    case 'LANDED':
      return '/notif-icons/landed.png';
    default:
      return '/icon-192.png';
  }
};

export const sendNativeNotification = async (
  title: string,
  body: string,
  options: NativeNotificationOptions = {}
) => {
  if (!('Notification' in window) || Notification.permission !== 'granted') {
    return;
  }

  const stripped = title.replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\u20E3\u2139\u2705\u26A0\u26FD\u2708\u23F0\u25C6\u25C7\u25B2\u2298\u2715\u25F7\u25BE\s]+/gu, '').trim() || title;
  const glyphMap: Record<string, string> = {
    CREW_ASSIGNED: '◆',
    CREW_UNASSIGNED: '◇',
    REQUEST_FUELING: '▲',
    NO_FUEL: '⊘',
    ALERT_CANCELLED: '✕',
    ETA_5MIN: '◷',
    ETA_15MIN: '◷',
    LANDED: '▾',
  };
  const glyph = glyphMap[String(options.alertType || '').toUpperCase()] || '';
  const cleanTitle = glyph ? `${glyph} ${stripped}` : stripped;
  const resolvedIcon = resolveAlertIcon(options.alertType);

  const notifData = {
    url: options.url || '/',
    alertId: options.alertId,
    alertType: options.alertType,
    targetView: options.targetView,
    requiresFullscreen: Boolean(options.requiresFullscreen),
    flightNumber: options.flightNumber,
    vehicleId: options.vehicleId,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(cleanTitle, {
        body,
        icon: resolvedIcon,
        badge: '/notification-badge.png',
        tag: options.tag || (options.alertId ? `fms-alert-${options.alertId}` : 'fms-alert'),
        renotify: true,
        requireInteraction: Boolean(options.requireInteraction ?? options.requiresFullscreen),
        vibrate: options.requiresFullscreen ? [400, 120, 400, 120, 400] : [200, 100, 200],
        data: notifData,
      } as any);
      return;
    }
    const n = new Notification(cleanTitle, {
      body,
      icon: resolvedIcon,
      tag: options.tag || 'fms-alert',
    });
    n.onclick = () => {
      window.focus();
      if (options.url && options.url.startsWith('/')) {
        window.dispatchEvent(new CustomEvent('fms:notification-clicked', { detail: notifData }));
      }
      n.close();
    };
  } catch (error) {
    console.warn('[PWA] Service Worker notification failed, falling back to Constructor:', error);
    try {
      new Notification(cleanTitle, {
        body,
        icon: resolvedIcon,
      });
    } catch (fallbackError) {
      console.error('[PWA] Fallback native notification failed:', fallbackError);
    }
  }
};

/**
 * Utility to convert URL-safe base64 string to Uint8Array for pushManager.subscribe()
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Get active Web Push subscription if it already exists.
 */
export const getPushSubscription = async (): Promise<PushSubscription | null> => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch (err) {
    console.warn('[PWA] Failed to get push subscription:', err);
    return null;
  }
};

export interface SerializedPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

function serializePushSubscription(subscription: PushSubscription): SerializedPushSubscription | null {
  const p256dhKey = subscription.getKey('p256dh');
  const authKey = subscription.getKey('auth');
  if (!p256dhKey || !authKey) return null;
  const p256dh = btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(p256dhKey))));
  const auth = btoa(String.fromCharCode.apply(null, Array.from(new Uint8Array(authKey))));
  return {
    endpoint: subscription.endpoint,
    p256dh,
    auth,
  };
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Ensures this browser/device has a valid Web Push subscription matching `vapidPublicKey`.
 * If permission is not yet granted and `requestIfPrompt` is true, requests OS permission.
 * Automatically re-subscribes if the VAPID key was rotated.
 */
export const ensurePushSubscription = async (
  vapidPublicKey: string,
  requestIfPrompt: boolean = false
): Promise<SerializedPushSubscription | null> => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return null;
  }
  if (!vapidPublicKey) {
    console.warn('[PWA] Missing VAPID public key (set VITE_VAPID_PUBLIC_KEY).');
    return null;
  }

  let permission: NotificationPermission = 'Notification' in window ? Notification.permission : 'denied';
  if (permission === 'default' && requestIfPrompt) {
    permission = await requestNotificationPermission();
  }
  if (permission !== 'granted') {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const expectedKey = urlBase64ToUint8Array(vapidPublicKey);
    let subscription = await registration.pushManager.getSubscription();

    // If an existing subscription uses a stale/rotated VAPID key, replace it cleanly
    if (subscription?.options?.applicationServerKey) {
      const existingKey = new Uint8Array(subscription.options.applicationServerKey);
      if (!uint8ArraysEqual(existingKey, expectedKey)) {
        console.log('[PWA] VAPID key changed; rotating device push subscription...');
        await subscription.unsubscribe().catch(() => {});
        subscription = null;
      }
    }

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey as BufferSource,
      });
    }

    const serialized = serializePushSubscription(subscription);
    if (!serialized) {
      console.error('[PWA] Push subscription missing encryption keys');
      return null;
    }
    return serialized;
  } catch (error) {
    console.error('[PWA] Failed to ensure Web Push subscription:', error);
    return null;
  }
};

/**
 * Subscribes this browser/device to Web Push using the VAPID public key (prompts user if needed).
 */
export const subscribeToWebPush = async (vapidPublicKey: string): Promise<SerializedPushSubscription | null> => {
  return ensurePushSubscription(vapidPublicKey, true);
};

/**
 * Unsubscribes this device from Web Push.
 */
export const unsubscribeFromWebPush = async (): Promise<boolean> => {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      return await subscription.unsubscribe();
    }
    return true;
  } catch (err) {
    console.error('[PWA] Failed to unsubscribe:', err);
    return false;
  }
};

