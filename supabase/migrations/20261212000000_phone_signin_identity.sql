-- Phone sign-in -> texting identity.
--
-- When someone signs in by phone (#53), save the verified number on their
-- profile so the texting assistant recognizes them: users.phone_e164 is
-- generated from phone_country_code + phone, so those two are filled.
-- Supabase stores auth.users.phone as E.164 digits without "+", e.g.
-- "19133139406" -> phone_country_code '+1', phone '9133139406' -> '+19133139406'.
-- Sign-in accepts US/Canada (+1) numbers only, so anything else is left alone.
--
-- Texting consent is NOT implied by sign-in. It is applied only from an explicit
-- checkbox at phone sign-in, recorded on the auth user's metadata
-- (sms_consent_at, sms_consent_phone, sms_consent_source = 'phone_signin_consent'),
-- and only for the number that was verified. A STOP opt-out is never overridden.

CREATE OR REPLACE FUNCTION public.sync_phone_from_auth(p_auth_id uuid, p_overwrite_phone boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  a record;
  digits text;
  e164 text;
  consent_at timestamptz;
BEGIN
  SELECT phone, phone_confirmed_at, raw_user_meta_data INTO a FROM auth.users WHERE id = p_auth_id;
  IF NOT FOUND OR a.phone IS NULL OR a.phone_confirmed_at IS NULL THEN
    RETURN;
  END IF;
  digits := regexp_replace(a.phone, '\D', '', 'g');
  IF length(digits) <> 11 OR left(digits, 1) <> '1' THEN
    RETURN; -- not a +1 number; sign-in doesn't accept these
  END IF;
  e164 := '+' || digits;

  UPDATE public.users
     SET phone_country_code = '+1',
         phone = substr(digits, 2)
   WHERE auth_id = p_auth_id
     AND (p_overwrite_phone OR phone IS NULL OR phone = '')
     AND phone_e164 IS DISTINCT FROM e164;

  IF a.raw_user_meta_data ->> 'sms_consent_source' = 'phone_signin_consent'
     AND a.raw_user_meta_data ->> 'sms_consent_phone' = e164 THEN
    consent_at := (a.raw_user_meta_data ->> 'sms_consent_at')::timestamptz;
    UPDATE public.users
       SET sms_opt_in = true,
           sms_opt_in_at = consent_at,
           sms_opt_in_source = 'phone_signin_consent'
     WHERE auth_id = p_auth_id
       AND phone_e164 = e164
       AND sms_opt_in IS NOT TRUE
       AND sms_opted_out_at IS NULL;
  END IF;
EXCEPTION WHEN others THEN
  -- Never break sign-in or onboarding over this.
  RAISE WARNING 'sync_phone_from_auth(%): %', p_auth_id, SQLERRM;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_phone_from_auth(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- auth.users: a newly confirmed/changed phone overwrites the profile number;
-- a metadata change (consent) only fills a missing one.
CREATE OR REPLACE FUNCTION public.on_auth_user_phone_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  PERFORM public.sync_phone_from_auth(
    NEW.id,
    TG_OP = 'INSERT'
      OR OLD.phone_confirmed_at IS DISTINCT FROM NEW.phone_confirmed_at
      OR OLD.phone IS DISTINCT FROM NEW.phone
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS phone_sync_on_auth_insert ON auth.users;
CREATE TRIGGER phone_sync_on_auth_insert
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.on_auth_user_phone_sync();

DROP TRIGGER IF EXISTS phone_sync_on_auth_update ON auth.users;
CREATE TRIGGER phone_sync_on_auth_update
  AFTER UPDATE ON auth.users
  FOR EACH ROW
  WHEN (OLD.phone_confirmed_at IS DISTINCT FROM NEW.phone_confirmed_at
     OR OLD.phone IS DISTINCT FROM NEW.phone
     OR OLD.raw_user_meta_data IS DISTINCT FROM NEW.raw_user_meta_data)
  EXECUTE FUNCTION public.on_auth_user_phone_sync();

-- public.users: the profile row is created during onboarding, usually after
-- sign-in; fill the verified number if the row has none.
CREATE OR REPLACE FUNCTION public.on_profile_insert_phone_sync()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NEW.auth_id IS NOT NULL THEN
    PERFORM public.sync_phone_from_auth(NEW.auth_id, false);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS phone_sync_on_profile_insert ON public.users;
CREATE TRIGGER phone_sync_on_profile_insert
  AFTER INSERT ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.on_profile_insert_phone_sync();

REVOKE ALL ON FUNCTION public.on_auth_user_phone_sync() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.on_profile_insert_phone_sync() FROM PUBLIC, anon, authenticated;

COMMENT ON COLUMN public.users.sms_opt_in_source IS
  'Where texting consent came from: onboarding | phone_signin_consent | inbound_text | keyword_start | link_code.';

-- Backfill: people who already signed in by phone (fills missing numbers only).
SELECT public.sync_phone_from_auth(id, false) FROM auth.users WHERE phone_confirmed_at IS NOT NULL;
