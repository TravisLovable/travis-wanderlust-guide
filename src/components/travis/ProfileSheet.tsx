import * as React from 'react';
import { BottomSheet } from './native/BottomSheet';
import { TravelProgramsField } from './TravelProgramsField';
import { cleanPrograms, PROGRAMS, type TravelPrograms } from '@/lib/travelPrograms';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useTravelContext } from '@/contexts/TravelContext';
import { CityAutocomplete } from '@/onboarding/CityAutocomplete';
import PrivacyModal from '@/components/PrivacyModal';
import TermsModal from '@/components/TermsModal';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { RowChevron } from './IconSet';
import { PassportPanel, passportFlag } from './PassportPicker';
import { SavedTick, useSavedFlash } from './SavedTick';
import { formatExpiry } from '@/lib/passportExpiry';

/**
 * Profile & settings: a list; each row opens its own screen and saves as you
 * go (no Save buttons). Account (name, email, phone: changes verify with a
 * code), Travel (home city, passport, travel programs), Subscription
 * (placeholder), Legal, then Delete account (red, last).
 */
type Screen = 'list' | 'name' | 'email' | 'phone' | 'home' | 'passport' | 'programs';

const TITLES: Record<Screen, string> = {
  list: 'Profile & settings',
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  home: 'Home city',
  passport: 'Passport',
  programs: 'Travel programs',
};

export function ProfileSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [screen, setScreen] = React.useState<Screen>('list');
  const [legal, setLegal] = React.useState<null | 'privacy' | 'terms'>(null);
  const [showDelete, setShowDelete] = React.useState(false);
  React.useEffect(() => {
    if (open) setScreen('list');
  }, [open]);

  return (
    <>
      <BottomSheet
        open={open}
        onOpenChange={onOpenChange}
        title={TITLES[screen]}
        onBack={screen === 'list' ? undefined : () => setScreen('list')}
        backLabel="Profile"
      >
        {screen === 'list' && <ProfileList go={setScreen} onLegal={setLegal} onDelete={() => setShowDelete(true)} />}
        {screen === 'name' && <NameScreen />}
        {screen === 'email' && <EmailScreen />}
        {screen === 'phone' && <PhoneScreen />}
        {screen === 'home' && <HomeCityScreen />}
        {screen === 'passport' && <PassportPanel />}
        {screen === 'programs' && <ProgramsScreen />}
      </BottomSheet>
      <PrivacyModal isOpen={legal === 'privacy'} onClose={() => setLegal(null)} />
      <TermsModal isOpen={legal === 'terms'} onClose={() => setLegal(null)} />
      <DeleteAccountDialog isOpen={showDelete} onClose={() => setShowDelete(false)} />
    </>
  );
}

/* --------------------------------- List ---------------------------------- */

