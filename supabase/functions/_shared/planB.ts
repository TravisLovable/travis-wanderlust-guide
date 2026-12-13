// Plan B for tight connections ("just in case").
//
// When a connection after a flight is tight, the traveler gets one line inside
// the flight-intake reply or the coming-home check:
//
//   "Your Miami connection is tight: 71 min to make AA2002 at Terminal D.
//    Just in case, the next flights to Tampa are AA1520 at 8:15 pm and
//    AA2433 at 10:05 pm."
//
// plus a second short bubble with one flight-status link per option (iMessage
// would turn a lone link into a preview card). If a live delay or
// cancellation later breaks the connection, trip-alerts sends "What this
// changes" with refreshed options. Seats are never checked; no booking links,
// no "at risk" wording, no procedural tips.
//
// Data: schedules and terminals from AeroDataBox; customs from CBP wait data.
// The thresholds below are internal and never appear in a text.

import { adbGet } from "./aerodatabox.ts";
import { cbpWait } from "./customs.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** Minimum time to change planes (no customs): same-country and international transfers. */
export const MCT_DOMESTIC_MIN = 45;
export const MCT_INTERNATIONAL_MIN = 60;
/** Margin on top of the minimum below which a connection counts as tight. */
export const BUFFER_MIN = 15;
/** Customs time when CBP has no data for that airport and hour. */
export const CUSTOMS_FALLBACK_MIN = 45;
export const MAX_OPTIONS = 3;
const MAX_ALERT_CHARS = 320;

export type PlanLeg = {
  flight_number: string;
  dep_date: string;
  airline_iata: string | null;
  airline_name: string | null;
  dep_iata: string;
  arr_iata: string;
  arr_city: string | null;
  dep_country: string | null;
  arr_country: string | null;
  sched_dep_utc: string | null;
  sched_dep_local: string | null;
  sched_arr_utc: string | null;
  sched_arr_local: string | null;
  dep_terminal: string | null;
  arr_terminal: string | null;
};

export type Option = { flight: string; airline_iata: string; dep_local: string; dep_utc: string; terminal: string | null; link: string };
export type PlanB = {
  key: string;
  text: string;
  /** Second bubble: one status link per option. Empty when there are no options. */
  links: string;
  gap_min: number;
  required_min: number;
  options: Option[];
};

// ------------------------------------------------------------- alliances

const ALLIANCE: Record<string, string> = {};
for (const [name, codes] of Object.entries({
  oneworld: "AA AS BA CX AY IB JL MH QF QR RJ AT UL FJ WY",
  star: "A3 AC CA AI NZ NH OZ OS AV SN CM OU MS ET BR LO LH ZH SQ SA LX TP TG TK UA",
  skyteam: "AR AM UX AF CI MU DL GA KQ KL KE ME SV RO VN VS MF SK",
})) for (const c of codes.split(" ")) ALLIANCE[c] = name;

/** Same airline, or a partner in the same alliance. */
export function partners(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  return a === b || (!!ALLIANCE[a] && ALLIANCE[a] === ALLIANCE[b]);
}

// ----------------------------------------------------------------- links

/**
 * The airline's own flight-status page, or FlightAware. Templates checked in
 * Safari (Dec 13 2026): American, United, Southwest and Alaska open the
 * flight; JetBlue opens its tracker with the flight and date filled in; Delta
 * has no linkable status page (its search posts a form), so FlightAware.
 */
export function statusLink(flight: string, date: string, dep: string, arr: string): string {
  const m = /^([A-Z0-9]{2})\s*(\d{1,4})$/.exec(flight.toUpperCase());
  if (!m) return `https://www.flightaware.com/live/flight/${encodeURIComponent(flight)}`;
  const [, al, n] = m;
  const [y, mo, d] = date.split("-");
  switch (al) {
    case "AA": return `https://www.aa.com/travelInformation/flights/status/detail?search=AA%7C${n}%7C${y},${Number(mo)},${Number(d)}&ref=search`;
    case "UA": return `https://www.united.com/en/us/flightstatus/details/${n}/${date}/${dep}/${arr}/UA`;
    case "WN": return `https://www.southwest.com/air/flight-status/results.html?departureDate=${date}&flightNumber=${n}&originationAirportCode=${dep}&destinationAirportCode=${arr}`;
    case "AS": return `https://www.alaskaair.com/status/${n}/${date}`;
    case "B6": return `https://www.jetblue.com/flight-tracker-and-status?by=flight&number=${n}&date=${date}`;
    default: return `https://www.flightaware.com/live/flight/${al}${n}`;
  }
}

// ------------------------------------------------------------- tightness

