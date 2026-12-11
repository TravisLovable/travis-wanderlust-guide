-- 1) Brief phrasing log: template vs AI wording and the validator result.
ALTER TABLE public.brief_logs
  ADD COLUMN IF NOT EXISTS template_text text,
  ADD COLUMN IF NOT EXISTS ai_text       text,
  ADD COLUMN IF NOT EXISTS ai_valid      boolean,
  ADD COLUMN IF NOT EXISTS ai_errors     jsonb,
  ADD COLUMN IF NOT EXISTS shown         text CHECK (shown IN ('ai', 'template'));

-- 2) Seasonal phenomena in civic_rules (cherry blossom, Golden Week, monsoon,
--    summer closures, Ramadan). Schema only: rows are added after approval.
--
--    annual_window: recurs every year between window_start_md and window_end_md
--                   ('MM-DD'); may wrap the new year.
--    dated_window:  year-specific dates in civic_rule_windows (e.g. Ramadan,
--                   which moves with the lunar calendar).
ALTER TABLE public.civic_rules DROP CONSTRAINT IF EXISTS civic_rules_trigger_check;
ALTER TABLE public.civic_rules
  ADD CONSTRAINT civic_rules_trigger_check
  CHECK (trigger IN ('national_election_day', 'annual_window', 'dated_window'));

ALTER TABLE public.civic_rules
  ADD COLUMN IF NOT EXISTS window_start_md text CHECK (window_start_md ~ '^\d{2}-\d{2}$'),
  ADD COLUMN IF NOT EXISTS window_end_md   text CHECK (window_end_md ~ '^\d{2}-\d{2}$'),
  -- Limit to these places (city or region names); NULL = the whole country.
  ADD COLUMN IF NOT EXISTS places          text[],
  -- Traveler-facing body for seasonal rules. Placeholders: {country}, {window}.
  ADD COLUMN IF NOT EXISTS body            text;

CREATE TABLE IF NOT EXISTS public.civic_rule_windows (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id     uuid NOT NULL REFERENCES public.civic_rules (id) ON DELETE CASCADE,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  source_url  text NOT NULL,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX IF NOT EXISTS civic_rule_windows_rule_idx ON public.civic_rule_windows (rule_id, start_date);

ALTER TABLE public.civic_rule_windows ENABLE ROW LEVEL SECURITY;
CREATE POLICY "civic_rule_windows_read" ON public.civic_rule_windows FOR SELECT USING (true);
