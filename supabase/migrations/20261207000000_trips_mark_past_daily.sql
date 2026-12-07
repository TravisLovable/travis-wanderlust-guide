-- Watched trips become 'past' once they're over, so alerts and "Watching"
-- lists only cover upcoming trips. A trip counts as over the day after its
-- end_date has passed everywhere (end_date < today UTC − 1 day), so a trip
-- ending today in any time zone is never closed early.

CREATE OR REPLACE FUNCTION public.mark_past_trips()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH done AS (
    UPDATE public.trips
       SET status = 'past', updated_at = now()
     WHERE status = 'watching'
       AND end_date < ((now() AT TIME ZONE 'utc')::date - 1)
    RETURNING 1
  )
  SELECT count(*)::integer FROM done;
$$;

REVOKE ALL ON FUNCTION public.mark_past_trips() FROM PUBLIC, anon, authenticated;

-- Daily at 06:30 UTC (re-runnable: drop any earlier schedule first).
SELECT cron.unschedule('trips-mark-past-daily')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'trips-mark-past-daily');
SELECT cron.schedule('trips-mark-past-daily', '30 6 * * *', $$SELECT public.mark_past_trips();$$);

-- Catch up on trips that already ended.
SELECT public.mark_past_trips();
