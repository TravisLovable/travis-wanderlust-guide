-- One row per AI brief: every candidate insight with its scores, and what was
-- picked, so it's possible to see why the brief said what it said.
-- Written by the travis-insights Edge Function (service role); not readable by clients.

CREATE TABLE IF NOT EXISTS public.brief_logs (
  id            bigserial PRIMARY KEY,
  created_at    timestamptz NOT NULL DEFAULT now(),
  destination   text NOT NULL,
  country_code  text,
  start_date    date,
  end_date      date,
  brief         text NOT NULL,
  picked        jsonb NOT NULL DEFAULT '[]'::jsonb,
  candidates    jsonb NOT NULL DEFAULT '[]'::jsonb,
  threshold     integer
);
CREATE INDEX IF NOT EXISTS brief_logs_created_idx ON public.brief_logs (created_at DESC);

ALTER TABLE public.brief_logs ENABLE ROW LEVEL SECURITY;
-- No policies: only the service role (which bypasses RLS) reads or writes.
