// Ground headlines in Travis's own format, built from structured facts
// (what · where · when · source), never the news search's wording as it came.
//
//   card headline: "US strikes on Cuba: Caribbean flights rerouted, delays at MIA"
//   short (brief, texts): "… delays at MIA (Dec 28, Miami Herald)"
//
// The model's fields are only material: what is cut to the event itself (no
// place, no parentheses, no second clause), where to one short place (an
// airport's code, a neighborhood or the city; never an address, a list or a
// comment like "(broader context)"), the effect to two clauses. Every
// headline is checked (headlineProblems) before it's shown; one that fails
// falls back to what alone.
//
// Counts the news reports for an airport ("150+ cancellations") are facts
// too: mergeAirportCounts puts them, with the flight data's, into the item
// that explains them, and they count toward the cancellation floor even when
// the flight data misses the cancellations (MIA, Dec 28, 2026: AeroDataBox
// had 26 for the day, the airport reported 150+).

import { approx, FLOOR } from "./airportStatus.ts";

export type Facts = {
  /** The event itself: "Cuban airspace closure". */
  what: string;
  /** What it does to travelers: "150+ cancellations and 500+ delays". Empty if nothing concrete. */
  effect: string;
  /** One short place: "MIA", "Little Havana", "downtown Miami". Null: the event isn't local, or no clean place. */
  place: string | null;
  /** "Dec 28", "Dec 28–31". */
  when: string;
  source: string;
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text: string, word: string) => new RegExp(`(^|[^a-z0-9])${esc(fold(word))}($|[^a-z0-9])`).test(fold(text));

/** Words that mean the model was describing, not naming, a place. */
const VAGUE_PLACE = /\b(context|broader|general(ly)?|various|multiple|nationwide|worldwide|region(al|wide)?|surrounding|nearby|area-?wide|n\/a|unknown)\b/i;
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, "").trim();
const noParens = (s: string) => tidy(s.replace(/\s*\([^()]*\)/g, "").replace(/\s*\[[^\]]*\]/g, ""));

/** An airport code the place names: "(MIA)", a bare "MIA", or one of the stop's airports by name. */
export function airportCode(text: string, airports: { iata: string; name: string }[]): string | null {
  for (const a of airports) {
    if (new RegExp(`\\b${a.iata}\\b`).test(text)) return a.iata;
    const core = fold(a.name).replace(/\b(international|airport|intl)\b/g, "").trim();
    if (core.length >= 4 && fold(text).includes(core) && /airport|terminal|runway|gate|concourse/i.test(text)) return a.iata;
  }
  return null;
}

/**
 * One short place from the model's where: "Miami International Airport (MIA),
 * Runway 27" → "MIA"; "SW 8th St (Calle Ocho), Little Havana, Miami" →
 * "Little Havana"; "Miami metro area / South Florida (broader context)" → null.
 */
export function shortPlace(where: string | null | undefined, airports: { iata: string; name: string }[]): string | null {
  const w = String(where ?? "").trim();
  if (!w) return null;
  const code = airportCode(w, airports);
  if (code) return code;
  if (VAGUE_PLACE.test(w) || /\//.test(w)) return null;
  const parts = noParens(w).split(/\s*[,;]\s*/).map(tidy).filter(Boolean)
    // Street addresses and single streets aren't a place a traveler knows.
    .filter((p) => !/^\d/.test(p) && !/\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|hwy|highway|ln|lane|way)\.?$/i.test(p));
  const p = parts[0];
  if (!p || p.length > 40) return null;
  return p.replace(/\s+metro(politan)? area$/i, "").trim() || null;
}

/** The event itself: no parentheses, no place, no second clause ("Calle Ocho closure, SW 32nd–38th Ave" → "Calle Ocho closure"). */
export function cleanWhat(event: string, category?: string): { what: string; rest: string } {
  let e = noParens(event).replace(/\s*&\s*/g, " and ");
  let rest = "";
  if (category !== "election") {
    const m = e.match(/^([^:;]{3,}?)[:;]\s*(.+)$/);
    if (m) [e, rest] = [m[1], m[2]];
  }
  // After a comma, dash or slash comes a place or a list, never part of what.
  e = e.split(/\s*,\s*|\s+[–—]\s+|\s+\/\s+/)[0];
  // A word cut short by a length limit ("road access im").
  e = e.replace(/\s+(?!(?:up|on|in|at|of|to|by|or|an|as)\b)[a-z]{1,2}$/, "");
  return { what: tidy(e), rest: tidy(rest) };
}

