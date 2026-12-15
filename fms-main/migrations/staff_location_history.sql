-- Location history for staff GPS (geofence-aware). current_location JSONB on staff
-- already holds lat/lng/accuracy/zone/inside_airport/trusted/heading/speed.
CREATE TABLE IF NOT EXISTS public.staff_location_history (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  staff_id TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  accuracy_m INTEGER,
  zone TEXT,
  inside_airport BOOLEAN,
  trusted BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_loc_hist_staff_time
  ON public.staff_location_history(staff_id, created_at DESC);

-- Optional: purge history older than 30 days (run via pg_cron or manually)
-- DELETE FROM public.staff_location_history WHERE created_at < now() - interval '30 days';