function ProfileList({
  go,
  onLegal,
  onDelete,
}: {
  go: (s: Screen) => void;
  onLegal: (l: 'privacy' | 'terms') => void;
  onDelete: () => void;
}) {
  const { user, userProfile } = useAuth();
  const { passport } = useTravelContext();
  const email = user?.email || (userProfile?.email as string | null) || null;
  const phone = formatPhone(userProfile?.phone_country_code, userProfile?.phone) ?? formatPhone('+', user?.phone);
  const programs = cleanPrograms(userProfile?.travel_programs);
  const programCount = Object.keys(programs).length;
  const expires = (userProfile?.passport_expires as string | null) ?? null;

  return (
    <div className="font-travis" style={{ paddingBottom: 4 }}>
      <Section label="Account">
        <Row label="Name" value={(userProfile?.full_name as string | null) || 'Add'} muted={!userProfile?.full_name} onClick={() => go('name')} />
        <Row label="Email" value={email ?? 'Add'} muted={!email} onClick={() => go('email')} />
        <Row label="Phone" value={phone ?? 'Add'} muted={!phone} onClick={() => go('phone')} />
      </Section>
      <Section label="Travel">
        <Row label="Home city" value={(userProfile?.home_city as string | null) || 'Add'} muted={!userProfile?.home_city} onClick={() => go('home')} />
        <Row
          label="Passport"
          value={passport ? `${passportFlag(passport)} ${passport}${expires ? ` · ${formatExpiry(expires)}` : ''}` : 'Add'}
          muted={!passport}
          onClick={() => go('passport')}
        />
        <Row
          label="Travel programs"
          value={programCount ? (programCount === 1 ? PROGRAMS.find((p) => p.key in programs)?.label ?? '1' : `${programCount} programs`) : 'None'}
          muted={!programCount}
          onClick={() => go('programs')}
        />
      </Section>
      <Section label="Subscription">
        <Row label="Subscription" value="Coming soon" muted />
      </Section>
      <Section label="Legal">
        <Row label="Privacy Policy" onClick={() => onLegal('privacy')} />
        <Row label="Terms of Service" onClick={() => onLegal('terms')} />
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

function Row({ label, value, muted, onClick }: { label: string; value?: string; muted?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className="w-full flex items-center justify-between gap-3 font-travis border-0 bg-transparent text-left enabled:cursor-pointer enabled:hover:bg-white/[0.03] [&:not(:last-child)]:border-b"
      style={{ padding: '13px 12px', fontSize: 15, color: 'var(--ink)', borderColor: 'var(--hair)' }}
    >
      <span className="shrink-0">{label}</span>
      <span className="flex items-center gap-1.5 min-w-0">
        {value && (
          <span className="truncate" style={{ color: muted ? 'var(--ink-4)' : 'var(--ink-3)', fontSize: 14 }}>
            {value}
          </span>
        )}
        {onClick && <RowChevron />}
      </span>
    </button>
  );
}

/* -------------------------------- Screens -------------------------------- */

const fieldStyle: React.CSSProperties = {
  width: '100%',
  background: 'var(--bg-inset)',
  color: 'var(--ink)',
  border: '1px solid var(--hair-strong)',
  borderRadius: 8,
  padding: '12px 14px',
  fontSize: 16, // < 16px makes iOS zoom
  outline: 'none',
};

function ScreenLabel({ text, saved }: { text: string; saved?: boolean }) {
  return (
    <div className="flex items-center justify-between" style={{ margin: '8px 0 8px' }}>
      <span className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--ink-3)' }}>
        {text}
      </span>
      <SavedTick show={!!saved} />
    </div>
  );
}

function Note({ children, warn }: { children: React.ReactNode; warn?: boolean }) {
  return (
    <div className="font-travis" style={{ fontSize: 12.5, color: warn ? 'var(--signal-warn)' : 'var(--ink-3)', marginTop: 8, lineHeight: 1.45 }}>
      {children}
    </div>
  );
}

/** Save one or more users columns; returns the new row (and puts it in the profile). */
function useSaveProfile() {
  const { user, updateProfile } = useAuth();
  return React.useCallback(
    async (patch: Record<string, unknown>) => {
      if (!user) throw new Error('Not signed in');
      const { data, error } = await supabase.from('users').update(patch).eq('auth_id', user.id).select().single();
      if (error || !data) throw error ?? new Error('Not saved');
      updateProfile(data);
      return data;
    },
    [user, updateProfile],
  );
}

function NameScreen() {
  const { userProfile } = useAuth();
  const save = useSaveProfile();
  const { saved, flash } = useSavedFlash();
  const [failed, setFailed] = React.useState(false);
  const initial = (userProfile?.full_name as string | null) ?? '';
  const [name, setName] = React.useState(initial);
  const last = React.useRef(initial);

  // Save a beat after typing stops, and on leaving the field.
  const commit = React.useCallback(async (v: string) => {
    const clean = v.trim().replace(/\s+/g, ' ');
    if (!clean || clean === last.current) return;
    try {
      await save({ full_name: clean });
      last.current = clean;
      setFailed(false);
      flash();
    } catch {
      setFailed(true);
    }
  }, [save, flash]);
  React.useEffect(() => {
    const t = window.setTimeout(() => commit(name), 900);
    return () => window.clearTimeout(t);
  }, [name, commit]);
  // Closing the screen mid-typing still saves.
  const latest = React.useRef(name);
  latest.current = name;
  React.useEffect(() => () => void commit(latest.current), [commit]);

  return (
    <div className="font-travis">
      <ScreenLabel text="Full name" saved={saved} />
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => commit(name)}
        autoComplete="name"
        autoCapitalize="words"
        enterKeyHint="done"
        style={fieldStyle}
        className="font-travis"
      />
      {failed && <Note warn>Couldn't save. Try again.</Note>}
    </div>
  );
}

function HomeCityScreen() {
  const { userProfile } = useAuth();
  const save = useSaveProfile();
  const { saved, flash } = useSavedFlash();
  const [failed, setFailed] = React.useState(false);
  const [city, setCity] = React.useState((userProfile?.home_city as string | null) ?? '');
  // Only a city picked from the list (a real place) is saved. The pick is
  // reported first; the formatted name lands in `city` after the details lookup.
  const picked = React.useRef(false);
  React.useEffect(() => {
    if (!picked.current || !city.trim()) return;
    picked.current = false;
    save({ home_city: city.trim() })
      .then(() => {
        setFailed(false);
        flash();
      })
      .catch(() => setFailed(true));
  }, [city, save, flash]);

  return (
    <div className="font-travis">
      <ScreenLabel text="Where you live" saved={saved} />
      <CityAutocomplete
        id="profile-home-city"
        value={city}
        onChange={setCity}
        onSelectedChange={(p) => {
          picked.current = p;
        }}
        placeholder="City"
      />
      {failed && <Note warn>Couldn't save. Try again.</Note>}
    </div>
  );
}

function ProgramsScreen() {
  const { userProfile } = useAuth();
  const save = useSaveProfile();
  const { saved, flash } = useSavedFlash();
  const [failed, setFailed] = React.useState(false);
  const [programs, setPrograms] = React.useState<TravelPrograms>(() => cleanPrograms(userProfile?.travel_programs));
  const first = React.useRef(true);
  // Unsaved change, saved right away if the screen closes before the debounce.
  const pending = React.useRef<TravelPrograms | null>(null);

  React.useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    pending.current = programs;
    const t = window.setTimeout(async () => {
      pending.current = null;
      try {
        await save({ travel_programs: cleanPrograms(programs) });
        setFailed(false);
        flash();
      } catch {
        setFailed(true);
      }
    }, 500);
    return () => window.clearTimeout(t);
  }, [programs, save, flash]);
  React.useEffect(
    () => () => {
      if (pending.current) save({ travel_programs: cleanPrograms(pending.current) }).catch(() => {});
    },
    [save],
  );

  return (
    <div className="font-travis">
      <ScreenLabel text="Programs you have" saved={saved} />
      <TravelProgramsField value={programs} onChange={setPrograms} />
      {failed && <Note warn>Couldn't save. Try again.</Note>}
    </div>
  );
}

/* ------------------------- Email / phone (verified) ----------------------- */

function CodeStep({
  to,
  busy,
  error,
  onVerify,
  onResend,
}: {
  to: string;
  busy: boolean;
  error: string | null;
  onVerify: (code: string) => void;
  onResend: () => void;
}) {
  const [code, setCode] = React.useState('');
  return (
    <div className="font-travis">
      <ScreenLabel text="Code" />
      <input
        value={code}
        onChange={(e) => {
          const v = e.target.value.replace(/\D/g, '').slice(0, 6);
          setCode(v);
          if (v.length === 6) onVerify(v);
        }}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder="6-digit code"
        autoFocus
        disabled={busy}
        style={{ ...fieldStyle, letterSpacing: '0.2em' }}
        className="font-travis"
      />
      <Note warn={!!error}>{error ?? `Sent to ${to}.`}</Note>
      <button
        type="button"
        onClick={onResend}
        className="bg-transparent border-0 p-0 cursor-pointer font-travis"
        style={{ fontSize: 13, color: 'var(--ink)', textDecoration: 'underline', textUnderlineOffset: 3, marginTop: 12 }}
      >
        Send a new code
      </button>
    </div>
  );
}

function SendButton({ disabled, busy, onClick }: { disabled: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="w-full font-travis cursor-pointer"
      style={{
        marginTop: 12,
        padding: '12px 14px',
        fontSize: 15,
        borderRadius: 8,
        border: '1px solid var(--hair-strong)',
        background: disabled ? 'transparent' : 'var(--ink)',
        color: disabled ? 'var(--ink-4)' : 'var(--bg)',
      }}
    >
      {busy ? 'Sending…' : 'Send code'}
    </button>
  );
}

function EmailScreen() {
  const { user, userProfile } = useAuth();
  const save = useSaveProfile();
  const { saved, flash } = useSavedFlash();
  const current = user?.email || (userProfile?.email as string | null) || '';
  const [email, setEmail] = React.useState(current);
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const next = email.trim().toLowerCase();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next) && next !== current.toLowerCase();

  const send = async () => {
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.updateUser({ email: next });
    setBusy(false);
    if (e) return setError(/already/i.test(e.message) ? 'That email is on another account.' : "Couldn't send a code. Try again.");
    setSentTo(next);
  };
  const verify = async (code: string) => {
    if (!sentTo) return;
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.verifyOtp({ email: sentTo, token: code, type: 'email_change' });
    if (e) {
      setBusy(false);
      return setError("That code didn't work. Check it, or send a new one.");
    }
    await save({ email: sentTo }).catch(() => {});
    setBusy(false);
    setSentTo(null);
    flash();
  };

  if (sentTo) return <CodeStep to={sentTo} busy={busy} error={error} onVerify={verify} onResend={send} />;
  return (
    <div className="font-travis">
      <ScreenLabel text="Email" saved={saved} />
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="email"
        autoCapitalize="none"
        inputMode="email"
        placeholder="you@example.com"
        style={fieldStyle}
        className="font-travis"
      />
      {error && <Note warn>{error}</Note>}
      {valid && <SendButton disabled={!valid} busy={busy} onClick={send} />}
    </div>
  );
}

