import * as React from "react";
import { ChevronLeftIcon } from "../IconSet";
import { differenceInDays, format } from "date-fns";

type ResultsHeaderProps = {
  /** City name (left of the comma). */
  city: string;
  /** Country name (right of the comma) — optional. */
  country?: string | null;
  /** Checkin ISO date string. */
  checkin: string;
  /** Checkout ISO date string. */
  checkout: string;
  /** Origin three-letter code, e.g. NYC. */
  originCode?: string;
  /** Destination three-letter code, e.g. LIS. */
  destCode?: string;
  /** Optional ISO 3166-1 alpha-2 country code, lowercase or uppercase. */
  countryCode?: string | null;
  /** Click handler for the "← New query" pill. */
  onNewQuery: () => void;
  /** Entry verdict badge (same source as the Entry card). Hidden while unknown. */
  entryBadge?: { text: string; ok: boolean } | null;
  /** Share a read-only link to this brief. Hidden when not provided. */
  onShare?: () => void;
  /** Label state for the Share pill. */
  shareState?: "idle" | "busy" | "copied";
  /** Traveler is there now: "In Palomino · through Dec 13" instead of the trip line. */
  here?: boolean;
};

export function ResultsHeader({
  city,
  country,
  checkin,
  checkout,
  onNewQuery,
  entryBadge,
  onShare,
  shareState = "idle",
  here = false,
}: ResultsHeaderProps) {
  const start = toDate(checkin);
  const end = toDate(checkout);
  const nights = start && end ? Math.max(0, differenceInDays(end, start)) : null;
  const dateRange =
    start && end && checkin === checkout
      ? format(start, "MMM d")
      : start && end
      ? start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
        ? `${format(start, "MMM d")}–${format(end, "d")}`
        : `${format(start, "MMM d")}–${format(end, "MMM d")}`
      : "";
  const line = here && end ? `In ${city} · through ${format(end, "MMM d")}` : [
    country,
    dateRange,
    nights !== null ? `${nights} night${nights === 1 ? "" : "s"}` : null,
  ].filter(Boolean).join(" · ");

  // Long names shrink so the city always fits on one line at phone width.
  const cityFont = `min(clamp(40px, 11vw, 72px), calc((100vw - 40px) / ${Math.max(city.length, 6) * 0.62}))`;

  return (
    <header style={{ color: "var(--ink)" }}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onNewQuery}
          className="inline-flex items-center gap-1 cursor-pointer bg-transparent font-travis-mono uppercase"
          style={{
            border: "1px solid var(--hair-strong)",
            borderRadius: 4,
            color: "var(--ink-3)",
            padding: "4px 10px 4px 8px",
            fontSize: 10,
            letterSpacing: "0.1em",
          }}
        >
          <ChevronLeftIcon width={11} height={11} />
          New query
        </button>
        {entryBadge && (
          <span
            className="font-travis-mono uppercase inline-flex items-center gap-2"
            style={{
              fontSize: 9,
              letterSpacing: "0.16em",
              color: entryBadge.ok ? "var(--signal-ok)" : "var(--signal-warn)",
            }}
          >
            <span
              aria-hidden
              style={{
                display: "inline-block",
                width: 6,
                height: 6,
                background: entryBadge.ok ? "var(--signal-ok)" : "var(--signal-warn)",
              }}
            />
            {entryBadge.text}
          </span>
        )}
        {onShare && (
          <button
            type="button"
            onClick={onShare}
            disabled={shareState === "busy"}
            className="ml-auto inline-flex items-center cursor-pointer bg-transparent font-travis-mono uppercase"
            style={{
              border: "1px solid var(--hair-strong)",
              borderRadius: 4,
              color: "var(--ink-3)",
              padding: "4px 10px",
              fontSize: 10,
              letterSpacing: "0.1em",
              opacity: shareState === "busy" ? 0.5 : 1,
            }}
          >
            {shareState === "copied" ? "Link copied" : "Share"}
          </button>
        )}
      </div>

      <h1
        className="font-travis-display uppercase whitespace-nowrap"
        style={{
          fontWeight: 500,
          fontSize: cityFont,
          letterSpacing: "-0.035em",
          lineHeight: 0.9,
          margin: "16px 0 8px",
          color: "rgba(255,255,255,0.92)",
        }}
      >
        {city.toUpperCase()}
      </h1>

      <div
        className="font-travis"
        style={{ fontSize: 15, letterSpacing: "0", color: "rgba(255,255,255,0.55)" }}
      >
        {line}
      </div>
    </header>
  );
}

function toDate(iso: string): Date | null {
  if (!iso) return null;
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return Number.isNaN(d.getTime()) ? null : d;
}
