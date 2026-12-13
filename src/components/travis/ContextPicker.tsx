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
import { FLAG } from "./FLAG";
import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { savePassportExpiry } from "@/lib/passportExpiry";
import { PassportExpiryEditor } from "./PassportExpiryField";
import { useTravelContext } from "@/contexts/TravelContext";
import { useGooglePlaces } from "@/hooks/useGooglePlaces";

/**
 * Country list seed. This is a representative subset — extend or replace
 * with a full ISO-3166 list when the wizard / picker is wired to real data.
 */
const COUNTRIES: Array<{ name: string; code: string; region: string }> = [
  { name: "United States",  code: "US", region: "North America" },
  { name: "Canada",         code: "CA", region: "North America" },
  { name: "Mexico",         code: "MX", region: "North America" },
  { name: "Portugal",       code: "PT", region: "Europe" },
  { name: "Spain",          code: "ES", region: "Europe" },
  { name: "France",         code: "FR", region: "Europe" },
  { name: "Italy",          code: "IT", region: "Europe" },
  { name: "Greece",         code: "GR", region: "Europe" },
  { name: "Germany",        code: "DE", region: "Europe" },
  { name: "United Kingdom", code: "GB", region: "Europe" },
  { name: "Ireland",        code: "IE", region: "Europe" },
  { name: "Netherlands",    code: "NL", region: "Europe" },
  { name: "Switzerland",    code: "CH", region: "Europe" },
  { name: "Iceland",        code: "IS", region: "Europe" },
  { name: "Japan",          code: "JP", region: "Asia" },
  { name: "Thailand",       code: "TH", region: "Asia" },
  { name: "Vietnam",        code: "VN", region: "Asia" },
  { name: "South Korea",    code: "KR", region: "Asia" },
  { name: "Indonesia",      code: "ID", region: "Asia" },
  { name: "Morocco",        code: "MA", region: "Africa" },
  { name: "Egypt",          code: "EG", region: "Africa" },
  { name: "Kenya",          code: "KE", region: "Africa" },
  { name: "South Africa",   code: "ZA", region: "Africa" },
  { name: "Cuba",           code: "CU", region: "Caribbean" },
  { name: "Brazil",         code: "BR", region: "South America" },
  { name: "Argentina",      code: "AR", region: "South America" },
  { name: "Peru",           code: "PE", region: "South America" },
  { name: "Colombia",       code: "CO", region: "South America" },
  { name: "Australia",      code: "AU", region: "Oceania" },
  { name: "New Zealand",    code: "NZ", region: "Oceania" },
];


type Tab = "passport" | "origin";

export type ContextPickerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  passport: string;
  setPassport: (value: string) => void;
  origin: string;
  setOrigin: (value: string) => void;
};

