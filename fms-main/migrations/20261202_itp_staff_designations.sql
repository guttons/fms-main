-- ============================================================================
-- MACL Fuel Management System — Official ITP Staff Designations Sync
-- Source: ITP Operations Log Entry - login.csv (lines 54-130, 77 ITP staff)
--
-- SAFETY GUARANTEE:
--   - Updates ONLY `designation` on `public.staff`.
--   - NEVER modifies `role`, `status`, or any RBAC assignment.
--   - Matches strictly by normalized `employee_id` (RC Number) so duplicate
--     names in Depot (e.g. Ahmed Ibrahim 12449, Ali Ibrahim 14657) are untouched.
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'staff'
      AND column_name = 'designation'
  ) THEN
    ALTER TABLE public.staff ADD COLUMN designation TEXT;
  END IF;
END $$;

WITH itp_designations(rc_no, title) AS (
  VALUES
    ('A-3046', 'Manager, Into-Plane Operations'),
    ('A-3968', 'Senior Executive, Into-Plane'),
    ('A-3162', 'Senior Executive, Into-Plane'),
    ('A-2708', 'Senior Executive, Into-Plane'),
    ('A-3047', 'Senior Executive, Into-Plane'),
    ('A-5384', 'Senior Executive, Fuelling'),
    ('A-1361', 'Senior Supervisor, Refueller'),
    ('1972', 'Senior Supervisor, Refueller'),
    ('A-1159', 'Senior Supervisor, Refueller'),
    ('A-6102', 'Executive, Fuelling'),
    ('A-3292', 'Executive, ITP Dispatch'),
    ('A-3639', 'Senior Officer, Fueling'),
    ('A-6600', 'Senior Officer, Fueling'),
    ('A-3054', 'Senior Technician, Refueller'),
    ('A-2662', 'Senior Technician, Refueller'),
    ('A-2709', 'Senior Technician, Refueller'),
    ('A-4707', 'Senior Technician, Refueller'),
    ('A-6155', 'Officer, Fuelling'),
    ('A-6606', 'Assistant Officer, Fueling'),
    ('A-7881', 'Assistant Officer, Fueling'),
    ('A-7000', 'Assistant Officer, Fueling'),
    ('A-5989', 'Assistant Officer, Fueling'),
    ('A-9117', 'Assistant Officer, Fueling'),
    ('A-8724', 'Assistant Officer, Fueling'),
    ('A-8027', 'Assistant Officer, Fueling'),
    ('A-7271', 'Assistant Officer, Fueling'),
    ('A-8276', 'Assistant Officer, Fueling'),
    ('A-6422', 'Assistant Officer, Fueling'),
    ('A-6252', 'Assistant Officer, Fueling'),
    ('A-9012', 'Assistant Officer, Fueling'),
    ('A-8026', 'Assistant Officer, Fueling'),
    ('A-5811', 'Assistant Officer, Fueling'),
    ('A-4716', 'Assistant Officer, Fueling'),
    ('A-7708', 'Assistant Officer, Fueling'),
    ('A-8810', 'Assistant Officer, Fueling'),
    ('A-8288', 'Assistant Officer, Fueling'),
    ('A-3287', 'Assistant Officer, Fueling'),
    ('A-7265', 'Assistant Officer, Fueling'),
    ('A-7302', 'Assistant Officer, Fueling'),
    ('A-9168', 'Assistant Officer, Fueling'),
    ('A-5438', 'Assistant Officer, Fueling'),
    ('A-7449', 'Assistant Officer, Fueling'),
    ('A-10608', 'Assistant Officer, Fueling'),
    ('A-10609', 'Assistant Officer, Fueling'),
    ('A-10785', 'Assistant Officer, Fueling'),
    ('A-6746', 'Assistant Officer, Fueling'),
    ('A-7323', 'Operator, Refueller'),
    ('A-6980', 'Operator, Refueller'),
    ('A-5582', 'Operator, Refueller'),
    ('A-6836', 'Operator, Refueller'),
    ('A-5055', 'Operator, Refueller'),
    ('A-8369', 'Operator, Refueller'),
    ('A-3036', 'Operator, Refueller'),
    ('A-7523', 'Officer, Fuelling'),
    ('A-9116', 'Operator, Refueller'),
    ('A-7282', 'Operator, Refueller'),
    ('A-8581', 'Operator, Refueller'),
    ('A-6780', 'Operator, Refueller'),
    ('472', 'Operator, Refueller'),
    ('A-5701', 'Operator, Refueller'),
    ('A-8387', 'Operator, Refueller'),
    ('A-8633', 'Operator, Refueller'),
    ('A-7483', 'Operator, Refueller'),
    ('A-6133', 'Operator, Refueller'),
    ('A-5728', 'Operator, Refueller'),
    ('A-3052', 'Operator, Refueller'),
    ('A-4718', 'Operator, Refueller'),
    ('A-3038', 'Operator, Refueller'),
    ('A-9043', 'Operator, Refueller'),
    ('A-3166', 'Operator, Refueller'),
    ('A-10607', 'Operator, Refueller'),
    ('A-10740', 'Operator, Refueller'),
    ('A-10739', 'Operator, Refueller'),
    ('A-10721', 'Operator, Refueller'),
    ('A-10985', 'Assistant Officer, Fueling'),
    ('A-10984', 'Assistant Officer, Fueling'),
    ('A-11072', 'Operator, Refueller')
)
UPDATE public.staff AS s
SET designation = d.title
FROM itp_designations AS d
WHERE UPPER(TRIM(s.employee_id)) = UPPER(d.rc_no);
