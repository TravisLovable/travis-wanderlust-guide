// Where a traveler is, and when (stops), and the "Coming home" check for a
// trip's return to the US.
//
// Stops: the destination (trip dates), the departure city on departure day,
// connections with long layovers (the days they're there), the port of entry
// on the way home (landing day + 2 days) and the home city from the profile
// if it's somewhere else (same days). Ground runs for each stop.
//
// Coming home (return to the US):
//   1. Port of entry: CBP "usually runs" line with their Global Entry / MPC
//      lane, plus any disruption at that airport or in that city.
//   2. Port-of-entry city/county/state, landing day + 2 days: major Ground
//      items (security events, official closure/traffic warnings, strikes,
//      severe weather warnings).
//   3. Home city/state, if different: the same.
//   4. Onward connection: if tight, plan B (next flights "just in case",
//      status links in a second bubble). See planB.ts.
// Only 2–4 "qualify" (worth a text on their own); the customs line rides along.

import { adbGet } from "./aerodatabox.ts";
import { airportByCode } from "./airportStatus.ts";
import { customsLine, type Programs } from "./customs.ts";
import { cachedLiveGround, countryStop, liveGround, type LiveItem, liveKey, type LiveResult, type LiveStop } from "./groundLive.ts";
import { onTheGround } from "./onTheGround.ts";
import { type PlanLeg, planB } from "./planB.ts";
import { type Place, resolvePlace, type ToolContext } from "./tripTools.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** Layovers at least this long count as being in that city. */
export const LONG_LAYOVER_HOURS = 6;
/** Coming home covers the landing day and this many days after. */
export const COMING_HOME_DAYS = 2;

export type StopLeg = {
  flight_number: string;
  dep_date: string;
  dep_iata: string;
  arr_iata: string;
  dep_city: string | null;
  arr_city: string | null;
  dep_country?: string | null;
  arr_country?: string | null;
  sched_dep_utc: string | null;
  sched_arr_utc: string | null;
  sched_arr_local: string | null;
  arr_terminal: string | null;
  airline_iata?: string | null;
  airline_name?: string | null;
  sched_dep_local?: string | null;
  dep_terminal?: string | null;
};

/** A located leg in the shape plan B needs. */
export const planLeg = (l: Located): PlanLeg => ({
  flight_number: l.flight_number, dep_date: l.dep_date, airline_iata: l.airline_iata ?? l.flight_number.slice(0, 2),
  airline_name: l.airline_name ?? null, dep_iata: l.dep_iata, arr_iata: l.arr_iata, arr_city: l.arr_city,
  dep_country: l.dep_country ?? null, arr_country: l.arr_country ?? null, sched_dep_utc: l.sched_dep_utc,
  sched_dep_local: l.sched_dep_local ?? null, sched_arr_utc: l.sched_arr_utc, sched_arr_local: l.sched_arr_local,
  dep_terminal: l.dep_terminal ?? null, arr_terminal: l.arr_terminal,
});
export type TripPlace = {
  destination_name: string;
  formatted_address: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
  start_date: string;
  end_date: string;
  open_start?: boolean;
};
type Located = StopLeg & { dep_place: Place | null; arr_place: Place | null };

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const arrDate = (l: StopLeg) => l.sched_arr_local?.slice(0, 10) ?? l.dep_date;

function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** "…, Miami, FL 33142, USA" → "FL". */
function regionOf(addr: string | null | undefined): string | null {
  const parts = (addr ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 3) return null;
  return parts[parts.length - 2].replace(/\s*\d[\d\s-]*$/, "").trim() || null;
}

const countryName = (cc: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(cc) ?? cc;
  } catch {
    return cc;
  }
};

const airports = new Map<string, Promise<{ countryCode?: string; municipalityName?: string } | null>>();
function airportInfo(iata: string) {
  if (!airports.has(iata)) {
    airports.set(iata, (adbGet(`/airports/iata/${encodeURIComponent(iata)}`) as Promise<{ countryCode?: string; municipalityName?: string } | null>).catch(() => null));
  }
  return airports.get(iata)!;
}

/**
 * The city an airport serves, as a place. Place search only returns cities
 * and regions (never airports or businesses), so look up the airport's city
 * ("Miami, United States") and require the country to match.
 */
