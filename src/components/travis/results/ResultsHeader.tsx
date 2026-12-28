import * as React from "react";
import { Share } from "lucide-react";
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
  /** Destination IANA time zone: adds the local time to the meta line ("· 9:42 AM"). */
  timeZone?: string | null;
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
  timeZone = null,
}: ResultsHeaderProps) {
  const local = useLocalTime(timeZone);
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
  const meta = local ? `${line} · ${local}` : line;
  // Without the country (the city is right above it): used when the full line doesn't fit.
  const short = here || !country ? meta : [dateRange, nights !== null ? `${nights} night${nights === 1 ? "" : "s"}` : null, local]
    .filter(Boolean).join(" · ");
  const metaRef = React.useRef<HTMLDivElement>(null);
  const [fits, setFits] = React.useState(true);
  React.useLayoutEffect(() => {
    const el = metaRef.current;
    if (!el) return;
    const measure = () => {
      // Measure the full line off-screen at the same font, against the line's width.
      const probe = el.cloneNode() as HTMLDivElement;
      probe.textContent = meta;
      Object.assign(probe.style, { position: "absolute", visibility: "hidden", width: "auto", left: "-9999px" });
      el.parentElement?.appendChild(probe);
      setFits(probe.scrollWidth <= el.clientWidth + 0.5);
      probe.remove();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [meta]);

  // Long names shrink so the city always fits on one line at phone width.
  const cityFont = `min(clamp(40px, 11vw, 72px), calc((100vw - 40px) / ${Math.max(city.length, 6) * 0.62}))`;

  return (
    <header style={{ color: "var(--ink)" }}>
      <div className="flex items-center gap-3" style={{ minHeight: 32 }}>
        <button
          type="button"
          onClick={onNewQuery}
          className="inline-flex items-center gap-1 cursor-pointer bg-transparent border-0 p-0 font-travis shrink-0"
          style={{ color: "var(--ink-2)", fontSize: 14 }}
        >
          <ChevronLeftIcon width={16} height={16} />
          New search
        </button>
        {entryBadge && (
          <span
            // Never truncated: the bar holds only ‹ New search, this and Share.
            className="font-travis inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            style={{ fontSize: 12.5, color: entryBadge.ok ? "var(--signal-ok)" : "var(--signal-warn)" }}
          >
            <span
              aria-hidden
              style={{
                display: "inline-block",
                flex: "none",
                width: 6,
                height: 6,
                borderRadius: 999,
                background: entryBadge.ok ? "var(--signal-ok)" : "var(--signal-warn)",
              }}
            />
            <span>{entryBadge.text}</span>
          </span>
        )}
        <span className="ml-auto inline-flex items-center gap-3 shrink-0">
          {onShare && (
            <button
              type="button"
              onClick={onShare}
              disabled={shareState === "busy"}
              aria-label={shareState === "copied" ? "Link copied" : "Share"}
              className="inline-flex items-center gap-1 cursor-pointer bg-transparent border-0 p-1 font-travis"
              style={{ color: "var(--ink-2)", fontSize: 12.5, opacity: shareState === "busy" ? 0.5 : 1 }}
            >
              {shareState === "copied" ? "Copied" : <Share width={18} height={18} strokeWidth={1.5} aria-hidden />}
            </button>
          )}
        </span>
      </div>

      <h1
        className="font-travis-display uppercase whitespace-nowrap"
        style={{
          fontWeight: 500,
          fontSize: cityFont,
          letterSpacing: "-0.035em",
          lineHeight: 0.9,
          margin: "var(--rs-title-gap, 16px) 0 8px",
          color: "rgba(255,255,255,0.92)",
        }}
      >
        {city.toUpperCase()}
      </h1>

      <div
        // One line, always (checked at iPhone SE and 17 Pro widths).
        ref={metaRef}
        className="font-travis whitespace-nowrap overflow-hidden"
        style={{ fontSize: 15, letterSpacing: "0", color: "rgba(255,255,255,0.55)" }}
      >
        {fits ? meta : short}
      </div>
    </header>
  );
}

function toDate(iso: string): Date | null {
  if (!iso) return null;
  const d = new Date(iso + (iso.length === 10 ? "T00:00:00" : ""));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "9:42 AM" in the destination, kept current to the minute; null without a time zone. */
function useLocalTime(timeZone: string | null): string | null {
  const fmt = React.useCallback(() => {
    if (!timeZone) return null;
    try {
      return new Date().toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
    } catch {
      return null;
    }
  }, [timeZone]);
  const [t, setT] = React.useState(fmt);
  React.useEffect(() => {
    setT(fmt());
    if (!timeZone) return;
    const id = setInterval(() => setT(fmt()), 15_000);
    return () => clearInterval(id);
  }, [fmt, timeZone]);
  return t;
}
