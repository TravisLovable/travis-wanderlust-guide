import * as React from "react";
import { SubcardFrame } from "./SubcardFrame";
import { nagerCovers } from "@/services/events/providers/nagerHolidays";
import { fetchCalendarificHolidays } from "@/services/events/providers/calendarificHolidays";
import { useEvents } from "@/hooks/useEvents";
import type { TravisEvent } from "@/services/events";
import type { SelectedPlace } from "@/types/place";
import type { GroundItem } from "@/hooks/useVerifiedTripFacts";

type EventsCardProps = {
  placeDetails: SelectedPlace | null;
  dates: { checkin: string; checkout: string };
  destination: string;
  /** Festival and holiday seasons for these dates (curated, e.g. cherry blossom season). */
  seasons?: GroundItem[];
};

// The card renders every event the service returns (already relevance-filtered
// and capped). If they overflow, the body scrolls inside the card's fixed
// height — the card never grows unbounded and pushes the page.
const MAX_BODY_HEIGHT = 360;

/**
 * Events cell ("During your stay").
 *
 * Backed by the provider-merge events service (src/services/events):
 *   - Nager.Date   — public holidays, direct keyless client call
 *   - Calendarific — national holidays where Nager has no data (Edge Function)
 *   - PredictHQ    — sporting events and festivals ONLY (Edge Function)
 *
 * The service normalizes, applies the trip-window + relevance filters, dedupes,
 * ranks chronologically, and caps; this card only formats + renders. No
 * fabrication: when no provider returns anything we show an honest empty state
 * rather than inventing events.
 */
export function EventsCard({ placeDetails, dates, destination, seasons = [] }: EventsCardProps) {
  const city = asString(placeDetails?.name) ?? asString(destination) ?? "";
  const countryCode = placeDetails?.country_code?.trim().toUpperCase();

  const { events, isLoading } = useEvents(
    dates.checkin && dates.checkout && (countryCode || city)
      ? {
          city,
          countryCode,
          latitude: placeDetails?.latitude,
          longitude: placeDetails?.longitude,
          startDate: dates.checkin,
          endDate: dates.checkout,
        }
      : null,
  );

  const rows = events;

  // Holiday source coverage: an unsupported country shows a note instead of
  // implying "no holidays".
  const cc = placeDetails?.country_code?.toUpperCase();
  const [holidaysCovered, setHolidaysCovered] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    setHolidaysCovered(null);
    if (cc)
      nagerCovers(cc)
        .then((v) =>
          v === false && dates.checkin && dates.checkout
            ? fetchCalendarificHolidays(cc, dates.checkin, dates.checkout).then((r) => (r === null ? false : true))
            : v,
        )
        .then((v) => !cancelled && setHolidaysCovered(v));
    return () => {
      cancelled = true;
    };
  }, [cc, dates.checkin, dates.checkout]);

  return (
    <SubcardFrame
      label="During your stay"
      footnote="Sports & festivals: PredictHQ · Holidays: Nager.Date / Calendarific"
    >
      <div
        style={{
          padding: 0,
          maxHeight: MAX_BODY_HEIGHT,
          overflowY: "auto",
          WebkitOverflowScrolling: "touch",
        }}
      >
        {isLoading && rows.length === 0 && (
          <div
            className="font-travis"
            style={{ padding: "16px 20px", color: "var(--ink-3)", fontSize: 13 }}
          >
            Resolving events…
          </div>
        )}

        {seasons.map((s, i) => (
          <div key={`season-${i}`} style={{ padding: "14px 20px", borderBottom: "1px solid var(--hair)" }}>
            <div className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)" }}>{s.when}</div>
            <div className="font-travis" style={{ fontSize: 13.5, fontWeight: 500, color: "var(--ink)", marginTop: 2 }}>{s.headline}</div>
            <div className="font-travis" style={{ fontSize: 13, color: "var(--ink-2)", marginTop: 4, lineHeight: 1.45 }}>{s.body}</div>
            {s.what_to_do && <div className="font-travis" style={{ fontSize: 13, color: "var(--ink)", marginTop: 4 }}>{s.what_to_do}</div>}
          </div>
        ))}

        {!isLoading && rows.length === 0 && seasons.length === 0 && (
          <div
            className="font-travis"
            style={{ padding: "16px 20px", color: "var(--ink-4)", fontSize: 13 }}
          >
            No major sporting events, festivals or public holidays found for these dates.
          </div>
        )}

        {!isLoading && holidaysCovered === false && (
          <div
            className="font-travis"
            style={{ padding: rows.length ? "10px 20px 14px" : "0 20px 16px", color: "var(--ink-4)", fontSize: 12 }}
          >
            Public holiday dates aren't available for this country yet.
          </div>
        )}

        {rows.map((item, i) => (
          <Row key={item.id} item={item} last={i === rows.length - 1} />
        ))}
      </div>
    </SubcardFrame>
  );
}

function Row({ item, last }: { item: TravisEvent; last: boolean }) {
  const dateLabel = formatRange(item.startDate, item.endDate);
  const note = noteFor(item);
  const titleEl = (
    <span
      className="font-travis truncate"
      style={{ color: "var(--ink)", fontSize: 13.5, fontWeight: 500 }}
    >
      {item.title}
    </span>
  );

  return (
    <div
      style={{
        padding: "14px 20px",
        borderBottom: last ? "none" : "1px solid var(--hair)",
      }}
    >
      <div className="flex justify-between items-baseline gap-3">
        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="truncate"
            style={{ textDecoration: "none" }}
          >
            {titleEl}
          </a>
        ) : (
          titleEl
        )}
        <span
          className="font-travis shrink-0"
          style={{ color: "var(--ink-3)", fontSize: 12.5 }}
        >
          {dateLabel}
        </span>
      </div>
      {note && (
        <div
          className="font-travis"
          style={{ color: "var(--ink-3)", fontSize: 12, marginTop: 3 }}
        >
          {note}
        </div>
      )}
    </div>
  );
}

/** Secondary line: category, plus venue when known. */
function noteFor(item: TravisEvent): string | undefined {
  const cat = item.category === "holiday" ? "Holiday" : asString(item.category);
  const parts = [cat, asString(item.venue)].filter(Boolean);
  return parts.length ? parts.join(" · ") : undefined;
}

const asString = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length > 0 ? t : undefined;
};

function formatShort(iso: string): string {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatRange(startIso: string, endIso: string | undefined): string {
  const start = formatShort(startIso);
  if (!endIso || endIso === startIso) return start;
  return `${start} → ${formatShort(endIso)}`;
}
