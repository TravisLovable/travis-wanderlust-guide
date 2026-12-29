// Ground on the results page: the live layer (groundLive.ts) for one trip.
//
// Places checked, each with the dates the traveler is there:
//   - the destination city with its airports (from the approved transport
//     guide, else the nearest airport), every time;
//   - the destination country (shared once-a-day national check);
//   - the departure airport on the departure day and the home airport on the
//     return day, when the traveler's home city is known; every place until
//     its dates are past (trips under way included).
// Each check is cached per place and dates (24 h; 12 h in the final week;
// 3 h within 3 days or under way) and shared by every traveler; the monthly
// cap applies (liveBudget.ts).
//
// Airports flown through within 72 hours also get the FAA and flight-data
// checks (airportStatus.ts). A disruption there becomes an item right away,
// and the news check for that place is rerun (if over an hour old) with what
// the flight data shows, so the cause appears.

import { countryStop, liveGround, type LiveItem, type LiveStop, OPEN_END, whenLabel } from "./groundLive.ts";
import type { GroundItem } from "./onTheGround.ts";
import { isDue } from "./liveBudget.ts";
import { type AirportRef, airportFromLabel, aviationFor, type AviationSignal, leadFor, nearestAirport, signalItem, type TripAirports } from "./airportStatus.ts";
import { airport, resolvePlace, type ToolContext } from "./tripTools.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type TripLive = {
  items: GroundItem[];
  /** Every place that was due got an answer (needed before saying "news and official sites" were checked). */
  complete: boolean;
  /** Places actually checked this time, e.g. ["Tokyo", "HND", "NRT", "Japan"]. */
  checked: string[];
  /** Places whose news check failed or timed out. */
  failed: string[];
  /** Checked-line sources from the airport checks, e.g. ["FAA airport status (MIA)", "flight data (MIA, BAQ)"]. */
  aviation_checked: string[];
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const countryName = (cc: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(cc) ?? cc;
  } catch {
    return cc;
  }
};
const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([p.catch(() => fallback), new Promise<T>((res) => setTimeout(() => res(fallback), ms))]);

/** "Haneda (HND)" for each airport of the city's approved guide; else the nearest airport's name. */
async function destinationAirports(db: Db, place: { name: string; formatted_address: string; country_code: string; lat: number; lng: number }): Promise<string[]> {
  const labels = await guideOrNearest(db, place);
  // Add the code when the label has none, so the airport checks can find it.
  return labels.map((l) => {
    if (/\([A-Z]{3}\)/.test(l)) return l;
    const a = airportFromLabel(l, place);
    return a ? `${a.name} (${a.iata})` : l;
  });
}

async function guideOrNearest(db: Db, place: { name: string; formatted_address: string; country_code: string; lat: number; lng: number }): Promise<string[]> {
  const { data } = await db.from("transport_guides").select("city, places, airport_code, airport_name, airports")
    .eq("country_code", place.country_code).eq("active", true).not("approved_at", "is", null);
  const names = [place.name, ...place.formatted_address.split(",")].map((s) => fold(s)).filter(Boolean);
  // deno-lint-ignore no-explicit-any
  const g = ((data ?? []) as any[]).find((r) => [r.city, ...(r.places ?? [])].some((n: string) => names.includes(fold(n))));
  if (g?.airports?.length) return g.airports.map((a: { code: string; name: string }) => `${a.name} (${a.code})`);
  if (g?.airport_code && /^[A-Z]{3}$/.test(g.airport_code)) return [`${g.airport_name} (${g.airport_code})`];
  const r = await withTimeout(airport({ ...place, is_country: false } as never), 12_000, null as never) as { ok?: boolean; airports?: { name?: string }[] } | null;
  return r?.ok && r.airports?.[0]?.name ? [String(r.airports[0].name)] : [];
}

