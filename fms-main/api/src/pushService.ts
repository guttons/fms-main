import webpush, { PushSubscription as WebPushSubscription } from 'web-push';

export interface PushNotificationPayload {
  title: string;
  body: string;
  alertType?: string;
  flightNumber?: string;
  metadata?: any;
  url?: string;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  tag?: string;
}

export interface StoredSubscription {
  id?: string;
  user_id: string;
  user_name?: string;
  user_role?: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_info?: string;
}

// Strict SSRF allowlist of official Web Push service domains
const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
  '.push.apple.com',
  '.notify.windows.com',
  'notify.windows.com',
  '.wns.windows.com',
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    // Explicitly reject IP literals & localhost
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return false;
    }
    return ALLOWED_PUSH_HOST_SUFFIXES.some(suffix =>
      suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix
    );
  } catch {
    return false;
  }
}

class PushService {
  private initialized = false;

  public initVapid(publicKey: string, privateKey: string, subject: string = 'mailto:admin@macl.aero') {
    try {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      this.initialized = true;
      console.log('[PushService] VAPID details initialized successfully.');
    } catch (error) {
      console.error('[PushService] Failed to initialize VAPID details:', error);
    }
  }

  public isReady(): boolean {
    return this.initialized;
  }

  public async sendNotification(
    subscription: { endpoint: string; p256dh: string; auth: string },
    payload: PushNotificationPayload
  ): Promise<{ success: boolean; statusCode?: number; error?: string; shouldRemove?: boolean }> {
    if (!this.initialized) {
      return { success: false, error: 'Push service not initialized with VAPID keys' };
    }

    if (!isAllowedPushEndpoint(subscription.endpoint)) {
      console.warn('[PushService] Rejected disallowed push endpoint (SSRF protection)');
      return { success: false, error: 'Disallowed push subscription endpoint', shouldRemove: true };
    }

    // Ensure url in payload is strictly a relative same-origin path
    const safeUrl = (typeof payload.url === 'string' && payload.url.startsWith('/') && !payload.url.startsWith('//'))
      ? payload.url
      : '/';

    const pushSubscription: WebPushSubscription = {
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.p256dh,
        auth: subscription.auth
      }
    };

    const notificationPayload = JSON.stringify({ ...payload, url: safeUrl });
    const options: webpush.RequestOptions = {
      TTL: 60 * 60 * 24, // 24 hours
      urgency: payload.urgency || 'high'
    };

    try {
      const response = await webpush.sendNotification(pushSubscription, notificationPayload, options);
      return { success: true, statusCode: response.statusCode };
    } catch (err: any) {
      const statusCode = err.statusCode || err.status;
      const isExpired = statusCode === 410 || statusCode === 404;
      return {
        success: false,
        statusCode,
        error: err.message || 'Send push failed',
        shouldRemove: isExpired
      };
    }
  }

  public async sendBatch(
    subscriptions: StoredSubscription[],
    payload: PushNotificationPayload
  ): Promise<{ sent: number; failed: number; invalidEndpoints: string[] }> {
    let sent = 0;
    let failed = 0;
    const invalidEndpoints: string[] = [];

    const promises = subscriptions.map(async (sub) => {
      const res = await this.sendNotification(sub, payload);
      if (res.success) {
        sent++;
      } else {
        failed++;
        if (res.shouldRemove) {
          invalidEndpoints.push(sub.endpoint);
        }
      }
    });

    await Promise.allSettled(promises);
    return { sent, failed, invalidEndpoints };
  }
}

export const pushService = new PushService();
