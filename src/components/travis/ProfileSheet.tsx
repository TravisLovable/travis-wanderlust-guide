import * as React from 'react';
import { BottomSheet } from './native/BottomSheet';
import { PassportExpiryField } from './PassportExpiryField';
import { TravelProgramsField } from './TravelProgramsField';
import { cleanPrograms, type TravelPrograms } from '@/lib/travelPrograms';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { CityAutocomplete } from '@/onboarding/CityAutocomplete';
import PrivacyModal from '@/components/PrivacyModal';
import TermsModal from '@/components/TermsModal';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { RowChevron } from './IconSet';

/**
 * Profile & settings: home city, passport expiry and travel programs, then
 * Privacy Policy, Terms of Service and (last, red) Delete account. The home
 * city is where the traveler lives; the departure city is FROM on Home.
 */
export function ProfileSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, userProfile, updateProfile } = useAuth();
  const [expires, setExpires] = React.useState<string | null>(null);
  const [programs, setPrograms] = React.useState<TravelPrograms>({});
  const [homeCity, setHomeCity] = React.useState('');
  const [homePicked, setHomePicked] = React.useState(true);
  const [state, setState] = React.useState<'idle' | 'saving' | 'saved' | 'error' | 'pick_city'>('idle');
  const [legal, setLegal] = React.useState<null | 'privacy' | 'terms'>(null);
  const [showDelete, setShowDelete] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setExpires(userProfile?.passport_expires ?? null);
    setPrograms(cleanPrograms(userProfile?.travel_programs));
    setHomeCity((userProfile?.home_city as string | null) ?? '');
    setHomePicked(true);
    setState('idle');
  }, [open, userProfile]);

  const save = async () => {
    if (!user) return;
    // Only a city picked from the list (a real place) is saved as home.
    if (!homePicked && homeCity.trim()) return setState('pick_city');
    setState('saving');
    const { data, error } = await supabase
      .from('users')
      .update({ passport_expires: expires, travel_programs: cleanPrograms(programs), home_city: homeCity.trim() || null })
      .eq('auth_id', user.id)
      .select()
      .single();
    if (error) return setState('error');
    updateProfile(data);
    setState('saved');
  };

  const label = (t: string) => (
    <div className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--ink-3)', margin: '4px 0 8px' }}>{t}</div>
  );

  const row = (text: string, onClick: () => void, danger = false) => (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between font-travis cursor-pointer border-0 bg-transparent text-left hover:bg-white/[0.04] transition-colors rounded"
      style={{ padding: '12px 4px', fontSize: 14, color: danger ? '#f87171' : 'var(--ink-2)' }}
    >
      <span>{text}</span>
      {!danger && <RowChevron />}
    </button>
  );

  return (
    <>
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Profile" description="Travis checks these against every trip.">
      <div className="flex flex-col font-travis" style={{ gap: 18, paddingBottom: 8 }}>
        <section>
          {label('Home city')}
          <CityAutocomplete
            id="profile-home-city"
            value={homeCity}
            onChange={(v) => { setHomeCity(v); setState('idle'); }}
            onSelectedChange={(sel) => setHomePicked(sel)}
            placeholder="Where you live"
          />
        </section>
        <section>
          {label('Passport expires')}
          <PassportExpiryField id="profile-passport-expiry" value={expires} onChange={(v) => { setExpires(v); setState('idle'); }} />
        </section>
        <section>
          {label('Travel programs')}
          <TravelProgramsField value={programs} onChange={(v) => { setPrograms(v); setState('idle'); }} />
        </section>
        <div className="flex items-center" style={{ gap: 10 }}>
          <button
            type="button"
            onClick={save}
            disabled={state === 'saving'}
            className="font-travis-mono uppercase cursor-pointer"
            style={{ padding: '10px 16px', fontSize: 11, letterSpacing: '0.12em', borderRadius: 4, border: '1px solid var(--hair-strong)', background: 'var(--ink)', color: 'var(--bg)' }}
          >
            {state === 'saving' ? 'Saving…' : 'Save'}
          </button>
          {state === 'saved' && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Saved</span>}
          {state === 'pick_city' && <span style={{ fontSize: 12, color: 'var(--signal-warn, #f59e0b)' }}>Pick your home city from the list.</span>}
          {state === 'error' && <span style={{ fontSize: 12, color: 'var(--signal-warn, #f59e0b)' }}>Couldn't save. Try again.</span>}
        </div>

        {/* Legal, then Delete account last (red). */}
        <section style={{ borderTop: '1px solid var(--hair)', paddingTop: 6 }}>
          {row('Privacy Policy', () => setLegal('privacy'))}
          {row('Terms of Service', () => setLegal('terms'))}
          <div style={{ height: 1, background: 'var(--hair)', margin: '6px 0' }} />
          {row('Delete account', () => setShowDelete(true), true)}
        </section>
      </div>
    </BottomSheet>
    <PrivacyModal isOpen={legal === 'privacy'} onClose={() => setLegal(null)} />
    <TermsModal isOpen={legal === 'terms'} onClose={() => setLegal(null)} />
    <DeleteAccountDialog isOpen={showDelete} onClose={() => setShowDelete(false)} />
    </>
  );
}
