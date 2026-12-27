import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { SubcardFrame } from "./SubcardFrame";
import type { SelectedPlace } from "@/types/place";

/**
 * Airport → City, from Google Maps Platform via the `airport-transfer` function.
 *
 * We don't know which airport the traveler flies into, so every main passenger
 * airport serving the destination is listed (max 3, busiest first), each with a
 * traffic-aware drive time (≈ taxi / ride-hail) and the public-transit option
 * (lines + fare where Google has it). Every value is from Google or not shown.
 */

type Leg = {
  minutes: number;
  km: number | null;
  lines?: { name: string; vehicle: string | null }[];
  fare?: { currency: string; amount: number } | null;
};
type AirportInfo = { name: string; distanceKm: number; drive: Leg | null; transit: Leg | null };
type TransferResponse = { airports?: AirportInfo[]; source?: string; error?: string };

type TransitCardProps = { placeDetails: SelectedPlace | null };

export function TransitCard({ placeDetails }: TransitCardProps) {
  const [airports, setAirports] = React.useState<AirportInfo[] | null>(null);
  const [loading, setLoading] = React.useState(false);

  const lat = placeDetails?.latitude;
  const lng = placeDetails?.longitude;

  React.useEffect(() => {
    if (lat == null || lng == null) return;
    let cancelled = false;
    setLoading(true);
    supabase.functions
      .invoke<TransferResponse>("airport-transfer", { body: { latitude: lat, longitude: lng } })
      .then(({ data, error }) => {
        if (!cancelled) setAirports(error || data?.error ? null : data?.airports ?? null);
      })
      .catch(() => !cancelled && setAirports(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [lat, lng]);

  const list = airports ?? [];
  if (!loading && list.length === 0) return null;
  const hasTimes = list.some((a) => a.drive || a.transit);

  return (
    <SubcardFrame
      bare
      label="Airport → City"
      meta={
        list.length > 1 ? (
          <span className="font-travis" style={{ fontSize: 11, color: "var(--ink-3)" }}>
            {list.length} airports
          </span>
        ) : undefined
      }
      footnote={
        list.length
          ? hasTimes
            ? "Source: Google Maps · typical early-afternoon times"
            : "Source: Google Maps"
          : undefined
      }
    >
      {loading && list.length === 0 ? (
        <div className="font-travis" style={{ padding: "16px 0", color: "var(--ink-3)", fontSize: 13 }}>
          Checking routes…
        </div>
      ) : (
        <div>
          {list.map((a, i) => (
            <div
              key={a.name}
              style={{
                padding: "12px 0",
                borderBottom: i < list.length - 1 ? "1px solid var(--hair)" : 0,
              }}
            >
              <div className="flex items-baseline justify-between gap-3">
                <div className="font-travis min-w-0 truncate" style={{ color: "var(--ink)", fontSize: 14, fontWeight: 500 }}>
                  {shortAirportName(a.name)}
                </div>
                <div className="font-travis-mono shrink-0" style={{ color: "var(--ink-4)", fontSize: 11 }}>
                  {a.distanceKm} km
                </div>
              </div>
              {a.drive && <Row mode="Taxi / ride-hail" minutes={a.drive.minutes} />}
              {a.transit && (
                <Row
                  mode="Public transit"
                  detail={transitDetail(a.transit)}
                  minutes={a.transit.minutes}
                />
              )}
            </div>
          ))}
        </div>
      )}
    </SubcardFrame>
  );
}

function Row({ mode, detail, minutes }: { mode: string; detail?: string | null; minutes: number }) {
  return (
    <div
      className="grid items-baseline"
      style={{ gridTemplateColumns: "minmax(0,1fr) auto", gap: 12, marginTop: 6 }}
    >
      <div className="min-w-0">
        <span className="font-travis" style={{ color: "var(--ink-2)", fontSize: 13 }}>
          {mode}
        </span>
        {detail && (
          <div className="font-travis truncate" style={{ color: "var(--ink-3)", fontSize: 11.5, marginTop: 1 }}>
            {detail}
          </div>
        )}
      </div>
      <div className="font-travis-mono tabular-nums" style={{ color: "var(--ink)", fontSize: 13 }}>
        {formatMinutes(minutes)}
      </div>
    </div>
  );
}

const dedupe = (xs: string[]) => xs.filter((x, i) => xs.indexOf(x) === i);

const VEHICLE: Record<string, string> = {
  SUBWAY: "Metro",
  METRO_RAIL: "Metro",
  HEAVY_RAIL: "Train",
  RAIL: "Train",
  COMMUTER_TRAIN: "Train",
  HIGH_SPEED_TRAIN: "Train",
  LONG_DISTANCE_TRAIN: "Train",
  MONORAIL: "Monorail",
  TRAM: "Tram",
  LIGHT_RAIL: "Light rail",
  BUS: "Bus",
  INTERCITY_BUS: "Coach",
  TROLLEYBUS: "Bus",
  FERRY: "Ferry",
};

/**
 * Glanceable route summary. Raw timetable names ("Cambridge - Brighton") mean
 * little to a visitor, so: one line → its name if it reads like a line name
 * ("Piccadilly Line"); several → the kinds of transport ("Bus → Train").
 * Airport-internal shuttles are dropped.
 */
function transitDetail(t: Leg): string | null {
  const lines = (t.lines ?? []).filter((l) => !/inter-?terminal|terminal shuttle|airport shuttle/i.test(l.name));
  let route = "";
  if (lines.length === 1 && !/ - /.test(lines[0].name)) {
    route = lines[0].name;
  } else if (lines.length) {
    route = dedupe(lines.map((l) => VEHICLE[l.vehicle ?? ""] ?? "Transit")).join(" → ");
  }
  const fare = t.fare ? formatMoney(t.fare) : "";
  return [route, fare].filter(Boolean).join(" · ") || null;
}

/** "Aéroport de Paris-Charles de Gaulle" → "Paris-Charles de Gaulle"; keeps short names as-is. */
function shortAirportName(n: string): string {
  return n.replace(/^Aéroport (de |d')/i, "").replace(/ International Airport$/i, " International");
}

function formatMinutes(m: number): string {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

function formatMoney({ currency, amount }: { currency: string; amount: number }): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
}
