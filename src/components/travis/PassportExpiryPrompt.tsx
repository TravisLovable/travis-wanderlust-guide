import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { markExpiryPrompted, savePassportExpiry } from '@/lib/passportExpiry';
import { BottomSheet } from './native/BottomSheet';
import { PassportExpiryEditor } from './PassportExpiryField';

/**
 * One-time ask on a search result: shown once to travelers with no passport
 * expiry saved, on an international trip, a few seconds after the brief is
 * visible (never over the first look at the results).
 * Marked as shown in the profile, so it never appears again (dismissed or not).
 * The permanent field lives in the Travel context sheet's Passport tab.
 */
export function PassportExpiryPrompt({ ready, international }: { ready: boolean; international: boolean }) {
  const { user, userProfile, updateProfile } = useAuth();
  const [open, setOpen] = React.useState(false);
  const eligible =
    ready && international && !!user && !!userProfile &&
    !userProfile.passport_expires && !userProfile.passport_expiry_prompted_at;

  React.useEffect(() => {
    if (!eligible || !user) return;
    const id = window.setTimeout(() => {
      setOpen(true);
      markExpiryPrompted(user.id).catch(() => undefined);
      updateProfile({ ...userProfile, passport_expiry_prompted_at: new Date().toISOString() });
    }, 4000);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible]);

  if (!user) return null;
  return (
    <BottomSheet
      open={open}
      onOpenChange={setOpen}
      title="When does your passport expire?"
      description="Add the month and year and Travis will check it against every trip's passport rule."
    >
      <div className="flex flex-col font-travis" style={{ gap: 14, paddingBottom: 8 }}>
        <PassportExpiryEditor
          initial={null}
          onSave={async (v) => {
            updateProfile(await savePassportExpiry(user.id, v));
            setOpen(false);
          }}
        />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="font-travis-mono uppercase self-start"
          style={{ fontSize: 11, letterSpacing: '0.12em', color: 'var(--ink-3)', background: 'transparent', border: 0, padding: '6px 0', cursor: 'pointer' }}
        >
          Not now
        </button>
        <p style={{ fontSize: 12, color: 'var(--ink-4)', margin: 0 }}>
          You can add or change it any time under Passport in Travel context.
        </p>
      </div>
    </BottomSheet>
  );
}
