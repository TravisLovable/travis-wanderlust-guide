-- Texting assistant v1 (Sendblue / iMessage).
--
-- Builds on the onboarding columns that already exist on public.users:
--   phone (digits, local part), phone_country_code ('+1'), sms_opt_in, sms_opt_in_at.
-- Adds: a normalized E.164 number for matching inbound senders, opt-in source,
-- opt-out timestamp, a messages log, and a phone-level suppression list so STOP
-- is honored even for numbers with no Travis profile.

-- 1. Profile columns -----------------------------------------------------------

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS phone_e164 text
    GENERATED ALWAYS AS (
      CASE
        WHEN phone IS NULL OR regexp_replace(phone, '\D', '', 'g') = '' THEN NULL
        WHEN phone_country_code IS NULL OR regexp_replace(phone_country_code, '\D', '', 'g') = '' THEN NULL
        ELSE '+' || regexp_replace(phone_country_code, '\D', '', 'g')
                 || regexp_replace(phone, '\D', '', 'g')
      END
    ) STORED,
  ADD COLUMN IF NOT EXISTS sms_opt_in_source text NULL,
  ADD COLUMN IF NOT EXISTS sms_opted_out_at timestamptz NULL;

COMMENT ON COLUMN public.users.phone_e164 IS
  'Generated: full E.164 number from phone_country_code + phone. Used to match inbound texts.';
COMMENT ON COLUMN public.users.sms_opt_in_source IS
  'Where texting consent came from: onboarding | inbound_text | keyword_start.';
COMMENT ON COLUMN public.users.sms_opted_out_at IS
  'Set when the user texts STOP. While set, Travis never texts this user.';

-- Not unique: existing rows may share a number. Lookup treats >1 match as unknown.
CREATE INDEX IF NOT EXISTS users_phone_e164_idx ON public.users (phone_e164)
  WHERE phone_e164 IS NOT NULL;

-- 2. Messages log --------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  phone_e164 text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  body text NOT NULL DEFAULT '',
  sendblue_message_id text NULL,     -- Sendblue "message_handle"
  sendblue_line text NULL,           -- the Sendblue number used
  status text NULL,                  -- Sendblue status / our own (e.g. 'blocked_opted_out')
  error text NULL,
  kind text NOT NULL DEFAULT 'chat', -- chat | keyword | signup_prompt | alert
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Sendblue delivers webhooks at least once: dedupe inbound by message handle.
CREATE UNIQUE INDEX IF NOT EXISTS messages_inbound_handle_key
  ON public.messages (sendblue_message_id)
  WHERE direction = 'inbound' AND sendblue_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS messages_phone_created_idx ON public.messages (phone_e164, created_at DESC);
CREATE INDEX IF NOT EXISTS messages_user_created_idx ON public.messages (user_id, created_at DESC);

-- Service role only (Edge Functions). No client policies in v1.
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- 3. Phone-level opt-out list ---------------------------------------------------

CREATE TABLE IF NOT EXISTS public.sms_suppressions (
  phone_e164 text PRIMARY KEY,
  opted_out_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'keyword_stop'
);
ALTER TABLE public.sms_suppressions ENABLE ROW LEVEL SECURITY;
