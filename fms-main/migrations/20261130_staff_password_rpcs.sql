-- ============================================================================
-- MACL FMS Staff Password RPCs (Pure Supabase Auth Flow)
-- Allows first-time / post-reset password creation, login state updates,
-- password status listing, and verified Admin password resets via
-- SECURITY DEFINER RPCs without exposing password hashes or requiring BigQuery API.
-- ============================================================================

-- 1. Set or update a staff member's password (active staff only)
CREATE OR REPLACE FUNCTION public.fms_set_staff_password(
  p_staff_id text,
  p_password_hash text,
  p_salt text,
  p_must_change boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_active boolean;
BEGIN
  IF p_staff_id IS NULL OR length(trim(p_staff_id)) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Staff ID is required.');
  END IF;

  IF p_password_hash IS NULL OR length(p_password_hash) < 16 OR p_salt IS NULL OR length(p_salt) < 8 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid password payload.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = p_staff_id AND lower(coalesce(status, 'active')) <> 'inactive'
  ) INTO v_active;

  IF NOT v_active THEN
    RETURN jsonb_build_object('success', false, 'error', 'Active staff record not found.');
  END IF;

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
    p_staff_id,
    p_password_hash,
    p_salt,
    coalesce(p_must_change, false),
    0,
    NULL,
    now(),
    now()
  )
  ON CONFLICT (staff_id) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    salt = EXCLUDED.salt,
    must_change_password = EXCLUDED.must_change_password,
    failed_attempts = 0,
    locked_until = NULL,
    last_password_change = now(),
    updated_at = now();

  RETURN jsonb_build_object('success', true);
END;
$$;

-- 2. Admin password reset — deletes password row so staff creates a new one on next sign-in
CREATE OR REPLACE FUNCTION public.fms_reset_staff_password(
  p_admin_staff_id text,
  p_target_staff_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_is_admin boolean;
BEGIN
  IF p_target_staff_id IS NULL OR length(trim(p_target_staff_id)) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Target staff ID is required.');
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.staff
    WHERE id = p_admin_staff_id
      AND lower(coalesce(status, 'active')) <> 'inactive'
      AND upper(coalesce(role, '')) IN ('ADMIN', 'SUPERVISOR', 'EXECUTIVE')
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RETURN jsonb_build_object('success', false, 'error', 'Only active System Administrators can reset passwords.');
  END IF;

  DELETE FROM public.staff_passwords
  WHERE staff_id = p_target_staff_id;

  RETURN jsonb_build_object('success', true, 'cleared', true);
END;
$$;

-- 3. Update failed login attempts, lockout, or transparent PBKDF2 hash upgrade
CREATE OR REPLACE FUNCTION public.fms_update_staff_password_state(
  p_staff_id text,
  p_failed_attempts int DEFAULT NULL,
  p_locked_until timestamptz DEFAULT NULL,
  p_clear_lock boolean DEFAULT false,
  p_new_hash text DEFAULT NULL,
  p_new_salt text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.staff_passwords
  SET
    failed_attempts = COALESCE(p_failed_attempts, failed_attempts),
    locked_until = CASE
      WHEN p_clear_lock THEN NULL
      WHEN p_locked_until IS NOT NULL THEN p_locked_until
      ELSE locked_until
    END,
    password_hash = COALESCE(p_new_hash, password_hash),
    salt = COALESCE(p_new_salt, salt),
    updated_at = now()
  WHERE staff_id = p_staff_id;

  RETURN jsonb_build_object('success', true);
END;
$$;

-- 4. List which staff have passwords configured (never exposes password hashes or salts)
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
    COALESCE(sp.must_change_password, false) AS must_change_password,
    sp.last_password_change
  FROM public.staff_passwords sp;
$$;

GRANT EXECUTE ON FUNCTION public.fms_set_staff_password(text, text, text, boolean) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_reset_staff_password(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_update_staff_password_state(text, int, timestamptz, boolean, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_list_staff_password_status() TO anon, authenticated, service_role;
