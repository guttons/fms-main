// Supabase Edge Function: send-web-push
// Atomically claims unsent rows from public.alerts (`WHERE push_sent_at IS NULL`),
// resolves active recipient push subscriptions, encrypts payloads with npm:web-push
// using Supabase Secrets (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT),
// attaches deep-link + fullscreen routing metadata, and prunes expired 404/410 endpoints.
//
// Supports BOTH:
//   1. Client invocation: supabase.functions.invoke('send-web-push', { body: { alertId } })
//   2. Supabase Database Webhook on public.alerts INSERT ({ type: 'INSERT', record: {...} })

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import webpush from 'npm:web-push@3.6.7';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const FULLSCREEN_ALERT_TYPES = new Set([
  'REQUEST_FUELING',
  'NO_FUEL',
  'ALERT_CANCELLED',
  'CREW_ASSIGNED',
  'CREW_UNASSIGNED',
  'ETA_5MIN',
  'ETA_15MIN',
  'LANDED',
]);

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

function isAllowedPushEndpoint(endpoint: string): boolean {
  if (!endpoint || typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      return false;
    }
    return ALLOWED_PUSH_HOST_SUFFIXES.some((s) => (s.startsWith('.') ? host.endsWith(s) : host === s));
  } catch {
    return false;
  }
}

function parseMeta(raw: any): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return {};
}

