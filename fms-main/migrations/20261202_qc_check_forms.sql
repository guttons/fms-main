-- ============================================================================
-- MACL FMS Aviation Quality Control Check Forms Migration (2026-12-02)
-- Supports:
--   1. public.qc_equipment_checks — Daily Refueling Equipment Check Log (FORM NO: OM-001)
--      Separate workflows & review queues for Refuellers (RF) and Hydrant Dispensers (HD)
--      Includes Dhivehi (Faruma) / English / Bilingual mode & vehicle-specific points (RF-16/17 AdBlue)
--   2. public.qc_sampling_logs — Daily Aviation Fuel Sampling & QC Checks
--      - FORM NO: O-003-I (Refuelling Equipment Daily Sampling & QC Log Sheet — filled by ITP Officers)
--      - FORM NO: O-003   (Aviation Fuel Quality Control Check JET A-1 — filled by HD Operators)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.qc_equipment_checks (
  id TEXT PRIMARY KEY,
  operational_date DATE NOT NULL,
  shift TEXT NOT NULL DEFAULT 'Morning',
  equipment_id TEXT NOT NULL,
  equipment_category TEXT NOT NULL CHECK (equipment_category IN ('RF', 'HD', 'DT')),
  form_number TEXT NOT NULL DEFAULT 'OM-001',
  language_mode TEXT NOT NULL DEFAULT 'bilingual' CHECK (language_mode IN ('en', 'dv', 'bilingual')),
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  overall_status TEXT NOT NULL DEFAULT 'PASS' CHECK (overall_status IN ('PASS', 'DEFECT_REPORTED', 'HOLD')),
  defect_count INTEGER NOT NULL DEFAULT 0,
  defect_summary TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED')),
  assigned_operator_id TEXT,
  assigned_operator_name TEXT,
  checked_by_id TEXT,
  checked_by_name TEXT,
  checked_by_rc TEXT,
  checked_by_designation TEXT,
  checked_by_signature TEXT,
  checked_at TIMESTAMPTZ,
  reviewed_by_id TEXT,
  reviewed_by_name TEXT,
  reviewed_by_rc TEXT,
  reviewed_by_role TEXT,
  reviewed_by_signature TEXT,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  qc_unit_reviewed_by TEXT,
  qc_unit_reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qc_eq_checks_date ON public.qc_equipment_checks (operational_date DESC);
CREATE INDEX IF NOT EXISTS idx_qc_eq_checks_eq_date ON public.qc_equipment_checks (equipment_id, operational_date DESC);
CREATE INDEX IF NOT EXISTS idx_qc_eq_checks_cat_status ON public.qc_equipment_checks (equipment_category, status);

CREATE TABLE IF NOT EXISTS public.qc_sampling_logs (
  id TEXT PRIMARY KEY,
  form_type TEXT NOT NULL CHECK (form_type IN ('RF_OFFICER_O003I', 'HD_OPERATOR_O003')),
  form_number TEXT NOT NULL DEFAULT 'O-003-I',
  operational_date DATE NOT NULL,
  month_key TEXT NOT NULL,
  day_of_month INTEGER NOT NULL CHECK (day_of_month >= 1 AND day_of_month <= 31),
  shift TEXT NOT NULL DEFAULT 'Morning',
  check_time TEXT NOT NULL,
  equipment_id TEXT NOT NULL,
  equipment_category TEXT NOT NULL CHECK (equipment_category IN ('RF', 'HD')),
  check_code TEXT NOT NULL,
  tank_drain JSONB,
  filter_drain JSONB,
  hd_sample JSONB,
  observed_density NUMERIC(8, 4),
  observed_temp_c NUMERIC(6, 2),
  density_at_15c NUMERIC(8, 4),
  conductivity_cu NUMERIC(8, 2),
  overall_result TEXT NOT NULL DEFAULT 'C&B_PASS' CHECK (overall_result IN ('C&B_PASS', 'REFLUSHED_PASS', 'FAILED_HOLD')),
  remarks TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED')),
  assigned_staff_id TEXT,
  done_by_id TEXT,
  done_by_name TEXT,
  done_by_rc TEXT,
  done_by_designation TEXT,
  done_by_signature TEXT,
  done_at TIMESTAMPTZ,
  reviewed_by_id TEXT,
  reviewed_by_name TEXT,
  reviewed_by_rc TEXT,
  reviewed_by_role TEXT,
  reviewed_by_signature TEXT,
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT,
  qc_unit_reviewed_by TEXT,
  qc_unit_reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qc_sampling_date ON public.qc_sampling_logs (operational_date DESC);
CREATE INDEX IF NOT EXISTS idx_qc_sampling_eq_month ON public.qc_sampling_logs (equipment_id, month_key);
CREATE INDEX IF NOT EXISTS idx_qc_sampling_form_status ON public.qc_sampling_logs (form_type, status);

-- Enable Row Level Security (compatible with MACL FMS RC-number session flow & service role)
ALTER TABLE public.qc_equipment_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qc_sampling_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on qc_equipment_checks" ON public.qc_equipment_checks;
CREATE POLICY "Service role full access on qc_equipment_checks"
  ON public.qc_equipment_checks TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "FMS staff access on qc_equipment_checks" ON public.qc_equipment_checks;
CREATE POLICY "FMS staff access on qc_equipment_checks"
  ON public.qc_equipment_checks FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Service role full access on qc_sampling_logs" ON public.qc_sampling_logs;
CREATE POLICY "Service role full access on qc_sampling_logs"
  ON public.qc_sampling_logs TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "FMS staff access on qc_sampling_logs" ON public.qc_sampling_logs;
CREATE POLICY "FMS staff access on qc_sampling_logs"
  ON public.qc_sampling_logs FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Enable Supabase Realtime so Shift Briefing, Fleet Status, Equipment Status & QC Hub update instantaneously
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'qc_equipment_checks'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.qc_equipment_checks;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'qc_sampling_logs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.qc_sampling_logs;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
