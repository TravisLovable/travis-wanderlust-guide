import * as React from "react";
import { Logo } from "./Logo";
import { UserMenu } from "./UserMenu";
import { LiveChip } from "./LiveChip";
import { ChevronDownIcon, PinIcon } from "./IconSet";
import { useTravelContext } from "@/contexts/TravelContext";

type MobileHeaderProps = {
  /** Passport country label (full or short); rendered as a 2–3 char ISO code. */
  passport: string;
  /** Home/origin city code, e.g. "NYC". */
  origin: string;
  /** Opens the travel-context picker. Omit on screens without one (selector is inert). */
  onContextClick?: () => void;
};

/** "Dibulla"; "Near Tampa" when it's only a guess from the internet connection. */
export function currentCityLabel(loc: { city?: string; label?: string; source?: string } | null | undefined): string | null {
  const city = (loc?.city || loc?.label?.split(",")[0] || "").trim();
  if (!city) return null;
  return loc?.source === "ip" ? `Near ${city}` : city;
}

/**
 * Mobile-only persistent header (<768px); desktop uses the sticky Topbar.
 * Travis wordmark · LIVE (only while Travis is monitoring) · {ISO} · {city} context selector · account avatar.
 * Shared by the homepage and the resolve screen so the row stays identical.
 */
export function MobileHeader({ origin, onContextClick }: MobileHeaderProps) {
  // The chip is where the traveler is now: just the city, in plain words.
  const { location } = useTravelContext();
  const where = currentCityLabel(location) ?? (origin && origin !== "—" ? origin : "Set location");
  return (
    <header
      className="flex md:hidden items-center justify-between gap-3 px-5 border-b border-travis-hair"
      // Safe-area top so the wordmark clears the status bar / Dynamic Island.
      // Content row stays 56px; the inset is added on top (border-box).
      style={{ height: "calc(56px + var(--sat))", paddingTop: "var(--sat)" }}
    >
      <Logo />
      <div className="flex items-center gap-2.5">
        <LiveChip />
        <button
          type="button"
          onClick={onContextClick}
          aria-label={`Current location: ${where}. Change`}
          className="inline-flex items-center gap-1.5 font-travis cursor-pointer"
          style={{
            fontSize: 12.5,
            maxWidth: 150,
            color: "var(--ink-2)",
            border: "1px solid var(--hair-strong)",
            borderRadius: 6,
            padding: "5px 8px",
            background: "var(--bg-inset)",
          }}
        >
          <PinIcon width={12} height={12} style={{ color: "var(--ink-3)", flex: "none" }} />
          <span className="truncate">{where}</span>
          <ChevronDownIcon width={10} height={10} style={{ color: "var(--ink-3)" }} />
        </button>
        <UserMenu />
      </div>
    </header>
  );
}
