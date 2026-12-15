-- One profile per phone number.
--
-- Travis matches inbound texts by users.phone_e164 and ignores numbers that sit
-- on two profiles. phone_signin_blocked (20261220) only guards phone SIGN-IN;
-- onboarding saves a typed (unverified) number with no check, so two email
-- logins could both hold one number. This closes that path:
--   1. phone_in_use(): onboarding asks before saving a number.
--   2. A unique index, so no path (app, SQL, future code) can create a
--      duplicate. redeemLinkCode already clears the number from other profiles
--      before saving it; sync_phone_from_auth swallows errors, so sign-in never
--      breaks on it.

-- Same normalisation as the generated phone_e164 column.
CREATE OR REPLACE FUNCTION public.phone_in_use(p_country_code text, p_phone text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') = ''
      OR regexp_replace(coalesce(p_country_code, ''), '\D', '', 'g') = '' THEN false
    ELSE EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.phone_e164 = '+' || regexp_replace(p_country_code, '\D', '', 'g') || regexp_replace(p_phone, '\D', '', 'g')
        AND u.auth_id IS DISTINCT FROM auth.uid()
    )
  END;
$$;
REVOKE ALL ON FUNCTION public.phone_in_use(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.phone_in_use(text, text) TO authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS users_phone_e164_unique
  ON public.users (phone_e164) WHERE phone_e164 IS NOT NULL;
