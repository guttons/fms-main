-- ============================================================================
-- MACL FMS Shift Briefing Handover Sign-Off, Signed PDF Archive & Carry-Forward
-- Migration Date: 2026-12-20
-- Supports:
--   1. Dual Duty In-Charge Sign-Off (Outgoing Shift + Incoming Shift)
--   2. Signed Briefing Sheet PDF storage directly in PostgreSQL (pdf_base64)
--      plus optional Supabase Storage bucket mirror (`briefing-sheets`)
--   3. Carried-forward delayed / ongoing / incomplete flight snapshot archive
--   4. Counter-sign password verification RPC (`fms_verify_handover_signer`)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.shift_briefing_handovers (
  id                          TEXT PRIMARY KEY,
  operational_date            DATE NOT NULL,
  shift                       TEXT NOT NULL CHECK (shift IN ('Morning', 'Evening', 'Night')),
  previous_shift_date         DATE,
  previous_shift              TEXT CHECK (previous_shift IS NULL OR previous_shift IN ('Morning', 'Evening', 'Night')),
  status                      TEXT NOT NULL DEFAULT 'DRAFT'
                              CHECK (status IN ('DRAFT', 'PENDING_INCOMING', 'PENDING_OUTGOING', 'SIGNED')),
  revision                    INTEGER NOT NULL DEFAULT 1,

  -- Outgoing Shift Duty In-Charge Sign-Off
  outgoing_signer_id          TEXT,
  outgoing_signer_name        TEXT,
  outgoing_signer_rc          TEXT,
  outgoing_signer_designation TEXT,
  outgoing_signer_role        TEXT,
  outgoing_signer_shift_label TEXT,
  outgoing_verified_via       TEXT CHECK (outgoing_verified_via IS NULL OR outgoing_verified_via IN ('SESSION', 'COUNTER_SIGN_PASSWORD', 'COUNTER_SIGN_CANVAS')),
  outgoing_signature          TEXT,
  outgoing_signed_at          TIMESTAMPTZ,
  outgoing_notes              TEXT,

  -- Incoming Shift Duty In-Charge Sign-Off
  incoming_signer_id          TEXT,
  incoming_signer_name        TEXT,
  incoming_signer_rc          TEXT,
  incoming_signer_designation TEXT,
  incoming_signer_role        TEXT,
  incoming_signer_shift_label TEXT,
  incoming_verified_via       TEXT CHECK (incoming_verified_via IS NULL OR incoming_verified_via IN ('SESSION', 'COUNTER_SIGN_PASSWORD', 'COUNTER_SIGN_CANVAS')),
  incoming_signature          TEXT,
  incoming_signed_at          TIMESTAMPTZ,
  incoming_notes              TEXT,

  -- Deterministic snapshot & carried-forward flights at sign-off time
  briefing_snapshot           JSONB NOT NULL DEFAULT '{}'::jsonb,
  carried_forward_flights     JSONB NOT NULL DEFAULT '[]'::jsonb,

  -- Archived Signed PDF (stored directly in DB as base64 %PDF-1.4 binary + optional Storage mirror)
  pdf_filename                TEXT,
  pdf_base64                  TEXT,
  pdf_storage_path            TEXT,
  pdf_size_bytes              INTEGER,
  pdf_sha256                  TEXT,
  pdf_generated_at            TIMESTAMPTZ,

  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sbh_op_date_shift
  ON public.shift_briefing_handovers (operational_date DESC, shift);

CREATE INDEX IF NOT EXISTS idx_sbh_status_updated
  ON public.shift_briefing_handovers (status, updated_at DESC);

-- Enable Row Level Security (matches MACL FMS RC-number session flow & service role pattern)
ALTER TABLE public.shift_briefing_handovers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on shift_briefing_handovers" ON public.shift_briefing_handovers;
CREATE POLICY "Service role full access on shift_briefing_handovers"
  ON public.shift_briefing_handovers
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "FMS staff access on shift_briefing_handovers" ON public.shift_briefing_handovers;
CREATE POLICY "FMS staff access on shift_briefing_handovers"
  ON public.shift_briefing_handovers
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

-- Enable Supabase Realtime so both Duty In-Charges see sign-offs live
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'shift_briefing_handovers'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.shift_briefing_handovers;
  END IF;
END $$;

-- Optional private Storage bucket mirror for signed PDF briefing sheets
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('briefing-sheets', 'briefing-sheets', false, 10485760, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "briefing_sheets_select" ON storage.objects;
CREATE POLICY "briefing_sheets_select"
  ON storage.objects
  FOR SELECT
  TO anon, authenticated, service_role
  USING (bucket_id = 'briefing-sheets');

DROP POLICY IF EXISTS "briefing_sheets_insert" ON storage.objects;
CREATE POLICY "briefing_sheets_insert"
  ON storage.objects
  FOR INSERT
  TO anon, authenticated, service_role
  WITH CHECK (bucket_id = 'briefing-sheets');

DROP POLICY IF EXISTS "briefing_sheets_update" ON storage.objects;
CREATE POLICY "briefing_sheets_update"
  ON storage.objects
  FOR UPDATE
  TO anon, authenticated, service_role
  USING (bucket_id = 'briefing-sheets')
  WITH CHECK (bucket_id = 'briefing-sheets');

-- ============================================================================
-- Counter-Sign Password Verification RPC (for same-desk dual handover sign-off)
-- Validates caller's active session token, verifies target Duty In-Charge's
-- password without mutating staff_sessions, and returns their enrolled signature.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fms_verify_handover_signer(
  p_token     TEXT,
  p_signer_id TEXT,
  p_password  TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_caller public.staff;
  v_signer public.staff;
  v_pwd    public.staff_passwords;
  v_sig    public.staff_signatures;
BEGIN
  v_caller := public.fms_session_staff(p_token);
  IF v_caller.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'unauthenticated');
  END IF;

  IF p_signer_id IS NULL OR trim(p_signer_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'missing_signer');
  END IF;

  IF p_password IS NULL OR length(p_password) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'missing_password');
  END IF;

  SELECT * INTO v_signer
  FROM public.staff
  WHERE id = trim(p_signer_id)
    AND lower(coalesce(status, 'active')) <> 'inactive'
  LIMIT 1;

  IF v_signer.id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'signer_not_found');
  END IF;

  SELECT * INTO v_pwd
  FROM public.staff_passwords
  WHERE staff_id = v_signer.id
  LIMIT 1;

  IF v_pwd.staff_id IS NULL OR NOT (v_pwd.password_hash LIKE '$2%') THEN
    RETURN jsonb_build_object('success', false, 'error', 'password_not_set');
  END IF;

  IF v_pwd.locked_until IS NOT NULL AND v_pwd.locked_until > now() THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'account_locked',
      'lockedUntil', v_pwd.locked_until
    );
  END IF;

  IF extensions.crypt(p_password, v_pwd.password_hash) <> v_pwd.password_hash THEN
    RETURN jsonb_build_object('success', false, 'error', 'invalid_password');
  END IF;

  SELECT * INTO v_sig
  FROM public.staff_signatures
  WHERE staff_id = v_signer.id
  LIMIT 1;

  RETURN jsonb_build_object(
    'success', true,
    'staff', public.fms_staff_to_json(v_signer),
    'hasSignature', (v_sig.staff_id IS NOT NULL),
    'signature', v_sig.signature_png
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fms_verify_handover_signer(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';
