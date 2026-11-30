-- ============================================================================
-- MACL FMS Custom RC Number + Password Auth & 12-Hour Server-Revocable Sessions
-- Uses PostgreSQL pgcrypto bcrypt hashing and opaque `sb.<hex>` session tokens.
-- Zero client access to raw password hashes or session rows.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 1. Server-revocable 12-hour opaque session tokens
CREATE TABLE IF NOT EXISTS public.staff_sessions (
  token text PRIMARY KEY,
  staff_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '12 hours'),
  revoked_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_staff_sessions_staff_id ON public.staff_sessions(staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_expires_at ON public.staff_sessions(expires_at);

ALTER TABLE public.staff_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on staff_sessions" ON public.staff_sessions;
CREATE POLICY "Service role full access on staff_sessions"
  ON public.staff_sessions
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Ensure staff_passwords remains strictly locked to service_role (accessed only via SECURITY DEFINER RPCs)
ALTER TABLE public.staff_passwords ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Allow all access on staff_passwords" ON public.staff_passwords;
DROP POLICY IF EXISTS "Staff self manage passwords" ON public.staff_passwords;
DROP POLICY IF EXISTS "Service role full access on staff_passwords" ON public.staff_passwords;
CREATE POLICY "Service role full access on staff_passwords"
  ON public.staff_passwords
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- Auto-revoke all active sessions immediately when an Admin marks a staff member Inactive
CREATE OR REPLACE FUNCTION public.fms_revoke_sessions_on_staff_inactive()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF lower(coalesce(NEW.status, 'active')) = 'inactive'
     AND lower(coalesce(OLD.status, 'active')) <> 'inactive' THEN
    UPDATE public.staff_sessions
    SET revoked_at = now()
    WHERE staff_id = NEW.id AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_revoke_sessions_on_staff_inactive ON public.staff;
CREATE TRIGGER trg_revoke_sessions_on_staff_inactive
  AFTER UPDATE OF status ON public.staff
  FOR EACH ROW
  EXECUTE FUNCTION public.fms_revoke_sessions_on_staff_inactive();

-- Helper: resolve a staff row by RC number (with or without dash) or email
CREATE OR REPLACE FUNCTION public.fms_find_staff_record(p_identifier text)
RETURNS public.staff
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH norm AS (
    SELECT
      lower(trim(coalesce(p_identifier, ''))) AS raw_id,
      replace(lower(trim(coalesce(p_identifier, ''))), '-', '') AS nodash_id
  )
  SELECT s.*
  FROM public.staff s, norm
  WHERE norm.raw_id <> ''
    AND (
      lower(trim(coalesce(s.employee_id, ''))) = norm.raw_id
      OR replace(lower(trim(coalesce(s.employee_id, ''))), '-', '') = norm.nodash_id
      OR (
        norm.nodash_id ~ '^[0-9]+$'
        AND replace(lower(trim(coalesce(s.employee_id, ''))), '-', '') = ('a' || norm.nodash_id)
      )
      OR lower(trim(coalesce(s.email, ''))) = norm.raw_id
      OR lower(trim(s.id)) = norm.raw_id
    )
  LIMIT 1;
$$;

-- Helper: serialize public staff profile JSON (never leaks sensitive columns)
CREATE OR REPLACE FUNCTION public.fms_staff_to_json(s public.staff)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'id', s.id,
    'name', s.name,
    'role', s.role,
    'employeeId', s.employee_id,
    'email', s.email,
    'phone', s.phone,
    'designation', s.designation,
    'status', coalesce(s.status, 'active'),
    'avatar', s.avatar
  );
$$;