export function ContextPicker(props: ContextPickerProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [tab, setTab] = React.useState<Tab>("passport");

  const body = <ContextPickerBody {...props} tab={tab} setTab={setTab} />;

  if (isDesktop) {
    return (
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogContent className="bg-travis-bg-raised border-travis-hair-strong font-travis text-travis-ink max-w-[540px] p-0">
          <DialogHeader className="px-5 pt-5">
            <DialogTitle className="font-travis-display text-travis-ink">
              Travel context
            </DialogTitle>
            <DialogDescription className="text-travis-ink-3">
              Used to scope visa, health, and currency intelligence.
            </DialogDescription>
          </DialogHeader>
          <div className="p-4 pt-2">{body}</div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <BottomSheet
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Travel context"
      description="Used to scope visa, health, and currency intelligence."
    >
      {body}
    </BottomSheet>
  );
}

function ContextPickerBody({
  passport,
  setPassport,
  origin,
  setOrigin,
  tab,
  setTab,
  onOpenChange,
}: ContextPickerProps & {
  tab: Tab;
  setTab: (t: Tab) => void;
}) {
  const [query, setQuery] = React.useState("");
  const lower = query.trim().toLowerCase();
  const { user, userProfile, updateProfile } = useAuth();

  const items = COUNTRIES.filter(
    (c) =>
      !lower ||
      c.name.toLowerCase().includes(lower) ||
      c.code.toLowerCase().includes(lower) ||
      c.region.toLowerCase().includes(lower),
  );

  const onPick = (name: string) => {
    setPassport(name);
    onOpenChange(false);
  };

  return (
    <div>
      <div className="flex gap-2 mb-3">
        {(["passport", "origin"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={cn(
              "font-travis-mono uppercase cursor-pointer border",
              "transition-colors",
            )}
            style={{
              padding: "8px 14px",
              fontSize: 11,
              letterSpacing: "0.12em",
              borderRadius: 4,
              borderColor:
                tab === k ? "var(--hair-strong)" : "var(--hair)",
              background:
                tab === k ? "var(--bg-inset)" : "transparent",
              color: tab === k ? "var(--ink)" : "var(--ink-3)",
            }}
          >
            {k === "passport" ? "Passport" : "Location"}
          </button>
        ))}
      </div>

      {tab === "passport" && user && (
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

      {tab === "origin" ? (
        <LocationPanel onDone={() => onOpenChange(false)} />
      ) : (
      <>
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
          style={{
            color: "var(--ink)",
            padding: "10px 0",
            fontSize: 14,
          }}
        />
      </div>

      <ul
        className="space-y-0.5 max-h-[360px] overflow-auto pr-1"
        role="listbox"
      >
        {items.map((item) => {
          const isSelected =
            passport === item.name;
          const isCountry = true;
          return (
            <li key={item.code}>
              <button
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => onPick(item.name)}
                className="w-full flex items-center gap-3 cursor-pointer border-0 bg-transparent"
                style={{
                  padding: "10px 12px",
                  textAlign: "left",
                  borderRadius: 4,
                  background: isSelected
                    ? "color-mix(in oklch, var(--signal-ok) 12%, transparent)"
                    : "transparent",
                }}
              >
                <span style={{ fontSize: 18, opacity: 0.9 }}>
                  {FLAG[item.name] ?? ""}
                </span>
                <div className="flex-1 min-w-0">
                  <div
                    className="font-travis"
                    style={{ fontSize: 14, color: "var(--ink)" }}
                  >
                    {item.name}
                  </div>
                  {isCountry && (
                    <div
                      className="font-travis"
                      style={{ fontSize: 12, color: "var(--ink-3)" }}
                    >
                      {(item as { region: string }).region}
                    </div>
                  )}
                </div>
                <span
                  className="font-travis-mono uppercase"
                  style={{
                    fontSize: 10,
                    letterSpacing: "0.12em",
                    color: "var(--ink-4)",
                  }}
                >
                  {item.code}
                </span>
              </button>
            </li>
          );
        })}
        {items.length === 0 && (
          <li
            className="font-travis text-center"
            style={{
              padding: 20,
              color: "var(--ink-4)",
              fontSize: 13,
            }}
          >
            No matches.
          </li>
        )}
      </ul>
      </>
      )}
    </div>
  );
}

/**
 * Current location: where the traveler is now. Device location first; IP is
 * only a labeled fallback. Any city worldwide via Places (same as destination
 * search). Separate from the home city in Profile.
 */
function LocationPanel({ onDone }: { onDone: () => void }) {
  const { location, setLocationFromPlace, locateDevice } = useTravelContext();
  const [query, setQuery] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const { suggestions, isLoading, getPlaceDetails } = useGooglePlaces(query, query.trim().length >= 2, "city");

  const source =
    location?.source === "device" ? "From your device"
    : location?.source === "manual" ? "Set by you"
    : location?.source === "ip" ? "Approximate, from your network"
    : null;

  const useDevice = async () => {
    setBusy(true);
    setNote(null);
    const r = await locateDevice();
    setBusy(false);
    if (r.ok === true) return onDone();
    setNote(r.reason === "denied"
      ? "Location access is off for Travis. Turn it on in Settings, or search for your city below."
      : "Couldn't get your location. Search for your city below.");
  };

  const pick = async (placeId: string) => {
    const p = await getPlaceDetails(placeId);
    if (!p) return setNote("Couldn't load that city. Try again.");
    setLocationFromPlace(p);
    onDone();
  };

  return (
    <div>
      <div className="font-travis" style={{ fontSize: 14, color: "var(--ink)", marginBottom: 2 }}>
        {location?.label || "Not set"}
      </div>
      {source && (
        <div className="font-travis" style={{ fontSize: 12, color: location?.source === "ip" ? "var(--signal-warn)" : "var(--ink-3)", marginBottom: 12 }}>
          {source}
        </div>
      )}
      <button
        type="button"
        onClick={useDevice}
        disabled={busy}
        className="w-full cursor-pointer font-travis"
        style={{
          background: "transparent", border: "1px solid var(--hair-strong)", color: "var(--ink)",
          padding: "12px 14px", fontSize: 14, borderRadius: 6, marginBottom: 12, opacity: busy ? 0.6 : 1,
        }}
      >
        {busy ? "Finding you…" : "Use my current location"}
      </button>
      {note && <div className="font-travis" style={{ fontSize: 12, color: "var(--signal-warn)", marginBottom: 10 }}>{note}</div>}
      <div className="flex items-center gap-2 border border-travis-hair px-3 mb-3" style={{ borderRadius: 6, background: "var(--bg-inset)" }}>
        <SearchIcon style={{ color: "var(--ink-3)" }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any city"
          className="bg-transparent border-0 outline-none flex-1 font-travis"
          style={{ color: "var(--ink)", padding: "10px 0", fontSize: 14 }}
        />
      </div>
      <ul className="space-y-0.5 max-h-[300px] overflow-auto pr-1" role="listbox">
        {suggestions.map((s) => (
          <li key={s.place_id}>
            <button
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => pick(s.place_id)}
              className="w-full cursor-pointer border-0 bg-transparent text-left"
              style={{ padding: "10px 12px", borderRadius: 4 }}
            >
              <div className="font-travis" style={{ fontSize: 14, color: "var(--ink)" }}>{s.structured_formatting.main_text}</div>
              <div className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)" }}>{s.structured_formatting.secondary_text}</div>
            </button>
          </li>
        ))}
        {query.trim().length >= 2 && !isLoading && suggestions.length === 0 && (
          <li className="font-travis text-center" style={{ padding: 20, color: "var(--ink-4)", fontSize: 13 }}>No matches.</li>
        )}
      </ul>
      <div className="font-travis" style={{ fontSize: 12, color: "var(--ink-4)", marginTop: 10 }}>
        This is where you are now. Your home city, used when you come home, is in Profile.
      </div>
    </div>
  );
}