const MS = 60_000;
export const gapMin = (inbound: { sched_arr_utc: string | null }, outbound: { sched_dep_utc: string | null }, arrUtc?: string | null) =>
  Math.round((Date.parse(outbound.sched_dep_utc ?? "") - Date.parse(arrUtc ?? inbound.sched_arr_utc ?? "")) / MS);

/** Entering the US from abroad at this connection (customs before the next flight). */
export const intoUS = (inbound: PlanLeg) => inbound.arr_country === "US" && !!inbound.dep_country && inbound.dep_country !== "US";

/**
 * Minutes this connection needs. Into the US: CBP's usual upper bound for that
 * arrival plus the minimum to change planes. Otherwise the minimum (longer
 * when either flight is international).
 */
export async function requiredMin(db: Db, inbound: PlanLeg, outbound: PlanLeg, usCitizen: boolean): Promise<number> {
  if (intoUS(inbound)) {
    const w = await cbpWait(db, {
      arr_iata: inbound.arr_iata, arr_terminal: inbound.arr_terminal, arr_local: inbound.sched_arr_local, usCitizen,
    }).catch(() => null);
    return (w?.p75 ?? CUSTOMS_FALLBACK_MIN) + MCT_DOMESTIC_MIN;
  }
  const intl = [inbound.dep_country, inbound.arr_country, outbound.arr_country].some((c) => c && c !== inbound.arr_country);
  return intl ? MCT_INTERNATIONAL_MIN : MCT_DOMESTIC_MIN;
}

export const isTight = (gap: number, required: number) => Number.isFinite(gap) && gap > 0 && gap < required + BUFFER_MIN;

// ------------------------------------------------------------ next flights

type Fids = {
  number?: string; status?: string; codeshareStatus?: string; isCargo?: boolean;
  airline?: { iata?: string; name?: string };
  departure?: { scheduledTime?: { utc?: string; local?: string }; revisedTime?: { utc?: string; local?: string }; terminal?: string };
  arrival?: { airport?: { iata?: string } };
  movement?: { airport?: { iata?: string }; scheduledTime?: { utc?: string; local?: string }; terminal?: string };
};