-- ─── 1. STEP 1: Lookup RC Number / Email ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fms_lookup_rc(p_identifier text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_staff public.staff;
  v_has_password boolean := false;
BEGIN
  SELECT * INTO v_staff FROM public.fms_find_staff_record(p_identifier);

  IF v_staff.id IS NULL THEN
    RETURN jsonb_build_object(
      'found', false,
      'active', false,
      'hasPassword', false
    );
  END IF;

  IF lower(coalesce(v_staff.status, 'active')) = 'inactive' THEN
    RETURN jsonb_build_object(
      'found', true,
      'active', false,
      'hasPassword', false,
      'staff', public.fms_staff_to_json(v_staff)
    );
  END IF;

  -- Active bcrypt password exists (hashes beginning with $2a$, $2b$, or $2y$)
  SELECT EXISTS (
    SELECT 1
    FROM public.staff_passwords sp
    WHERE sp.staff_id = v_staff.id
      AND sp.password_hash LIKE '$2%'
      AND coalesce(sp.must_change_password, false) = false
  ) INTO v_has_password;

  RETURN jsonb_build_object(
    'found', true,
    'active', true,
    'hasPassword', v_has_password,
    'staff', public.fms_staff_to_json(v_staff)
  );
END;
$$;

-- ─── 2. STEP 2A: First-Time Setup / Post-Reset Activation (bcrypt + 12h token)
CREATE OR REPLACE FUNCTION public.fms_activate_rc(
  p_identifier text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_staff public.staff;
  v_already_active boolean := false;
  v_bcrypt_hash text;
  v_token text;
  v_expires_at timestamptz;
BEGIN
  IF p_password IS NULL OR length(p_password) < 6 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Password must be at least 6 characters long.');
  END IF;

  SELECT * INTO v_staff FROM public.fms_find_staff_record(p_identifier);

  IF v_staff.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'reason', 'not_found', 'error', 'Staff account not found.');
  END IF;

  IF lower(coalesce(v_staff.status, 'active')) = 'inactive' THEN
    RETURN jsonb_build_object('success', false, 'reason', 'inactive', 'error', 'This staff account is inactive. Contact System Administrator.');
  END IF;

  -- Prevent overwriting an already-active bcrypt password without an admin reset
  SELECT EXISTS (
    SELECT 1
    FROM public.staff_passwords sp
    WHERE sp.staff_id = v_staff.id
      AND sp.password_hash LIKE '$2%'
      AND coalesce(sp.must_change_password, false) = false
  ) INTO v_already_active;

  IF v_already_active THEN
    RETURN jsonb_build_object('success', false, 'reason', 'already_activated', 'error', 'A password is already set for this account. Please sign in with your password.');
  END IF;

  v_bcrypt_hash := extensions.crypt(p_password, extensions.gen_salt('bf', 10));

  INSERT INTO public.staff_passwords (
    staff_id,
    password_hash,
    salt,
    must_change_password,
    failed_attempts,
    locked_until,
    last_password_change,
    updated_at
  )
  VALUES (
    v_staff.id,
    v_bcrypt_hash,
    'bcrypt',
    false,
    0,
    NULL,
    now(),
    now()
  )
  ON CONFLICT (staff_id) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    salt = 'bcrypt',
    must_change_password = false,
    failed_attempts = 0,
    locked_until = NULL,
    last_password_change = now(),
    updated_at = now();

  v_token := 'sb.' || encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := now() + interval '12 hours';

  INSERT INTO public.staff_sessions (token, staff_id, created_at, expires_at)
  VALUES (v_token, v_staff.id, now(), v_expires_at);

  -- Opportunistic cleanup of expired sessions
  DELETE FROM public.staff_sessions WHERE expires_at < now() - interval '1 day';

  RETURN jsonb_build_object(
    'success', true,
    'token', v_token,
    'expiresAt', v_expires_at,
    'staff', public.fms_staff_to_json(v_staff)
  );
END;
$$;

-- ─── 3. STEP 2B: Returning Staff Sign-In (bcrypt verify + 12h session token) ─
CREATE OR REPLACE FUNCTION public.fms_login_rc(
  p_identifier text,
  p_password text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_staff public.staff;
  v_pwd public.staff_passwords;
  v_attempts int;
  v_locked_until timestamptz;
  v_token text;
  v_expires_at timestamptz;
BEGIN
  IF p_password IS NULL OR length(p_password) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please enter your password.');
  END IF;

  SELECT * INTO v_staff FROM public.fms_find_staff_record(p_identifier);

  IF v_staff.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'reason', 'not_found', 'error', 'Staff account not found.');
  END IF;

  IF lower(coalesce(v_staff.status, 'active')) = 'inactive' THEN
    RETURN jsonb_build_object('success', false, 'reason', 'inactive', 'error', 'This staff account is inactive. Contact System Administrator.');
  END IF;

  SELECT * INTO v_pwd
  FROM public.staff_passwords
  WHERE staff_id = v_staff.id;

  IF v_pwd.staff_id IS NULL OR NOT (v_pwd.password_hash LIKE '$2%') OR coalesce(v_pwd.must_change_password, false) THEN
    RETURN jsonb_build_object(
      'success', false,
      'needsActivation', true,
      'staff', public.fms_staff_to_json(v_staff),
      'error', 'Please create a password for your account.'
    );
  END IF;

  IF v_pwd.locked_until IS NOT NULL AND v_pwd.locked_until > now() THEN
    RETURN jsonb_build_object(
      'success', false,
      'isLocked', true,
      'lockedUntil', v_pwd.locked_until,
      'error', 'Account is temporarily locked due to repeated failed attempts. Try again later.'
    );
  END IF;

  IF extensions.crypt(p_password, v_pwd.password_hash) <> v_pwd.password_hash THEN
    v_attempts := coalesce(v_pwd.failed_attempts, 0) + 1;
    IF v_attempts >= 5 THEN
      v_locked_until := now() + interval '15 minutes';
      UPDATE public.staff_passwords
      SET failed_attempts = v_attempts, locked_until = v_locked_until, updated_at = now()
      WHERE staff_id = v_staff.id;

      RETURN jsonb_build_object(
        'success', false,
        'isLocked', true,
        'lockedUntil', v_locked_until,
        'error', 'Account locked due to 5 consecutive failed attempts. Try again in 15 minutes.'
      );
    ELSE
      UPDATE public.staff_passwords
      SET failed_attempts = v_attempts, updated_at = now()
      WHERE staff_id = v_staff.id;

      RETURN jsonb_build_object('success', false, 'error', 'Incorrect password. Please try again.');
    END IF;
  END IF;

  -- Password verified: clear failed attempts and issue a 12-hour opaque session token
  UPDATE public.staff_passwords
  SET failed_attempts = 0, locked_until = NULL, updated_at = now()
  WHERE staff_id = v_staff.id;

  v_token := 'sb.' || encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := now() + interval '12 hours';

  INSERT INTO public.staff_sessions (token, staff_id, created_at, expires_at)
  VALUES (v_token, v_staff.id, now(), v_expires_at);

  DELETE FROM public.staff_sessions WHERE expires_at < now() - interval '1 day';

  RETURN jsonb_build_object(
    'success', true,
    'token', v_token,
    'expiresAt', v_expires_at,
    'staff', public.fms_staff_to_json(v_staff)
  );
END;
$$;

-- ─── 4. Re-verify Session on Page Load (12h expiry + active staff check) ────
CREATE OR REPLACE FUNCTION public.fms_get_me(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.staff_sessions;
  v_staff public.staff;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) < 10 THEN
    RETURN jsonb_build_object('authenticated', false, 'reason', 'missing_token');
  END IF;

  SELECT * INTO v_session
  FROM public.staff_sessions
  WHERE token = trim(p_token)
    AND revoked_at IS NULL
    AND expires_at > now();

  IF v_session.token IS NULL THEN
    RETURN jsonb_build_object('authenticated', false, 'reason', 'expired_or_revoked');
  END IF;

  SELECT * INTO v_staff
  FROM public.staff
  WHERE id = v_session.staff_id;

  IF v_staff.id IS NULL THEN
    UPDATE public.staff_sessions SET revoked_at = now() WHERE token = v_session.token;
    RETURN jsonb_build_object('authenticated', false, 'reason', 'not_found');
  END IF;

  IF lower(coalesce(v_staff.status, 'active')) = 'inactive' THEN
    UPDATE public.staff_sessions SET revoked_at = now() WHERE staff_id = v_staff.id AND revoked_at IS NULL;
    RETURN jsonb_build_object(
      'authenticated', false,
      'reason', 'inactive',
      'employeeId', v_staff.employee_id
    );
  END IF;

  RETURN jsonb_build_object(
    'authenticated', true,
    'expiresAt', v_session.expires_at,
    'staff', public.fms_staff_to_json(v_staff)
  );
END;
$$;

-- ─── 5. Revoke Session on Sign-Out ──────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fms_logout(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_token IS NOT NULL AND length(trim(p_token)) > 0 THEN
    UPDATE public.staff_sessions
    SET revoked_at = now()
    WHERE token = trim(p_token) AND revoked_at IS NULL;
  END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;

-- ─── 6. Admin Password Reset (verified via Admin's active session token) ────
CREATE OR REPLACE FUNCTION public.fms_admin_reset_password(
  p_token text,
  p_target_staff_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session public.staff_sessions;
  v_admin public.staff;
BEGIN
  IF p_target_staff_id IS NULL OR length(trim(p_target_staff_id)) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target staff ID is required.');
  END IF;

  SELECT * INTO v_session
  FROM public.staff_sessions
  WHERE token = trim(coalesce(p_token, ''))
    AND revoked_at IS NULL
    AND expires_at > now();

  IF v_session.token IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Your session has expired. Please sign in again.');
  END IF;

  SELECT * INTO v_admin
  FROM public.staff
  WHERE id = v_session.staff_id
    AND lower(coalesce(status, 'active')) <> 'inactive'
    AND upper(coalesce(role, '')) = 'ADMIN';

  IF v_admin.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active System Administrators can reset passwords.');
  END IF;

  -- Delete password so target staff creates a new one on next sign-in
  DELETE FROM public.staff_passwords
  WHERE staff_id = p_target_staff_id;

  -- Also revoke any active sessions for the reset account
  UPDATE public.staff_sessions
  SET revoked_at = now()
  WHERE staff_id = p_target_staff_id AND revoked_at IS NULL;

  RETURN jsonb_build_object('success', true, 'cleared', true);
END;
$$;

-- ─── 7. Password Status List for System Admin Key Icon ──────────────────────
CREATE OR REPLACE FUNCTION public.fms_list_staff_password_status()
RETURNS TABLE (
  staff_id text,
  must_change_password boolean,
  last_password_change timestamptz
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    sp.staff_id,
    (coalesce(sp.must_change_password, false) OR NOT (sp.password_hash LIKE '$2%')) AS must_change_password,
    sp.last_password_change
  FROM public.staff_passwords sp
  WHERE sp.password_hash LIKE '$2%';
$$;

GRANT EXECUTE ON FUNCTION public.fms_lookup_rc(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_activate_rc(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_login_rc(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_get_me(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_logout(text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_admin_reset_password(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_list_staff_password_status() TO anon, authenticated, service_role;
