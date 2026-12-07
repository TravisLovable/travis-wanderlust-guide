-- "On the ground" civic context, phase 1: deterministic sources only.
--
--   travel_advisories          US State Dept advisory per destination (cached daily)
--   travel_advisory_history    every level/publication seen, to detect changes later
--   country_travel_info        State Dept "Local laws" + "Safety" sections (cached daily)
--   civic_rules                curated, verified recurring rules (e.g. election-day alcohol bans)
--   elections                  election dates, filled manually for now (IFES ElectionGuide later)
--
-- All public, non-personal data: anyone may read; only the service role writes
-- (the on-the-ground Edge Function refreshes the caches).

-- ------------------------------------------------------------ advisories

CREATE TABLE IF NOT EXISTS public.travel_advisories (
  advisory_id      text PRIMARY KEY,               -- State Dept page id, e.g. 'col', 'xgz'
  country_code     text NOT NULL,                  -- ISO 3166-1 alpha-2 ('PS' for Gaza + West Bank)
  fips_code        text NOT NULL,                  -- State Dept tag, e.g. 'CO' (used for CountryTravelInformation)
  area_name        text NOT NULL,                  -- 'Colombia', 'Gaza'
  level            smallint NOT NULL CHECK (level BETWEEN 1 AND 4),
  title            text NOT NULL,                  -- 'Colombia - Level 3: Reconsider Travel'
  reason           text,                           -- first sentence of the summary (official wording)
  summary_html     text,
  url              text NOT NULL,
  published_at     timestamptz,
  source_updated_at timestamptz,
  fetched_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS travel_advisories_country_idx ON public.travel_advisories (country_code);

CREATE TABLE IF NOT EXISTS public.travel_advisory_history (
  id               bigserial PRIMARY KEY,
  advisory_id      text NOT NULL,
  country_code     text NOT NULL,
  level            smallint NOT NULL CHECK (level BETWEEN 1 AND 4),
  title            text NOT NULL,
  published_at     timestamptz,
  observed_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (advisory_id, level, published_at)
);
CREATE INDEX IF NOT EXISTS travel_advisory_history_country_idx
  ON public.travel_advisory_history (country_code, observed_at DESC);

-- ------------------------------------------------------- country information

CREATE TABLE IF NOT EXISTS public.country_travel_info (
  country_code     text PRIMARY KEY,               -- ISO alpha-2
  fips_code        text NOT NULL,
  area_name        text,
  local_laws       jsonb,                          -- [{heading, text}]
  safety           jsonb,                          -- [{heading, text}]
  source_url       text,
  source_last_updated text,                        -- as published, e.g. 'Last Updated: August 11, 2025'
  fetched_at       timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------ civic rules

CREATE TABLE IF NOT EXISTS public.civic_rules (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code     text NOT NULL,                  -- ISO alpha-2
  rule_type        text NOT NULL,                  -- e.g. 'alcohol_sales_ban'
  trigger          text NOT NULL CHECK (trigger IN ('national_election_day')),
  title            text NOT NULL,
  effect           text NOT NULL,                  -- what is restricted, as the source states it
  official_reason  text NOT NULL,                  -- the stated reason only, with its citation
  what_to_do       text,
  -- Window relative to 00:00 local time on the trigger date
  -- (e.g. -6 = 6:00 pm the day before; 36 = 12:00 noon the day after).
  window_start_offset_hours integer NOT NULL DEFAULT 0,
  window_end_offset_hours   integer NOT NULL DEFAULT 24,
  window_note      text,                           -- e.g. hours vary per election decree
  source_name      text NOT NULL,
  source_url       text NOT NULL,
  last_verified    date NOT NULL,
  active           boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (window_end_offset_hours > window_start_offset_hours)
);
CREATE INDEX IF NOT EXISTS civic_rules_country_idx ON public.civic_rules (country_code) WHERE active;

-- --------------------------------------------------------------- elections

CREATE TABLE IF NOT EXISTS public.elections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code     text NOT NULL,                  -- ISO alpha-2
  election_date    date NOT NULL,                  -- local date of the vote
  election_type    text NOT NULL,                  -- e.g. 'Presidential (first round)'
  scope            text NOT NULL DEFAULT 'national' CHECK (scope IN ('national', 'regional', 'local')),
  source_name      text,
  source_url       text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country_code, election_date, election_type)
);
CREATE INDEX IF NOT EXISTS elections_country_date_idx ON public.elections (country_code, election_date);

COMMENT ON TABLE public.elections IS
  'Election dates, entered manually for now (IFES ElectionGuide once licensed). National elections trigger civic_rules with trigger = national_election_day.';

-- ----------------------------------------------------------------- access

ALTER TABLE public.travel_advisories       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.travel_advisory_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.country_travel_info     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.civic_rules             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.elections               ENABLE ROW LEVEL SECURITY;

CREATE POLICY "travel_advisories_read"       ON public.travel_advisories       FOR SELECT USING (true);
CREATE POLICY "travel_advisory_history_read" ON public.travel_advisory_history FOR SELECT USING (true);
CREATE POLICY "country_travel_info_read"     ON public.country_travel_info     FOR SELECT USING (true);
CREATE POLICY "civic_rules_read"             ON public.civic_rules             FOR SELECT USING (active);
CREATE POLICY "elections_read"               ON public.elections               FOR SELECT USING (true);

-- ------------------------------------------------------------------- seed

-- Colombia: ley seca on national election days. Verified 2026-12-06 against
-- the decree text: Decreto 0188 de 2026 (Ministerio del Interior), art. 13,
-- "Ley seca": mayors "deberán prohibir y restringir la venta y consumo de
-- bebidas embriagantes, con el fin de mantener el orden público", 6:00 p.m.
-- Saturday 30 May to 12:00 noon Monday 1 June 2026 (31 May election). The
-- standing rule (Decreto 1066 de 2015, art. 2.2.4.1.2) decrees a ley seca for
-- every national and territorial election, with hours set per election.
-- Not seeded: "private homes allowed" / "applies to foreigners" — not stated
-- in the decree text; add once a source confirms them.
INSERT INTO public.civic_rules
  (country_code, rule_type, trigger, title, effect, official_reason, what_to_do,
   window_start_offset_hours, window_end_offset_hours, window_note,
   source_name, source_url, last_verified)
VALUES
  ('CO', 'alcohol_sales_ban', 'national_election_day',
   'Ley seca (election alcohol ban)',
   'Sale and consumption of alcoholic drinks is prohibited and restricted nationwide, enforced by each mayor''s decree.',
   'To maintain public order during the elections (Decreto 0188 de 2026, art. 13).',
   'Plan for no alcohol sales in shops, bars or restaurants during these hours.',
   -6, 36,
   'Hours from the 2026 decree (6:00 pm Saturday to 12:00 noon Monday); each election''s decree sets them.',
   'Ministerio del Interior, Decreto 0188 de 2026, art. 13',
   'https://dapre.presidencia.gov.co/normativa/normativa/DECRETO%20No.%200188%20DEL%2027%20DE%20FEBRERO%20DE%202026.pdf',
   DATE '2026-12-06')
ON CONFLICT DO NOTHING;
