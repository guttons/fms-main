const CACHE_NAME = 'fms-v51';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/fonts/Faruma.otf',
  '/notification-badge.png',
  '/notif-icons/assigned.png',
  '/notif-icons/unassigned.png',
  '/notif-icons/fuel.png',
  '/notif-icons/no-fuel.png',
  '/notif-icons/cancelled.png',
  '/notif-icons/eta.png',
  '/notif-icons/landed.png',
  '/apple-touch-icon.png',
  '/icon-light.svg',
  '/icon-dark.svg',
  '/macl-tail-fallback.png',
];

function stripLeadingEmojis(text) {
  return String(text || '')
    .replace(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D\u20E3\u2139\u2705\u26A0\u26FD\u2708\u23F0\u25C6\u25C7\u25B2\u2298\u2715\u25F7\u25BE\s]+/gu, '')
    .trim();
}

function getTitleGlyph(alertType) {
  switch (String(alertType || '').toUpperCase()) {
    case 'CREW_ASSIGNED':
      return '◆';
    case 'CREW_UNASSIGNED':
      return '◇';
    case 'REQUEST_FUELING':
      return '▲';
    case 'NO_FUEL':
      return '⊘';
    case 'ALERT_CANCELLED':
      return '✕';
    case 'ETA_5MIN':
    case 'ETA_15MIN':
      return '◷';
    case 'LANDED':
      return '▾';
    case 'QC_ASSIGNED':
      return '◆';
    case 'QC_REVIEW_REQUIRED':
      return '◈';
    case 'QC_DEFECT_ALERT':
    case 'QC_REJECTED':
      return '▲';
    case 'QC_APPROVED':
      return '✓';
    default:
      return '';
  }
}

function resolveNotificationIcon(alertType) {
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
}

// ─── Install ─────────────────────────────────────────────────────────────────
// Cache each asset individually so one failure doesn't abort the whole install
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      const results = await Promise.allSettled(
        STATIC_ASSETS.map((url) =>
          cache.add(url).catch((err) => {
            console.warn(`[SW] Could not pre-cache ${url}:`, err);
          })
        )
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length > 0) {
        console.warn(`[SW] ${failed.length} asset(s) failed to pre-cache.`);
      }
    }).then(() => self.skipWaiting())
  );
});

// ─── Activate ────────────────────────────────────────────────────────────────
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// ─── Push Event Listener (Web Push for Android, Desktop & iOS 16.4+ PWA) ─────
self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch (err) {
      payload = { title: 'FMS Operational Alert', body: event.data.text() };
    }
  }

  const rawTitle = payload.title || 'MACL FMS Alert';
  const alertType = payload.alertType || payload.data?.alertType || 'GENERAL';
  const cleanTitle = stripLeadingEmojis(rawTitle) || 'MACL FMS Alert';
  const glyph = getTitleGlyph(alertType);
  const title = glyph ? `${glyph} ${cleanTitle}` : cleanTitle;
  const severity = payload.severity || payload.data?.severity || 'medium';
  const requiresFullscreen = Boolean(
    payload.requiresFullscreen ||
    payload.data?.requiresFullscreen ||
    severity === 'critical' ||
    ['REQUEST_FUELING', 'NO_FUEL', 'ALERT_CANCELLED', 'CREW_ASSIGNED', 'CREW_UNASSIGNED', 'ETA_5MIN', 'ETA_15MIN', 'LANDED'].includes(alertType)
  );
  const targetView = payload.targetView || payload.data?.targetView || 'dashboard';
  const alertId = payload.alertId || payload.data?.alertId || undefined;
  const flightNumber = payload.flightNumber || payload.data?.flightNumber || undefined;
  const vehicleId = payload.vehicleId || payload.data?.vehicleId || undefined;

  // Build safe same-origin deep-link URL fallback if none provided
  let deepLinkUrl = payload.url || payload.data?.url || '/';
  if (!deepLinkUrl || deepLinkUrl === '/') {
    const qs = new URLSearchParams();
    qs.set('view', targetView);
    if (alertId) qs.set('alertId', String(alertId));
    if (requiresFullscreen) qs.set('fullscreen', '1');
    if (flightNumber) qs.set('flight', String(flightNumber));
    if (vehicleId) qs.set('vehicle', String(vehicleId));
    if (alertType) qs.set('alertType', String(alertType));
    deepLinkUrl = `/?${qs.toString()}`;
  }

  // Custom vibration patterns based on urgency
  let vibrationPattern = [250, 120, 250];
  if (requiresFullscreen || alertType === 'NO_FUEL' || alertType === 'ETA_5MIN' || payload.urgency === 'high' || severity === 'critical') {
    vibrationPattern = [500, 120, 500, 120, 500, 120, 500];
  } else if (alertType === 'LANDED') {
    vibrationPattern = [200, 100, 300];
  }

  const notificationOptions = {
    body: payload.body || 'New operational update — tap to open',
    icon: resolveNotificationIcon(alertType),
    badge: '/notification-badge.png',
    tag: payload.tag || `fms-alert-${alertId || `${alertType}-${flightNumber || Date.now()}`}`,
    renotify: true,
    requireInteraction: requiresFullscreen || payload.urgency === 'high' || severity === 'critical',
    vibrate: vibrationPattern,
    timestamp: Date.now(),
    data: {
      url: deepLinkUrl,
      alertId,
      alertType,
      severity,
      targetView,
      requiresFullscreen,
      flightNumber,
      vehicleId,
      metadata: payload.metadata || {},
    },
    actions: [
      { action: 'open', title: requiresFullscreen ? 'Open Full Alert' : 'Open Module' },
      { action: 'dismiss', title: 'Dismiss' },
    ],
  };

  event.waitUntil(
    self.registration.showNotification(title, notificationOptions)
  );
});