export async function airportPlace(ctx: ToolContext, iata: string, city: string | null, cc: string | null): Promise<Place | null> {
  // Legs saved in the database carry no country: ask AeroDataBox for the airport's.
  if (!cc || !city) {
    const a = await airportInfo(iata);
    cc = cc ?? a?.countryCode ?? null;
    city = city ?? a?.municipalityName ?? null;
  }
  if (city) {
    const p = await resolvePlace(ctx, cc ? `${city}, ${countryName(cc)}` : city).catch(() => null);
    if (p && (!cc || p.country_code === cc)) return p;
  }
  return null;
}

/** Airport → place (country, coordinates, state), so legs from the database work too. */
export async function locateLegs(ctx: ToolContext, legs: StopLeg[]): Promise<Located[]> {
  const sorted = [...legs].sort((a, b) => String(a.sched_dep_utc).localeCompare(String(b.sched_dep_utc)));
  return await Promise.all(sorted.map(async (l) => {
    const [dep_place, arr_place] = await Promise.all([
      airportPlace(ctx, l.dep_iata, l.dep_city, l.dep_country ?? null),
      airportPlace(ctx, l.arr_iata, l.arr_city, l.arr_country ?? null),
    ]);
    return {
      ...l, dep_place, arr_place,
      dep_country: l.dep_country ?? dep_place?.country_code ?? null,
      arr_country: l.arr_country ?? arr_place?.country_code ?? null,
    };
  }));
}

/** A stop; when the city couldn't be looked up, the airport's own location (the coverage contract: no place is dropped). */
const stopAt = (role: LiveStop["role"], city: string, p: Place | null, start: string, end: string, airports: string[] = []): LiveStop | null => {
  const code = airports.map((l) => l.match(/\(([A-Z]{3})\)/)?.[1]).find(Boolean);
  const ap = code ? airportByCode(code) : null;
  if (p?.country_code) return { role, city, region: regionOf(p.formatted_address), country_code: p.country_code, lat: p.lat, lng: p.lng, start, end, ...(airports.length ? { airports } : {}) };
  if (ap) return { role, city, region: null, country_code: ap.country_code, lat: ap.lat, lng: ap.lng, start, end, airports };
  return null;
};

// "Miami International Airport (MIA)": the code in brackets lets the airport checks find it.
const airportLabel = (iata: string) => {
  const a = airportByCode(iata);
  return a ? `${a.name} (${a.iata})` : `${iata} airport (${iata})`;
};

/** The first flight that lands in `homeCC` from abroad (the port of entry), if any. */
export function returnLeg(legs: Located[], homeCC: string): Located | null {
  return legs.find((l) => l.dep_country && l.dep_country !== homeCC && l.arr_country === homeCC) ?? null;
}

/** Every place the traveler is in, with the days they're there. */
export function stopsFor(trip: TripPlace | null, legs: Located[], home: { city: string; place: Place } | null, homeCC: string | null): LiveStop[] {
  const out: (LiveStop | null)[] = [];
  if (trip?.country_code) {
    // The destination's airports: where the trip lands and where it flies home from.
    const cc = trip.country_code;
    const airports = [...new Set(legs.flatMap((l) => [
      ...(l.arr_country === cc && l.dep_country !== cc ? [l.arr_iata] : []),
      ...(l.dep_country === cc && l.arr_country !== cc ? [l.dep_iata] : []),
    ]))].map(airportLabel);
    const start = trip.open_start ? trip.end_date : trip.start_date;
    out.push({
      role: "destination", city: trip.destination_name, region: regionOf(trip.formatted_address), country_code: cc,
      lat: trip.latitude, lng: trip.longitude, start, end: trip.end_date, ...(airports.length ? { airports } : {}),
    });
    // National items (elections, shutdowns, national strikes): one shared check a day per country.
    out.push(countryStop(cc, countryName(cc), start, trip.end_date));
  }
  if (legs[0]) out.push(stopAt("departure", legs[0].dep_city ?? legs[0].dep_iata, legs[0].dep_place, legs[0].dep_date, legs[0].dep_date, [airportLabel(legs[0].dep_iata)]));
  // Every connection airport (the coverage contract), short layovers included;
  // a stay of 6+ hours also counts as being in that city (same stop).
  const destCodes = new Set(legs.flatMap((l) => [
    ...(trip?.country_code && l.arr_country === trip.country_code ? [l.arr_iata] : []),
  ]));
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = legs[i], b = legs[i + 1];
    const gapH = (Date.parse(b.sched_dep_utc ?? "") - Date.parse(a.sched_arr_utc ?? "")) / 3_600_000;
    if (a.arr_iata === b.dep_iata && gapH < 72 && !(destCodes.has(a.arr_iata) && gapH >= 24)) {
      out.push(stopAt("connection", a.arr_city ?? a.arr_iata, a.arr_place, arrDate(a), b.dep_date, [airportLabel(a.arr_iata)]));
    }
  }
  const ret = homeCC ? returnLeg(legs, homeCC) : null;
  // No port of entry (a domestic trip, or the home country unknown): the last flight's airport is the return airport.
  const last = legs[legs.length - 1];
  if (!ret && last && legs.length > 1 && last.arr_iata !== legs[0].arr_iata) {
    const d = arrDate(last);
    out.push(stopAt("home", last.arr_city ?? last.arr_iata, last.arr_place, d, d, [airportLabel(last.arr_iata)]));
  }
  if (ret) {
    const d = arrDate(ret);
    out.push(stopAt("port_of_entry", ret.arr_city ?? ret.arr_iata, ret.arr_place, d, addDays(d, COMING_HOME_DAYS), [airportLabel(ret.arr_iata)]));
    if (home && ret.arr_place && km(home.place.lat, home.place.lng, ret.arr_place.lat, ret.arr_place.lng) > 50) {
      out.push(stopAt("home", home.city.split(",")[0], home.place, d, addDays(d, COMING_HOME_DAYS)));
    }
  }
  // One search per place and window.
  const seen = new Set<string>();
  return out.filter((s): s is LiveStop => {
    if (!s) return false;
    const k = `${s.city.toLowerCase()}|${s.start}|${s.end}`;
    return !seen.has(k) && !!seen.add(k);
  });
}

