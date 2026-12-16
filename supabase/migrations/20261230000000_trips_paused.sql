-- Monitored trips can be paused from the app (row toggle) or by text
-- ("stop watching Lisbon"). Paused: the trip stays listed, but no alerts and
-- no background checks run for it (trip-alerts and flight-watch only take
-- 'watching'). Turning it back on sets 'watching' again.
ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS trips_status_check;
ALTER TABLE public.trips ADD CONSTRAINT trips_status_check
  CHECK (status IN ('watching', 'paused', 'past', 'removed'));

-- Paused trips also become 'past' once they're over.
CREATE OR REPLACE FUNCTION public.mark_past_trips()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH done AS (
    UPDATE public.trips
       SET status = 'past', updated_at = now()
     WHERE status IN ('watching', 'paused')
       AND end_date < ((now() AT TIME ZONE 'utc')::date - 1)
    RETURNING 1
  )
  SELECT count(*)::integer FROM done;
$$;

REVOKE ALL ON FUNCTION public.mark_past_trips() FROM PUBLIC, anon, authenticated;
