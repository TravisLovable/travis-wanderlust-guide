-- Watched-trip change alerts (scheduled sender).
--
-- Hourly job -> trip-alerts Edge Function:
--   1. once a day per watched upcoming trip: re-check entry, Ground (civic,
--      seasonal, advisories), events, holidays and the passport check; compare
--      with the trip's alert baseline; queue one alert per material change.
--   2. every hour: deliver queued alerts within 9 am-8 pm in the traveler's
--      home time zone, max 2 per trip per day unless urgent.
-- Mode comes from the ALERTS_MODE function secret: anything but 'live' only
-- RECORDS the text (status 'recorded'); nothing is sent.

ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS alert_baseline jsonb,
  ADD COLUMN IF NOT EXISTS alert_checked_at timestamptz;

CREATE TABLE IF NOT EXISTS public.trip_alerts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id       uuid NOT NULL REFERENCES public.trips (id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  -- Dedup: one alert per change, e.g. 'advisory:2>3', 'ground+:No alcohol sales…:2026-05-30'.
  change_key    text NOT NULL,
  kind          text NOT NULL,
  urgent        boolean NOT NULL DEFAULT false,
  resolution    boolean NOT NULL DEFAULT false,  -- good news: urgency resolved / event dropped
  body          text NOT NULL CHECK (char_length(body) <= 320),
  detail        jsonb,                           -- before/after values behind the text
  status        text NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'recorded', 'sent', 'failed', 'skipped')),
  status_note   text,
  delivered_at  timestamptz,                     -- when recorded (record-only) or sent (live)
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, change_key)
);
CREATE INDEX IF NOT EXISTS trip_alerts_status_idx ON public.trip_alerts (status, created_at);
CREATE INDEX IF NOT EXISTS trip_alerts_trip_day_idx ON public.trip_alerts (trip_id, delivered_at);

ALTER TABLE public.trip_alerts ENABLE ROW LEVEL SECURITY; -- service role only

-- Hourly at :05. Uses the same Vault secrets as the visa sync job.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'trip-alerts-hourly') THEN
    PERFORM cron.unschedule('trip-alerts-hourly');
  END IF;
END $$;

SELECT cron.schedule(
  'trip-alerts-hourly',
  '5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/trip-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := jsonb_build_object('run', 'hourly'),
    timeout_milliseconds := 120000
  );
  $$
);
