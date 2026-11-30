-- ============================================================================
-- MACL FMS Security Hardening v2 (2026-11-29)
-- Closes:
--   1. Anonymous Supabase Auth escalation (`signInAnonymously()` -> `authenticated`)
--   2. Lingering permissive `USING (true)` policies on finance, RBAC, push, settings, sequences
--   3. Exposed VAPID private key in `public.app_settings`
--   4. Unrestricted `SECURITY DEFINER` RPC `generate_next_ticket_number` & missing `search_path`
--   5. Missing RLS on `delay_logs` and `fin_customer_airlines`
-- ============================================================================

-- Helper function: true ONLY for genuine non-anonymous authenticated JWT sessions
CREATE OR REPLACE FUNCTION public.is_verified_authenticated()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT auth.role() = 'authenticated'
     AND COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false) = false;
$$;

-- 1. Lock down all Finance tables (drop lingering anon/public policies and require non-anonymous auth)
DO $$
DECLARE
  tbl text;
  fin_tables text[] := ARRAY[
    'fin_customers',
    'fin_customer_airlines',
    'fin_upcoming_payments',
    'fin_invoices',
    'fin_receipts',
    'fin_proforma_register',
    'fin_fuel_requests',
    'fin_variance_logs',
    'fin_procurement_prs',
    'fin_surcharges',
    'fin_mpd_sales',
    'fin_customs_shipments'
  ];
