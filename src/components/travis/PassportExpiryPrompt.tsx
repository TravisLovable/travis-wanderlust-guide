import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { markExpiryPrompted, savePassportExpiry } from '@/lib/passportExpiry';
import { BottomSheet } from './native/BottomSheet';
import { PassportExpiryEditor } from './PassportExpiryField';

/** Seconds the brief must be on screen (app in front, nothing else open) first. */
const SEEN_SECONDS = 10;

/**
 * One-time ask on a search result: shown to travelers with no passport expiry
 * saved, on an international trip, only after the brief has been on screen for
 * a while (never over the first look at the results, or right after sign-in).
 * Marked as asked in the profile once the traveler answers or dismisses it, so
 * a sheet that was never actually seen asks again next time.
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
    // Count only time the brief is actually in front of the traveler.
    let seen = 0;
    const id = window.setInterval(() => {
      const inFront = document.visibilityState === 'visible' && !document.querySelector('[role="dialog"]');
      if (inFront) seen += 1;
      if (seen >= SEEN_SECONDS) {
        window.clearInterval(id);
        setOpen(true);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [eligible, user]);

  const asked = React.useRef(false);
  const markAsked = () => {
    if (asked.current || !user) return;
    asked.current = true;
    markExpiryPrompted(user.id).catch(() => undefined);
    updateProfile({ ...userProfile, passport_expiry_prompted_at: new Date().toISOString() });
  };
  const close = () => {
    markAsked();
    setOpen(false);
  };

  if (!user) return null;
  return (
    <BottomSheet
      open={open}
      onOpenChange={(o) => (o ? setOpen(true) : close())}
      title="When does your passport expire?"
      description="Add the month and year and Travis will check it against every trip's passport rule."
    >
      <div className="flex flex-col font-travis" style={{ gap: 14, paddingBottom: 8 }}>
        <PassportExpiryEditor
          initial={null}
          onSave={async (v) => {
            asked.current = true;
            updateProfile(await savePassportExpiry(user.id, v));
            setOpen(false);
          }}
        />
        <button
          type="button"
          onClick={close}
          className="font-travis self-start"
          style={{ fontSize: 14, color: 'var(--ink-2)', background: 'transparent', border: 0, padding: '6px 0', cursor: 'pointer' }}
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
