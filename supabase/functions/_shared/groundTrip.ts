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

import { countryStop, liveGround, type LiveItem, type LiveResult, type LiveStop, OPEN_END, rangeLabel, sourceLabel, stopAirports, whenLabel } from "./groundLive.ts";
import { type AirportCounts, airportCode, airportCounts, cleanEffect, cleanWhat, composeHeadline, composeShort, countsBody, countsPhrase, type Facts, joinCauses, safeFacts, shortPlace, statedCounts } from "./groundHeadline.ts";
import { nowMs, todayUtc } from "./clock.ts";
import { advisoryCheck, type Breaking, buildBreaking, linked, type Merged } from "./breaking.ts";
const breakingSince = (today: string) => new Date(Date.parse(today) - 2 * 86_400_000).toISOString().slice(0, 10);
import type { GroundItem } from "./onTheGround.ts";
import { isDue } from "./liveBudget.ts";
import { type AirportRef, airportFromLabel, type Anomaly, aviationFor, type AviationResult, type AviationSignal, leadFor, nearestAirport, signalItem, type TripAirports } from "./airportStatus.ts";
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
  /** Per airport: the traffic numbers against the baseline. */
  traffic?: Record<string, Anomaly>;
  /** Airport sources that failed, e.g. ["faa_events"]. */
  aviation_failed?: string[];
  /** The disruption story, complete (breaking.ts); null when there isn't one. */
  breaking?: Breaking | null;
  /** Per airport: what the cancellation floor saw (flight data and news counts). */
  airport_counts?: Record<string, AirportCounts>;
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

export type HomeInfo = { city: string; region: string | null; country_code: string; lat: number; lng: number; airports: string[] };

/**
 * The coverage contract for a trip on the results page (no flights known):
 * the destination city with its airports, the country, the departure airport
 * on the first day and the return airport on the last, until each is past
 * (trips under way included). Pure: groundCoverage_test.ts fails if a place
 * goes missing.
 */
export function buildTripStops(a: {
  place: { name: string; formatted_address: string; country_code: string; lat: number; lng: number };
  start: string;
  end: string;
  destAirports: string[];
  home: HomeInfo | null;
  /** The traveler's today (YYYY-MM-DD, their own clock). Past the first day, they've left: no departure stop. */
  today?: string | null;
  /** They've left already (the phone is at the destination): no departure stop, whatever the date. */
  departed?: boolean;
}): LiveStop[] {
  const cc = a.place.country_code;
  const parts = a.place.formatted_address.split(",").map((s) => s.trim()).filter(Boolean);
  const region = parts.length >= 3 ? parts[parts.length - 2].replace(/\s*\d[\d\s-]*$/, "").trim() || null : null;
  const stops: LiveStop[] = [
    { role: "destination", city: a.place.name, region, country_code: cc, lat: a.place.lat, lng: a.place.lng, start: a.start, end: a.end, ...(a.destAirports.length ? { airports: a.destAirports } : {}) },
    countryStop(cc, countryName(cc), a.start, a.end),
  ];
  if (a.home) {
    const h = a.home;
    for (const s of [{ role: "departure" as const, start: a.start, end: a.start }, { role: "home" as const, start: a.end, end: a.end }]) {
      if (!isDue(s)) continue;
      if (s.role === "departure" && (a.departed || (a.today && a.today > a.start))) continue;
      stops.push({ ...s, city: h.city, region: h.region, country_code: h.country_code, lat: h.lat, lng: h.lng, ...(h.airports.length ? { airports: h.airports } : {}) });
    }
  }
  return stops;
}

/** The traveler's home city and its airport, with its code ("Miami International Airport (MIA)"). */
async function homeInfo(homeCity: string): Promise<HomeInfo | null> {
  const ctx: ToolContext = { passport: null, homeCity, homeTimeZone: null, placeCache: new Map() };
  const home = await resolvePlace(ctx, homeCity).catch(() => null);
  if (!home?.country_code) return null;
  const r = await withTimeout(airport(home), 12_000, null as never) as { ok?: boolean; airports?: { name?: string }[] } | null;
  const near = r?.ok && r.airports?.[0]?.name ? airportFromLabel(String(r.airports[0].name), home) : nearestAirport(home.lat, home.lng);
  const airports = near ? [`${near.name} (${near.iata})`] : r?.ok && r.airports?.[0]?.name ? [String(r.airports[0].name)] : [];
  const hp = home.formatted_address.split(",").map((s) => s.trim());
  return { city: homeCity.split(",")[0], region: hp.length >= 3 ? hp[hp.length - 2] : null, country_code: home.country_code, lat: home.lat, lng: home.lng, airports };
}

