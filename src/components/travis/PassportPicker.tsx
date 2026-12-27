import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BottomSheet } from "./native/BottomSheet";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { SearchIcon } from "./IconSet";
import { useAuth } from "@/contexts/AuthContext";
import { useTravelContext } from "@/contexts/TravelContext";
import { savePassportExpiry } from "@/lib/passportExpiry";
import { toCountryCode } from "@/lib/countryCodes";
import { COUNTRIES } from "@/onboarding/countries";
import { PassportExpiryField } from "./PassportExpiryField";

/** A dialog on desktop, a bottom sheet on phones. */
export function PickerSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  if (isDesktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="bg-travis-bg-raised border-travis-hair-strong font-travis text-travis-ink max-w-[540px] p-0">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="font-travis text-travis-ink" style={{ fontSize: 17, fontWeight: 600, letterSpacing: "-0.01em" }}>{title}</DialogTitle>
            {description && <DialogDescription className="text-travis-ink-3">{description}</DialogDescription>}
          </DialogHeader>
          <div className="p-4 pt-2">{children}</div>
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={title} description={description}>
      {children}
    </BottomSheet>
  );
}

/** Flag emoji for a country name or code ("United States" → 🇺🇸). */
export function passportFlag(nameOrCode: string | null | undefined): string {
  const c = toCountryCode(nameOrCode);
  if (!c) return "";
  const A = 0x1f1e6;
  return String.fromCodePoint(A + c.charCodeAt(0) - 65, A + c.charCodeAt(1) - 65);
}

/** Passport country picker (signed in): saves to the profile, and entry rules re-check at once. */
export function PassportPicker({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <PickerSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Passport"
      description="Entry and visa rules are checked for this passport."
    >
      <PassportPanel />
    </PickerSheet>
  );
}

function PassportPanel() {
  const { passport, setPassport } = useTravelContext();
  const { user, userProfile, updateProfile } = useAuth();
  const [query, setQuery] = React.useState("");
  const [saved, setSaved] = React.useState<null | "country" | "expiry">(null);
  const [failed, setFailed] = React.useState(false);
  const listRef = React.useRef<HTMLUListElement>(null);
  const q = query.trim().toLowerCase();
  const items = COUNTRIES.filter((c) => !q || c.name.toLowerCase().includes(q) || toCountryCode(c.name)?.toLowerCase() === q);
  const selectedCode = toCountryCode(passport);

  // Open with the current passport in view.
  React.useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "center" });
  }, []);

  // A quiet "Saved" beside the field that changed.
  const flash = (which: "country" | "expiry") => {
    setFailed(false);
    setSaved(which);
    window.setTimeout(() => setSaved((s) => (s === which ? null : s)), 2000);
  };

  const sectionLabel = (text: string, which: "country" | "expiry") => (
    <div className="flex items-center justify-between" style={{ marginBottom: 8 }}>
      <span className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: "0.14em", color: "var(--ink-3)" }}>
        {text}
      </span>
      {saved === which && (
        <span className="font-travis inline-flex items-center gap-1" style={{ fontSize: 12, color: "var(--ink-3)" }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Saved
        </span>
      )}
    </div>
  );

  return (
    <div className="font-travis">
      {sectionLabel("Country", "country")}
      <div
        className="flex items-center gap-2 border border-travis-hair px-3 mb-2"
        style={{ borderRadius: 6, background: "var(--bg-inset)" }}
      >
        <SearchIcon style={{ color: "var(--ink-3)" }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search country"
          className="bg-transparent border-0 outline-none flex-1 font-travis"
          style={{ color: "var(--ink)", padding: "10px 0", fontSize: 16 }}
        />
      </div>

      <ul ref={listRef} className="space-y-0.5 max-h-[248px] overflow-auto pr-1" role="listbox">
        {items.map((c) => {
          const code = toCountryCode(c.name);
          const selected = !!code && code === selectedCode;
          return (
            <li key={c.name}>
              <button
                type="button"
                role="option"
                aria-selected={selected}
                onClick={async () => {
                  if (selected) return;
                  try {
                    await setPassport(c.name);
                    flash("country");
                  } catch {
                    setFailed(true);
                  }
                }}
                className="w-full flex items-center gap-3 cursor-pointer border-0 bg-transparent"
                style={{
                  padding: "10px 12px",
                  textAlign: "left",
                  borderRadius: 4,
                  background: selected ? "color-mix(in oklch, var(--signal-ok) 12%, transparent)" : "transparent",
                }}
              >
                <span style={{ fontSize: 18, opacity: 0.9 }}>{c.flag}</span>
                <span className="font-travis flex-1 min-w-0 truncate" style={{ fontSize: 15, color: "var(--ink)" }}>
                  {c.name}
                </span>
                {selected && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--signal-ok)" strokeWidth="2.2" aria-hidden>
                    <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </li>
          );
        })}
        {items.length === 0 && (
          <li className="font-travis text-center" style={{ padding: 20, color: "var(--ink-4)", fontSize: 14 }}>
            No matches.
          </li>
        )}
      </ul>

      {user && passport && (
        <div style={{ marginTop: 18 }}>
          {sectionLabel("Expires", "expiry")}
          <PassportExpiryField
            id="passport-sheet-expiry"
            value={(userProfile?.passport_expires as string | null) ?? null}
            onlyComplete
            onChange={async (v) => {
              try {
                updateProfile(await savePassportExpiry(user.id, v));
                flash("expiry");
              } catch {
                setFailed(true);
              }
            }}
          />
        </div>
      )}
      {failed && (
        <div className="font-travis" style={{ fontSize: 12, color: "var(--signal-warn)", marginTop: 10 }}>
          Couldn't save. Try again.
        </div>
      )}
    </div>
  );
}
