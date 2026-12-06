-- ============================================================================
-- Staff Digital Signature Vault
-- One enrolled signature per staff member, reused across every module / PDF.
-- * No direct client access: RLS locked to service_role, access only through
--   SECURITY DEFINER RPCs that validate the opaque session token.
-- * Append-only history for audit / non-repudiation (each save = new version).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.staff_signatures (
  staff_id      text PRIMARY KEY,
  signature_png text NOT NULL,                 -- data:image/png;base64,... (transparent, trimmed)
  version       integer NOT NULL DEFAULT 1,
  sha256        text NOT NULL,
  consent_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.staff_signature_history (
  id            bigserial PRIMARY KEY,
  staff_id      text NOT NULL,
  version       integer NOT NULL,
  sha256        text NOT NULL,
  action        text NOT NULL CHECK (action IN ('ENROLLED','UPDATED','CLEARED')),
  acted_by      text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_staff_sig_hist_staff ON public.staff_signature_history(staff_id, created_at DESC);

ALTER TABLE public.staff_signatures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_signature_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on staff_signatures" ON public.staff_signatures;
CREATE POLICY "Service role full access on staff_signatures"
  ON public.staff_signatures FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access on staff_signature_history" ON public.staff_signature_history;
CREATE POLICY "Service role full access on staff_signature_history"
  ON public.staff_signature_history FOR ALL TO service_role USING (true) WITH CHECK (true);

REVOKE ALL ON public.staff_signatures FROM anon, authenticated;
REVOKE ALL ON public.staff_signature_history FROM anon, authenticated;

-- Resolve the staff row behind a valid session token (NULL if invalid)
CREATE OR REPLACE FUNCTION public.fms_session_staff(p_token text)
RETURNS public.staff
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.*
  FROM public.staff_sessions ss
  JOIN public.staff s ON s.id = ss.staff_id
  WHERE ss.token = trim(coalesce(p_token, ''))
    AND ss.revoked_at IS NULL
    AND ss.expires_at > now()
    AND lower(coalesce(s.status, 'active')) <> 'inactive'
  LIMIT 1;
$$;

-- Get a signature. p_staff_id NULL => own signature. Any authenticated staff may
-- read another staff member's signature (needed to print shared documents).
CREATE OR REPLACE FUNCTION public.fms_get_signature(p_token text, p_staff_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me public.staff;
  v_sig public.staff_signatures;
BEGIN
  v_me := public.fms_session_staff(p_token);
  IF v_me.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'unauthenticated');
  END IF;

  SELECT * INTO v_sig FROM public.staff_signatures WHERE staff_id = coalesce(p_staff_id, v_me.id);
  IF v_sig.staff_id IS NULL THEN
    RETURN jsonb_build_object('success', true, 'hasSignature', false);
  END IF;

  RETURN jsonb_build_object(
    'success', true, 'hasSignature', true,
    'staffId', v_sig.staff_id,
    'signature', v_sig.signature_png,
    'version', v_sig.version,
    'updatedAt', v_sig.updated_at
  );
END;
$$;

-- Enrol / replace OWN signature
CREATE OR REPLACE FUNCTION public.fms_save_signature(p_token text, p_png text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me public.staff;
  v_hash text;
  v_ver integer;
  v_exists boolean;
BEGIN
  v_me := public.fms_session_staff(p_token);
  IF v_me.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'unauthenticated');
  END IF;

  IF p_png IS NULL OR p_png !~ '^data:image/png;base64,[A-Za-z0-9+/=]+$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_format');
  END IF;
  IF length(p_png) > 300000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'too_large');
  END IF;

  v_hash := encode(extensions.digest(p_png, 'sha256'), 'hex');
  SELECT EXISTS (SELECT 1 FROM public.staff_signatures WHERE staff_id = v_me.id) INTO v_exists;

  INSERT INTO public.staff_signatures (staff_id, signature_png, version, sha256, consent_at, updated_at)
  VALUES (v_me.id, p_png, 1, v_hash, now(), now())
  ON CONFLICT (staff_id) DO UPDATE
    SET signature_png = EXCLUDED.signature_png,
        version = public.staff_signatures.version + 1,
        sha256 = EXCLUDED.sha256,
        consent_at = now(),
        updated_at = now()
  RETURNING version INTO v_ver;

  INSERT INTO public.staff_signature_history (staff_id, version, sha256, action, acted_by)
  VALUES (v_me.id, v_ver, v_hash, CASE WHEN v_exists THEN 'UPDATED' ELSE 'ENROLLED' END, v_me.id);

  RETURN jsonb_build_object('success', true, 'version', v_ver);
END;
$$;

-- Admin: clear a staff signature (forces re-enrolment on next login)
CREATE OR REPLACE FUNCTION public.fms_admin_clear_signature(p_token text, p_staff_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me public.staff;
  v_sig public.staff_signatures;
BEGIN
  v_me := public.fms_session_staff(p_token);
  IF v_me.id IS NULL OR upper(coalesce(v_me.role, '')) <> 'ADMIN' THEN
    RETURN jsonb_build_object('success', false, 'error', 'forbidden');
  END IF;

  DELETE FROM public.staff_signatures WHERE staff_id = p_staff_id RETURNING * INTO v_sig;
  IF v_sig.staff_id IS NOT NULL THEN
    INSERT INTO public.staff_signature_history (staff_id, version, sha256, action, acted_by)
    VALUES (p_staff_id, v_sig.version, v_sig.sha256, 'CLEARED', v_me.id);
  END IF;
  RETURN jsonb_build_object('success', true);
END;
$$;

GRANT EXECUTE ON FUNCTION public.fms_get_signature(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_save_signature(text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fms_admin_clear_signature(text, text) TO anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.fms_session_staff(text) FROM anon, authenticated;