function PhoneScreen() {
  const { user, userProfile, updateProfile } = useAuth();
  const { saved, flash } = useSavedFlash();
  const currentDigits = String(userProfile?.phone ?? '').replace(/\D/g, '');
  const [phone, setPhone] = React.useState(currentDigits);
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const digits = phone.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  const valid = digits.length === 10 && digits !== currentDigits;
  const e164 = `+1${digits}`;

  const send = async () => {
    setBusy(true);
    setError(null);
    // One profile per number (texting matches on it).
    const { data: inUse } = await supabase.rpc('phone_in_use' as never, { p_country_code: '+1', p_phone: digits } as never);
    if (inUse === true) {
      setBusy(false);
      return setError('That number is on another Travis account.');
    }
    const { error: e } = await supabase.auth.updateUser({ phone: e164 });
    setBusy(false);
    if (e) return setError(/already/i.test(e.message) ? 'That number is on another Travis account.' : "Couldn't send a code. Try again.");
    setSentTo(e164);
  };
  const verify = async (code: string) => {
    if (!sentTo || !user) return;
    setBusy(true);
    setError(null);
    const { error: e } = await supabase.auth.verifyOtp({ phone: sentTo, token: code, type: 'phone_change' });
    if (e) {
      setBusy(false);
      return setError("That code didn't work. Check it, or send a new one.");
    }
    // The database copies the verified number onto the profile; read it back.
    const { data } = await supabase.from('users').select('*').eq('auth_id', user.id).single();
    if (data) updateProfile(data);
    setBusy(false);
    setSentTo(null);
    flash();
  };

  if (sentTo) return <CodeStep to={formatPhone('+', sentTo) ?? sentTo} busy={busy} error={error} onVerify={verify} onResend={send} />;
  return (
    <div className="font-travis">
      <ScreenLabel text="Mobile number" saved={saved} />
      <div className="flex items-center gap-2">
        <span style={{ ...fieldStyle, width: 'auto', color: 'var(--ink-3)' }}>+1</span>
        <input
          type="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value.replace(/[^\d\s()-]/g, ''))}
          autoComplete="tel-national"
          inputMode="tel"
          placeholder="5551234567"
          style={fieldStyle}
          className="font-travis"
        />
      </div>
      <Note>US and Canada numbers.</Note>
      {error && <Note warn>{error}</Note>}
      {valid && <SendButton disabled={!valid} busy={busy} onClick={send} />}
    </div>
  );
}

/** "+1 (555) 123-4567" from a country code and digits (or full E.164 digits with cc "+"). */
function formatPhone(cc: unknown, phone: unknown): string | null {
  const d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return null;
  const national = cc === '+' ? (d.length === 11 && d.startsWith('1') ? d.slice(1) : null) : String(cc ?? '') === '+1' ? d : null;
  if (national && national.length === 10) return `+1 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
  return cc && cc !== '+' ? `${cc} ${d}` : `+${d}`;
}
