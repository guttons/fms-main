import { Router, Request, Response } from 'express';
import { supabase } from '../lib/supabaseClient';
import { requireAuth, requireRole } from '../middleware/auth';

const router = Router();

const AUDIT_VIEW_ROLES = ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'EXECUTIVE', 'FUEL_MANAGEMENT', 'MACL_MANAGEMENT'];

// GET /activity-logs — Restricted to Admin & Management roles
router.get('/', requireAuth, requireRole(...AUDIT_VIEW_ROLES), async (req: Request, res: Response) => {
  try {
    const { module, action, userId, limit = '100' } = req.query;
    const clampedLimit = Math.min(Math.max(1, parseInt(String(limit), 10) || 100), 500);

    let query = supabase
      .from('system_activity_log')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(clampedLimit);

    if (module) query = query.eq('module', String(module));
    if (action) query = query.eq('action', String(action));
    if (userId) query = query.eq('user_id', String(userId));

    const { data, error } = await query;
    if (error) {
      console.warn('[API] GET /activity-logs warning:', error.message);
      return res.json({ logs: [] });
    }

    return res.json({ logs: data || [] });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /activity-logs — Actor identity derived strictly from verified req.user (anti-spoofing)
router.post('/', requireAuth, async (req: Request, res: Response) => {
  try {
    const log = req.body || {};
    const caller = (req as any).user || {};

    // Always bind audit actor to verified JWT claims (prevent forging another user's identity)
    const verifiedUserId = caller.sub || caller.staffId || 'unknown';
    const verifiedUserName = caller.name || caller.email || verifiedUserId;
    const verifiedUserRole = String(caller.role || 'UNKNOWN').toUpperCase();

    const row = {
      user_id: verifiedUserId,
      user_name: verifiedUserName,
      user_role: verifiedUserRole,
      employee_id: caller.employeeId || log.employeeId || null,
      module: String(log.module || 'SYSTEM').slice(0, 64),
      action: String(log.action || 'EVENT').slice(0, 64),
      entity_type: log.entityType ? String(log.entityType).slice(0, 64) : null,
      entity_id: log.entityId ? String(log.entityId).slice(0, 128) : null,
      entity_label: log.entityLabel ? String(log.entityLabel).slice(0, 200) : null,
      description: String(log.description || '').slice(0, 1000),
      before_state: log.beforeState || null,
      after_state: log.afterState || null,
      metadata: log.metadata || null,
      session_id: log.sessionId ? String(log.sessionId).slice(0, 128) : null,
      ip_address: req.ip || null,
      user_agent: String(req.headers['user-agent'] || '').slice(0, 300) || null,
      created_at: new Date().toISOString()
    };

    const { data, error } = await supabase.from('system_activity_log').insert([row]).select().maybeSingle();
    if (error) {
      console.warn('[API] POST /activity-logs error:', error.message);
      return res.status(500).json({ success: false, error: 'Failed to persist audit log' });
    }

    return res.status(201).json({ success: true, log: data || row });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