const hhmm = (local: string) => local.slice(11, 16); // "2026-12-13 20:15-05:00"
const addMin = (local: string, m: number) => {
  const [h, mi] = hhmm(local).split(":").map(Number);
  const t = Math.min(h * 60 + mi + m, 23 * 60 + 59);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

/**
 * Later departures the same local day from the connection airport to the same
 * destination, on the same airline or its alliance partners (operating or
 * codeshare), soonest first. One AeroDataBox airport-departures call per 12 h.
 */
export async function nextFlights(outbound: PlanLeg, max = MAX_OPTIONS): Promise<Option[]> {
  const local = outbound.sched_dep_local;
  if (!local || !outbound.sched_dep_utc) return [];
  const day = local.slice(0, 10);
  const from = addMin(local, 1);
  if (from >= "23:59") return [];
  const windows: [string, string][] = [];
  const fromMin = Number(from.slice(0, 2)) * 60 + Number(from.slice(3));
  const mid = Math.min(fromMin + 11 * 60 + 59, 23 * 60 + 59);
  const midS = `${String(Math.floor(mid / 60)).padStart(2, "0")}:${String(mid % 60).padStart(2, "0")}`;
  windows.push([from, midS]);
  if (midS < "23:59") windows.push([addMin(`${day} ${midS}`, 1), "23:59"]);

  const seen = new Map<string, Option>(); // by departure time + operating flight
  const al = outbound.airline_iata ?? outbound.flight_number.slice(0, 2);
  for (const [a, b] of windows) {
    const r = (await adbGet(
      `/flights/airports/iata/${outbound.dep_iata}/${day}T${a}/${day}T${b}?direction=Departure&withLeg=true&withCodeshared=true&withCancelled=false&withCargo=false&withPrivate=false&withLocation=false`,
    )) as { departures?: Fids[] } | null;
    for (const f of r?.departures ?? []) {
      const dest = f.arrival?.airport?.iata ?? f.movement?.airport?.iata;
      if (dest !== outbound.arr_iata || f.isCargo || /cancel/i.test(f.status ?? "")) continue;
      const fa = f.airline?.iata ?? f.number?.slice(0, 2) ?? null;
      if (!partners(al, fa)) continue;
      const dep = f.departure ?? f.movement;
      const utc = dep?.scheduledTime?.utc, loc = dep?.scheduledTime?.local;
      if (!utc || !loc || Date.parse(utc.replace(" ", "T")) <= Date.parse(outbound.sched_dep_utc)) continue;
      const flight = String(f.number ?? "").replace(/\s+/g, "").toUpperCase();
      if (!flight || flight === outbound.flight_number) continue;
      const slot = `${utc}`;
      const prev = seen.get(slot);
      // One option per departure: prefer the traveler's own airline's number.
      if (prev && (prev.airline_iata === al || fa !== al)) continue;
      seen.set(slot, {
        flight, airline_iata: fa!, dep_local: loc, dep_utc: new Date(Date.parse(utc.replace(" ", "T").replace(/Z?$/, "Z"))).toISOString(),
        terminal: dep?.terminal ?? null, link: statusLink(flight, day, outbound.dep_iata, outbound.arr_iata),
      });
    }
    if (seen.size >= max) break;
  }
  return [...seen.values()].sort((x, y) => x.dep_utc.localeCompare(y.dep_utc)).slice(0, max);
}

// ----------------------------------------------------------------- wording

/** "8:15 pm" from "2026-12-13 20:15-05:00". */
export function clock(local: string): string {
  const [h, m] = hhmm(local).split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

const list = (xs: string[]) => xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

export function optionsSentence(outbound: PlanLeg, options: Option[], city: string): string {
  if (!options.length) {
    const who = outbound.airline_name ?? outbound.airline_iata ?? "this airline";
    return `It's the last flight to ${city} today on ${who} and its partners.`;
  }
  const xs = options.map((o) => `${o.flight} at ${clock(o.dep_local)}`);
  return options.length === 1 ? `Just in case, the next flight to ${city} is ${xs[0]}.` : `Just in case, the next flights to ${city} are ${list(xs)}.`;
}

export function linksBubble(options: Option[]): string {
  return options.map((o) => `${o.flight}: ${o.link}`).join("\n");
}

/** Plan B for one connection, or null when it isn't tight. */
export async function planB(db: Db, inbound: PlanLeg, outbound: PlanLeg, a: { usCitizen: boolean; connCity: string; destCity: string }): Promise<PlanB | null> {
  if (inbound.arr_iata !== outbound.dep_iata) return null;
  const gap = gapMin(inbound, outbound);
  const required = await requiredMin(db, inbound, outbound, a.usCitizen);
  if (!isTight(gap, required)) return null;
  const options = await nextFlights(outbound).catch((e) => (console.error("[plan-b] next flights", String(e).slice(0, 160)), null));
  const at = outbound.dep_terminal ? ` at Terminal ${outbound.dep_terminal}` : "";
  let text = `Your ${a.connCity} connection is tight: ${gap} min to make ${outbound.flight_number}${at}.`;
  // Without schedule data, say only what we know.
  if (options) text += ` ${optionsSentence(outbound, options, a.destCity)}`;
  return {
    key: `connection:${outbound.flight_number}:${outbound.dep_date}`,
    text, links: options ? linksBubble(options) : "", gap_min: gap, required_min: required, options: options ?? [],
  };
}

/**
 * "What this changes": a live delay or cancellation of the inbound flight
 * breaks the connection. newArrUtc = latest estimate (null when cancelled).
 */
export async function connectionBroken(
  inbound: PlanLeg, outbound: PlanLeg, change: { cancelled: boolean; newArrUtc: string | null; newArrLocal: string | null },
  a: { required: number; connCity: string; destCity: string },
): Promise<{ text: string; links: string; key: string } | null> {
  let lead: string;
  if (change.cancelled) {
    lead = `What this changes: ${inbound.flight_number} is cancelled, so it won't connect to ${outbound.flight_number} to ${a.destCity}.`;
  } else {
    const gap = gapMin(inbound, outbound, change.newArrUtc);
    if (gap >= a.required) return null; // still makes it
    const when = change.newArrLocal ? ` at ${clock(change.newArrLocal)}` : "";
    lead = gap > 0
      ? `What this changes: ${inbound.flight_number} now lands in ${a.connCity}${when}, ${gap} min before ${outbound.flight_number} to ${a.destCity}.`
      : `What this changes: ${inbound.flight_number} now lands in ${a.connCity}${when}, after ${outbound.flight_number} to ${a.destCity} leaves.`;
  }
  const options = await nextFlights(outbound).catch(() => null);
  const compose = (os: Option[]) => `${lead} ${optionsSentence(outbound, os, a.destCity).replace(/^Just in case, the/, "The")} Seats not checked.`;
  // Alert texts are capped at 320 characters: drop later options first.
  while (options && options.length > 1 && compose(options).length > MAX_ALERT_CHARS) options.pop();
  const text = options ? compose(options) : lead;
  // Once per connection (and once more if it's then cancelled), not per delay update.
  const k = change.cancelled ? "cancelled" : "late";
  return { text, links: options ? linksBubble(options) : "", key: `connection_broken:${outbound.flight_number}:${outbound.dep_date}:${k}` };
}
