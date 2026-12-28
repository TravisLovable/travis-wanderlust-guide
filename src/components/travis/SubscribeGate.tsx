// The one gate in front of "monitor this trip": the Monitor button, the
// results-page switch and the homepage list switch all call ask().
//
// No access → on iPhone, the paywall for that trip ("Keep Travis watching
// Tokyo, Jan 27–30"), and after a purchase the action that was asked for runs;
// on the web, "Subscribe in the Travis iPhone app." (no purchases on the web).
//
// The server decides access (has_access) and enforces it on every save; this
// only avoids a round trip that would fail.

import * as React from "react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { canPurchase, useAccess, WEB_SUBSCRIBE_LINE, type Access } from "@/lib/billing";
import { useTexting } from "@/hooks/useTexting";
import { Paywall } from "@/components/travis/Paywall";

export type GateTrip = { city: string; start: string; end: string };
type Pending = { trip: GateTrip; then: () => void };

type Gate = {
  access: Access & { refresh: () => Promise<boolean> };
  /** Run `then` if the user has access; otherwise show the paywall (or the web line) for this trip. */
  ask: (trip: GateTrip, then: () => void) => Promise<void>;
  /** Show the paywall / web line without checking first (the server said no). */
  block: (trip: GateTrip, then: () => void) => void;
};

const Ctx = React.createContext<Gate | null>(null);

export function SubscribeGateProvider({ children }: { children: React.ReactNode }) {
  const { userProfile } = useAuth();
  const access = useAccess(userProfile?.id);
  const { connected } = useTexting();
  const [pending, setPending] = React.useState<Pending | null>(null);

  const block = React.useCallback((trip: GateTrip, then: () => void) => {
    if (canPurchase()) setPending({ trip, then });
    else toast(WEB_SUBSCRIBE_LINE, { duration: 5000 });
  }, []);

  const ask = React.useCallback(async (trip: GateTrip, then: () => void) => {
    // Known yes: go straight on (keeps the same-tap Messages open working).
    if (access.access) return then();
    if (await access.refresh()) return then();
    block(trip, then);
  }, [access, block]);

  const value = React.useMemo(() => ({ access, ask, block }), [access, ask, block]);
  return (
    <Ctx.Provider value={value}>
      {children}
      {pending && (
        <Paywall
          trip={pending.trip}
          textsOn={connected}
          onClose={() => setPending(null)}
          onSubscribed={() => {
            access.refresh();
            pending.then();
          }}
        />
      )}
    </Ctx.Provider>
  );
}

export function useSubscribeGate(): Gate {
  const g = React.useContext(Ctx);
  if (!g) throw new Error("useSubscribeGate outside SubscribeGateProvider");
  return g;
}
