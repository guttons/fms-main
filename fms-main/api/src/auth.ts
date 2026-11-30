import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { supabase } from './lib/supabaseClient';
import { requireAuth, requireRole, createRateLimiter, signStaffToken, timingSafeEqualStr } from './middleware/auth';

const router = Router();

const authRateLimiter = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 15, keyPrefix: 'auth' });
const strictResetLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 5, keyPrefix: 'auth-reset' });

const PBKDF2_ITERATIONS = 100000;
const PBKDF2_PREFIX = `pbkdf2_${PBKDF2_ITERATIONS}$`;
const MIN_PASSWORD_LENGTH = 8;

const ADMIN_RESET_ROLES = ['ADMIN', 'ITP_MANAGER', 'DEPOT_MANAGER', 'DEPOT_SUPERVISOR', 'ITP_SUPERVISOR', 'FUEL_ADMINISTRATION'];

// ─── Cryptographic Helpers ───────────────────────────────────────────────────
const generateSalt = (): string => crypto.randomBytes(16).toString('hex');

const hashPin = async (pin: string): Promise<string> => {
  const salt = generateSalt();
  return new Promise((resolve, reject) => {
    crypto.scrypt(pin, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
};

const verifyPin = async (pin: string, hash: string): Promise<boolean> => {
  if (!hash || !hash.includes(':')) return false;
  const [salt, key] = hash.split(':');
  if (!salt || !key) return false;
  return new Promise((resolve, reject) => {
    crypto.scrypt(pin, salt, 64, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(timingSafeEqualStr(key, derivedKey.toString('hex')));
    });
  });
};

const hashPasswordPbkdf2 = async (password: string, salt: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    crypto.pbkdf2(password, salt, PBKDF2_ITERATIONS, 32, 'sha256', (err, derivedKey) => {
      if (err) reject(err);
      else resolve(`${PBKDF2_PREFIX}${derivedKey.toString('hex')}`);
    });
  });
};

const legacyHashPasswordSha256 = (password: string, salt: string): string => {
  return crypto.createHash('sha256').update(`${salt}:${password}`).digest('hex');
};

const sha256Hex = (val: string): string => crypto.createHash('sha256').update(val).digest('hex');

const isValidIdentifier = (val: string): boolean => /^[a-zA-Z0-9.@_\-\s]{1,120}$/.test(val);

async function lookupStaffByIdentifier(identifier: string) {
  const clean = identifier.trim();
  if (!clean || !isValidIdentifier(clean)) return null;

  // Separate parameterized queries — immune to PostgREST .or() filter injection
  const byEmail = await supabase.from('staff').select('*').ilike('email', clean).limit(1);
  if (!byEmail.error && byEmail.data && byEmail.data.length > 0) return byEmail.data[0];

  const byEmp = await supabase.from('staff').select('*').ilike('employee_id', clean).limit(1);
  if (!byEmp.error && byEmp.data && byEmp.data.length > 0) return byEmp.data[0];

  const stripped = clean.replace(/-/g, '');
  if (stripped !== clean) {
    const byEmpStripped = await supabase.from('staff').select('*').ilike('employee_id', stripped).limit(1);
    if (!byEmpStripped.error && byEmpStripped.data && byEmpStripped.data.length > 0) return byEmpStripped.data[0];
  }

  const byId = await supabase.from('staff').select('*').eq('id', clean).limit(1);
  if (!byId.error && byId.data && byId.data.length > 0) return byId.data[0];

  return null;
}

function mapPublicStaff(row: any) {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    employeeId: row.employee_id,
    email: row.email || undefined,
    designation: row.designation || undefined,
    status: row.status || 'active',
    avatar: row.avatar || undefined,
  };
}