// ─── Notification Click Handler (Deep-Link & Full-Screen Handoff) ────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  if (event.action === 'dismiss') {
    return;
  }

  const notifData = event.notification.data || {};

  // Strictly enforce same-origin target URL on notification click (closes open redirect via push payload)
  let targetUrl = self.location.origin + '/';
  try {
    const parsed = new URL(notifData.url || '/', self.location.origin);
    if (parsed.origin === self.location.origin) {
      targetUrl = parsed.href;
    }
  } catch (_) {}

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windowClients) => {
      // Prefer focusing an existing visible or backgrounded PWA window and sending deep-link intent
      const sameOriginClients = windowClients.filter((c) => c.url && c.url.startsWith(self.location.origin));
      const preferredClient = sameOriginClients.find((c) => c.focused) || sameOriginClients[0];

      if (preferredClient && 'focus' in preferredClient) {
        try {
          preferredClient.postMessage({
            type: 'NOTIFICATION_CLICKED',
            data: {
              ...notifData,
              url: targetUrl.replace(self.location.origin, ''),
            },
          });
          return await preferredClient.focus();
        } catch (_) {
          // Fall through to openWindow if focus fails
        }
      }

      // App was completely closed — open the PWA directly to the deep-link URL
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

// ─── Fetch ───────────────────────────────────────────────────────────────────
self.addEventListener('fetch', (e) => {
  // Only handle GET requests
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);

  // Only http/https
  if (!url.protocol.startsWith('http')) return;

  // Bypass SW for Vite local dev (HMR, dev server)
  if (
    url.hostname === 'localhost' ||
    url.hostname === '127.0.0.1' ||
    url.pathname.includes('/@vite/') ||
    url.pathname.includes('/@react-refresh') ||
    url.search.includes('t=')
  ) {
    return;
  }

  // Bypass Supabase API — always go to network
  if (url.hostname.includes('supabase.co') || url.hostname.includes('supabase.io')) return;

  // Bypass Planespotters & Aviation APIs — always go to network
  if (url.hostname.includes('planespotters.net') || url.hostname.includes('airport-data.com')) return;

  // Bypass BigQuery API, Server Time, and dynamic API routes — always go to network
  if (
    url.pathname.includes('/operations-log') ||
    url.pathname.includes('/external-flights') ||
    url.pathname.includes('/server-time') ||
    url.pathname.includes('/analytics/') ||
    url.pathname.startsWith('/api/') ||
    url.hostname.includes('run.app')
  ) return;

  // Bypass Flights API — always go to network
  if (url.hostname.includes('fis.com.mv')) return;

  // Bypass external CDN modules (esm.sh, tailwindcss CDN, etc.)
  if (
    url.hostname.includes('esm.sh') ||
    url.hostname.includes('cdn.tailwindcss.com') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com')
  ) return;

  // Navigation (page requests): network-first, fallback to cached /
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).catch(() =>
        caches.match('/').then((r) => r || new Response('Offline', { status: 503 }))
      )
    );
    return;
  }

  // Static assets: cache-first, update cache in background (stale-while-revalidate)
  e.respondWith(
    caches.match(e.request).then((cached) => {
      const fetchAndUpdate = fetch(e.request)
        .then((response) => {
          if (response && response.ok && response.type !== 'opaque') {
            try {
              const responseToCache = response.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(e.request, responseToCache).catch(() => {});
              });
            } catch (err) {
              // Ignore cloning errors if body already consumed
            }
          }
          return response;
        })
        .catch(() => cached || caches.match('/favicon.svg'));

      // Return cache immediately if available, else wait for network
      return cached || fetchAndUpdate;
    })
  );
});

// ─── Message: force update ────────────────────────────────────────────────────
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
