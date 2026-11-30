import { Router, Request, Response } from 'express';
import { supabase } from '../lib/supabaseClient';
import { requireAuth, requireRole } from '../middleware/auth';

const router = Router();

const MALDIVES_OFFSET_MS = 5 * 3600 * 1000;

function getMaldivesDateStr(epochMs: number = Date.now()): string {
  return new Date(epochMs + MALDIVES_OFFSET_MS).toISOString().split('T')[0];
}

function safeParseMetadata(raw: any) {
  if (!raw) return null;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function mapRowToAlert(row: any) {
  return {
    id: row.id,
    severity: row.severity,
    message: row.message,
    timestamp: row.timestamp,
    acknowledged: !!row.acknowledged,
    acknowledgedAt: row.acknowledged_at || null,
    acknowledgedBy: row.acknowledged_by || null,
    targetRole: row.target_role || null,
    alertType: row.alert_type || null,
    flightNumber: row.flight_number || null,
    flightDate: row.flight_date || null,
    assignedStaffId: row.assigned_staff_id || null,
    metadata: safeParseMetadata(row.metadata),
    senderId: row.sender_id || null,
    senderName: row.sender_name || null
  };
}

// GET /alerts — returns last 2 days worth of alerts in Maldives Operational Time (UTC+5)
router.get('/', requireAuth, async (req: Request, res: Response) => {
  try {
    const { limit = '200', unacknowledgedOnly } = req.query;
    const clampedLimit = Math.min(Math.max(1, parseInt(String(limit), 10) || 200), 500);

    // Rolling 2-day window anchored to Maldives Standard Time (UTC+5)
    const twoDaysAgo = getMaldivesDateStr(Date.now() - 2 * 24 * 60 * 60 * 1000);

    let query = supabase
      .from('alerts')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(clampedLimit);

    query = query.or(`flight_date.gte.${twoDaysAgo},flight_date.is.null`);

    if (unacknowledgedOnly === 'true') {
      query = query.eq('acknowledged', false);
    }

    const { data, error } = await query;
    if (error) {
      console.error('[API] GET /alerts error:', error);
      return res.status(500).json({ error: 'Failed to retrieve alerts' });
    }

    const alerts = (data || []).map(mapRowToAlert);
    return res.json({ alerts });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /alerts — Uses authoritative main server time & Maldives operational date
router.post('/', requireAuth, async (req: Request, res: Response) => {
  try {
    const alert = req.body || {};
    const caller = (req as any).user || {};
    if (!alert.message) {
      return res.status(400).json({ error: 'Message is required' });
    }

    const serverNow = new Date();
    const serverIso = serverNow.toISOString();
    const mvtToday = getMaldivesDateStr(serverNow.getTime());

    // Authoritative server timestamp (only accept explicit flightDate if valid YYYY-MM-DD)
    const validFlightDate = (typeof alert.flightDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(alert.flightDate))
      ? alert.flightDate
      : mvtToday;

    const safeDeepLink = (typeof alert.deep_link === 'string' && alert.deep_link.startsWith('/') && !alert.deep_link.startsWith('//'))
      ? alert.deep_link.slice(0, 500)
      : null;

    const row: Record<string, any> = {
      severity: alert.severity || 'low',
      message: String(alert.message).slice(0, 1000),
      timestamp: serverIso,
      acknowledged: false,
      target_role: alert.targetRole || null,
      alert_type: alert.alertType || null,
      flight_number: alert.flightNumber || null,
      flight_date: validFlightDate,
      assigned_staff_id: alert.assignedStaffId || null,
      metadata: alert.metadata ? JSON.stringify(alert.metadata) : null,
      sender_id: caller.sub || alert.senderId || null,
      sender_name: caller.name || alert.senderName || null,
      ...(safeDeepLink ? { deep_link: safeDeepLink } : {}),
      ...(typeof alert.requires_fullscreen === 'boolean' ? { requires_fullscreen: alert.requires_fullscreen } : {}),
    };

    let { data, error } = await supabase.from('alerts').insert([row]).select().maybeSingle();
    if (error && (error.code === 'PGRST204' || error.message?.includes('deep_link') || error.message?.includes('requires_fullscreen'))) {
      delete row.deep_link;
      delete row.requires_fullscreen;
      const retry = await supabase.from('alerts').insert([row]).select().maybeSingle();
      data = retry.data;
      error = retry.error;
    }
    if (error) {
      if (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('flight_date')) {
        const { flight_date: _fd, ...rowWithoutDate } = row;
        const fallbackRes = await supabase.from('alerts').insert([rowWithoutDate]).select().maybeSingle();
        if (fallbackRes.error) {
          const minimalRow = {
            severity: alert.severity || 'low',
            message: String(alert.message).slice(0, 1000),
            timestamp: serverIso,
            acknowledged: false,
            target_role: alert.targetRole || null
          };
          const minimalRes = await supabase.from('alerts').insert([minimalRow]).select().maybeSingle();
          if (minimalRes.error) {
            return res.status(500).json({ error: 'Failed to create alert' });
          }
          return res.status(201).json({ alert: mapRowToAlert(minimalRes.data || minimalRow) });
        }
        return res.status(201).json({ alert: mapRowToAlert(fallbackRes.data || rowWithoutDate) });
      }
      return res.status(500).json({ error: 'Failed to create alert' });
    }

    return res.status(201).json({ alert: mapRowToAlert(data || row) });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /alerts/:id/acknowledge — Always stamps authoritative main server time
router.patch('/:id/acknowledge', requireAuth, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const caller = (req as any).user || {};
    const acknowledgedBy = caller.name || req.body?.acknowledgedBy || caller.sub;

    const payload: Record<string, any> = {
      acknowledged: true,
      acknowledged_at: new Date().toISOString()
    };
    if (acknowledgedBy) {
      payload.acknowledged_by = String(acknowledgedBy).slice(0, 120);
    }

    const { error } = await supabase.from('alerts').update(payload).eq('id', id);
    if (error) {
      await supabase.from('alerts').update({ acknowledged: true }).eq('id', id);
    }

    return res.json({ success: true, id, acknowledgedAt: payload.acknowledged_at });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /alerts/acknowledge-bulk — Authoritative server timestamp
router.post('/acknowledge-bulk', requireAuth, async (req: Request, res: Response) => {
  try {
    const { ids } = req.body;
    const caller = (req as any).user || {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) {
      return res.status(400).json({ error: 'ids array (1..500 items) is required' });
    }

    const acknowledgedBy = caller.name || req.body?.acknowledgedBy || caller.sub;
    const payload: Record<string, any> = {
      acknowledged: true,
      acknowledged_at: new Date().toISOString()
    };
    if (acknowledgedBy) {
      payload.acknowledged_by = String(acknowledgedBy).slice(0, 120);
    }

    const { error } = await supabase.from('alerts').update(payload).in('id', ids);
    if (error) {
      await supabase.from('alerts').update({ acknowledged: true }).in('id', ids);
    }

    return res.json({ success: true, count: ids.length, acknowledgedAt: payload.acknowledged_at });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /alerts/delete-bulk — Restricted to management/supervisors
router.post(
  '/delete-bulk',
  requireAuth,
  requireRole('ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'ITP_SUPERVISOR', 'FUEL_MANAGEMENT', 'FUEL_ADMINISTRATION'),
  async (req: Request, res: Response) => {
    try {
      const { ids } = req.body;
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) {
        return res.status(400).json({ error: 'ids array (1..500 items) is required' });
      }

      const { error } = await supabase.from('alerts').delete().in('id', ids);
      if (error) {
        return res.status(500).json({ error: 'Failed to delete alerts' });
      }

      return res.json({ success: true, count: ids.length });
    } catch (err: any) {
      return res.status(500).json({ error: 'Internal server error' });
    }
  }
);

export default router;
