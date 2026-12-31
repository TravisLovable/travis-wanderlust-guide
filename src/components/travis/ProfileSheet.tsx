import * as React from 'react';
import { BottomSheet } from './native/BottomSheet';
import { cleanPrograms, PROGRAMS, type ProgramKey, type TravelPrograms } from '@/lib/travelPrograms';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { CityAutocomplete } from '@/onboarding/CityAutocomplete';
import { COUNTRIES } from '@/onboarding/countries';
import { toCountryCode } from '@/lib/countryCodes';
import PrivacyModal from '@/components/PrivacyModal';
import TermsModal from '@/components/TermsModal';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { RowChevron } from './IconSet';
import { passportFlag } from './PassportPicker';
import { PassportExpiryField } from './PassportExpiryField';
import { TextingSwitch } from './TextingSwitch';
import { SavedTick, useSavedFlash } from './SavedTick';
import { isNonUsE164, parseUsPhone, unformatted, US_ONLY_MESSAGE } from '@/lib/usPhone';

/**
 * Profile & settings, edited in place: every field sits on the page.
 * - A Save button appears only once something changed; Done (or swipe down)
 *   with unsaved changes saves them.
 * - Email / phone: saving sends a code, and the code field appears inline
 *   under that field; the change applies once the code checks out.
 * - Then Legal and, last, Delete account (red).
 */
export function ProfileSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [legal, setLegal] = React.useState<null | 'privacy' | 'terms'>(null);
  const [showDelete, setShowDelete] = React.useState(false);
  const form = useProfileForm(open);

  // Done / swipe down: save first. Stay open only if a code was just sent.
  const close = async (o: boolean) => {
    if (o) return onOpenChange(true);
    if (form.dirty) {
      const r = await form.save();
      if (!r.closeable) return;
    }
    onOpenChange(false);
  };

  return (
    <>
      <BottomSheet
        open={open}
        onOpenChange={close}
        title="Profile & settings"
        footer={
          form.dirty ? (
            <button
              type="button"
              onClick={() => form.save()}
              disabled={form.saving}
              className="w-full font-travis cursor-pointer border-0"
              style={{ height: 46, borderRadius: 10, fontSize: 15, fontWeight: 600, background: 'var(--ink)', color: 'var(--bg)' }}
            >
              {form.saving ? 'Saving…' : 'Save'}
            </button>
          ) : form.saved ? (
            <div className="flex justify-center items-center" style={{ height: 46 }}>
              <SavedTick show />
            </div>
          ) : undefined
        }
      >
        <ProfileForm form={form} onLegal={setLegal} onDelete={() => setShowDelete(true)} />
      </BottomSheet>
      <PrivacyModal isOpen={legal === 'privacy'} onClose={() => setLegal(null)} />
      <TermsModal isOpen={legal === 'terms'} onClose={() => setLegal(null)} />
      <DeleteAccountDialog isOpen={showDelete} onClose={() => setShowDelete(false)} />
    </>
  );
}

/* --------------------------------- State --------------------------------- */

type Draft = {
  name: string;
  email: string;
  phone: string; // national digits (+1)
  home: string;
  passport: string;
  expires: string | null;
  programs: TravelPrograms;
};

const phoneDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
type PhoneProfile = { phone_e164?: unknown; phone_country_code?: unknown; phone?: unknown } | null | undefined;
/** The profile's number is another country's (e.g. +44 from onboarding). */
const storedNonUs = (p: PhoneProfile) =>
  isNonUsE164(typeof p?.phone_e164 === 'string' ? p.phone_e164 : null) ||
  (typeof p?.phone_country_code === 'string' && !!p.phone_country_code && p.phone_country_code !== '+1');
