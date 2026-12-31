import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { markExpiryPrompted, savePassportExpiry } from '@/lib/passportExpiry';
import { BottomSheet } from './native/BottomSheet';
import { PassportExpiryEditor } from './PassportExpiryField';
import { shouldAskPassport, TRIP_MONITORED_EVENT } from '@/lib/monitorFlow';

/**
 * One-time ask, right after the traveler monitors an international trip with
 * no passport expiry saved. Never on a timer over the results: it used to
 * slide up over "Monitor this trip" and take the tap. Waits until the app is
 * back in front (after Messages) and no other sheet is open. Marked as asked
 * in the profile once answered or dismissed.
 * The permanent field lives in the Travel context sheet's Passport tab.
 */
export function PassportExpiryPrompt({ international }: { international: boolean }) {
  const { user, userProfile, updateProfile } = useAuth();
  const [open, setOpen] = React.useState(false);
  const [justMonitored, setJustMonitored] = React.useState(false);

  React.useEffect(() => {
    const on = () => setJustMonitored(true);
    window.addEventListener(TRIP_MONITORED_EVENT, on);
    return () => window.removeEventListener(TRIP_MONITORED_EVENT, on);
  }, []);

  React.useEffect(() => {
    if (!justMonitored || open) return;
    const check = () => {
      const ok = shouldAskPassport({
        signedIn: !!user && !!userProfile,
        international,
        hasExpiry: !!userProfile?.passport_expires,
        alreadyAsked: !!userProfile?.passport_expiry_prompted_at,
        justMonitored,
        appVisible: document.visibilityState === 'visible',
        otherSheetOpen: !!document.querySelector('[role="dialog"]'),
      });
      if (ok) {
        window.clearInterval(id);
        setOpen(true);
      }
    };
    // A short beat after the save (or the return from Messages), then check each second.
    const id = window.setInterval(check, 1000);
    return () => window.clearInterval(id);
  }, [justMonitored, open, user, userProfile, international]);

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
