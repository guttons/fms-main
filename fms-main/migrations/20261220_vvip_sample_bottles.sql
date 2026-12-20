-- ============================================================================
-- MACL FMS VVIP Sample Bottle Monitoring Table
-- Migration Date: 2026-12-20
-- Supports:
--   - Tracking sample bottles issued for VVIP flights (Bottle #, Flight No,
--     VVIP Details, Given To, Duty Incharge, Fuel Check Time, Status)
--   - Lifecycle: ISSUED -> RETURNED / RETAINED / DISPOSED
--   - Realtime sync across Shift Briefing & Duty In-Charge devices
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.vvip_sample_bottles (
  id                 TEXT PRIMARY KEY,
  operational_date   DATE NOT NULL,
  shift              TEXT NOT NULL CHECK (shift IN ('Morning', 'Evening', 'Night')),
  bottle_number      TEXT NOT NULL,
  flight_number      TEXT NOT NULL,
  vvip_details       TEXT NOT NULL,
  given_to           TEXT NOT NULL,
  duty_incharge_id   TEXT,
  duty_incharge_name TEXT NOT NULL,
  fuel_check_time    TEXT,
  status             TEXT NOT NULL DEFAULT 'ISSUED'
                     CHECK (status IN ('ISSUED', 'RETURNED', 'RETAINED', 'DISPOSED')),
  issued_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  returned_at        TIMESTAMPTZ,
  returned_by        TEXT,
  notes              TEXT,
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vvip_bottles_date_shift
  ON public.vvip_sample_bottles (operational_date DESC, shift);

CREATE INDEX IF NOT EXISTS idx_vvip_bottles_status_issued
  ON public.vvip_sample_bottles (status, issued_at DESC);

ALTER TABLE public.vvip_sample_bottles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on vvip_sample_bottles" ON public.vvip_sample_bottles;
CREATE POLICY "Service role full access on vvip_sample_bottles"
  ON public.vvip_sample_bottles
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "FMS staff access on vvip_sample_bottles" ON public.vvip_sample_bottles;
CREATE POLICY "FMS staff access on vvip_sample_bottles"
  ON public.vvip_sample_bottles
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'vvip_sample_bottles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.vvip_sample_bottles;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