/** The places to check for this trip (see the header). */
export async function tripStops(db: Db, a: {
  place: { name: string; formatted_address: string; country_code: string; lat: number; lng: number };
  start: string;
  end: string;
  homeCity?: string | null;
}): Promise<LiveStop[]> {
  const cc = a.place.country_code;
  const parts = a.place.formatted_address.split(",").map((s) => s.trim()).filter(Boolean);
  const region = parts.length >= 3 ? parts[parts.length - 2].replace(/\s*\d[\d\s-]*$/, "").trim() || null : null;
  const airports = await destinationAirports(db, a.place).catch(() => []);
  const stops: LiveStop[] = [
    { role: "destination", city: a.place.name, region, country_code: cc, lat: a.place.lat, lng: a.place.lng, start: a.start, end: a.end, ...(airports.length ? { airports } : {}) },
    countryStop(cc, countryName(cc), a.start, a.end),
  ];
  // Home airport on the way out and on the way back, until those days are past.
  const legs: LiveStop[] = [
    { role: "departure", start: a.start, end: a.start } as LiveStop,
    { role: "home", start: a.end, end: a.end } as LiveStop,
  ].filter((s) => isDue(s));
  if (legs.length && a.homeCity) {
    const ctx: ToolContext = { passport: null, homeCity: a.homeCity, homeTimeZone: null, placeCache: new Map() };
    const home = await resolvePlace(ctx, a.homeCity).catch(() => null);
    if (home?.country_code) {
      const r = await withTimeout(airport(home), 12_000, null as never) as { ok?: boolean; airports?: { name?: string }[] } | null;
      // With its code ("Miami International Airport (MIA)") so the FAA and flight-data checks can find it.
      const near = r?.ok && r.airports?.[0]?.name ? airportFromLabel(String(r.airports[0].name), home) : nearestAirport(home.lat, home.lng);
      const homeAirports = near ? [`${near.name} (${near.iata})`] : r?.ok && r.airports?.[0]?.name ? [String(r.airports[0].name)] : [];
      const hp = home.formatted_address.split(",").map((s) => s.trim());
      for (const s of legs) {
        stops.push({
          ...s, city: a.homeCity.split(",")[0], region: hp.length >= 3 ? hp[hp.length - 2] : null, country_code: home.country_code,
          lat: home.lat, lng: home.lng, ...(homeAirports.length ? { airports: homeAirports } : {}),
        });
      }
    }
  }
  return stops;
}

/** A live item as a Ground card item: what, where, when, source (the source links to the page). */
export function toGroundItem(it: LiveItem, stop: LiveStop): GroundItem {
  const where = it.where ? ` ${/\b(airport|terminal|station|port|border|road|highway)\b/i.test(it.where) ? "at" : "in"} ${it.where}` : "";
  const home = stop.role === "departure" ? "On your way out: " : stop.role === "home" ? "Back home: " : "";
  const headline = it.category === "election" ? it.event : `${it.event}${where}`;
  return {
    kind: "safety", section: "ground",
    headline: `${home}${headline}`,
    // Lowercase the first letter only for a plain word ("Taxi strike"), never a code ("MIA: …").
    short: `${home}${home ? headline.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : headline} (${whenLabel(it)})`,
    when: whenLabel(it),
    body: it.effect && it.effect !== it.event ? `${it.effect.replace(/^./, (c) => c.toUpperCase())}.` : it.line.replace(/ \([^()]*\)\.$/, "."),
    why: null, what_to_do: null,
    source_name: it.source_name, source_url: it.sources[0]?.url ?? "",
    start_date: it.start_date, end_date: it.end_date === OPEN_END ? null : it.end_date,
    dot: true,
  };
}