BEGIN
  FOREACH tbl IN ARRAY fin_tables
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Service role full access on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Authenticated staff access on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "%s_authenticated_access" ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY "Service role full access on %I" ON public.%I TO service_role USING (true) WITH CHECK (true)',
        tbl, tbl
      );
      EXECUTE format(
        'CREATE POLICY "Verified staff access on %I" ON public.%I FOR ALL TO authenticated USING (public.is_verified_authenticated()) WITH CHECK (public.is_verified_authenticated())',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;

-- 2. Lock down authentication secrets tables strictly to service_role (backend API only)
DO $$
BEGIN
  IF to_regclass('public.staff_passwords') IS NOT NULL THEN
    ALTER TABLE public.staff_passwords ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow all access on staff_passwords" ON public.staff_passwords;
    DROP POLICY IF EXISTS "Staff self manage passwords" ON public.staff_passwords;
    DROP POLICY IF EXISTS "Service role full access on staff_passwords" ON public.staff_passwords;
    CREATE POLICY "Service role full access on staff_passwords"
      ON public.staff_passwords TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF to_regclass('public.staff_auth') IS NOT NULL THEN
    ALTER TABLE public.staff_auth ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow all access on staff_auth" ON public.staff_auth;
    DROP POLICY IF EXISTS "Staff self access on staff_auth" ON public.staff_auth;
    DROP POLICY IF EXISTS "Service role full access" ON public.staff_auth;
    DROP POLICY IF EXISTS "Service role full access on staff_auth" ON public.staff_auth;
    CREATE POLICY "Service role full access on staff_auth"
      ON public.staff_auth TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3. Remove any stored VAPID private key from public.app_settings and harden app_settings RLS
DO $$
BEGIN
  IF to_regclass('public.app_settings') IS NOT NULL THEN
    -- Strip privateKey from vapid_keys JSONB if present (must live strictly in backend env/Secret Manager)
    UPDATE public.app_settings
      SET value = value - 'privateKey'
      WHERE key = 'vapid_keys' AND value ? 'privateKey';

    ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow public read access to app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Allow authenticated write access to app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Service role full access on app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Verified read non-secret app_settings" ON public.app_settings;
    DROP POLICY IF EXISTS "Verified write non-secret app_settings" ON public.app_settings;

    CREATE POLICY "Service role full access on app_settings"
      ON public.app_settings TO service_role USING (true) WITH CHECK (true);

    CREATE POLICY "Verified read non-secret app_settings"
      ON public.app_settings FOR SELECT TO authenticated
      USING (public.is_verified_authenticated() AND key NOT IN ('vapid_keys', 'jwt_secrets', 'internal_keys'));

    CREATE POLICY "Verified write non-secret app_settings"
      ON public.app_settings FOR ALL TO authenticated
      USING (public.is_verified_authenticated() AND key NOT IN ('vapid_keys', 'jwt_secrets', 'internal_keys'))
      WITH CHECK (public.is_verified_authenticated() AND key NOT IN ('vapid_keys', 'jwt_secrets', 'internal_keys'));
  END IF;
END $$;

-- 4. Harden RBAC, Push Subscriptions, Ticket Sequences, Delay Logs, Activity Logs, Vessels & Master DB tables
DO $$
DECLARE
  tbl text;
  ops_tables text[] := ARRAY[
    'custom_roles',
    'role_permissions',
    'push_subscriptions',
    'ticket_sequences',
    'delay_logs',
    'staff_activity_log',
    'tank_calibrations',
    'vessels',
    'aircraft_registry',
    'airlines',
    'flight_master',
    'aircraft_master'
  ];
BEGIN
  FOREACH tbl IN ARRAY ops_tables
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow all access on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow public access on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow public read access on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Allow authenticated write on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Service role full access on %I" ON public.%I', tbl, tbl);
      EXECUTE format('DROP POLICY IF EXISTS "Verified staff access on %I" ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY "Service role full access on %I" ON public.%I TO service_role USING (true) WITH CHECK (true)',
        tbl, tbl
      );
      EXECUTE format(
        'CREATE POLICY "Verified staff access on %I" ON public.%I FOR ALL TO authenticated USING (public.is_verified_authenticated()) WITH CHECK (public.is_verified_authenticated())',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;

-- 5. Restrict system_activity_log (revoke anon inserts; allow only service_role & verified staff)
DO $$
BEGIN
  IF to_regclass('public.system_activity_log') IS NOT NULL THEN
    ALTER TABLE public.system_activity_log ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "Allow authenticated insert on system_activity_log" ON public.system_activity_log;
    DROP POLICY IF EXISTS "Allow anon insert on system_activity_log" ON public.system_activity_log;
    DROP POLICY IF EXISTS "Allow all insert on system_activity_log" ON public.system_activity_log;
    DROP POLICY IF EXISTS "Service role full access on system_activity_log" ON public.system_activity_log;
    DROP POLICY IF EXISTS "Verified staff read system_activity_log" ON public.system_activity_log;
    DROP POLICY IF EXISTS "Verified staff insert system_activity_log" ON public.system_activity_log;

    CREATE POLICY "Service role full access on system_activity_log"
      ON public.system_activity_log TO service_role USING (true) WITH CHECK (true);
    CREATE POLICY "Verified staff read system_activity_log"
      ON public.system_activity_log FOR SELECT TO authenticated USING (public.is_verified_authenticated());
    CREATE POLICY "Verified staff insert system_activity_log"
      ON public.system_activity_log FOR INSERT TO authenticated WITH CHECK (public.is_verified_authenticated());
  END IF;
END $$;

-- 6. Harden SECURITY DEFINER functions with explicit search_path & strict execute grants
CREATE OR REPLACE FUNCTION public.get_server_time()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'serverTime', to_char(timezone('UTC', now()), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'epochMs', floor(extract(epoch from now()) * 1000),
    'mvtDate', to_char(timezone('Indian/Maldives', now()), 'YYYY-MM-DD'),
    'mvtTime', to_char(timezone('Indian/Maldives', now()), 'HH24:MI:SS')
  );
$$;

GRANT EXECUTE ON FUNCTION public.get_server_time() TO anon, authenticated, service_role;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'generate_next_ticket_number'
  ) THEN
    ALTER FUNCTION public.generate_next_ticket_number(TEXT, TEXT, BOOLEAN) SET search_path = public, pg_temp;
    REVOKE ALL ON FUNCTION public.generate_next_ticket_number(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.generate_next_ticket_number(TEXT, TEXT, BOOLEAN) TO authenticated, service_role;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
