-- Server-side cache for the results page (trip-facts, travis-insights).
--
-- One row per source + inputs, e.g. "visa:v1:US|PT|<user>|<trip>", with its
-- own expiry: visa 24h, weather 3h, currency 3h, events / Ground 24h, and the
-- brief until its inputs change (the key is a hash of them; 7-day backstop).
-- Service role only (Edge Functions); no client access.
CREATE TABLE IF NOT EXISTS public.trip_cache (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trip_cache_expires_idx ON public.trip_cache (expires_at);
ALTER TABLE public.trip_cache ENABLE ROW LEVEL SECURITY; -- no policies: service role only

COMMENT ON TABLE public.trip_cache IS
  'Results-page cache: source responses keyed by inputs, each with its own expiry. Written by trip-facts and travis-insights.';

-- Expired rows are skipped on read; sweep them daily so the table stays small.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('trip-cache-sweep') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'trip-cache-sweep');
    PERFORM cron.schedule('trip-cache-sweep', '17 4 * * *', $c$DELETE FROM public.trip_cache WHERE expires_at < now()$c$);
  END IF;
END $$;