/** The trip's airports with the days flown through them, and its routes (out: home → destination; back: destination → home). */
export function tripAirports(stops: LiveStop[]): { trip: TripAirports; refs: (AirportRef | null)[][] } {
  const refs = stops.map((s) => s.role === "country" ? [] : (s.airports ?? []).map((l) => airportFromLabel(l, s)));
  const trip: TripAirports = { airports: [], routes: [] };
  const add = (a: AirportRef, days: string[]) => {
    const x = trip.airports.find((y) => y.ref.iata === a.iata);
    if (x) x.days = [...new Set([...x.days, ...days])];
    else trip.airports.push({ ref: a, days });
  };
  const dest = stops.findIndex((s) => s.role === "destination");
  const destAirport = dest >= 0 ? refs[dest].find((a) => !!a) ?? null : null;
  stops.forEach((s, i) => {
    const days = s.role === "destination" ? [s.start, s.end] : [s.start];
    for (const a of refs[i]) if (a) add(a, days);
    const own = refs[i].find((a) => !!a);
    if (!own || !destAirport || own.iata === destAirport.iata) return;
    if (s.role === "departure") trip.routes.push({ from: own, to: destAirport, day: s.start });
    if (s.role === "home") trip.routes.push({ from: destAirport, to: own, day: s.start });
  });
  return { trip, refs };
}

/** A flight-data or FAA signal as a Ground card item. */
export function signalGroundItem(sig: AviationSignal, stop: LiveStop | null): GroundItem {
  // No "On your way out:" / "Back home:" prefix: the airport code says where.
  void stop;
  return { ...toGroundItem(signalItem(sig), { role: "destination" } as LiveStop), kind: "safety" };
}

/**
 * Live Ground for a trip. Weather warnings are left to Weather (texts keep
 * them). Fresh checks run only for places that are due and not cached.
 */
export async function tripLive(db: Db, stops: LiveStop[], timeoutMs = 45_000): Promise<TripLive> {
  // Airports first (fast): what they show goes to the news check as a lead.
  const { trip, refs } = tripAirports(stops);
  // Up to ~10 paced AeroDataBox calls on a cold cache (about 1 a second).
  const av = await withTimeout(aviationFor(db, trip), 25_000, { signals: [], checked: [], complete: false });
  const sigs = av.signals;
  const withLeads = stops.map((s, i) => {
    const codes = new Set(refs[i].filter((a): a is AirportRef => !!a).map((a) => a.iata));
    const leads = sigs.filter((g) => codes.has(g.iata) || (g.kind === "route_program" && [...codes].some((c) => g.airport.includes(c)))).map(leadFor);
    return leads.length ? { ...s, leads } : s;
  });
  const res = await Promise.all(withLeads.map((s) => withTimeout(liveGround(db, s), timeoutMs, { ok: false as const, error: "timeout" })));
  const items: GroundItem[] = [], checked: string[] = [], failed: string[] = [], keys = new Set<string>();
  let complete = av.complete;
  // Airport items: the stop that flies through that airport (for "On your way out:").
  for (const g of sigs) {
    const i = refs.findIndex((r) => r.some((a) => a?.iata === g.iata));
    items.push(signalGroundItem(g, i >= 0 ? stops[i] : null));
  }
  res.forEach((r, i) => {
    const s = stops[i];
    if (!r.ok) {
      failed.push(s.city);
      return void (complete = false, console.error("[ground-trip] live unavailable", s.city, r.error));
    }
    if (r.skipped) return;
    checked.push(s.role === "country" ? s.city : [s.city, ...(s.airports ?? [])].join(", "));
    for (const it of r.items) {
      if (it.category === "weather_warning" || keys.has(it.key)) continue;
      // Away from the destination, only items that matter everywhere.
      if (s.role !== "destination" && s.role !== "country" && !it.major) continue;
      keys.add(it.key);
      items.push(toGroundItem(it, s));
    }
  });
  const us = trip.airports.filter((a) => a.ref.country_code === "US" && av.checked.includes(a.ref.iata)).map((a) => a.ref.iata);
  const aviation_checked = [
    ...(us.length ? [`FAA airport status (${us.join(", ")})`] : []),
    ...(av.checked.length ? [`flight data (${av.checked.join(", ")})`] : []),
  ];
  return { items, complete, checked, failed, aviation_checked };
}
