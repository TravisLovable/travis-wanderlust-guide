import * as React from 'react';
import { BottomSheet } from './native/BottomSheet';
import { PassportExpiryField } from './PassportExpiryField';
import { TravelProgramsField } from './TravelProgramsField';
import { cleanPrograms, type TravelPrograms } from '@/lib/travelPrograms';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

/**
 * Profile: passport expiry and travel programs. (Passport country and home
 * city are changed from the context picker in the top bar.)
 */
export function ProfileSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { user, userProfile, updateProfile } = useAuth();
  const [expires, setExpires] = React.useState<string | null>(null);
  const [programs, setPrograms] = React.useState<TravelPrograms>({});
  const [state, setState] = React.useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  React.useEffect(() => {
    if (!open) return;
    setExpires(userProfile?.passport_expires ?? null);
    setPrograms(cleanPrograms(userProfile?.travel_programs));
    setState('idle');
  }, [open, userProfile]);

  const save = async () => {
    if (!user) return;
    setState('saving');
    const { data, error } = await supabase
      .from('users')
      .update({ passport_expires: expires, travel_programs: cleanPrograms(programs) })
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

  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Profile" description="Travis checks these against every trip.">
      <div className="flex flex-col font-travis" style={{ gap: 18, paddingBottom: 8 }}>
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
          {state === 'error' && <span style={{ fontSize: 12, color: 'var(--signal-warn, #f59e0b)' }}>Couldn't save. Try again.</span>}
        </div>
      </div>
    </BottomSheet>
  );
}