/** The places to check for this trip (buildTripStops, with the lookups done). */
export async function tripStops(db: Db, a: {
  place: { name: string; formatted_address: string; country_code: string; lat: number; lng: number };
  start: string;
  end: string;
  homeCity?: string | null;
  today?: string | null;
  departed?: boolean;
}): Promise<LiveStop[]> {
  const [destAirports, home] = await Promise.all([
    destinationAirports(db, a.place).catch(() => []),
    a.homeCity ? homeInfo(a.homeCity).catch(() => null) : Promise.resolve(null),
  ]);
  return buildTripStops({ ...a, destAirports, home });
}

/** The role's note on the card's date line: "Dec 28 · on your way out". */
const roleNote = (stop: LiveStop) => (stop.role === "departure" ? " · on your way out" : stop.role === "home" ? " · back home" : "");

/** The structured facts of a live item (what · where · when · source), checked; see groundHeadline.ts. */
export function liveFacts(it: LiveItem, stop: LiveStop): Facts {
  const airports = stopAirports(stop);
  const { what, rest } = cleanWhat(it.event, it.category);
  const effects = [it.effect && it.effect !== it.event ? cleanEffect(it.effect) : "", cleanEffect(rest)].filter(Boolean);
  let place = it.airport ?? shortPlace(it.where ?? it.area, airports);
  // "MIA Temporary Flight Restrictions" already says where: not "… at Miami International Airport" too.
  if (place && /\bairport\b/i.test(place) && /\b[A-Z]{3}\b/.test(what)) place = null;
  const f = { what, effect: effects[0] ?? "", place, when: whenLabel(it), source: sourceLabel(it.source_name) };
  return safeFacts(f, [stop.city, ...airports.map((a) => a.iata)], effects.slice(1));
}

function card(f: Facts, it: { start_date: string; end_date: string; source_name: string; sources: { url: string }[] }, stop: LiveStop, body: string): GroundItem {
  return {
    kind: "safety", section: "ground",
    headline: composeHeadline(f),
    short: composeShort(f),
    when: `${f.when}${roleNote(stop)}`,
    body,
    why: null, what_to_do: null,
    source_name: f.source, source_url: it.sources[0]?.url ?? "",
    start_date: it.start_date, end_date: it.end_date === OPEN_END ? null : it.end_date,
    dot: true,
    ...(stop.role ? { role: stop.role } : {}),
  };
}
const sentence = (s: string) => (s ? `${s.replace(/^./, (c) => c.toUpperCase()).replace(/[.\s]+$/, "")}.` : "");

/** A live item as a Ground card item: what, where, when, source (the source links to the page). */
export function toGroundItem(it: LiveItem, stop: LiveStop): GroundItem {
  const f = liveFacts(it, stop);
  const body = sentence(it.effect && it.effect !== it.event ? noParensText(it.effect) : "") || sentence(composeHeadline({ ...f, effect: "" }));
  return card(f, it, stop, body);
}
const noParensText = (s: string) => s.replace(/\s*\([^()]*\)/g, "").replace(/\s*;\s*/g, "; ").trim();

/** The trip's airports with the days flown through them, and its routes (out: home → destination; back: destination → home). */
/** The item's dates overlap the stop's days (an open end counts as still on). */
export const onStopDays = (it: { start_date: string; end_date: string }, s: LiveStop) => it.start_date <= s.end && (it.end_date === OPEN_END || it.end_date >= s.start);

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