function buildPushRoute(alertRow: any) {
  const alertType = String(alertRow.alert_type || '').toUpperCase();
  const msg = String(alertRow.message || '');
  const msgLower = msg.toLowerCase();
  const metadata = parseMeta(alertRow.metadata);
  const flightNumber = alertRow.flight_number || metadata.flightNumber || undefined;
  const rfMatch = msg.match(/\b(RF-\d+)\b/i) || msg.match(/\b(HD-\d+)\b/i);
  const vehicleId = metadata.vehicleId || (rfMatch ? rfMatch[1].toUpperCase() : undefined);

  let targetView = 'dashboard';
  let title = 'FMS Operational Alert';

  if (alertType === 'REQUEST_FUELING') {
    targetView = 'intoplane';
    title = flightNumber ? `REQUEST FUELING: ${flightNumber}` : 'HIGH ALERT: Request Fueling';
  } else if (alertType === 'NO_FUEL') {
    targetView = 'intoplane';
    title = flightNumber ? `NO FUEL REQUIRED: ${flightNumber}` : 'NOTICE: No Fuel Required';
  } else if (alertType === 'ALERT_CANCELLED') {
    targetView = 'intoplane';
    title = flightNumber ? `ALERT CANCELLED: ${flightNumber}` : 'Alert Cancelled';
  } else if (alertType === 'CREW_ASSIGNED') {
    targetView = 'intoplane';
    title = flightNumber ? `FLIGHT ASSIGNED: ${flightNumber}` : 'Flight Assignment';
  } else if (alertType === 'CREW_UNASSIGNED') {
    targetView = 'intoplane';
    title = flightNumber ? `FLIGHT UNASSIGNED: ${flightNumber}` : 'Flight Unassigned';
  } else if (alertType === 'ETA_5MIN') {
    targetView = 'intoplane';
    title = flightNumber ? `ETA 5 MIN: ${flightNumber}` : 'ETA CRITICAL: ~5 Minutes';
  } else if (alertType === 'ETA_15MIN') {
    targetView = 'intoplane';
    title = flightNumber ? `ETA 15 MIN: ${flightNumber}` : 'ETA WARNING: ~15 Minutes';
  } else if (alertType === 'LANDED') {
    targetView = 'intoplane';
    title = flightNumber ? `FLIGHT LANDED: ${flightNumber}` : 'Flight Landed';
  } else if (alertType === 'QC_ASSIGNED') {
    targetView = 'qc-checks';
    title = vehicleId ? `DAILY QC ASSIGNED: ${vehicleId}` : 'Daily QC Check Assigned';
  } else if (alertType === 'QC_REVIEW_REQUIRED') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC REVIEW REQUIRED: ${vehicleId}` : 'QC Review Required';
  } else if (alertType === 'QC_DEFECT_ALERT') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC DEFECT / HOLD: ${vehicleId}` : 'QC Safety Defect Alert';
  } else if (alertType === 'QC_APPROVED') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC APPROVED: ${vehicleId}` : 'QC Check Approved';
  } else if (alertType === 'QC_REJECTED') {
    targetView = 'qc-checks';
    title = vehicleId ? `QC ACTION REQUIRED: ${vehicleId}` : 'QC Check Returned';
  } else if (alertType === 'FORECAST_PR_RAISED') {
    targetView = 'finance';
    title = 'Procurement PR Raised';
  } else if (alertType === 'FORECAST_ADVISORY') {
    targetView = 'forecasting';
    title = 'Live Forecast Advisory';
  } else if (msgLower.includes('replenish') || msgLower.includes('bridging') || (vehicleId && vehicleId.startsWith('RF-'))) {
    targetView = 'bridging';
    title = vehicleId ? `Replenishment Request: ${vehicleId}` : 'Refueller Replenishment';
  } else if (msgLower.includes('tank') || msgLower.includes('ullage')) {
    targetView = 'stock';
    title = 'Tank Farm Alert';
  } else if (msgLower.includes('tanker') || msgLower.includes('vessel')) {
    targetView = 'marine';
    title = 'Tanker Operations Alert';
  } else if (msgLower.includes('forecast')) {
    targetView = 'forecasting';
    title = 'Stock Forecast Alert';
  } else if (msgLower.includes('finance') || msgLower.includes('invoice') || msgLower.includes('procurement')) {
    targetView = 'finance';
    title = 'Finance & Billing Alert';
  } else if (msgLower.includes('schedule')) {
    targetView = 'schedule';
    title = 'Flight Schedule Update';
  } else if (msgLower.includes('equipment') || msgLower.includes('breakdown')) {
    targetView = 'equipment';
    title = 'Equipment Status Alert';
  } else if (flightNumber) {
    targetView = 'intoplane';
    title = `Flight Alert: ${flightNumber}`;
  }

  const requiresFullscreen =
    Boolean(alertRow.requires_fullscreen) ||
    FULLSCREEN_ALERT_TYPES.has(alertType) ||
    alertRow.severity === 'critical' ||
    msgLower.includes('high alert') ||
    msgLower.includes('request fueling');

  const params = new URLSearchParams();
  params.set('view', targetView);
  if (alertRow.id) params.set('alertId', String(alertRow.id));
  if (requiresFullscreen) params.set('fullscreen', '1');
  if (flightNumber) params.set('flight', String(flightNumber));
  if (vehicleId) params.set('vehicle', String(vehicleId));
  if (metadata.qcForm) params.set('qcForm', String(metadata.qcForm));
  if (alertType) params.set('alertType', alertType);

  const deepLink =
    typeof alertRow.deep_link === 'string' && alertRow.deep_link.startsWith('/') && !alertRow.deep_link.startsWith('//')
      ? alertRow.deep_link
      : `/?${params.toString()}`;

  return {
    title,
    targetView,
    requiresFullscreen,
    flightNumber,
    vehicleId,
    metadata,
    url: deepLink,
  };
}

function expandTargetRoles(targetRole?: string | null, severity?: string | null): string[] {
  if (!targetRole) {
    if (severity === 'critical') {
      return ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'FUEL_MANAGEMENT'];
    }
    return [];
  }
  const r = targetRole.toUpperCase();
  if (r === 'DEPOT_OPERATOR' || r === 'DEPOT_MANAGER') {
    return ['DEPOT_OPERATOR', 'DEPOT_MANAGER', 'ADMIN'];
  }
  if (['ITP_MANAGER', 'ITP_SUPERVISOR', 'ITP_OFFICER', 'ITP_OPERATOR', 'ITP_HD_OPERATOR'].includes(r)) {
    return [r, 'ITP_MANAGER', 'ITP_SUPERVISOR'];
  }
  return [r];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY') || '';
    const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY') || '';
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:admin@macl.aero';

    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(JSON.stringify({ error: 'Supabase credentials not configured' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    if (!vapidPublicKey || !vapidPrivateKey) {
      return new Response(
        JSON.stringify({ error: 'VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY Edge Function secrets are not configured' }),
        { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const body = await req.json().catch(() => ({}));

    // Extract alertId from either direct client call `{ alertId }` or Supabase DB Webhook `{ record: { id } }`
    const singleAlertId: string | null = body?.alertId || body?.record?.id || null;
    const nowIso = new Date().toISOString();

    // 1. Atomically claim unsent alert row(s) with `WHERE push_sent_at IS NULL`
    let claimedAlerts: any[] = [];
    if (singleAlertId) {
      const { data, error } = await supabase
        .from('alerts')
        .update({ push_sent_at: nowIso })
        .eq('id', singleAlertId)
        .is('push_sent_at', null)
        .select('*');
      if (error) {
        return new Response(JSON.stringify({ error: error.message }), {
          status: 500,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      }
      claimedAlerts = data || [];
    } else {
      // Sweep recent unsent alerts (last 10 minutes)
      const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const { data: pendingRows } = await supabase
        .from('alerts')
        .select('id')
        .is('push_sent_at', null)
        .eq('acknowledged', false)
        .gte('timestamp', tenMinsAgo)
        .limit(25);

      const ids = (pendingRows || []).map((r: any) => r.id).filter(Boolean);
      if (ids.length > 0) {
        const { data } = await supabase
          .from('alerts')
          .update({ push_sent_at: nowIso })
          .in('id', ids)
          .is('push_sent_at', null)
          .select('*');
        claimedAlerts = data || [];
      }
    }

    if (claimedAlerts.length === 0) {
      return new Response(JSON.stringify({ success: true, claimed: 0, sent: 0, skipped: 'already_sent_or_none' }), {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    // 2. Load inactive staff IDs so deactivated accounts NEVER receive pushes
    const { data: inactiveStaff } = await supabase
      .from('staff')
      .select('id, employee_id')
      .eq('status', 'inactive');

    const inactiveIdSet = new Set<string>();
    (inactiveStaff || []).forEach((s: any) => {
      if (s.id) inactiveIdSet.add(String(s.id));
      if (s.employee_id) inactiveIdSet.add(String(s.employee_id));
    });

    let totalSent = 0;
    let totalFailed = 0;
    const expiredEndpoints = new Set<string>();
    const errorReasons: string[] = [];

    for (const alert of claimedAlerts) {
      if (alert.acknowledged) continue;

      const route = buildPushRoute(alert);
      const targetUserIds = new Set<string>();
      if (alert.assigned_staff_id) {
        targetUserIds.add(String(alert.assigned_staff_id));
      }

      // For flight-wide alerts (non-personal), include both assigned operator & officer
      const isPersonal = alert.alert_type === 'CREW_ASSIGNED' || alert.alert_type === 'CREW_UNASSIGNED';
      if (route.flightNumber && !isPersonal) {
        const cleanFlt = String(route.flightNumber).replace(/\s+/g, '').toUpperCase();
        const { data: jobs } = await supabase
          .from('flight_jobs')
          .select('flight_number, assigned_to, assigned_officer')
          .neq('status', 'COMPLETED');
        const match = (jobs || []).find(
          (j: any) => String(j.flight_number || '').replace(/\s+/g, '').toUpperCase() === cleanFlt
        );
        if (match?.assigned_to) targetUserIds.add(String(match.assigned_to));
        if (match?.assigned_officer) targetUserIds.add(String(match.assigned_officer));
      }

      // Fetch target subscriptions
      let subs: any[] = [];
      if (targetUserIds.size > 0) {
        const { data } = await supabase
          .from('push_subscriptions')
          .select('*')
          .in('user_id', Array.from(targetUserIds));
        subs = data || [];
      } else {
        const roles = expandTargetRoles(alert.target_role, alert.severity);
        if (roles.length > 0) {
          const { data } = await supabase
            .from('push_subscriptions')
            .select('*')
            .in('user_role', roles);
          subs = data || [];
        }
      }

      // Exclude inactive users, sender device, and deduplicate by endpoint
      const uniqueSubs = new Map<string, any>();
      for (const s of subs) {
        if (!s?.endpoint || !s?.p256dh || !s?.auth) continue;
        if (inactiveIdSet.has(String(s.user_id))) {
          expiredEndpoints.add(s.endpoint);
          continue;
        }
        if (alert.sender_id && String(s.user_id) === String(alert.sender_id)) {
          continue;
        }
        if (!isAllowedPushEndpoint(s.endpoint)) {
          expiredEndpoints.add(s.endpoint);
          continue;
        }
        uniqueSubs.set(s.endpoint, s);
      }

      if (uniqueSubs.size === 0) continue;

      const payloadJson = JSON.stringify({
        alertId: alert.id,
        title: route.title,
        body: alert.message || 'New MACL FMS operational notification',
        alertType: alert.alert_type || 'GENERAL',
        severity: alert.severity || 'medium',
        flightNumber: route.flightNumber,
        vehicleId: route.vehicleId,
        targetView: route.targetView,
        requiresFullscreen: route.requiresFullscreen,
        url: route.url,
        metadata: route.metadata,
        urgency: route.requiresFullscreen || alert.severity === 'critical' ? 'high' : 'normal',
        tag: `fms-alert-${alert.id}`,
      });

      const sendOptions = {
        TTL: 60 * 60 * 24,
        urgency: (route.requiresFullscreen || alert.severity === 'critical' ? 'high' : 'normal') as 'high' | 'normal',
      };

      await Promise.allSettled(
        Array.from(uniqueSubs.values()).map(async (sub) => {
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              },
              payloadJson,
              sendOptions
            );
            totalSent += 1;
          } catch (err: any) {
            totalFailed += 1;
            const statusCode = err?.statusCode || err?.status;
            // Prune expired (404/410) and stale VAPID-key-mismatch (401/403) endpoints
            if (statusCode === 404 || statusCode === 410 || statusCode === 401 || statusCode === 403) {
              expiredEndpoints.add(sub.endpoint);
            }
            const reason = `${statusCode || 'unknown'}: ${err?.body || err?.message || 'push failed'}`;
            if (errorReasons.length < 10) errorReasons.push(reason);
            console.warn(`[send-web-push] Delivery error (${statusCode || 'unknown'}):`, err?.body || err?.message);
          }
        })
      );
    }

    // 3. Automatically prune expired / stale-key endpoints (401/403/404/410)
    if (expiredEndpoints.size > 0) {
      await supabase
        .from('push_subscriptions')
        .delete()
        .in('endpoint', Array.from(expiredEndpoints));
    }

    return new Response(
      JSON.stringify({
        success: true,
        claimed: claimedAlerts.length,
        sent: totalSent,
        failed: totalFailed,
        pruned: expiredEndpoints.size,
        ...(errorReasons.length > 0 ? { errors: errorReasons } : {}),
      }),
      { headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[send-web-push] Unhandled error:', err);
    return new Response(JSON.stringify({ error: err?.message || 'Internal error' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
