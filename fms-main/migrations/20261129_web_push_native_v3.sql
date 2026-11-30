-- ============================================================================
-- MACL FMS Native Web Push v3 Migration
-- 1. Adds atomic push delivery deduplication (`push_sent_at`), `deep_link`,
--    and `requires_fullscreen` columns to `public.alerts`.
-- 2. Adds SECURITY DEFINER RPCs for saving, removing, and purging push
--    subscriptions (mirroring can_save_push_subscription / can_remove_push_subscription).
-- 3. Adds automatic trigger to purge a staff member's push subscriptions
--    whenever an Admin marks them `inactive`.
-- ============================================================================

-- 1. Extend public.alerts for atomic Edge Function push claim & deep-link routing
ALTER TABLE public.alerts
  ADD COLUMN IF NOT EXISTS push_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deep_link TEXT,
  ADD COLUMN IF NOT EXISTS requires_fullscreen BOOLEAN DEFAULT FALSE;

-- Fast partial index for atomic unsent push claiming (`WHERE push_sent_at IS NULL`)
CREATE INDEX IF NOT EXISTS idx_alerts_unsent_push
  ON public.alerts (timestamp DESC)
  WHERE push_sent_at IS NULL;

-- Ensure push_subscriptions has user_id/role/endpoint indexes
CREATE INDEX IF NOT EXISTS idx_push_subs_user_id ON public.push_subscriptions(user_id);
CREATE INDEX IF NOT EXISTS idx_push_subs_user_role ON public.push_subscriptions(user_role);

-- 2. RPC: Save or refresh a device push subscription
CREATE OR REPLACE FUNCTION public.fms_save_push_subscription(
  p_user_id TEXT,
  p_user_name TEXT,
  p_user_role TEXT,
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_device_info TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_user_id IS NULL OR trim(p_user_id) = '' THEN
    RAISE EXCEPTION 'user_id is required';
  END IF;
  IF p_endpoint IS NULL OR left(lower(trim(p_endpoint)), 8) <> 'https://' THEN
    RAISE EXCEPTION 'HTTPS push endpoint is required';
  END IF;
  IF p_p256dh IS NULL OR trim(p_p256dh) = '' OR p_auth IS NULL OR trim(p_auth) = '' THEN
    RAISE EXCEPTION 'Push encryption keys (p256dh, auth) are required';
  END IF;

  INSERT INTO public.push_subscriptions (
    user_id,
    user_name,
    user_role,
    endpoint,
    p256dh,
    auth,
    device_info,
    updated_at
  )
  VALUES (
    trim(p_user_id),
    p_user_name,
    p_user_role,
    trim(p_endpoint),
    trim(p_p256dh),
    trim(p_auth),
    left(coalesce(p_device_info, ''), 500),
    now()
  )
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    user_name = EXCLUDED.user_name,
    user_role = EXCLUDED.user_role,
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    device_info = EXCLUDED.device_info,
    updated_at = now();

  RETURN TRUE;
END;
$$;

-- 3. RPC: Remove a specific device push subscription (e.g., on sign-out or user toggle off)
CREATE OR REPLACE FUNCTION public.fms_remove_push_subscription(
  p_endpoint TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_endpoint IS NULL OR trim(p_endpoint) = '' THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.push_subscriptions
  WHERE endpoint = trim(p_endpoint);

  RETURN TRUE;
END;
$$;

-- 4. RPC: Purge all push subscriptions for a user (e.g., Admin deactivates staff member)
CREATE OR REPLACE FUNCTION public.fms_purge_user_push_subscriptions(
  p_user_id TEXT
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted INTEGER;
BEGIN
  IF p_user_id IS NULL OR trim(p_user_id) = '' THEN
    RETURN 0;
  END IF;

  DELETE FROM public.push_subscriptions
  WHERE user_id = trim(p_user_id);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

-- Grant RPC execution cleanly (authenticated + service_role; staff JWT flows use backend/authenticated)
GRANT EXECUTE ON FUNCTION public.fms_save_push_subscription(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_remove_push_subscription(TEXT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_purge_user_push_subscriptions(TEXT) TO authenticated, service_role;

-- 5. Automatic DB Trigger: Purge push subscriptions whenever a staff account is marked inactive
CREATE OR REPLACE FUNCTION public.trg_fn_purge_inactive_staff_push_subs()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF lower(coalesce(NEW.status, '')) = 'inactive'
     AND lower(coalesce(OLD.status, '')) <> 'inactive' THEN
    DELETE FROM public.push_subscriptions
    WHERE user_id = NEW.id
       OR (NEW.employee_id IS NOT NULL AND user_id = NEW.employee_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_purge_push_subs_on_staff_inactive ON public.staff;
CREATE TRIGGER trg_purge_push_subs_on_staff_inactive
  AFTER UPDATE OF status ON public.staff
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_purge_inactive_staff_push_subs();

-- ============================================================================
-- OPTIONAL: Supabase Database Webhook (configure in Dashboard -> Database -> Webhooks)
-- Table: public.alerts | Event: INSERT
-- Target: Supabase Edge Function -> send-web-push
-- Because send-web-push atomically claims rows with `WHERE push_sent_at IS NULL`,
-- having BOTH client invocation AND Database Webhook enabled guarantees
-- zero missed pushes and zero duplicates.
-- ============================================================================