/** An FAA or flight-data signal's facts: "FAA ground stop at MIA", "FAA delays: departures delayed 30–45 min at MIA". */
export function signalFacts(sig: AviationSignal): Facts {
  const when = rangeLabel(sig.start_date, sig.end_date < sig.start_date ? sig.start_date : sig.end_date);
  const lc = (t: string) => t.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
  const f: Facts = sig.kind === "route_program" ? { what: sig.event, effect: "", place: null, when, source: sig.source_name }
    : sig.kind === "traffic_spike" ? { what: "Unusual flight disruption", effect: lc(sig.event).replace(/ so far today$/, ` at ${sig.iata} so far today`), place: sig.iata, when, source: sig.source_name }
    : sig.kind === "delay" ? { what: "FAA delays", effect: lc(sig.event), place: sig.iata, when, source: sig.source_name }
    : sig.kind === "closure" ? { what: "FAA airport closure", effect: "", place: sig.iata, when, source: sig.source_name }
    : { what: sig.event, effect: "", place: sig.iata, when, source: sig.source_name };
  return safeFacts(f, [sig.iata]);
}

/** A flight-data or FAA signal as a Ground card item (the airport code says where, so no role note). */
export function signalGroundItem(sig: AviationSignal, stop: LiveStop | null): GroundItem {
  void stop;
  const it = signalItem(sig);
  // No role note on the date line (the airport code says where), but the real stop for the brief.
  return { ...card(signalFacts(sig), it, { role: "destination" } as LiveStop, sentence(sig.effect)), ...(stop?.role ? { role: stop.role } : {}) };
}

export type Entry = { it: LiveItem; stop: LiveStop; sig?: AviationSignal };

/**
 * One item per story: two stops' checks often report the same event in
 * different words ("U.S. military airstrikes on Cuba", "U.S. F-35 airstrikes
 * on Cuban naval shipyard"). Same category, overlapping dates and about the
 * same thing (a shared word, airport and city words aside): the first is kept,
 * with the other's sources added.
 */
export function dedupe(entries: Entry[]): Entry[] {
  const out: Entry[] = [];
  for (const e of entries) {
    const twin = e.sig ? undefined : out.find((k) => !k.sig && k.it.category === e.it.category && k.it.start_date <= e.it.end_date && e.it.start_date <= k.it.end_date &&
      linked(`${k.it.event} ${k.it.effect}`, `${e.it.event} ${e.it.effect}`, [k.stop.city, e.stop.city]));
    if (!twin) out.push(e);
    else {
      twin.it = { ...twin.it, sources: [...twin.it.sources, ...e.it.sources.filter((s) => !twin.it.sources.some((x) => x.url === s.url))].slice(0, 4),
        cancelled: Math.max(twin.it.cancelled ?? 0, e.it.cancelled ?? 0) || twin.it.cancelled, delayed: Math.max(twin.it.delayed ?? 0, e.it.delayed ?? 0) || twin.it.delayed,
        end_date: twin.it.end_date > e.it.end_date ? twin.it.end_date : e.it.end_date };
    }
  }
  return out;
}

/** The airport and counts of an item checked before they were fields (cached items): from its wording. */
export function withAirport(it: LiveItem, stop: LiveStop): LiveItem {
  if (it.airport !== undefined) return it;
  const airport = airportCode(`${it.where ?? it.area ?? ""} ${it.event}`, stopAirports(stop));
  if (!airport) return { ...it, airport: null };
  const c = statedCounts(`${it.event}; ${it.effect}`);
  return { ...it, airport, cancelled: c.cancelled, delayed: c.delayed };
}
const EXPLAINS = new Set(["airport_disruption", "strike", "security_event", "military", "closure", "state_action", "shutdown"]);

/**
 * One item per disrupted airport: when the cancellation floor fires there (on
 * the flight data, or on counts the news reports), the item that explains it
 * takes the counts, together with the FAA's own program if there is one:
 * "FAA delays and Cuban airspace ban: 150+ cancellations and 500+ delays at
 * MIA today". The FAA item and the flight-data item for that airport fold in.
 */
