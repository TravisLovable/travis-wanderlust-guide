-- Ground live layer + "Coming home" check.
--
-- ground_live_checks: one row per place + date window searched (live search
-- for security events, official closure/traffic warnings, strikes, airport
-- disruptions; NWS warnings for US places). Items are kept only if their
-- sources were in the search results and meet the sourcing rule (an official
-- source, or two credible outlets). Service role only.
CREATE TABLE IF NOT EXISTS public.ground_live_checks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  place_key   text NOT NULL,
  place       jsonb NOT NULL,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  ok          boolean NOT NULL,
  items       jsonb NOT NULL DEFAULT '[]'::jsonb,
  rejected    jsonb NOT NULL DEFAULT '[]'::jsonb,
  searches    int NOT NULL DEFAULT 0,
  error       text
);
CREATE INDEX IF NOT EXISTS ground_live_checks_lookup ON public.ground_live_checks (place_key, start_date, end_date, checked_at DESC);
ALTER TABLE public.ground_live_checks ENABLE ROW LEVEL SECURITY;

-- Items the traveler has already been told about on this trip (by text), keyed
-- like the alert baseline: { "<key>": "<iso time shown>" }. Alerts skip them.
ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS seen_items jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS coming_home_checked_at timestamptz;
