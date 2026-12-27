import * as React from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useTravelContext } from "@/contexts/TravelContext";
import { passportLabel } from "@/lib/origins";
import { setReturnTo } from "@/lib/returnTo";
import { PassportPicker } from "./PassportPicker";

const linkStyle: React.CSSProperties = {
  background: "none", border: 0, padding: 0, cursor: "pointer", font: "inherit",
  color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 3,
};

/** "For a US passport · Change" (signed in with a passport). Change opens the picker. */
export function PassportChangeLine({ style }: { style?: React.CSSProperties }) {
  const { passport } = useTravelContext();
  const [open, setOpen] = React.useState(false);
  const label = passportLabel(passport);
  if (!label) return null;
  return (
    <div className="font-travis" style={{ fontSize: 11.5, color: "var(--ink-3)", ...style }}>
      For a {label} passport ·{" "}
      <button type="button" onClick={() => setOpen(true)} style={linkStyle}>Change</button>
      <PassportPicker open={open} onOpenChange={setOpen} />
    </div>
  );
}

/**
 * Entry with no passport to check against. Signed out: "Sign in to check"
 * opens phone sign-in and comes back here (new accounts via onboarding).
 * Signed in without a passport on file: "Add your passport".
 */
export function LockedEntry({ size = "tile" }: { size?: "tile" | "card" }) {
  const { isAuthenticated, openAuthModal } = useAuth();
  const here = useLocation();
  const [open, setOpen] = React.useState(false);
  const act = () => {
    if (isAuthenticated) return setOpen(true);
    setReturnTo(here.pathname + here.search);
    openAuthModal({ phone: true });
  };
  const card = size === "card";
  return (
    <div>
      <div
        className="font-travis"
        style={{
          fontSize: card ? 22 : "var(--rs-cell-size, 17px)",
          fontWeight: 500,
          lineHeight: 1.2,
          letterSpacing: "-0.01em",
          color: "var(--ink-2)",
        }}
      >
        Visa rules depend on your passport
      </div>
      <button
        type="button"
        onClick={act}
        className="font-travis"
        style={{ ...linkStyle, fontSize: card ? 13.5 : 11.5, marginTop: card ? 8 : 4 }}
      >
        {isAuthenticated ? "Add your passport" : "Sign in to check"}
      </button>
      {isAuthenticated && <PassportPicker open={open} onOpenChange={setOpen} />}
    </div>
  );
}