/**
 * Ground for one stop: scheduled sources (verified civic rules, US State Dept
 * guidance naming the place) + the live layer. Fails only if the live layer
 * does (scheduled sources are best-effort on top).
 */
export async function groundForStop(db: Db, stop: LiveStop, opts: { scheduled?: boolean } = {}): Promise<LiveResult> {
  const [live, sched] = await Promise.all([
    liveGround(db, stop),
    opts.scheduled === false ? null : onTheGround(db, {
      country_code: stop.country_code, start_date: stop.start, end_date: stop.end, places: [stop.city, stop.region ?? ""].filter(Boolean),
    }).catch((e) => (console.error("[ground] scheduled sources failed", stop.city, String(e).slice(0, 120)), null)),
  ]);
  // Seasonal rules (storm season, monsoon) never become texts: alerts are for changes.
  const scheduled: LiveItem[] = (sched?.items ?? []).filter((g) => g.dot && !g.seasonal).map((g) => {
    const start = g.start_date ?? stop.start, end = g.end_date ?? stop.end;
    const category = g.kind === "safety" ? "safety" as const : "civic_rule" as const;
    return {
      key: liveKey(category, g.headline, start), category, event: g.headline, effect: g.short, scope: "area", area: null,
      start_date: start, end_date: end, official: true, major: category === "safety", source_name: g.source_name,
      sources: [{ url: g.source_url, title: null }], line: `${g.headline}, ${g.when} (${g.source_name}).`,
    };
  });
  // The news check failing doesn't hide the advisories: they come back as `partial`.
  if (!live.ok) return { ...live, partial: [...scheduled, ...(live.partial ?? [])] };
  return { ...live, items: [...scheduled, ...live.items] };
}

/**
 * Ground at the port of entry for a read-only view (the Entry card): scheduled
 * official items plus the last live check already run for it. Never starts a
 * paid check; empty when nothing has been checked yet.
 */
export async function portGroundCached(db: Db, legs: Located[], homeCC: string): Promise<{ city: string; lines: string[]; sources: string[] } | null> {
  const stop = stopsFor(null, legs, null, homeCC).find((s) => s.role === "port_of_entry");
  if (!stop) return null;
  const [live, sched] = await Promise.all([
    cachedLiveGround(db, stop).catch(() => null),
    onTheGround(db, { country_code: stop.country_code, start_date: stop.start, end_date: stop.end, places: [stop.city, stop.region ?? ""].filter(Boolean) })
      .catch(() => null),
  ]);
  const lines: string[] = [], sources = new Set<string>(), keys = new Set<string>();
  for (const g of (sched?.items ?? []).filter((g) => g.dot)) {
    lines.push(`${g.headline}, ${g.when} (${g.source_name}).`);
    sources.add(g.source_name);
  }
  for (const it of surfaced(stop, live?.items ?? [])) {
    if (keys.has(it.key)) continue;
    keys.add(it.key);
    lines.push(it.line);
    sources.add(it.source_name);
  }
  return { city: stop.city, lines: lines.slice(0, 3), sources: [...sources] };
}

