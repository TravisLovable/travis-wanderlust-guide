-- Flight-status watching for flights on watched trips (step 2 of "What this
-- changes"). Starts when a flight is added. Checks: daily until 3 days out,
-- every 3 h until 24 h out, then AeroDataBox webhooks (plus a 3-hourly safety
-- check; every 30 min if no webhook) through landing. Changes are RECORDED in
-- flight_events; no texts yet (the "What this changes" text is step 3).

ALTER TABLE public.trip_flights
  ADD COLUMN IF NOT EXISTS next_check_at   timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS watch_done      boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS webhook_id      text,
  ADD COLUMN IF NOT EXISTS misses          integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS trip_flights_due_idx ON public.trip_flights (next_check_at) WHERE NOT watch_done;

CREATE TABLE IF NOT EXISTS public.flight_events (
  id          bigserial PRIMARY KEY,
  flight_id   uuid NOT NULL REFERENCES public.trip_flights(id) ON DELETE CASCADE,
  trip_id     uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('cancelled', 'cancelled_uncertain', 'diverted', 'retimed', 'delayed',
                                            'terminal_changed', 'route_changed', 'not_found', 'departed', 'arrived')),
  material    boolean NOT NULL,              -- feeds "What this changes"
  detail      jsonb NOT NULL DEFAULT '{}',
  event_key   text NOT NULL,                 -- dedupe: same change isn't recorded twice
  via         text NOT NULL CHECK (via IN ('poll', 'webhook')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (flight_id, event_key)
);
CREATE INDEX IF NOT EXISTS flight_events_trip_idx ON public.flight_events (trip_id, created_at DESC);
ALTER TABLE public.flight_events ENABLE ROW LEVEL SECURITY;

-- AeroDataBox usage log, to see real unit burn against the plan.
CREATE TABLE IF NOT EXISTS public.adb_usage (
  day     date NOT NULL,
  kind    text NOT NULL,                     -- 'status' (2 units) | 'webhook_credit' (1) | 'refill'
  units   integer NOT NULL DEFAULT 0,
  calls   integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);
ALTER TABLE public.adb_usage ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.adb_usage_add(p_kind text, p_units integer)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.adb_usage (day, kind, units, calls) VALUES (current_date, p_kind, p_units, 1)
  ON CONFLICT (day, kind) DO UPDATE SET units = adb_usage.units + EXCLUDED.units, calls = adb_usage.calls + 1;
$$;
REVOKE ALL ON FUNCTION public.adb_usage_add(text, integer) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'flight-watch-10min') THEN
    PERFORM cron.unschedule('flight-watch-10min');
  END IF;
END $$;

SELECT cron.schedule(
  'flight-watch-10min',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
           || '/functions/v1/flight-watch',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-sync-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'sync_secret')
    ),
    body := jsonb_build_object('run', 'poll'),
    timeout_milliseconds := 120000
  );
  $$
);