export function mergeAirports(entries: Entry[], traffic: Record<string, Anomaly>, today: string): { items: (Entry | GroundItem)[]; counts: Record<string, AirportCounts>; merged: Merged[] } {
  const codes = new Set<string>([...Object.keys(traffic), ...entries.flatMap((e) => (e.it.airport ? [e.it.airport] : []))]);
  let out: (Entry | GroundItem)[] = [...entries];
  const counts: Record<string, AirportCounts> = {};
  const merged: Merged[] = [];
  for (const iata of codes) {
    const t = traffic[iata];
    // The airport's own today (its local date): at 10 pm in Miami it's already tomorrow in UTC.
    const day = t?.date ?? today;
    const news = entries.filter((e) => !e.sig && e.it.airport === iata && EXPLAINS.has(e.it.category) && e.it.start_date <= day && e.it.end_date >= day);
    const x = airportCounts(iata, t ? { cancelled: t.day.cancelled, delayed: t.day.delayed, flights: t.day.flights } : null,
      // A reported count is that day's count: it counts only on the day it was reported (else on the day it happened),
      // not on every day the cause runs (yesterday's 150 cancellations aren't today's).
      news.map((e) => (e.it.reported_date ?? e.it.start_date) === day
        ? { cancelled: e.it.cancelled ?? null, delayed: e.it.delayed ?? null, source: sourceLabel(e.it.source_name) }
        : { cancelled: null, delayed: null, source: sourceLabel(e.it.source_name) }));
    counts[iata] = x;
    if (!x.floor || !news.length) continue;
    const ex = news.reduce((b, e) => ((e.it.cancelled ?? -1) > (b.it.cancelled ?? -1) ? e : b));
    const faa = entries.find((e) => e.sig?.iata === iata && e.sig.source_name === "FAA" && ["delay", "ground_delay", "ground_stop"].includes(e.sig.kind));
    const spike = entries.find((e) => e.sig?.iata === iata && e.sig.kind === "traffic_spike");
    const cause = cleanWhat(ex.it.event, ex.it.category).what;
    const what = faa ? joinCauses(signalFacts(faa.sig!).what, cause) : cause;
    const source = [...new Set([...(faa ? ["FAA"] : []), sourceLabel(ex.it.source_name)])].join(" and ");
    // "today": the counts are the airport's own today (its local date), whatever dates the cause runs.
    const f = safeFacts({ what, effect: countsPhrase(x), place: iata, when: rangeLabel(day, day), source }, [iata, ex.stop.city]);
    // The cause's other effects (the counts are in the headline and the line below).
    const other = cleanEffect(ex.it.effect).split(/\s*,\s*/).filter((c) => !/\d.*\b(cancell?|delay)/i.test(c)).join(", ");
    const body = [sentence(other), countsBody(x), faa ? sentence(`FAA: ${faa.sig!.effect}`) : ""].filter(Boolean).join(" ");
    const m = { ...card(f, ex.it, { role: "destination" } as LiveStop, body), ...(ex.stop?.role ? { role: ex.stop.role } : {}) };
    merged.push({ iata, card: m, ex, faa, counts: x });
    // Other reports of the same counts at this airport (another stop's check) fold in too.
    const same = new Set(news.filter((e) => e !== ex && (e.it.cancelled != null || e.it.delayed != null)));
    out = out.flatMap((e) => (e === ex ? [m] : e === faa || e === spike || same.has(e as Entry) ? [] : [e]));
  }
  return { items: out, counts, merged };
}

/**
 * Live Ground for a trip. Weather warnings are left to Weather (texts keep
 * them). Fresh checks run only for places that are due and not cached.
 */
