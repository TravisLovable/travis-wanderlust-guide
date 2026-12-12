-- Airport security wait readings, recorded every 15 minutes to learn each
-- checkpoint's normal wait by weekday and hour. Nothing is texted from this
-- table yet; departure-day wait alerts come later and need 4 weeks of data.
--
-- Sources (live operator readings only; modelled estimates are never stored):
--   * Port of Seattle (SEA), per checkpoint, incl. whether PreCheck is open.
--   * Security Wait Times (securitywaittimes.com, CC BY 4.0): airport-level
--     readings where its figure comes from the airport operator's live feed.

CREATE TABLE IF NOT EXISTS public.airport_wait_readings (
  id            bigserial PRIMARY KEY,
  airport       text NOT NULL,                 -- IATA, e.g. 'SEA'
  checkpoint    text NOT NULL DEFAULT '*',     -- '*' = whole airport
  lane          text NOT NULL CHECK (lane IN ('standard', 'precheck')),
  minutes       integer CHECK (minutes >= 0 AND minutes < 600),
  is_open       boolean,
  precheck_open boolean,                       -- checkpoint-level, where published
  source        text NOT NULL,                 -- 'port_of_seattle' | 'securitywaittimes'
  read_at       timestamptz NOT NULL,          -- when the source took the reading
  recorded_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (airport, checkpoint, lane, read_at)
);

CREATE INDEX IF NOT EXISTS airport_wait_readings_lookup
  ON public.airport_wait_readings (airport, checkpoint, lane, read_at DESC);

ALTER TABLE public.airport_wait_readings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'airport-waits-15min') THEN
    PERFORM cron.unschedule('airport-waits-15min');
  END IF;
END $$;

SELECT cron.schedule(
  'airport-waits-15min',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/airport-waits',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := jsonb_build_object('run', 'record'),
    timeout_milliseconds := 60000
  );
  $$
);