/** The effect, at most two clauses, lowercased start: "Triggered FAA airspace closure; widespread …" → "triggered FAA airspace closure, widespread …". */
const COMMON_WORD = /^(Road|Roads|Street|Streets|Traffic|Triggered|Widespread|Some|Many|Most|All|Flights?|Long|Delays?|Cancell?ations?|Closed|Closures?|Security|Baggage|Avg|Average|Lines?|Expect|Heavy|Major|Minor|Reduced|Limited|No|Several|Departures|Arrivals|Service|Services|Trains?|Buses|Metro|Taxis?|Waits?)\b/;
/** The effect, at most two clauses; a common first word lowercased ("Road closed" → "road closed"), a name never ("Caribbean flights …"). */
export function cleanEffect(effect: string): string {
  const parts = noParens(effect).replace(/\s*&\s*/g, " and ").split(/\s*[;,]\s*(?=[^\d])/).map(tidy).filter((c) => c && !AIRLINE_OWN.test(c)).slice(0, 2);
  const e = parts.join(", ");
  return COMMON_WORD.test(e) ? e.replace(/^[A-Z]/, (c) => c.toLowerCase()) : e;
}

/**
 * What the traveler's airline already tells them: their flight's status,
 * rebooking, refunds, waivers, baggage. Never a Ground or brief line.
 */
export const AIRLINE_OWN = /\b(waivers?|re-?book(ing|ed)?|refunds?|change fees?|travel credits?|vouchers?|baggage|luggage|check(ing)? (with )?(your|the) airline|your flight|flight status|airline app)\b/i;

const prep = (place: string) => (/^[A-Z]{3}$/.test(place) || /\b(airport|terminal|station|port|border)\b/i.test(place) ? "at" : "in");

/** The card headline: "What: effect at PLACE", or "What at PLACE" with no effect. */
export function composeHeadline(f: Facts): string {
  const what = f.what.replace(/^[a-z]/, (c) => c.toUpperCase());
  const named = (t: string) => !!f.place && f.place.split(/\s*,\s*/).some((p) => has(t, p));
  const at = f.place && !named(what) && !named(f.effect) ? ` ${prep(f.place)} ${f.place}` : "";
  return f.effect ? `${what}: ${f.effect}${at}` : `${what}${at}`;
}

/** The short form for the brief and texts: "… (Dec 28, Miami Herald)". */
export const composeShort = (f: Facts) => `${composeHeadline(f)} (${f.when}, ${f.source})`;

