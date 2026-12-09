-- Passport expiry (month + year only) for the brief's passport check, and the
-- blank-page requirement parsed from the State Department's country pages.

-- 'YYYY-MM'. Month precision on purpose; the check treats it as the 1st of the
-- month (conservative). No passport number is ever stored.
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS passport_expires text
    CHECK (passport_expires ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  -- Set when the one-time "add your passport expiry" prompt was shown.
  ADD COLUMN IF NOT EXISTS passport_expiry_prompted_at timestamptz;

COMMENT ON COLUMN public.users.passport_expires IS
  'Passport expiry as YYYY-MM (month + year only). Optional. Used to check each trip''s passport-validity rule.';
COMMENT ON COLUMN public.users.passport_expiry_prompted_at IS
  'When the one-time passport-expiry prompt was shown on a search.';

-- Parsed from entry_exit_requirements (US State Department; applies to US passports).
ALTER TABLE public.country_travel_info
  ADD COLUMN IF NOT EXISTS passport_blank_pages integer,
  ADD COLUMN IF NOT EXISTS passport_blank_pages_consecutive boolean,
  ADD COLUMN IF NOT EXISTS passport_blank_pages_text text,
  -- NULL = row cached before parsing existed; refetched on next read.
  ADD COLUMN IF NOT EXISTS entry_parsed_at timestamptz;
