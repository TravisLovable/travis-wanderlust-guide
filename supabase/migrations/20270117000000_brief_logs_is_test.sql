-- Test accounts: their page views still log a brief (so briefs stay testable
-- end to end), but tagged, so reports exclude them and they clear in one step:
--   delete from public.brief_logs where is_test;
-- Which accounts are test accounts is set in the database (users.is_test),
-- never in this public repo.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
ALTER TABLE public.brief_logs ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS brief_logs_is_test_idx ON public.brief_logs (is_test) WHERE is_test;