export async function tripLive(db: Db, stops: LiveStop[], timeoutMs = 45_000, opts: { news?: boolean; maxFetch?: number; today?: string | null; departed?: boolean } = {}): Promise<TripLive> {
  // Airports first (fast): what they show goes to the news check as a lead.
  const { trip, refs } = tripAirports(stops);
  // Up to ~10 paced AeroDataBox calls on a cold cache (about 1 a second).
  const av = await withTimeout(aviationFor(db, trip, { maxFetch: opts.maxFetch }), opts.news === false ? 120_000 : 25_000, { signals: [], checked: [], complete: false, traffic: {}, failed: ["aviation: timeout"] } as AviationResult);
  const sigs = av.signals;
  const withLeads = stops.map((s, i) => {
    const codes = new Set(refs[i].filter((a): a is AirportRef => !!a).map((a) => a.iata));
    const leads = sigs.filter((g) => codes.has(g.iata) || (g.kind === "route_program" && [...codes].some((c) => g.airport.includes(c)))).map(leadFor);
    return leads.length ? { ...s, leads } : s;
  });
  // news: false (the canary between its news checks): airport sources only.
  const res: LiveResult[] = opts.news === false
    ? stops.map(() => ({ ok: true, items: [], cached: true, skipped: true }))
    : await Promise.all(withLeads.map((s) => withTimeout(liveGround(db, s), timeoutMs, { ok: false as const, error: "timeout" })));
  const entries: Entry[] = [], checked: string[] = [], failed: string[] = [], keys = new Set<string>();
  let complete = av.complete;
  // Airport items: the stop that flies through that airport.
  for (const g of sigs) {
    const i = refs.findIndex((r) => r.some((a) => a?.iata === g.iata));
    entries.push({ it: signalItem(g), stop: i >= 0 ? stops[i] : stops[0], sig: g });
  }
  res.forEach((r, i) => {
    const s = stops[i];
    // One of the stop's checks failed (its city or an airport): it's not complete, but what the others found still shows.
    if (!r.ok) {
      failed.push(s.city);
      complete = false;
      console.error("[ground-trip] live unavailable", s.city, r.error);
    }
    if (r.ok && r.skipped) return;
    if (r.ok) checked.push(s.role === "country" ? s.city : [s.city, ...(s.airports ?? [])].join(", "));
    for (const it of r.ok ? r.items : r.partial ?? []) {
      if (it.category === "weather_warning" || keys.has(it.key)) continue;
      // Away from the destination, only items that matter everywhere, on the days the traveler is there
      // (a protest in Miami on Dec 28 isn't "Back home" for a Dec 31 return).
      if (s.role !== "destination" && s.role !== "country" && (!it.major || !onStopDays(it, s))) continue;
      keys.add(it.key);
      entries.push({ it: withAirport(it, s), stop: s });
    }
  });
  const ents = dedupe(entries);
  const m = mergeAirports(ents, av.traffic ?? {}, todayUtc());
  const all = m.items.map((e) => ("it" in e ? (e.sig ? signalGroundItem(e.sig, e.stop) : toGroundItem(e.it, e.stop)) : e));
  // Breaking: the story, complete, when there's a disruption (breaking.ts). Its items aren't listed again.
  const dest = stops.find((s) => s.role === "destination");
  const headlineOf = (e: Entry) => (e.sig ? signalGroundItem(e.sig, e.stop) : toGroundItem(e.it, e.stop)).headline;
  // The trip's stage on the traveler's own clock: which airports matter now (breaking.ts airportRelevant).
  // Without the traveler's date: the earliest date it can be anywhere (UTC−12), so a traveler
  // still on their departure evening isn't taken for one who has left.
  const stage = dest ? { today: opts.today ?? new Date(nowMs() - 12 * 3_600_000).toISOString().slice(0, 10), start: dest.start, end: dest.end, departed: opts.departed } : undefined;
  let breaking = buildBreaking({ entries: ents, merged: m.merged, stops, today: todayUtc(), advisory: null, headlineOf, stage });
  if (breaking && dest && opts.news !== false) {
    const since = entries.map((e) => e.it.start_date).filter((d) => d <= todayUtc() && d >= breakingSince(todayUtc())).sort()[0] ?? todayUtc();
    const adv = await withTimeout(advisoryCheck(db, dest.country_code, countryName(dest.country_code), since), 8_000, null);
    breaking = buildBreaking({ entries: ents, merged: m.merged, stops, today: todayUtc(), advisory: adv, headlineOf, stage });
  }
  const items = breaking ? all.filter((i) => !breaking!.folded.includes(i.headline)) : all;
  const us = trip.airports.filter((a) => a.ref.country_code === "US" && av.checked.includes(a.ref.iata)).map((a) => a.ref.iata);
  const aviation_checked = [
    ...(us.length ? [`FAA airport status (${us.join(", ")})`] : []),
    ...(av.checked.length ? [`flight data (${av.checked.join(", ")})`] : []),
  ];
  return { items, complete, checked, failed, aviation_checked, traffic: av.traffic, aviation_failed: av.failed, airport_counts: m.counts, breaking };
}

/** The Ground items the brief may use: home-city items only from the return day (the card still lists them all). */
export function briefGround<T extends { role?: string }>(items: T[], today: string, end: string): T[] {
  return items.filter((it) => it.role !== "home" || today >= end);
}
