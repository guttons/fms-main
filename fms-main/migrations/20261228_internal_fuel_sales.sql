-- ============================================================================
-- MACL FMS Internal Fuel Sales (Departmental Transfers)
-- Migration Date: 2026-12-28
-- Supports:
--   - Logging internal fuel sales to MACL departments (HVAC, Electrical,
--     Water Supply, Power House, etc.)
--   - Jet A-1 (ITP Managers & Admin)
--   - Diesel & Petrol (Depot Operators, Depot Managers & Admin)
--   - Optional EQ (equipment_id) and EQ Operator (eq_operator) defaulting to '-'
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.internal_fuel_sales (
  id                  TEXT PRIMARY KEY,
  delivery_number     TEXT NOT NULL,
  operational_date    DATE NOT NULL,
  customer_name       TEXT NOT NULL DEFAULT 'MACL',
  department          TEXT NOT NULL,
  fuel_type           TEXT NOT NULL CHECK (fuel_type IN ('JET_A1', 'DIESEL', 'PETROL')),
  source_station      TEXT DEFAULT 'ITP' CHECK (source_station IN ('ITP', 'LFS', 'AFS', 'DEPOT')),
  equipment_id        TEXT DEFAULT '-',
  method              TEXT NOT NULL DEFAULT 'CREDIT' CHECK (method IN ('CREDIT', 'INTERNAL')),
  service             TEXT NOT NULL DEFAULT 'DOM' CHECK (service IN ('DOM', 'INTERNAL')),
  volume              DOUBLE PRECISION NOT NULL CHECK (volume > 0),
  eq_operator         TEXT DEFAULT '-',
  officer             TEXT NOT NULL,
  remarks             TEXT,
  external_log_id     TEXT,
  external_log_source TEXT,
  created_by_id       TEXT,
  created_by_name     TEXT,
  created_by_role     TEXT,
  is_deleted          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_internal_fuel_sales_date_fuel
  ON public.internal_fuel_sales (operational_date DESC, fuel_type)
  WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_internal_fuel_sales_department
  ON public.internal_fuel_sales (department)
  WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_internal_fuel_sales_delivery
  ON public.internal_fuel_sales (delivery_number)
  WHERE is_deleted = FALSE;

ALTER TABLE public.internal_fuel_sales ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on internal_fuel_sales" ON public.internal_fuel_sales;
CREATE POLICY "Service role full access on internal_fuel_sales"
  ON public.internal_fuel_sales
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "FMS staff access on internal_fuel_sales" ON public.internal_fuel_sales;
CREATE POLICY "FMS staff access on internal_fuel_sales"
  ON public.internal_fuel_sales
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
      AND tablename = 'internal_fuel_sales'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.internal_fuel_sales;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
