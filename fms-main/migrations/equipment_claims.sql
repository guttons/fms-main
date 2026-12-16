-- Equipment claim tracking (QR scan -> unit follows the crew's GPS)
-- staff.current_vehicle_id already exists (staff_activity.sql); the claim is stored there.
-- This only adds an index so the live map / reports can query active claims quickly.
CREATE INDEX IF NOT EXISTS idx_staff_current_vehicle
  ON public.staff(current_vehicle_id)
  WHERE current_vehicle_id IS NOT NULL;

-- EQUIPMENT_CLAIMED / EQUIPMENT_RELEASED events are written to public.staff_activity_log
-- (activity_data = {"equipmentId": "RF-04", "name": "..."}), giving a full audit trail.