/** "+44 7700900123" for the note about a stored non-US number. */
const storedNumber = (p: PhoneProfile) =>
  typeof p?.phone_e164 === 'string' && p.phone_e164
    ? p.phone_e164
    : `${typeof p?.phone_country_code === 'string' ? p.phone_country_code : ''} ${String(p?.phone ?? '')}`.trim();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function useProfileForm(open: boolean) {
  const { user, userProfile, updateProfile } = useAuth();
  const { saved, flash } = useSavedFlash();

  const fromProfile = React.useCallback(
    (): Draft => ({
      name: (userProfile?.full_name as string | null) ?? '',
      email: user?.email || (userProfile?.email as string | null) || '',
      // A non-US number saved before the beta rule isn't shown as a +1 number.
      phone: storedNonUs(userProfile) ? '' : phoneDigits(userProfile?.phone),
      home: (userProfile?.home_city as string | null) ?? '',
      passport:
        (typeof userProfile?.passport_country === 'string' && userProfile.passport_country) ||
        userProfile?.country_data?.name ||
        '',
      expires: (userProfile?.passport_expires as string | null) ?? null,
      programs: cleanPrograms(userProfile?.travel_programs),
    }),
    [user, userProfile],
  );

  const [base, setBase] = React.useState<Draft>(fromProfile);
  const [draft, setDraft] = React.useState<Draft>(fromProfile);
  const [homePicked, setHomePicked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // A code was sent for this new email / phone; the field shows the code input.
  const [emailSent, setEmailSent] = React.useState<string | null>(null);
  const [phoneSent, setPhoneSent] = React.useState<string | null>(null);
  const [emailError, setEmailError] = React.useState<string | null>(null);
  const [phoneError, setPhoneError] = React.useState<string | null>(null);

  // Fresh draft every time the sheet opens.
  React.useEffect(() => {
    if (!open) return;
    const d = fromProfile();
    setBase(d);
    setDraft(d);
    setHomePicked(false);
    setEmailSent(null);
    setPhoneSent(null);
    setError(null);
    setEmailError(null);
    setPhoneError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const homeChanged = draft.home.trim() !== base.home.trim();
  const homeValid = !homeChanged || homePicked;
  const emailNext = draft.email.trim().toLowerCase();
  const emailChanged = emailNext !== base.email.trim().toLowerCase() && emailNext !== emailSent;
  const phoneChanged = draft.phone !== base.phone && `+1${draft.phone}` !== phoneSent;

  const plain: Record<string, unknown> = {};
  const name = draft.name.trim().replace(/\s+/g, ' ');
  if (name && name !== base.name) plain.full_name = name;
  if (homeChanged && homePicked && draft.home.trim()) plain.home_city = draft.home.trim();
  if (draft.passport && draft.passport !== base.passport) plain.passport_country = draft.passport;
  if (draft.expires !== base.expires) plain.passport_expires = draft.expires;
  if (!sameJson(cleanPrograms(draft.programs), base.programs)) plain.travel_programs = cleanPrograms(draft.programs);

  const dirty = Object.keys(plain).length > 0 || (emailChanged && !!emailNext) || (phoneChanged && !!draft.phone);

  const sendEmailCode = async (): Promise<boolean> => {
    if (!EMAIL_RE.test(emailNext)) {
      setEmailError('Enter a full email address.');
      return false;
    }
    const { error: e } = await supabase.auth.updateUser({ email: emailNext });
    if (e) {
      setEmailError(/already/i.test(e.message) ? 'That email is on another account.' : "Couldn't send a code. Try again.");
      return false;
    }
    setEmailError(null);
    setEmailSent(emailNext);
    return true;
  };
  const sendPhoneCode = async (): Promise<boolean> => {
    if (draft.phone.length !== 10) {
      setPhoneError('Enter a 10-digit US or Canada number.');
      return false;
    }
    // One profile per number (texting matches on it).
    const { data: inUse } = await supabase.rpc('phone_in_use' as never, { p_country_code: '+1', p_phone: draft.phone } as never);
    if (inUse === true) {
      setPhoneError('That number is on another Travis account.');
      return false;
    }
    const e164 = `+1${draft.phone}`;
    const { error: e } = await supabase.auth.updateUser({ phone: e164 });
    if (e) {
      setPhoneError(/already/i.test(e.message) ? 'That number is on another Travis account.' : "Couldn't send a code. Try again.");
      return false;
    }
    setPhoneError(null);
    setPhoneSent(e164);
    return true;
  };

  /** Save what changed. `closeable` is false when a code was just sent (enter it first). */
  const save = async (): Promise<{ closeable: boolean }> => {
    if (!user || saving) return { closeable: !saving };
    setSaving(true);
    setError(null);
    let ok = true;
    let codeSent = false;
    if (Object.keys(plain).length) {
      const { data, error: e } = await supabase.from('users').update(plain).eq('auth_id', user.id).select().single();
      if (e || !data) {
        ok = false;
        setError("Couldn't save. Try again.");
      } else {
        updateProfile(data);
        setBase((b) => ({
          ...b,
          name: (data.full_name as string | null) ?? b.name,
          home: (data.home_city as string | null) ?? b.home,
          passport: (data.passport_country as string | null) ?? b.passport,
          expires: (data.passport_expires as string | null) ?? null,
          programs: cleanPrograms(data.travel_programs),
        }));
        setHomePicked(false);
      }
    }
    if (emailChanged && emailNext) {
      if (await sendEmailCode()) codeSent = true;
      else ok = false;
    }
    if (phoneChanged && draft.phone) {
      if (await sendPhoneCode()) codeSent = true;
      else ok = false;
    }
    setSaving(false);
    if (ok && !codeSent) flash();
    return { closeable: ok && !codeSent };
  };

  const verifyEmail = async (code: string) => {
    if (!emailSent || !user) return;
    const { error: e } = await supabase.auth.verifyOtp({ email: emailSent, token: code, type: 'email_change' });
    if (e) return setEmailError("That code didn't work. Check it, or send a new one.");
    const { data } = await supabase.from('users').update({ email: emailSent }).eq('auth_id', user.id).select().single();
    if (data) updateProfile(data);
    setBase((b) => ({ ...b, email: emailSent }));
    setEmailSent(null);
    setEmailError(null);
    flash();
  };
  const verifyPhone = async (code: string) => {
    if (!phoneSent || !user) return;
    const { error: e } = await supabase.auth.verifyOtp({ phone: phoneSent, token: code, type: 'phone_change' });
    if (e) return setPhoneError("That code didn't work. Check it, or send a new one.");
    // The database copies the verified number onto the profile; read it back.
    const { data } = await supabase.from('users').select('*').eq('auth_id', user.id).single();
    if (data) updateProfile(data);
    setBase((b) => ({ ...b, phone: phoneDigits(phoneSent) }));
    setPhoneSent(null);
    setPhoneError(null);
    flash();
  };

  return {
    draft,
    set,
    dirty,
    saving,
    saved,
    error,
    save,
    homeValid,
    setHomePicked,
    email: { sent: emailSent, error: emailError, verify: verifyEmail, resend: sendEmailCode },
    phone: { sent: phoneSent, error: phoneError, verify: verifyPhone, resend: sendPhoneCode },
    /** The saved US number (national digits; '' if none or not a US one). */
    basePhone: base.phone,
  };
}

type Form = ReturnType<typeof useProfileForm>;

/* ---------------------------------- Page --------------------------------- */

function ProfileForm({
  form,
  onLegal,
  onDelete,
}: {
  form: Form;
  onLegal: (l: 'privacy' | 'terms') => void;
  onDelete: () => void;
}) {
  const { draft, set } = form;
  const { userProfile } = useAuth();
  // US numbers only during the beta. A non-US number typed or pasted is kept as
  // typed with the message, and never saved or cut down to a different US number.
  const [phoneOther, setPhoneOther] = React.useState<string | null>(null);
  const onPhone = (v: string) => {
    const p = parseUsPhone(v);
    if (p.kind === 'non_us') {
      setPhoneOther(v);
      set('phone', form.basePhone);
      return;
    }
    setPhoneOther(null);
    set('phone', p.kind === 'empty' ? '' : p.national);
  };
  const hadNonUs = storedNonUs(userProfile) && !draft.phone;
  return (
    <div className="font-travis" style={{ paddingBottom: 4 }}>
      {form.error && <Note warn>{form.error}</Note>}

      <Section label="Account">
        <Field label="Name">
          <input
            value={draft.name}
            onChange={(e) => set('name', e.target.value)}
            autoComplete="name"
            autoCapitalize="words"
            placeholder="Your name"
            style={inputStyle}
            className="font-travis"
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            value={draft.email}
            onChange={(e) => set('email', e.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            inputMode="email"
            placeholder="you@example.com"
            style={inputStyle}
            className="font-travis"
          />
          {form.email.sent ? (
            <CodeField to={form.email.sent} error={form.email.error} onVerify={form.email.verify} onResend={form.email.resend} />
          ) : (
            form.email.error && <Note warn>{form.email.error}</Note>
          )}
        </Field>
        <Field label="Phone">
          <div className="flex items-center gap-2">
            <span className="font-travis" style={{ fontSize: 16, color: 'var(--ink-3)' }}>+1</span>
            <input
              type="tel"
              value={phoneOther != null ? unformatted(phoneOther) : formatNational(draft.phone)}
              onChange={(e) => onPhone(e.target.value)}
              aria-invalid={phoneOther != null || undefined}
              autoComplete="tel-national"
              inputMode="tel"
              placeholder="(555) 123-4567"
              style={inputStyle}
              className="font-travis"
            />
          </div>
          {form.phone.sent ? (
            <CodeField
              to={`+1 ${formatNational(form.phone.sent.slice(2))}`}
              error={form.phone.error}
              onVerify={form.phone.verify}
              onResend={form.phone.resend}
            />
          ) : phoneOther != null ? (
            <Note warn>{US_ONLY_MESSAGE}</Note>
          ) : hadNonUs ? (
            <Note warn>
              {storedNumber(userProfile)} isn't a US number. {US_ONLY_MESSAGE} Add a US number to get texts.
            </Note>
          ) : (
            form.phone.error && <Note warn>{form.phone.error}</Note>
          )}
        </Field>
      </Section>

      <Section label="Travel">
        <Field label="Home city">
          <CityAutocomplete
            id="profile-home-city"
            value={draft.home}
            onChange={(v) => set('home', v)}
            onSelectedChange={form.setHomePicked}
            placeholder="City"
          />
          {!form.homeValid && <Note>Pick a city from the list to save it.</Note>}
        </Field>
        <Field label="Passport">
          <CountryField
            value={draft.passport}
            onChange={(v) => {
              // A saved expiry belonged to the old passport.
              if (toCountryCode(v) !== toCountryCode(draft.passport)) set('expires', null);
              set('passport', v);
            }}
          />
          <div style={{ marginTop: 10 }}>
            <PassportExpiryField
              key={draft.passport /* fresh month/year when the country changes */}
              id="profile-passport-expiry"
              value={draft.expires}
              onChange={(v) => set('expires', v)}
              onlyComplete
            />
          </div>
        </Field>
        <Field label="Travel programs" last>
          <ProgramChips value={draft.programs} onChange={(v) => set('programs', v)} />
        </Field>
      </Section>

      <Section label="Texts">
        <TextingSwitch />
      </Section>

      <Section label="Legal">
        <LinkRow label="Privacy Policy" onClick={() => onLegal('privacy')} />
        <LinkRow label="Terms of Service" onClick={() => onLegal('terms')} />
      </Section>

      <div style={{ marginTop: 14, borderTop: '1px solid var(--hair)', paddingTop: 4 }}>
        <button
          type="button"
          onClick={onDelete}
          className="w-full text-left font-travis cursor-pointer border-0 bg-transparent rounded hover:bg-white/[0.04]"
          style={{ padding: '13px 4px', fontSize: 15, color: '#f87171' }}
        >
          Delete account
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------- Bits --------------------------------- */

const inputStyle: React.CSSProperties = {
  width: '100%',
  background: 'transparent',
  color: 'var(--ink)',
  border: 0,
  padding: 0,
  fontSize: 16, // < 16px makes iOS zoom
  outline: 'none',
};

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section style={{ marginTop: 14 }}>
      <div className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--ink-4)', padding: '0 4px 4px' }}>
        {label}
      </div>
      <div style={{ border: '1px solid var(--hair)', borderRadius: 10, background: 'var(--bg-inset)' }}>{children}</div>
    </section>
  );
}

function Field({ label, children, last }: { label: string; children: React.ReactNode; last?: boolean }) {
  return (
    <div style={{ padding: '10px 12px', borderBottom: last ? undefined : '1px solid var(--hair)' }}>
      <div className="font-travis-mono uppercase" style={{ fontSize: 9.5, letterSpacing: '0.12em', color: 'var(--ink-3)', marginBottom: 6 }}>
        {label}
      </div>
      {children}
    </div>
  );
}

function LinkRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between font-travis border-0 bg-transparent text-left cursor-pointer hover:bg-white/[0.03] [&:not(:last-child)]:border-b"
      style={{ padding: '13px 12px', fontSize: 15, color: 'var(--ink)', borderColor: 'var(--hair)' }}
    >
      {label}
      <RowChevron />
    </button>
  );
}

function Note({ children, warn }: { children: React.ReactNode; warn?: boolean }) {
  return (
    <div className="font-travis" style={{ fontSize: 12.5, color: warn ? 'var(--signal-warn)' : 'var(--ink-3)', marginTop: 6, lineHeight: 1.45 }}>
      {children}
    </div>
  );
}

/** Code input, inline under the email / phone field. Checks itself at 6 digits. */
function CodeField({
  to,
  error,
  onVerify,
  onResend,
}: {
  to: string;
  error: string | null;
  onVerify: (code: string) => Promise<void>;
  onResend: () => Promise<boolean>;
}) {
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px dashed var(--hair)' }}>
      <div className="font-travis" style={{ fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 6 }}>
        Enter the code sent to {to}
      </div>
      <div className="flex items-center gap-3">
        <input
          value={code}
          onChange={async (e) => {
            const v = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(v);
            if (v.length === 6) {
              setBusy(true);
              await onVerify(v);
              setBusy(false);
            }
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="6-digit code"
          autoFocus
          disabled={busy}
          className="font-travis"
          style={{
            ...inputStyle,
            width: 150,
            letterSpacing: '0.2em',
            border: '1px solid var(--hair-strong)',
            borderRadius: 8,
            padding: '8px 10px',
          }}
        />
        <button
          type="button"
          onClick={() => {
            setCode('');
            void onResend();
          }}
          className="bg-transparent border-0 p-0 cursor-pointer font-travis"
          style={{ fontSize: 13, color: 'var(--ink-2)', textDecoration: 'underline', textUnderlineOffset: 3 }}
        >
          Send a new code
        </button>
      </div>
      {error && <Note warn>{error}</Note>}
    </div>
  );
}

/** Passport country: type to filter; a short list opens under the field. */
function CountryField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [q, setQ] = React.useState<string | null>(null); // null = not searching
  const query = (q ?? '').trim().toLowerCase();
  const items = q === null ? [] : COUNTRIES.filter((c) => !query || c.name.toLowerCase().includes(query)).slice(0, 40);
  const selected = toCountryCode(value);
  return (
    <div>
      <div className="flex items-center gap-2">
        <span aria-hidden style={{ fontSize: 17, lineHeight: 1 }}>
          {value ? passportFlag(value) : '🌐'}
        </span>
        <input
          value={q ?? value}
          onFocus={() => setQ('')}
          onBlur={() => window.setTimeout(() => setQ(null), 150)}
          onChange={(e) => setQ(e.target.value)}
          placeholder={value || 'Country'}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          aria-label="Passport country"
          style={inputStyle}
          className="font-travis"
        />
      </div>
      {q !== null && (
        <ul
          className="m-0 p-0 list-none overflow-y-auto overscroll-contain"
          style={{ maxHeight: 176, marginTop: 8, border: '1px solid var(--hair-strong)', borderRadius: 8, background: 'var(--bg-raised)' }}
          onPointerDown={(e) => e.preventDefault()}
        >
          {items.map((c) => {
            const on = toCountryCode(c.name) === selected;
            return (
              <li key={c.name}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(c.name);
                    setQ(null);
                    (document.activeElement as HTMLElement | null)?.blur();
                  }}
                  className="w-full flex items-center gap-2 text-left font-travis border-0 bg-transparent cursor-pointer hover:bg-white/[0.04]"
                  style={{ padding: '10px 12px', fontSize: 15, color: 'var(--ink)' }}
                >
                  <span aria-hidden>{passportFlag(c.name)}</span>
                  <span className="flex-1 truncate">{c.name}</span>
                  {on && <span style={{ color: 'var(--ink-2)' }}>✓</span>}
                </button>
              </li>
            );
          })}
          {!items.length && (
            <li className="font-travis" style={{ padding: '10px 12px', fontSize: 13, color: 'var(--ink-4)' }}>
              No match
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Travel programs as compact toggle chips. A program already on keeps its saved expiry. */
function ProgramChips({ value, onChange }: { value: TravelPrograms; onChange: (v: TravelPrograms) => void }) {
  const toggle = (k: ProgramKey) => {
    const next = { ...value };
    if (next[k]) delete next[k];
    else next[k] = { expires: null };
    onChange(next);
  };
  return (
    <div className="flex flex-wrap" style={{ gap: 8 }}>
      {PROGRAMS.map((p) => {
        const on = !!value[p.key];
        return (
          <button
            key={p.key}
            type="button"
            role="checkbox"
            aria-checked={on}
            onClick={() => toggle(p.key)}
            className="inline-flex items-center gap-1.5 font-travis cursor-pointer"
            style={{
              height: 32,
              padding: '0 12px',
              borderRadius: 999,
              fontSize: 13.5,
              border: `1px solid ${on ? 'var(--ink-2)' : 'var(--hair-strong)'}`,
              background: on ? 'var(--ink)' : 'transparent',
              color: on ? 'var(--bg)' : 'var(--ink-2)',
            }}
          >
            {on && (
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
                <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
            {p.label}
          </button>
        );
      })}
    </div>
  );
}

/** "(555) 123-4567" while typing. */
function formatNational(d: string): string {
  if (d.length <= 3) return d;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 10)}`;
}