/** Items worth telling this traveler about at this stop: major ones everywhere, the rest only at the destination. */
export function surfaced(stop: LiveStop, items: LiveItem[]): LiveItem[] {
  return items.filter((i) => i.major || stop.role === "destination");
}

/** links: a second bubble (plan B status links). city: the stop a Ground item is for. */
export type ComingHomeLine = { text: string; key: string; qualifies: boolean; links?: string; city?: string };
export type ComingHome = {
  port_iata: string; port_city: string; flight: string; dep_date: string; dep_utc: string | null; lines: ComingHomeLine[];
  /** Cities whose Ground check ran (port of entry, home). */
  checked: string[];
  /** True only if every Ground check ran: required before saying "nothing unusual". */
  complete: boolean;
};

const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T) =>
  Promise.race([p.catch(() => fallback), new Promise<T>((res) => setTimeout(() => res(fallback), ms))]);

/** The coming-home check for a trip's return to the US. Null when there's no flight home from abroad. */
export async function comingHome(db: Db, a: {
  ctx: ToolContext;
  legs: StopLeg[];
  usCitizen: boolean;
  programs: Programs;
  home: { city: string; place: Place } | null;
  timeoutMs?: number;
}): Promise<ComingHome | null> {
  const legs = await locateLegs(a.ctx, a.legs);
  const ret = returnLeg(legs, "US");
  if (!ret) return null;
  const stops = stopsFor(null, legs, a.home, "US").filter((s) => s.role === "port_of_entry" || s.role === "home");
  const port = ret.arr_city ?? ret.arr_iata;
  const ms = a.timeoutMs ?? 45_000;

  const [customs, ...live] = await Promise.all([
    customsLine(db, {
      arr_iata: ret.arr_iata, arr_city: ret.arr_city, arr_terminal: ret.arr_terminal, arr_local: ret.sched_arr_local,
      usCitizen: a.usCitizen, programs: a.programs,
    }).catch(() => null),
    ...stops.map((s) => withTimeout(groundForStop(db, s), ms, { ok: false as const, error: "timeout" })),
  ]);

  const lines: ComingHomeLine[] = [];
  const keys = new Set<string>();
  const checked: string[] = [];
  let complete = stops.length > 0;
  stops.forEach((s, i) => {
    const r = live[i];
    if (!r.ok) {
      complete = false;
      return console.error("[coming-home] ground unavailable", s.city, r.error);
    }
    checked.push(s.city);
    for (const it of surfaced(s, r.items)) {
      if (keys.has(it.key)) continue;
      keys.add(it.key);
      lines.push({ text: s.role === "home" ? `Back home in ${s.city}: ${it.line}` : it.line, key: it.key, qualifies: true, city: s.city });
    }
  });

  // Onward flight from the port of entry: plan B when the connection is tight.
  const i = legs.indexOf(ret);
  const next = legs[i + 1];
  if (next && next.dep_iata === ret.arr_iata) {
    const pb = await planB(db, planLeg(ret), planLeg(next), {
      usCitizen: a.usCitizen, connCity: port, destCity: next.arr_city ?? next.arr_iata,
    }).catch((e) => (console.error("[coming-home] plan b", String(e).slice(0, 160)), null));
    // First: the most actionable line, so it is never the one cut for space.
    if (pb) lines.unshift({ text: pb.text, key: pb.key, qualifies: true, links: pb.links || undefined });
  }
  if (customs) lines.push({ text: customs, key: `customs:${ret.flight_number}:${ret.dep_date}`, qualifies: false });
  return { port_iata: ret.arr_iata, port_city: port, flight: ret.flight_number, dep_date: ret.dep_date, dep_utc: ret.sched_dep_utc, lines, checked, complete };
}

/** The traveler's home city as a place, from the profile. */
export async function homePlace(ctx: ToolContext, homeCity: string | null): Promise<{ city: string; place: Place } | null> {
  if (!homeCity) return null;
  const place = await resolvePlace(ctx, homeCity).catch(() => null);
  return place ? { city: homeCity, place } : null;
}
