-- Share button on the results page: a read-only snapshot of the brief the
-- sender saw, at /share/<id>. Holds no personal data beyond the passport
-- country the brief was written for. Expires after 60 days.

CREATE TABLE IF NOT EXISTS public.shared_briefs (
  id                text PRIMARY KEY,               -- random, unguessable
  user_id           uuid REFERENCES public.users(id) ON DELETE CASCADE,
  destination_name  text NOT NULL,
  country_name      text,
  country_code      text,
  start_date        date NOT NULL,
  end_date          date NOT NULL,
  brief_text        text NOT NULL CHECK (char_length(brief_text) <= 2000),
  passport_label    text,                           -- "US passport"
  checked_at        timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL DEFAULT now() + interval '60 days'
);
CREATE INDEX IF NOT EXISTS shared_briefs_user_idx ON public.shared_briefs (user_id, created_at DESC);
ALTER TABLE public.shared_briefs ENABLE ROW LEVEL SECURITY;
-- Reads and writes go through the share-brief Edge Function.
