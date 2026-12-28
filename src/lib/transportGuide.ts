import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import type { SelectedPlace } from "@/types/place";

/**
 * Airport-to-city guides from the curated, approval-gated transport_guides
 * table: one row per city, one entry per airport. Shared by the Transport card
 * and the Transport tile, so both read the same row and pick the same airport.
 */

export type TransportOption = {
  mode?: "train" | "bus" | "taxi" | "metro" | "shuttle" | "ride_app";
  label: string;
  minutes_min: number | null;
  minutes_max: number | null;
  cost: string | null;
  note?: string | null;
};

/** One airport: the best way in, the one catch worth knowing, up to 2 other options. */
export type AirportGuide = {
  code: string;
  name: string;
  /** The city's main airport (the default when the arrival airport is unknown). */
  main?: boolean;
  best: TransportOption & { /** Tile wording, e.g. "Keikyu from Haneda". */ tile?: string | null };
  /** One plain sentence or two, e.g. "In Tokyo, Uber and other apps call regular taxis…". */
  catch: string | null;
  others: TransportOption[];
};

export type TransportGuide = {
  city: string;
  places: string[];
  ride_apps: string[];
  airport_code: string;
  airport_name: string;
  airport_rules: string[];
  main_option: string;
  main_option_detail: string | null;
  typical_minutes_min: number;
  typical_minutes_max: number;
  typical_cost: string;
  options?: TransportOption[] | null;
  airports?: AirportGuide[] | null;
  sources: { name: string; url: string }[];
  last_verified: string | null;
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** The guide for this city, from rows for its country. */
export function pickGuide(rows: TransportGuide[], place: SelectedPlace | null): TransportGuide | null {
  if (!place) return null;
  const names = [place.name, ...(place.formatted_address ?? "").split(",")].filter(Boolean).map((s) => fold(String(s)));
  return rows.find((r) => [r.city, ...(r.places ?? [])].some((n) => names.includes(fold(n)))) ?? null;
}

/**
 * The guide's airports. Rows from before per-airport data become one airport:
 * the first option is the best way in, the first airport rule the catch.
 */
export function airportsOf(g: TransportGuide): AirportGuide[] {
  if (g.airports?.length) return g.airports.map((a) => ({ ...a, others: (a.others ?? []).slice(0, 2) }));
  const opts: TransportOption[] = g.options?.length
    ? g.options
    : [{ label: g.main_option, minutes_min: g.typical_minutes_min, minutes_max: g.typical_minutes_max, cost: g.typical_cost }];
  return [{
    code: g.airport_code, name: g.airport_name, main: true, best: opts[0], catch: g.airport_rules[0] ?? null,
    others: opts.slice(1, 3),
  }];
}

/** The arrival airport when the trip's flights land at one of them, else the main airport. */
export function defaultAirport(airports: AirportGuide[], arrival: string[] = []): AirportGuide | null {
  const want = new Set(arrival.map((c) => c.toUpperCase()));
  return airports.find((a) => want.has(a.code.toUpperCase())) ?? airports.find((a) => a.main) ?? airports[0] ?? null;
}

export function minutesLabel(o: TransportOption): string | null {
  if (o.minutes_min == null) return null;
  return o.minutes_max != null && o.minutes_max !== o.minutes_min ? `${o.minutes_min}–${o.minutes_max} min` : `${o.minutes_min} min`;
}

/** "Monorail · 13–25 min · ¥520" (parts that are missing are left out). */
export function optionLine(o: TransportOption): string {
  return [o.label, minutesLabel(o), o.cost].filter(Boolean).join(" · ");
}

/** "GO, Uber, DiDi, S.RIDE": names only, without notes in brackets. */
export function rideAppsLine(apps: string[]): string {
  return apps.map((a) => a.replace(/\s*\(.*?\)\s*/g, "").trim()).filter(Boolean).join(", ");
}

/** "Dec 27" this year, "Dec 27, 2026" otherwise; null when missing or invalid. */
export function checkedLabel(d: string | null | undefined, now = new Date()): string | null {
  if (!d) return null;
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  const sameYear = dt.getUTCFullYear() === now.getUTCFullYear();
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

// One read per country (card and tile share it).
const byCountry = new Map<string, Promise<TransportGuide[]>>();
function rowsFor(cc: string): Promise<TransportGuide[]> {
  let p = byCountry.get(cc);
  if (!p) {
    p = Promise.resolve(supabase.from("transport_guides" as never).select("*").eq("country_code", cc))
      .then(({ data, error }) => (error ? [] : ((data ?? []) as unknown as TransportGuide[])));
    p.then((rows) => rows.length || byCountry.delete(cc));
    byCountry.set(cc, p);
  }
  return p;
}

export function useTransportGuide(place: SelectedPlace | null): { guide: TransportGuide | null; done: boolean } {
  const cc = place?.country_code?.trim().toUpperCase();
  const [state, setState] = React.useState<{ guide: TransportGuide | null; done: boolean }>({ guide: null, done: false });
  React.useEffect(() => {
    if (!cc) return setState({ guide: null, done: true });
    let cancelled = false;
    rowsFor(cc).then((rows) => !cancelled && setState({ guide: pickGuide(rows, place), done: true }));
    return () => {
      cancelled = true;
    };
  }, [cc, place]);
  return state;
}

/** Airports the trip's flights land at (the traveler's own flights; empty when none are saved). */
export function useArrivalAirports(tripId: string | null | undefined): string[] {
  const [codes, setCodes] = React.useState<string[]>([]);
  React.useEffect(() => {
    if (!tripId) return setCodes([]);
    let cancelled = false;
    Promise.resolve(supabase.from("trip_flights" as never).select("arr_iata").eq("trip_id", tripId))
      .then(({ data }) => {
        if (!cancelled) setCodes(((data ?? []) as { arr_iata: string }[]).map((r) => r.arr_iata).filter(Boolean));
      });
    return () => {
      cancelled = true;
    };
  }, [tripId]);
  return codes;
}
