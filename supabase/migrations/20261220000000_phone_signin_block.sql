-- Block phone sign-in for a number that's on an email-login profile.
-- Onboarding phone numbers aren't verified, so we never attach a phone login
-- to an existing profile; signing in by phone would instead create a second
-- profile with the same number, and Travis ignores texts from numbers with
-- two profiles. The sign-in screen calls this before sending a code.
-- Returns true only when the number belongs to a profile whose login has no
-- phone (or a different one). A number already used by a phone login → false
-- (that's a normal sign-in).
CREATE OR REPLACE FUNCTION public.phone_signin_blocked(p_phone text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    LEFT JOIN auth.users a ON a.id = u.auth_id
    WHERE u.phone_e164 = '+' || regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')
      AND coalesce(regexp_replace(a.phone, '\D', '', 'g'), '') <> regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')
  );
$$;
REVOKE ALL ON FUNCTION public.phone_signin_blocked(text) FROM public;
GRANT EXECUTE ON FUNCTION public.phone_signin_blocked(text) TO anon, authenticated;
