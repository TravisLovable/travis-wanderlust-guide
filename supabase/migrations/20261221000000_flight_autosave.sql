-- Flights are now attached automatically ("Added to your X trip. Reply
-- 'wrong' if that's not right."). The intake row stays as 'saved' so "wrong"
-- can undo it, then 'picking' while the traveler chooses the right trip.
ALTER TABLE public.flight_intake_pending DROP CONSTRAINT IF EXISTS flight_intake_pending_status_check;
ALTER TABLE public.flight_intake_pending ADD CONSTRAINT flight_intake_pending_status_check
  CHECK (status IN ('pending', 'confirmed', 'discarded', 'saved', 'picking'));
DROP INDEX IF EXISTS public.flight_intake_pending_user_idx;
CREATE INDEX IF NOT EXISTS flight_intake_pending_user_idx
  ON public.flight_intake_pending (user_id, created_at DESC) WHERE status IN ('pending', 'saved', 'picking');

-- Travel programs: add Mobile Passport Control (CBP's app; no expiry).
CREATE OR REPLACE FUNCTION public.valid_travel_programs(v jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT CASE WHEN jsonb_typeof(v) <> 'object' THEN false ELSE NOT EXISTS (
    SELECT 1 FROM jsonb_each(v) e
    WHERE e.key NOT IN ('global_entry', 'precheck', 'clear', 'nexus', 'mpc')
       OR CASE WHEN jsonb_typeof(e.value) <> 'object' THEN true
               ELSE (e.value - 'expires') <> '{}'::jsonb
                 OR (e.value ? 'expires' AND jsonb_typeof(e.value->'expires') <> 'null'
                     AND (jsonb_typeof(e.value->'expires') <> 'string'
                          OR (e.value->>'expires') !~ '^\d{4}-(0[1-9]|1[0-2])$'))
          END
  ) END;
$fn$;
