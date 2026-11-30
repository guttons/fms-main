import { Router, Request, Response } from 'express';
import { supabase } from '../lib/supabaseClient';
import { requireAuth, requireRole } from '../middleware/auth';

const router = Router();

const STAFF_ADMIN_ROLES = ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'FUEL_ADMINISTRATION', 'FUEL_MANAGEMENT'];

function mapRowToStaff(row: any) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    employeeId: row.employee_id,
    phone: row.phone || undefined,
    email: row.email || undefined,
    designation: row.designation || undefined,
    status: row.status || 'active',
    joinDate: row.join_date || row.created_at || new Date().toISOString(),
    avatar: row.avatar || undefined,
    currentStatus: row.current_status || 'OFFLINE',
    currentJobId: row.current_job_id || undefined,
    currentVehicleId: row.current_vehicle_id || undefined,
    lastActiveAt: row.last_active_at || undefined,
    currentLocation: row.current_location || undefined
  };
}

// GET /staff
router.get('/', requireAuth, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).user;
    const callerRole = String(caller?.role || '').toUpperCase();
    const canSeeLocation = ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'ITP_SUPERVISOR', 'FUEL_MANAGEMENT', 'SERVICE_ROLE'].includes(callerRole);

    const { data, error } = await supabase.from('staff').select('*').order('name');
    if (error) {
      console.error('[API] GET /staff error:', error);
      return res.status(500).json({ error: 'Failed to retrieve staff directory' });
    }
    const staff = (data || []).map(row => {
      const mapped = mapRowToStaff(row);
      if (!canSeeLocation && caller?.sub !== mapped.id) {
        delete mapped.currentLocation;
      }
      return mapped;
    });
    return res.json({ staff });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /staff/find?identifier=... (Immune to PostgREST filter injection)
router.get('/find', requireAuth, async (req: Request, res: Response) => {
  try {
    const { identifier } = req.query;
    if (!identifier || typeof identifier !== 'string') {
      return res.status(400).json({ error: 'identifier is required' });
    }
    const clean = identifier.trim();
    if (!/^[a-zA-Z0-9.@_\-\s]{1,120}$/.test(clean)) {
      return res.status(400).json({ error: 'Invalid identifier format' });
    }
    const cleanStripped = clean.replace(/-/g, '');

    // Separate parameterized queries instead of raw .or() string interpolation
    let matched: any = null;
    const byEmp = await supabase.from('staff').select('*').ilike('employee_id', clean).limit(1);
    if (!byEmp.error && byEmp.data?.length) matched = byEmp.data[0];

    if (!matched && cleanStripped !== clean) {
      const byEmpStripped = await supabase.from('staff').select('*').ilike('employee_id', cleanStripped).limit(1);
      if (!byEmpStripped.error && byEmpStripped.data?.length) matched = byEmpStripped.data[0];
    }

    if (!matched) {
      const byEmail = await supabase.from('staff').select('*').ilike('email', clean).limit(1);
      if (!byEmail.error && byEmail.data?.length) matched = byEmail.data[0];
    }

    if (!matched) {
      return res.status(404).json({ error: 'Staff member not found' });
    }

    return res.json({ staff: mapRowToStaff(matched) });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /staff — Restricted to Admins & Managers
router.post('/', requireAuth, requireRole(...STAFF_ADMIN_ROLES), async (req: Request, res: Response) => {
  try {
    const member = req.body;
    if (!member.name || !member.role) {
      return res.status(400).json({ error: 'Name and role are required' });
    }

    const callerRole = String((req as any).user?.role || '').toUpperCase();
    if (String(member.role).toUpperCase() === 'ADMIN' && callerRole !== 'ADMIN') {
      return res.status(403).json({ error: 'Forbidden: only ADMIN can create ADMIN accounts.' });
    }

    const newId = member.id || `st-${Date.now()}`;
    const avatar = member.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(member.name)}`;

    const row = {
      id: newId,
      name: String(member.name).trim(),
      role: member.role,
      employee_id: member.employeeId || null,
      phone: member.phone || null,
      email: member.email || null,
      designation: member.designation || null,
      status: member.status || 'active',
      avatar
    };

    const { data, error } = await supabase.from('staff').insert([row]).select().maybeSingle();
    if (error) {
      console.error('[API] POST /staff error:', error);
      return res.status(500).json({ error: 'Failed to create staff member' });
    }

    return res.status(201).json({ staff: mapRowToStaff(data || row) });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// PATCH /staff/:id — Role/Status changes strictly ADMIN-only; self-updates limited to live activity
router.patch('/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updates = req.body || {};
    const caller = (req as any).user;
    const callerRole = String(caller?.role || '').toUpperCase();
    const isAdmin = callerRole === 'ADMIN';
    const isManager = STAFF_ADMIN_ROLES.includes(callerRole);
    const isSelf = caller?.sub === id;

    if (!isManager && !isSelf) {
      return res.status(403).json({ error: 'Forbidden: you can only update your own presence status.' });
    }

    const row: Record<string, any> = {};

    // Privilege escalation protection: ONLY ADMIN can change role or status
    if ('role' in updates) {
      if (!isAdmin) {
        return res.status(403).json({ error: 'Forbidden: only ADMIN may modify staff roles.' });
      }
      row.role = updates.role;
    }
    if ('status' in updates) {
      if (!isManager) {
        return res.status(403).json({ error: 'Forbidden: insufficient privileges to change account status.' });
      }
      row.status = updates.status;
    }

    if (isManager) {
      if ('name' in updates) row.name = updates.name;
      if ('employeeId' in updates) row.employee_id = updates.employeeId;
      if ('phone' in updates) row.phone = updates.phone;
      if ('email' in updates) row.email = updates.email;
      if ('designation' in updates) row.designation = updates.designation;
      if ('avatar' in updates) row.avatar = updates.avatar;
    }

    // Live activity telemetry fields (allowed for self or manager)
    if ('currentStatus' in updates) row.current_status = updates.currentStatus;
    if ('currentJobId' in updates) row.current_job_id = updates.currentJobId;
    if ('currentVehicleId' in updates) row.current_vehicle_id = updates.currentVehicleId;
    if ('currentLocation' in updates) row.current_location = updates.currentLocation;
    if ('lastActiveAt' in updates || 'currentStatus' in updates || 'currentLocation' in updates) {
      // Authoritative main server timestamp
      row.last_active_at = new Date().toISOString();
    }

    if (Object.keys(row).length === 0) {
      return res.status(400).json({ error: 'No permitted fields to update.' });
    }

    const { data, error } = await supabase.from('staff').update(row).eq('id', id).select().maybeSingle();
    if (error) {
      console.error('[API] PATCH /staff/:id error:', error);
      return res.status(500).json({ error: 'Failed to update staff record' });
    }

    return res.json({ success: true, staff: data ? mapRowToStaff(data) : row });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// DELETE /staff/:id — Strictly ADMIN only
router.delete('/:id', requireAuth, requireRole('ADMIN'), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await supabase.from('staff').delete().eq('id', id);
    if (error) {
      console.error('[API] DELETE /staff/:id error:', error);
      return res.status(500).json({ error: 'Failed to delete staff record' });
    }
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
