-- Flights read from a text (photo or typed) waiting for the traveler's YES.
-- Holds only verified flight facts; no image, names, seats, ticket numbers or
-- booking reference. Expires after 2 hours.

CREATE TABLE IF NOT EXISTS public.flight_intake_pending (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  legs        jsonb NOT NULL DEFAULT '[]',
  plan        jsonb,
  source      text NOT NULL CHECK (source IN ('photo', 'typed')),
  status      text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'discarded')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL DEFAULT now() + interval '2 hours'
);

CREATE INDEX IF NOT EXISTS flight_intake_pending_user_idx
  ON public.flight_intake_pending (user_id, created_at DESC) WHERE status = 'pending';

ALTER TABLE public.flight_intake_pending ENABLE ROW LEVEL SECURITY;
