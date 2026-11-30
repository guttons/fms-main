// Supabase Edge Function: eta-monitor
// Invoked on schedule (every minute) via Supabase pg_cron or HTTP webhook.
// Deno TypeScript environment.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';

interface WebPushPayload {
  title: string;
  body: string;
  alertType: string;
  flightNumber: string;
  metadata: any;
  urgency: 'normal' | 'high';
  url: string;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  try {
    // Authenticate incoming cron/scheduler trigger via dedicated secret (never allow unauthenticated public execution)
    const expectedCronSecret = Deno.env.get('CRON_SECRET') || Deno.env.get('INTERNAL_WEBHOOK_SECRET') || '';
    if (!expectedCronSecret) {
      return new Response(JSON.stringify({ error: 'CRON_SECRET / INTERNAL_WEBHOOK_SECRET is not configured' }), { status: 500 });
    }
    const authHeader = req.headers.get('authorization') || '';
    const bearerSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const headerSecret = req.headers.get('x-cron-secret') || req.headers.get('x-webhook-secret') || '';
    const provided = bearerSecret || headerSecret;
    if (!provided || !constantTimeEqual(provided, expectedCronSecret)) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const bigQueryApiUrl = Deno.env.get('BIGQUERY_API_URL') || 'https://fms-bigquery-api-808402455416.us-central1.run.app';

    if (!supabaseUrl || !supabaseServiceKey) {
      return new Response(JSON.stringify({ error: 'Supabase credentials missing' }), { status: 500 });
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);

    // 1. Fetch active flight jobs that have assigned staff
    const { data: jobs, error: jobsError } = await supabase
      .from('flight_jobs')
      .select('*')
      .neq('status', 'COMPLETED')
      .neq('status', 'CANCELED');

    if (jobsError) {
      return new Response(JSON.stringify({ error: jobsError.message }), { status: 500 });
    }

    const now = new Date();
    const mvtNow = new Date(now.getTime() + 5 * 3600 * 1000);
    const mvtDateStr = mvtNow.toISOString().split('T')[0];
    const alertsToSend: any[] = [];
    const jobUpdates: { id: string; fields: any }[] = [];

    for (const job of (jobs || [])) {
      if (!job.assigned_to && !job.assigned_officer && !job.assignedTo && !job.assignedOfficer) {
        continue;
      }

      const assignedTo = job.assigned_to || job.assignedTo;
      const assignedOfficer = job.assigned_officer || job.assignedOfficer;
      const timeStr = job.eta || job.sta;
      if (!timeStr) continue;

      const [hoursStr, minutesStr] = timeStr.split(':');
      const hours = parseInt(hoursStr, 10);
      const minutes = parseInt(minutesStr, 10);
      if (isNaN(hours) || isNaN(minutes)) continue;

      const jobDate = job.flight_date || job.flightDate || mvtDateStr;
      const targetTime = new Date(
        `${jobDate}T${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:00+05:00`
      );
      if (isNaN(targetTime.getTime())) continue;

      const diffMs = targetTime.getTime() - now.getTime();
      const diffMins = diffMs / 60000;

      const eta15Sent = job.eta_alert_15_sent || false;
      const eta5Sent = job.eta_alert_5_sent || false;

      const metadata = {
        aircraftReg: job.aircraft_reg || job.aircraftReg,
        stand: job.stand,
        eta: timeStr,
        flightNumber: job.flight_number || job.flightNumber
      };

      // 15-minute alert
      if (diffMins <= 15.5 && diffMins > 5.5 && !eta15Sent) {
        if (assignedTo) {
          alertsToSend.push({
            alert_type: 'ETA_15MIN',
            severity: 'medium',
            flight_number: metadata.flightNumber,
            message: `⏰ ETA WARNING: Flight ${metadata.flightNumber} arriving in ~15 minutes at Stand ${metadata.stand || 'TBA'}`,
            timestamp: now.toISOString(),
            acknowledged: false,
            target_role: 'ITP_OPERATOR',
            assigned_staff_id: assignedTo,
            metadata
          });
        }
        if (assignedOfficer && assignedOfficer !== assignedTo) {
          alertsToSend.push({
            alert_type: 'ETA_15MIN',
            severity: 'medium',
            flight_number: metadata.flightNumber,
            message: `⏰ ETA WARNING: Flight ${metadata.flightNumber} arriving in ~15 minutes at Stand ${metadata.stand || 'TBA'}`,
            timestamp: now.toISOString(),
            acknowledged: false,
            target_role: 'ITP_OFFICER',
            assigned_staff_id: assignedOfficer,
            metadata
          });
        }
        jobUpdates.push({ id: job.id, fields: { eta_alert_15_sent: true } });
      }

      // 5-minute alert
      if (diffMins <= 5.5 && diffMins >= -1 && !eta5Sent) {
        if (assignedTo) {
          alertsToSend.push({
            alert_type: 'ETA_5MIN',
            severity: 'critical',
            flight_number: metadata.flightNumber,
            message: `🚨 ETA CRITICAL: Flight ${metadata.flightNumber} arriving in ~5 minutes at Stand ${metadata.stand || 'TBA'}`,
            timestamp: now.toISOString(),
            acknowledged: false,
            target_role: 'ITP_OPERATOR',
            assigned_staff_id: assignedTo,
            metadata
          });
        }
        if (assignedOfficer && assignedOfficer !== assignedTo) {
          alertsToSend.push({
            alert_type: 'ETA_5MIN',
            severity: 'critical',
            flight_number: metadata.flightNumber,
            message: `🚨 ETA CRITICAL: Flight ${metadata.flightNumber} arriving in ~5 minutes at Stand ${metadata.stand || 'TBA'}`,
            timestamp: now.toISOString(),
            acknowledged: false,
            target_role: 'ITP_OFFICER',
            assigned_staff_id: assignedOfficer,
            metadata
          });
        }
        jobUpdates.push({ id: job.id, fields: { eta_alert_5_sent: true } });
      }
    }

    // 2. Insert generated alerts to Supabase with deep-link & fullscreen metadata
    let insertedAlerts: any[] = [];
    if (alertsToSend.length > 0) {
      const enrichedAlerts = alertsToSend.map((a) => ({
        ...a,
        requires_fullscreen: true,
        deep_link: `/?view=intoplane&fullscreen=1&flight=${encodeURIComponent(a.flight_number || '')}&alertType=${encodeURIComponent(a.alert_type || '')}`,
      }));
      const { data: createdRows } = await supabase.from('alerts').insert(enrichedAlerts).select('*');
      insertedAlerts = createdRows || [];
    }

    // 3. Mark alert sent flags on flight jobs
    for (const update of jobUpdates) {
      await supabase.from('flight_jobs').update(update.fields).eq('id', update.id);
    }

    // 4. Trigger native send-web-push Edge Function (atomically claims push_sent_at IS NULL)
    if (insertedAlerts.length > 0) {
      for (const inserted of insertedAlerts) {
        try {
          await fetch(`${supabaseUrl}/functions/v1/send-web-push`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${supabaseServiceKey}`,
            },
            body: JSON.stringify({ alertId: inserted.id }),
          });
        } catch (e) {
          console.warn('[eta-monitor] send-web-push invoke failed:', e);
        }
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        checkedJobs: jobs?.length || 0,
        alertsCreated: alertsToSend.length
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
});
