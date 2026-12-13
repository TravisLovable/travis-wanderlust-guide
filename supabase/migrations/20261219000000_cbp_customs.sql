-- Customs (CBP passport control) wait times at US arrival airports, for the
-- "customs usually runs N–N min around [hour]" line. Source: CBP Airport Wait
-- Times, via the CC BY 4.0 open dataset digitalhen/us-airport-wait-times
-- (Hugging Face), refreshed weekly. Hourly averages per airport/terminal are
-- reduced to a typical range (25th–75th percentile) over the last 120 days.
-- Only airports/hours with enough data get a row; no row = nothing is said.

CREATE TABLE IF NOT EXISTS public.cbp_wait_stats (
  airport     text NOT NULL,                  -- IATA
  terminal    text NOT NULL,                  -- CBP terminal name, '*' = whole airport
  hour        smallint NOT NULL CHECK (hour BETWEEN 0 AND 23),  -- local arrival hour
  traveler    text NOT NULL CHECK (traveler IN ('us', 'non_us')),
  p25         smallint NOT NULL,
  p50         smallint NOT NULL,
  p75         smallint NOT NULL,
  samples     integer NOT NULL,               -- days with data in that hour
  data_from   date NOT NULL,
  data_to     date NOT NULL,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (airport, terminal, hour, traveler)
);
ALTER TABLE public.cbp_wait_stats ENABLE ROW LEVEL SECURITY;

-- Travel programs (Global Entry, TSA PreCheck, CLEAR, NEXUS) with optional
-- expiry month. Key present = has the program. No member numbers.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS travel_programs jsonb NOT NULL DEFAULT '{}'::jsonb;
-- Shape rule lives in a function: Postgres doesn't allow subqueries directly
-- in a CHECK. Only known programs, each an object with at most "expires"
-- (null or YYYY-MM) — so nothing else, like a member number, can be stored.
CREATE OR REPLACE FUNCTION public.valid_travel_programs(v jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  SELECT CASE WHEN jsonb_typeof(v) <> 'object' THEN false ELSE NOT EXISTS (
    SELECT 1 FROM jsonb_each(v) e
    WHERE e.key NOT IN ('global_entry', 'precheck', 'clear', 'nexus')
       OR CASE WHEN jsonb_typeof(e.value) <> 'object' THEN true
               ELSE (e.value - 'expires') <> '{}'::jsonb
                 OR (e.value ? 'expires' AND jsonb_typeof(e.value->'expires') <> 'null'
                     AND (jsonb_typeof(e.value->'expires') <> 'string'
                          OR (e.value->>'expires') !~ '^\d{4}-(0[1-9]|1[0-2])$'))
          END
  ) END;
$fn$;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_travel_programs_shape;
ALTER TABLE public.users ADD CONSTRAINT users_travel_programs_shape
  CHECK (public.valid_travel_programs(travel_programs));
COMMENT ON COLUMN public.users.travel_programs IS
  'Trusted traveler programs: {"global_entry":{"expires":"2028-03"},"precheck":{"expires":null},...}. No member numbers.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cbp-waits-weekly') THEN
    PERFORM cron.unschedule('cbp-waits-weekly');
  END IF;
END $$;

SELECT cron.schedule(
  'cbp-waits-weekly',
  '20 7 * * 1',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/cbp-waits',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := jsonb_build_object('run', 'refresh'),
    timeout_milliseconds := 120000
  );
  $$
);