/** Why a headline can't be shown as it is. Empty: fine. */
export function headlineProblems(h: string, places: string[] = []): string[] {
  const out: string[] = [];
  const body = h.replace(/ \([^()]*, [^()]*\)$/, ""); // the short form's "(when, source)" is ours
  if (/[()[\]]/.test(body)) out.push("parentheses");
  // An airport by its code and by its name: "at MIA at Miami International Airport".
  if (/\b[A-Z]{3}\b/.test(body) && /\bairport\b/i.test(body)) out.push("airport named twice");
  if (/\//.test(body)) out.push("slash");
  if (/;/.test(body)) out.push("semicolon");
  if (VAGUE_PLACE.test(body)) out.push("vague place wording");
  if ((body.match(/:/g) ?? []).length > 1) out.push("more than one colon");
  if (body.length > 120) out.push("too long");
  // The event said twice: "FAA ground stop: 73-min ground stop …", "Vía 40 closed for works: Vía 40 closed …".
  const [what, effect] = body.split(/:\s+/, 2);
  if (effect) {
    const w = fold(what).replace(/^(faa|us|u\.s\.)\s+/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const e = ` ${fold(effect).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
    if (w.some((x, i) => i < w.length - 1 && `${x} ${w[i + 1]}`.length >= 5 && e.includes(` ${x} ${w[i + 1]} `))) out.push("event repeated in effect");
  }
  for (const p of places.filter((x) => x && x.length >= 3)) {
    const n = (fold(body).match(new RegExp(`(^|[^a-z0-9])${esc(fold(p))}($|[^a-z0-9])`, "g")) ?? []).length;
    if (n > 1) out.push(`"${p}" named ${n} times`);
  }
  return out;
}

/** Facts with the headline checked; on a problem, the next effect, then none, then no place, until it passes. */
export function safeFacts(f: Facts, places: string[], effects: string[] = []): Facts {
  const tries = [f, ...effects.filter(Boolean).map((effect) => ({ ...f, effect })), { ...f, effect: "" }, { ...f, effect: "", place: null }];
  return tries.find((t) => !headlineProblems(composeHeadline(t), [...places, ...(t.place ? [t.place] : [])]).length) ?? tries[2];
}

// ------------------------------------------------------------- the counts

/** Counts a source states: "150+ cancellations, 300+ delays" → { cancelled: 150, delayed: 300 }. */
export function statedCounts(text: string): { cancelled: number | null; delayed: number | null } {
  const num = (re: RegExp) => {
    const ns = [...text.matchAll(re)].map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => Number.isFinite(n) && n > 0);
    return ns.length ? Math.max(...ns) : null;
  };
  return {
    cancelled: num(/(\d[\d,]*)\s*\+?\s*(?:flights?\s+)?(?:cancell?ations?|cancell?ed(?:\s+flights?)?)\b/gi),
    delayed: num(/(\d[\d,]*)\s*\+?\s*(?:flights?\s+)?(?:delays|delayed(?:\s+flights?)?)\b/gi),
  };
}

/** What the floor sees for one airport today: the higher of the flight data and the news. */
export type AirportCounts = {
  iata: string;
  flight: { cancelled: number; delayed: number; flights: number } | null;
  reported: { cancelled: number | null; delayed: number | null; source: string | null };
  cancelled: number;
  delayed: number;
  /** "day:cancelled_count" when the flight data reaches the floor; "reported:cancelled_count" when only the news does. */
  floor: string | null;
};

export function airportCounts(iata: string, flight: AirportCounts["flight"], reports: { cancelled: number | null; delayed: number | null; source: string }[]): AirportCounts {
  const best = (k: "cancelled" | "delayed") => reports.reduce<{ n: number | null; source: string | null }>((b, r) => (r[k] != null && r[k]! > (b.n ?? -1) ? { n: r[k], source: r.source } : b), { n: null, source: null });
  const c = best("cancelled"), d = best("delayed");
  const cancelled = Math.max(flight?.cancelled ?? 0, c.n ?? 0), delayed = Math.max(flight?.delayed ?? 0, d.n ?? 0);
  const floor = (flight?.cancelled ?? 0) >= FLOOR.cancelled ? "day:cancelled_count" : (c.n ?? 0) >= FLOOR.cancelled ? "reported:cancelled_count" : null;
  return { iata, flight, reported: { cancelled: c.n, delayed: d.n, source: c.source ?? d.source }, cancelled, delayed, floor };
}

/** "150+ cancellations and 500+ delays at MIA today". */
export function countsPhrase(x: AirportCounts): string {
  const parts = [
    ...(x.cancelled ? [`${approx(x.cancelled)} cancellation${x.cancelled === 1 ? "" : "s"}`] : []),
    ...(x.delayed ? [`${approx(x.delayed)} delays`] : []),
  ];
  return parts.length ? `${parts.join(" and ")} at ${x.iata} today` : "";
}

/** The detail under a merged headline: where each number came from. */
export function countsBody(x: AirportCounts): string {
  const f = x.flight
    ? `Flight data so far today: ${x.flight.cancelled} cancelled and ${x.flight.delayed} of ${x.flight.flights} flights delayed 15+ minutes.`
    : "";
  const r = x.reported.cancelled != null || x.reported.delayed != null
    ? ` ${x.reported.source ?? "The news"} reports ${[
      ...(x.reported.cancelled != null ? [`${approx(x.reported.cancelled)} cancellations`] : []),
      ...(x.reported.delayed != null ? [`${approx(x.reported.delayed)} delays`] : []),
    ].join(" and ")}.`
    : "";
  return tidy(`${f}${r}`);
}

/** "FAA delays" + "FAA Cuban airspace ban" → "FAA delays and Cuban airspace ban". */
const COMMON_START = /^(Air|Airport|Airline|Airspace|Mass|Major|Security|Staff|Staffing|Worker|Road|Runway|Terminal|Taxi|Rail|Transit|Strike|Protest|Ground|Flight|Heavy|Severe|Long|Power|Fuel|Computer|System|IT)\b/;
export function joinCauses(a: string, b: string): string {
  const b2 = /^FAA\b/.test(a) ? b.replace(/^FAA\s+/, "") : b;
  // Lowercase only a common word ("Airspace closure" → "airspace closure"), never a name ("Cuban").
  return fold(a) === fold(b2) ? a : `${a} and ${COMMON_START.test(b2) ? b2.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : b2}`;
}