// ─── GET /auth/me — Verify current session & return DB-authoritative user ────
router.get('/me', requireAuth, async (req: Request, res: Response) => {
  try {
    const caller = (req as any).user;
    if (!caller?.sub || caller.isAnonFallback) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    let staffRow: any = null;
    if (caller.iss === 'macl-fms-staff-auth') {
      const { data } = await supabase.from('staff').select('*').eq('id', caller.sub).maybeSingle();
      staffRow = data;
    } else if (caller.email) {
      const { data } = await supabase.from('staff').select('*').ilike('email', String(caller.email)).maybeSingle();
      staffRow = data;
    }

    if (!staffRow || staffRow.status === 'inactive') {
      return res.status(403).json({ error: 'Account is inactive or not found in staff registry.' });
    }

    return res.json({
      authenticated: true,
      user: mapPublicStaff(staffRow),
    });
  } catch (err: any) {
    console.error('[Auth] /me error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/verify-password — Authoritative Server-Side Password Login ───
// Body: { identifier?: string, staffId?: string, password: string }
router.post('/verify-password', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { staffId, identifier, password } = req.body || {};
    const lookupKey = String(identifier || staffId || '').trim();
    if (!lookupKey) {
      return res.status(400).json({ error: 'Email or RC Number is required.' });
    }

    const staffRow = await lookupStaffByIdentifier(lookupKey);
    if (!staffRow) {
      return res.status(401).json({ error: 'Invalid credentials.', reason: 'not_found' });
    }

    if (staffRow.status === 'inactive') {
      return res.status(403).json({
        error: 'Account is currently inactive. Contact System Administrator.',
        reason: 'inactive',
      });
    }

    const { data: pwdRecord, error: pwdErr } = await supabase
      .from('staff_passwords')
      .select('*')
      .eq('staff_id', staffRow.id)
      .maybeSingle();

    if (pwdErr) {
      console.error('[Auth] staff_passwords lookup error:', pwdErr.message);
      return res.status(500).json({ error: 'Authentication service unavailable.' });
    }

    if (!pwdRecord) {
      return res.status(200).json({
        success: false,
        needsPasswordSetup: true,
        staff: mapPublicStaff(staffRow),
        error: 'First-time password setup required.',
      });
    }

    if (!password || typeof password !== 'string') {
      return res.status(400).json({ error: 'Password is required.' });
    }

    const now = new Date();
    if (pwdRecord.locked_until && new Date(pwdRecord.locked_until) > now) {
      return res.status(423).json({
        success: false,
        isLocked: true,
        lockedUntil: pwdRecord.locked_until,
        error: 'Account is temporarily locked due to repeated failed attempts. Please try again later.',
      });
    }

    let isMatch = false;
    let needsHashUpgrade = false;

    if (String(pwdRecord.password_hash || '').startsWith(PBKDF2_PREFIX)) {
      const computed = await hashPasswordPbkdf2(password, pwdRecord.salt);
      isMatch = timingSafeEqualStr(computed, pwdRecord.password_hash);
    } else {
      const computedLegacy = legacyHashPasswordSha256(password, pwdRecord.salt);
      isMatch = timingSafeEqualStr(computedLegacy, pwdRecord.password_hash);
      if (isMatch) needsHashUpgrade = true;
    }

    if (!isMatch) {
      const attempts = (pwdRecord.failed_attempts || 0) + 1;
      const updates: Record<string, any> = { failed_attempts: attempts, updated_at: now.toISOString() };
      let lockedUntilIso: string | null = null;

      if (attempts >= 5) {
        lockedUntilIso = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
        updates.locked_until = lockedUntilIso;
      }

      await supabase.from('staff_passwords').update(updates).eq('staff_id', staffRow.id);

      return res.status(401).json({
        success: false,
        isLocked: attempts >= 5,
        lockedUntil: lockedUntilIso,
        error: attempts >= 5
          ? 'Account locked due to 5 consecutive failed attempts. Try again in 15 minutes.'
          : 'Invalid credentials.',
      });
    }

    // Success — reset failed attempts and transparently upgrade legacy SHA-256 hash to PBKDF2
    const successUpdates: Record<string, any> = {
      failed_attempts: 0,
      locked_until: null,
      updated_at: now.toISOString(),
    };
    if (needsHashUpgrade) {
      const newSalt = generateSalt();
      successUpdates.salt = newSalt;
      successUpdates.password_hash = await hashPasswordPbkdf2(password, newSalt);
    }

    await supabase.from('staff_passwords').update(successUpdates).eq('staff_id', staffRow.id);

    const token = signStaffToken({
      staffId: staffRow.id,
      role: staffRow.role,
      name: staffRow.name,
      employeeId: staffRow.employee_id,
    });

    return res.json({
      success: true,
      mustChange: !!pwdRecord.must_change_password,
      token,
      staff: mapPublicStaff(staffRow),
      role: staffRow.role,
      name: staffRow.name,
    });
  } catch (err: any) {
    console.error('[Auth] verify-password error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/set-password — Authenticated password change OR first-time setup ─
router.post('/set-password', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const { staffId, currentPassword, newPassword, employeeId, email } = req.body || {};
    if (!staffId || !newPassword || typeof newPassword !== 'string') {
      return res.status(400).json({ error: 'staffId and newPassword are required.' });
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.` });
    }

    const { data: staffRow } = await supabase.from('staff').select('*').eq('id', staffId).maybeSingle();
    if (!staffRow || staffRow.status === 'inactive') {
      return res.status(403).json({ error: 'Active staff record not found.' });
    }

    const { data: existingPwd } = await supabase
      .from('staff_passwords')
      .select('*')
      .eq('staff_id', staffId)
      .maybeSingle();

    if (existingPwd) {
      // Must verify either existing password OR authenticated admin/self Bearer token
      let authorized = false;

      if (currentPassword && typeof currentPassword === 'string') {
        if (String(existingPwd.password_hash || '').startsWith(PBKDF2_PREFIX)) {
          authorized = timingSafeEqualStr(await hashPasswordPbkdf2(currentPassword, existingPwd.salt), existingPwd.password_hash);
        } else {
          authorized = timingSafeEqualStr(legacyHashPasswordSha256(currentPassword, existingPwd.salt), existingPwd.password_hash);
        }
      }

      if (!authorized && req.headers.authorization?.startsWith('Bearer ')) {
        // Validate via requireAuth inline
        let authPassed = false;
        await new Promise<void>((resolve) => {
          requireAuth(req, {
            status: () => ({ json: () => resolve() }),
          } as any, () => {
            authPassed = true;
            resolve();
          });
        });
        const caller = (req as any).user;
        const callerRole = String(caller?.role || '').toUpperCase();
        if (authPassed && caller?.sub && !caller.isAnonFallback) {
          if (caller.sub === staffId || ADMIN_RESET_ROLES.includes(callerRole)) {
            authorized = true;
          }
        }
      }

      if (!authorized) {
        return res.status(403).json({ error: 'Forbidden: valid current password or administrator session required.' });
      }
    } else {
      // First-time onboarding: require matching secondary identity check (email or employeeId if present on record)
      if (staffRow.email && email) {
        if (String(staffRow.email).trim().toLowerCase() !== String(email).trim().toLowerCase()) {
          return res.status(403).json({ error: 'Verification failed: email does not match staff registry.' });
        }
      } else if (staffRow.employee_id && employeeId) {
        if (String(staffRow.employee_id).replace(/-/g, '').toLowerCase() !== String(employeeId).replace(/-/g, '').toLowerCase()) {
          return res.status(403).json({ error: 'Verification failed: RC number does not match staff registry.' });
        }
      }
    }

    const salt = generateSalt();
    const passwordHash = await hashPasswordPbkdf2(newPassword, salt);
    const nowIso = new Date().toISOString();

    const { error: upsertErr } = await supabase
      .from('staff_passwords')
      .upsert({
        staff_id: staffId,
        password_hash: passwordHash,
        salt,
        must_change_password: false,
        failed_attempts: 0,
        locked_until: null,
        last_password_change: nowIso,
        updated_at: nowIso,
      }, { onConflict: 'staff_id' });

    if (upsertErr) {
      console.error('[Auth] set-password upsert error:', upsertErr.message);
      return res.status(500).json({ error: 'Failed to save password.' });
    }

    const token = signStaffToken({
      staffId: staffRow.id,
      role: staffRow.role,
      name: staffRow.name,
      employeeId: staffRow.employee_id,
    });

    return res.json({
      success: true,
      token,
      staff: mapPublicStaff(staffRow),
    });
  } catch (err: any) {
    console.error('[Auth] set-password error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── GET /auth/password-status — Admin visibility of which staff have passwords ─
router.get('/password-status', authRateLimiter, requireAuth, requireRole(...ADMIN_RESET_ROLES), async (_req: Request, res: Response) => {
  try {
    const { data, error } = await supabase
      .from('staff_passwords')
      .select('staff_id, must_change_password, last_password_change');

    if (error) {
      console.error('[Auth] password-status error:', error.message);
      return res.status(500).json({ error: 'Failed to load password status.' });
    }

    return res.json({
      success: true,
      records: data || [],
    });
  } catch (err: any) {
    console.error('[Auth] password-status error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/admin-reset-password — Privileged password clear/reset ───────
router.post('/admin-reset-password', authRateLimiter, requireAuth, requireRole(...ADMIN_RESET_ROLES), async (req: Request, res: Response) => {
  try {
    const { staffId } = req.body || {};
    if (!staffId) {
      return res.status(400).json({ error: 'staffId is required.' });
    }

    // Clear the staff member's password record so they create a fresh password on next sign-in
    const { error } = await supabase
      .from('staff_passwords')
      .delete()
      .eq('staff_id', staffId);

    if (error) {
      console.error('[Auth] admin-reset-password error:', error.message);
      return res.status(500).json({ error: 'Failed to reset staff password.' });
    }

    return res.json({
      success: true,
      cleared: true,
    });
  } catch (err: any) {
    console.error('[Auth] admin-reset-password error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/set-pin ──────────────────────────────────────────────────────
router.post('/set-pin', authRateLimiter, requireAuth, async (req, res) => {
  try {
    const { staffId, pin } = req.body;
    if (!staffId || !pin) {
      return res.status(400).json({ error: 'staffId and pin are required' });
    }

    if (!/^\d{4,6}$/.test(String(pin))) {
      return res.status(400).json({ error: 'PIN must be 4-6 digits' });
    }

    // Fail-closed authorization check: reject anonymous / sub-less tokens
    const caller = (req as any).user;
    if (!caller?.sub || caller.isAnonFallback) {
      return res.status(401).json({ error: 'Unauthorized: verified staff session required.' });
    }
    const callerRole = String(caller.role || '').toUpperCase();
    const isAdminOrSupervisor = ADMIN_RESET_ROLES.includes(callerRole);
    if (caller.sub !== staffId && !isAdminOrSupervisor) {
      return res.status(403).json({ error: 'Forbidden: you can only update your own PIN.' });
    }

    const pinHash = await hashPin(String(pin));

    const { error } = await supabase
      .from('staff_auth')
      .upsert({
        staff_id: staffId,
        pin_hash: pinHash,
        must_change_pin: false,
        failed_attempts: 0,
        locked_until: null,
        reset_token: null,
        reset_token_expires: null,
        updated_at: new Date().toISOString()
      }, { onConflict: 'staff_id' });

    if (error) {
      console.error('[Auth] Error setting PIN:', error);
      return res.status(500).json({ error: 'Failed to set PIN' });
    }

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Auth] set-pin error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/verify-pin ───────────────────────────────────────────────────
router.post('/verify-pin', authRateLimiter, async (req, res) => {
  try {
    const { staffId, pin } = req.body;
    if (!staffId || !pin) {
      return res.status(400).json({ error: 'staffId and pin are required' });
    }

    const { data: authRecord, error } = await supabase
      .from('staff_auth')
      .select('*')
      .eq('staff_id', staffId)
      .single();

    if (error || !authRecord) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (authRecord.locked_until && new Date(authRecord.locked_until) > new Date()) {
      return res.status(423).json({
        error: 'Account locked',
        lockedUntil: authRecord.locked_until
      });
    }

    const isValid = await verifyPin(String(pin), authRecord.pin_hash);

    if (!isValid) {
      const attempts = (authRecord.failed_attempts || 0) + 1;
      const updateData: any = { failed_attempts: attempts };

      if (attempts >= 5) {
        updateData.locked_until = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      }

      await supabase
        .from('staff_auth')
        .update(updateData)
        .eq('staff_id', staffId);

      return res.status(401).json({
        error: 'Invalid credentials',
        locked: attempts >= 5
      });
    }

    // Verify staff record is active before issuing JWT
    const { data: staffData } = await supabase
      .from('staff')
      .select('role, name, status, employee_id')
      .eq('id', staffId)
      .maybeSingle();

    if (!staffData || staffData.status === 'inactive') {
      return res.status(403).json({ error: 'Account is inactive or not authorized.' });
    }

    await supabase
      .from('staff_auth')
      .update({ failed_attempts: 0, locked_until: null })
      .eq('staff_id', staffId);

    const token = signStaffToken({
      staffId,
      role: staffData.role,
      name: staffData.name,
      employeeId: staffData.employee_id,
    });

    return res.json({
      success: true,
      mustChangePin: authRecord.must_change_pin,
      token,
      role: staffData.role,
      name: staffData.name
    });
  } catch (err: any) {
    console.error('[Auth] verify-pin error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/issue-staff-token — Hardened OAuth / Active Session Exchange ─
// ONLY exchanges an already-verified non-anonymous OAuth/Staff JWT for a fresh DB-authoritative Staff JWT.
// Never trusts req.body.role and never accepts anonymous fallback tokens.
router.post('/issue-staff-token', authRateLimiter, requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    if (!caller || caller.isAnonFallback || caller.is_anonymous === true || !caller.sub) {
      return res.status(401).json({ error: 'Unauthorized: verified non-anonymous session required.' });
    }

    let staffData: any = null;
    if (caller.iss === 'macl-fms-staff-auth') {
      // Self-refresh only for the caller's own sub
      const { data } = await supabase
        .from('staff')
        .select('id, role, name, status, employee_id')
        .eq('id', caller.sub)
        .maybeSingle();
      staffData = data;
    } else if (caller.email) {
      // Verified OAuth / Azure AD session: bind strictly by verified JWT email claim
      const { data } = await supabase
        .from('staff')
        .select('id, role, name, status, employee_id')
        .ilike('email', String(caller.email))
        .maybeSingle();
      staffData = data;
    }

    if (!staffData || staffData.status === 'inactive') {
      return res.status(403).json({ error: 'Forbidden: caller is not an active MACL staff member.' });
    }

    const token = signStaffToken({
      staffId: staffData.id,
      role: staffData.role,
      name: staffData.name,
      employeeId: staffData.employee_id,
    });

    return res.json({
      success: true,
      token,
      role: staffData.role,
      name: staffData.name,
      staffId: staffData.id,
    });
  } catch (err: any) {
    console.error('[Auth] issue-staff-token error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/check-auth-status (Requires auth to prevent user enumeration) ─
router.post('/check-auth-status', authRateLimiter, requireAuth, async (req, res) => {
  try {
    const caller = (req as any).user;
    const { staffId } = req.body;
    const targetId = staffId || caller?.sub;
    if (!targetId) {
      return res.status(400).json({ error: 'staffId is required' });
    }
    const callerRole = String(caller?.role || '').toUpperCase();
    if (caller?.sub !== targetId && !ADMIN_RESET_ROLES.includes(callerRole)) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    const { data: authRecord, error } = await supabase
      .from('staff_auth')
      .select('must_change_pin, locked_until')
      .eq('staff_id', targetId)
      .single();

    if (error) {
      return res.json({ hasPin: false });
    }

    const isLocked = authRecord.locked_until ? new Date(authRecord.locked_until) > new Date() : false;

    return res.json({
      hasPin: true,
      mustChangePin: authRecord.must_change_pin,
      isLocked,
      lockedUntil: authRecord.locked_until
    });
  } catch (err: any) {
    console.error('[Auth] check-auth-status error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/reset-pin (Admin/Supervisor action — fail closed) ────────────
router.post('/reset-pin', authRateLimiter, requireAuth, requireRole(...ADMIN_RESET_ROLES), async (req, res) => {
  try {
    const { staffId } = req.body;
    if (!staffId) {
      return res.status(400).json({ error: 'staffId is required' });
    }

    const { error } = await supabase
      .from('staff_auth')
      .delete()
      .eq('staff_id', staffId);

    if (error) {
      return res.status(500).json({ error: 'Failed to reset PIN' });
    }

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Auth] reset-pin error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/forgot-pin (Rate-limited, email-verified, hashed token) ──────
router.post('/forgot-pin', strictResetLimiter, async (req, res) => {
  try {
    const { staffId, email } = req.body;
    if (!staffId || !email) {
      return res.status(400).json({ error: 'staffId and email are required' });
    }

    const genericMsg = 'If the account and email match our records, a reset request has been initiated. Please contact your supervisor or administrator.';

    // Verify submitted email matches authoritative staff record before overwriting token
    const { data: staffRow } = await supabase
      .from('staff')
      .select('id, email, status')
      .eq('id', staffId)
      .maybeSingle();

    if (
      !staffRow ||
      staffRow.status === 'inactive' ||
      !staffRow.email ||
      staffRow.email.trim().toLowerCase() !== String(email).trim().toLowerCase()
    ) {
      return res.json({ success: true, message: genericMsg });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = sha256Hex(resetToken);
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    await supabase
      .from('staff_auth')
      .update({
        reset_token: hashedToken,
        reset_token_expires: expires
      })
      .eq('staff_id', staffId);

    return res.json({ success: true, message: genericMsg });
  } catch (err: any) {
    console.error('[Auth] forgot-pin error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /auth/reset-with-token (Rate-limited, constant-time hashed compare) ─
router.post('/reset-with-token', strictResetLimiter, async (req, res) => {
  try {
    const { staffId, token, newPin } = req.body;
    if (!staffId || !token || !newPin) {
      return res.status(400).json({ error: 'staffId, token, and newPin are required' });
    }

    if (!/^\d{4,6}$/.test(String(newPin))) {
      return res.status(400).json({ error: 'PIN must be 4-6 digits' });
    }

    const { data: authRecord, error } = await supabase
      .from('staff_auth')
      .select('reset_token, reset_token_expires')
      .eq('staff_id', staffId)
      .single();

    if (error || !authRecord || !authRecord.reset_token) {
      return res.status(400).json({ error: 'Invalid or expired reset request' });
    }

    const incomingHash = sha256Hex(String(token));
    if (!timingSafeEqualStr(authRecord.reset_token, incomingHash)) {
      return res.status(400).json({ error: 'Invalid or expired reset request' });
    }

    if (!authRecord.reset_token_expires || new Date(authRecord.reset_token_expires) < new Date()) {
      return res.status(400).json({ error: 'Invalid or expired reset request' });
    }

    const pinHash = await hashPin(String(newPin));

    const { error: updateError } = await supabase
      .from('staff_auth')
      .update({
        pin_hash: pinHash,
        reset_token: null,
        reset_token_expires: null,
        failed_attempts: 0,
        locked_until: null,
        must_change_pin: false
      })
      .eq('staff_id', staffId);

    if (updateError) {
      return res.status(500).json({ error: 'Failed to reset PIN' });
    }

    return res.json({ success: true });
  } catch (err: any) {
    console.error('[Auth] reset-with-token error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
