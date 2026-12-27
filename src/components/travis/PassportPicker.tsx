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
import { PassportExpiryEditor } from "./PassportExpiryField";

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
            <DialogTitle className="font-travis-display text-travis-ink">{title}</DialogTitle>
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
      <PassportPanel onDone={() => onOpenChange(false)} />
    </PickerSheet>
  );
}

function PassportPanel({ onDone }: { onDone: () => void }) {
  const { passport, setPassport } = useTravelContext();
  const { user, userProfile, updateProfile } = useAuth();
  const [query, setQuery] = React.useState("");
  const q = query.trim().toLowerCase();
  const items = COUNTRIES.filter((c) => !q || c.name.toLowerCase().includes(q) || toCountryCode(c.name)?.toLowerCase() === q);
  const selectedCode = toCountryCode(passport);
  const profilePassport = (userProfile?.passport_country as string | null) ?? null;
  const isProfilePassport = !!profilePassport && toCountryCode(profilePassport) === selectedCode;

  return (
    <div>
      {user && isProfilePassport && (
        <div style={{ marginBottom: 14 }}>
          <div
            className="font-travis-mono uppercase"
            style={{ fontSize: 10, letterSpacing: "0.14em", color: "var(--ink-3)", marginBottom: 8 }}
          >
            Passport expires
          </div>
          <PassportExpiryEditor
            initial={(userProfile?.passport_expires as string | null) ?? null}
            onSave={async (v) => updateProfile(await savePassportExpiry(user.id, v))}
          />
          <div style={{ fontSize: 12, color: "var(--ink-4)", marginTop: 6 }}>
            Month and year only. Travis checks it against each trip's passport rule.
          </div>
        </div>
      )}

      <div
        className="flex items-center gap-2 border border-travis-hair px-3 mb-3"
        style={{ borderRadius: 6, background: "var(--bg-inset)" }}
      >
        <SearchIcon style={{ color: "var(--ink-3)" }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search country"
          className="bg-transparent border-0 outline-none flex-1 font-travis"
          style={{ color: "var(--ink)", padding: "10px 0", fontSize: 14 }}
        />
      </div>

      <ul className="space-y-0.5 max-h-[360px] overflow-auto pr-1" role="listbox">
        {items.map((c) => {
          const code = toCountryCode(c.name);
          const selected = !!code && code === selectedCode;
          return (
            <li key={c.name}>
              <button
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  void setPassport(c.name);
                  onDone();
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
                <span className="font-travis flex-1 min-w-0 truncate" style={{ fontSize: 14, color: "var(--ink)" }}>
                  {c.name}
                </span>
                <span
                  className="font-travis-mono uppercase"
                  style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-4)" }}
                >
                  {code}
                </span>
              </button>
            </li>
          );
        })}
        {items.length === 0 && (
          <li className="font-travis text-center" style={{ padding: 20, color: "var(--ink-4)", fontSize: 13 }}>
            No matches.
          </li>
        )}
      </ul>
    </div>
  );
}
