import * as React from "react";
import { TransitCard } from "./TransitCard";
import {
  airportsOf, checkedLabel, defaultAirport, minutesLabel, optionLine, rideAppsLine, useArrivalAirports, useTransportGuide,
  type AirportGuide, type TransportGuide,
} from "@/lib/transportGuide";
import type { SelectedPlace } from "@/types/place";

/**
 * Transport overlay, from the curated, approval-gated transport_guides table.
 * One container, minimal:
 *   - airport toggle (cities with more than one airport; defaults to the
 *     traveler's arrival airport, else the main one)
 *   - Best way in: option · time · cost
 *   - the one catch, in plain words
 *   - Ride apps: names as plain text
 *   - at most 2 other options, one line each
 *   - source line
 * When the city has no approved guide, it falls back to Google drive and
 * transit times (TransitCard).
 */
export function TransportCard({ placeDetails, tripId }: { placeDetails: SelectedPlace | null; tripId?: string | null }) {
  const { guide, done } = useTransportGuide(placeDetails);
  const arrival = useArrivalAirports(tripId);
  if (!done) return null;
  if (!guide) return <TransitCard placeDetails={placeDetails} />;
  return <GuideView guide={guide} arrival={arrival} />;
}

export function GuideView({ guide: g, arrival = [] }: { guide: TransportGuide; arrival?: string[] }) {
  const airports = airportsOf(g);
  const initial = defaultAirport(airports, arrival);
  const [code, setCode] = React.useState(initial?.code ?? "");
  // The arrival airport can load after the first render: follow it until the traveler picks one.
  const picked = React.useRef(false);
  React.useEffect(() => {
    if (!picked.current && initial) setCode(initial.code);
  }, [initial?.code]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = airports.find((x) => x.code === code) ?? initial;
  const checked = checkedLabel(g.last_verified);
  if (!a) return null;

  return (
    <div className="font-travis">
      {airports.length > 1 && (
        <AirportToggle
          airports={airports}
          value={a.code}
          onChange={(c) => {
            picked.current = true;
            setCode(c);
          }}
        />
      )}
      <AirportView a={a} />
      {g.ride_apps.length > 0 && (
        <p style={{ margin: "14px 0 0", fontSize: 14.5, lineHeight: 1.45, color: "var(--ink)" }}>
          <span style={{ color: "var(--ink-3)" }}>Ride apps: </span>
          {rideAppsLine(g.ride_apps)}
        </p>
      )}
      {a.others.length > 0 && (
        <div style={{ marginTop: 14 }}>
          {a.others.map((o, i) => (
            <p key={`${o.label}-${i}`} style={{ margin: i ? "6px 0 0" : 0, fontSize: 14, lineHeight: 1.45, color: "var(--ink-2)" }}>
              {optionLine(o)}
            </p>
          ))}
        </div>
      )}
      <p style={{ margin: "20px 0 0", fontSize: 10.5, color: "var(--ink-3)" }}>
        Source: {g.sources.map((s) => s.name).join(", ")}
        {checked ? ` · checked ${checked}` : ""}
      </p>
    </div>
  );
}

function AirportView({ a }: { a: AirportGuide }) {
  const best = [a.best.label, minutesLabel(a.best), a.best.cost].filter(Boolean).join(" · ");
  return (
    <>
      <p style={{ margin: 0, fontSize: 16.5, lineHeight: 1.4, fontWeight: 500, color: "var(--ink)" }}>
        <span style={{ color: "var(--ink-3)", fontWeight: 400 }}>Best way in: </span>
        {best}
      </p>
      {a.catch && <p style={{ margin: "10px 0 0", fontSize: 14.5, lineHeight: 1.5, color: "var(--ink-2)" }}>{a.catch}</p>}
    </>
  );
}

/** HND | NRT: a segmented control, one segment per airport. */
function AirportToggle({ airports, value, onChange }: { airports: AirportGuide[]; value: string; onChange: (code: string) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Airport"
      className="inline-flex"
      style={{ marginBottom: 14, padding: 2, borderRadius: 8, border: "1px solid var(--hair-strong)" }}
    >
      {airports.map((x) => {
        const on = x.code === value;
        return (
          <button
            key={x.code}
            type="button"
            role="tab"
            aria-selected={on}
            aria-label={x.name}
            onClick={() => onChange(x.code)}
            className="font-travis-mono cursor-pointer border-0"
            style={{
              minWidth: 64, padding: "6px 14px", borderRadius: 6, fontSize: 13, letterSpacing: "0.06em",
              background: on ? "var(--ink)" : "transparent", color: on ? "var(--bg)" : "var(--ink-2)",
            }}
          >
            {x.code}
          </button>
        );
      })}
    </div>
  );
}
