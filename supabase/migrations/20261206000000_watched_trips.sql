-- Watched trips: the backbone for trip alerts.
--
-- A user watches a destination for specific dates (from the results page's
-- "Watch this trip" button, or by texting "watch Lisbon March 3-9").
-- `snapshot` is the baseline the alert phase compares against: entry status,
-- weather summary and events, taken from the same sources as the results page
-- at save time. Alert sending is not part of this migration.

CREATE TABLE IF NOT EXISTS public.trips (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  destination_name text NOT NULL,                 -- "Kathmandu"
  formatted_address text,                         -- "Kathmandu, Bagmati Province 44600, Nepal"
  place_id         text,                          -- Google place id when known
  country_code     text,                          -- ISO 3166-1 alpha-2
  latitude         double precision NOT NULL,
  longitude        double precision NOT NULL,
  start_date       date NOT NULL,
  end_date         date NOT NULL,
  status           text NOT NULL DEFAULT 'watching'
                   CHECK (status IN ('watching', 'past', 'removed')),
  source           text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'sms')),
  snapshot         jsonb,                         -- baseline for change detection
  snapshot_at      timestamptz,
  brief_text       text,                          -- the AI brief as shown at save time (web only)
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS trips_user_status_idx ON public.trips (user_id, status, start_date);
-- Alert phase scans upcoming watched trips.
CREATE INDEX IF NOT EXISTS trips_watching_start_idx ON public.trips (start_date) WHERE status = 'watching';

COMMENT ON TABLE public.trips IS
  'Trips a user watches (destination + dates). Written by the watch-trip and sendblue-inbound functions.';
COMMENT ON COLUMN public.trips.snapshot IS
  'Baseline at save time: {entry, weather, events} from the results-page sources. Alerts diff against this.';

ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;

-- Users read their own trips and can mark them removed. Inserts go through
-- the watch-trip function so every trip gets a snapshot.
CREATE POLICY "trips_select_own" ON public.trips
  FOR SELECT USING (user_id IN (SELECT id FROM public.users WHERE auth_id = auth.uid()));
CREATE POLICY "trips_update_own" ON public.trips
  FOR UPDATE USING (user_id IN (SELECT id FROM public.users WHERE auth_id = auth.uid()))
  WITH CHECK (user_id IN (SELECT id FROM public.users WHERE auth_id = auth.uid()));

-- One-time codes that link a phone to an account. The "Text Travis" button
-- pre-fills a text containing the code; when it arrives, the sending phone is
-- attached to the code's account (possession of the phone is the proof).
CREATE TABLE IF NOT EXISTS public.phone_link_codes (
  code        text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  trip_id     uuid REFERENCES public.trips(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '7 days',
  used_at     timestamptz,
  used_by_phone text
);
CREATE INDEX IF NOT EXISTS phone_link_codes_user_idx ON public.phone_link_codes (user_id);
ALTER TABLE public.phone_link_codes ENABLE ROW LEVEL SECURITY; -- service role only

-- A phone counts as linked once Travis has received a text from it.
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz NULL;
COMMENT ON COLUMN public.users.phone_verified_at IS
  'When Travis first received a text from phone_e164 for this user (proves the phone is theirs).';

-- Backfill: users who have already texted Travis from their number.
UPDATE public.users u
SET phone_verified_at = m.first_in
FROM (
  SELECT user_id, min(created_at) AS first_in
  FROM public.messages
  WHERE direction = 'inbound' AND user_id IS NOT NULL
  GROUP BY user_id
) m
WHERE m.user_id = u.id AND u.phone_verified_at IS NULL;
