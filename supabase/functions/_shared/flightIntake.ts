// Flight intake by text: a photo of a booking confirmation or boarding pass,
// or a typed "DL1234 Dec 15". Every flight goes straight onto a monitored
// trip (the one it matches, or a new one); the reply says which, and
// "wrong" undoes it.
//
// The photo step only READS what's printed (flight numbers, dates, airports).
// Every leg is then looked up in AeroDataBox, and the saved times, airports and
// terminals come from flight data, never from the model. Not stored: the image,
// names, seats, ticket numbers, booking reference (only a salted hash of it,
// to tell same-ticket legs apart).

import { canonicalIata } from "./airportCodes.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { AdbError, type AdbFlight, flightStatus } from "./aerodatabox.ts";
import { hashPnr } from "./bcbp.ts";
import { type MediaDiag, prepareMedia } from "./media.ts";

const MODEL = "claude-sonnet-4-6"; // same model as the texting assistant
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_LABEL = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type WantedLeg = { flight_number: string; date: string; from?: string; to?: string };
export type ReadResult = {
  legs: WantedLeg[];
  group: string | null;
  kind: "booking_confirmation" | "boarding_pass" | "typed" | "other";
  /** Photo path only: what happened at each step (no image content). */
  diag?: MediaDiag;
};

export type VerifiedLeg = {
  flight_number: string;
  dep_date: string;
  airline_iata: string | null;
  airline_name: string | null;
  dep_iata: string;
  arr_iata: string;
  dep_city: string | null;
  arr_city: string | null;
  dep_country: string | null;
  arr_country: string | null;
  sched_dep_utc: string | null;
  sched_dep_local: string | null;
  sched_arr_utc: string | null;
  sched_arr_local: string | null;
  dep_terminal: string | null;
  arr_terminal: string | null;
  booking_group: string | null;
};
export type LegProblem = { flight_number: string; date: string; reason: "not_found" | "lookup_unavailable" | "ambiguous" };

// ------------------------------------------------------------ typed flights

const FLIGHT = /\b([A-Z]{2}|[A-Z]\d|\d[A-Z])\s?(\d{1,4})\b/g;
// Two-letter words that look like an airline code before a number ("on 15").
const NOT_AIRLINES = new Set(["ON", "IN", "AT", "TO", "IS", "MY", "BY", "OF", "OR", "NO", "SO", "UP", "AM", "PM", "IT", "BE", "DO", "GO", "ME", "WE", "AN", "AS", "IF", "US"]);

/** Year for a month/day: the next occurrence, allowing 3 days in the past. */
export function inferYear(month: number, day: number, today = new Date()): string {
  const y = today.getUTCFullYear();
  for (const year of [y, y + 1]) {
    const d = Date.UTC(year, month - 1, day);
    if (d >= today.getTime() - 3 * 86_400_000) return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return `${y + 1}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** One date in free text: "Dec 15", "15 December", "12/15", "2026-12-15". */
export function parseDate(s: string, today = new Date()): string | null {
  const t = s.toLowerCase();
  let m = /\b(20\d\d)-(\d\d)-(\d\d)\b/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(t);
  if (m) return inferYear(MON.indexOf(m[1]) + 1, Number(m[2]), today);
  m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.exec(t);
  if (m) return inferYear(MON.indexOf(m[2]) + 1, Number(m[1]), today);
  m = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/.exec(t);
  if (m && Number(m[1]) <= 12 && Number(m[2]) <= 31) {
    if (m[3]) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
    return inferYear(Number(m[1]), Number(m[2]), today);
  }
  return null;
}

/**
 * A text that is just flights and dates ("DL1234 Dec 15", "AA100 12/15 and
 * BA117 12/22"). Anything chattier goes to the assistant as usual.
 */
export function parseTypedFlights(text: string, today = new Date()): WantedLeg[] | null {
  const up = text.toUpperCase();
  const hits = [...up.matchAll(FLIGHT)].filter((h) => !NOT_AIRLINES.has(h[1]));
  if (!hits.length) return null;
  // Mostly flight/date tokens: strip them and see how much is left.
  let rest = text;
  for (const h of hits) rest = rest.replace(new RegExp(h[0].replace(/\s/, "\\s?"), "i"), " ");
  rest = rest
    .replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\b|\d{1,4}([/-]\d{1,2}){1,2}|\b\d{1,2}(st|nd|rd|th)?\b|\b20\d\d\b/gi, " ")
    .replace(/\b(mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)(day|sday|nesday|rsday|urday)?\b\.?/gi, " ")
    .replace(/\b[A-Z]{3}\b/g, " ") // airport codes (uppercase only)
    .replace(/\b(and|on|flight|flights|my|is|i'm|im|on|the|then|return|returning|back|out|outbound|add|please|plus|to|from|via)\b|[,.&+:;\n>→–-]/gi, " ")
    .trim();
  if (rest.split(/\s+/).filter(Boolean).length > 2) return null;

  const legs: WantedLeg[] = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    const seg = text.slice(h.index! + h[0].length, i + 1 < hits.length ? hits[i + 1].index : undefined);
    const date = parseDate(seg, today) ?? (legs.length ? legs[legs.length - 1].date : null);
    if (!date) return null;
    const route = /\b([A-Z]{3})\s*(?:to|-|–|→|>)\s*([A-Z]{3})\b/.exec(seg);
    legs.push({ flight_number: `${h[1]}${h[2].replace(/^0+(?=\d)/, "")}`, date, ...(route ? { from: canonicalIata(route[1]), to: canonicalIata(route[2]) } : {}) });
  }
  return legs;
}

// ------------------------------------------------------------- photo step

const READ_TOOL: Anthropic.Tool = {
  name: "report_flights",
  description: "Report the flights printed in the image. Only what is printed; never guess.",
  input_schema: {
    type: "object",
    properties: {
      document: { type: "string", enum: ["booking_confirmation", "boarding_pass", "other"] },
      flights: {
        type: "array",
        items: {
          type: "object",
          properties: {
            flight_number: { type: "string", description: "Airline code + number as printed, e.g. DL1234" },
            date: { type: "string", description: "Departure date: YYYY-MM-DD if the year is printed, else MM-DD" },
            from_iata: { type: "string", description: "Departure airport code if printed, else empty" },
            to_iata: { type: "string", description: "Arrival airport code if printed, else empty" },
          },
          required: ["flight_number", "date"],
        },
      },
      booking_reference: { type: "string", description: "Booking/confirmation code (PNR) if printed, else empty" },
    },
    required: ["document", "flights"],
  },
};

const READ_PROMPT = `This is a photo, screenshot or PDF a traveler texted to a travel assistant. If it shows flight details of any kind (a booking confirmation, itinerary, boarding pass, airline app, email or message), report every flight on it with report_flights: flight number, departure date, and airport codes when printed. Copy only what is printed. Skip any flight whose number or date you can't read clearly. Never report names, seats, ticket numbers or prices. Use document "other" for anything that isn't a confirmation or boarding pass, and still report any flights it shows. With no flights shown, report no flights.`;

/**
 * Read flights from a texted photo/file. Fetched into memory only. Never
 * throws: failures come back as no legs, with diag saying where it stopped.
 */
export async function readFlightImage(mediaUrl: string, today = new Date()): Promise<ReadResult> {
  const diag: MediaDiag = {};
  try {
    const r = await fetch(mediaUrl, { signal: AbortSignal.timeout(20000) });
    diag.http_status = r.status;
    diag.content_type = (r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!r.ok) return { legs: [], group: null, kind: "other", diag: { ...diag, error: "download failed" } };
    return await readFlightBytes(new Uint8Array(await r.arrayBuffer()), diag.content_type, today, diag);
  } catch (e) {
    diag.error = String((e as Error)?.message ?? e).slice(0, 200);
    return { legs: [], group: null, kind: "other", diag };
  }
}

/** Same as readFlightImage, from bytes already in memory. */
export async function readFlightBytes(buf: Uint8Array, type: string, today = new Date(), diag: MediaDiag = {}): Promise<ReadResult> {
  const prep = await prepareMedia(buf, type, diag);
  if (!prep) return { legs: [], group: null, kind: "other", diag };

  const client = new Anthropic();
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 800,
    tools: [READ_TOOL],
    tool_choice: { type: "tool", name: READ_TOOL.name },
    messages: [{
      role: "user",
      content: [
        prep.kind === "pdf"
          ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: prep.data } }
          : { type: "image", source: { type: "base64", media_type: prep.media_type, data: prep.data } },
        { type: "text", text: READ_PROMPT },
      ],
    }],
  });
  const use = res.content.find((b) => b.type === "tool_use");
  // deno-lint-ignore no-explicit-any
  const out = (use as any)?.input ?? {};
  const kind = ["booking_confirmation", "boarding_pass"].includes(out.document) ? out.document : "other";
  const legs: WantedLeg[] = [];
  for (const f of Array.isArray(out.flights) ? out.flights : []) {
    const m = /^([A-Z0-9]{2})\s*0*(\d{1,4})$/.exec(String(f.flight_number ?? "").toUpperCase().replace(/\s+/g, " ").trim());
    const d = String(f.date ?? "").trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : /^\d{2}-\d{2}$/.test(d) ? inferYear(Number(d.slice(0, 2)), Number(d.slice(3)), today) : null;
    if (!m || !date) continue;
    const code = (s: unknown) => (/^[A-Z]{3}$/.test(String(s ?? "").trim().toUpperCase()) ? canonicalIata(String(s)) : undefined);
    legs.push({ flight_number: `${m[1]}${m[2]}`, date, from: code(f.from_iata), to: code(f.to_iata) });
  }
  const pnr = String(out.booking_reference ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const group = pnr.length >= 5 && pnr.length <= 8 ? await hashPnr(pnr, Deno.env.get("SYNC_SECRET") ?? "travis") : null;
  diag.vision = { document: String(out.document ?? "none"), flights: legs.length, stop_reason: res.stop_reason ?? null };
  // Keep any flight read, whatever the picture is (an airline app, an email, a
  // text): every leg is checked against flight data before anything is saved.
  return { legs, group, kind, diag };
}

// ----------------------------------------------------------- verification

const utcIso = (s?: string) => (s ? new Date(s.replace(" ", "T")).toISOString() : null);

export function toVerified(f: AdbFlight, w: WantedLeg, group: string | null): VerifiedLeg {
  return {
    flight_number: w.flight_number,
    dep_date: w.date,
    airline_iata: f.airline?.iata ?? null,
    airline_name: f.airline?.name ?? null,
    dep_iata: f.departure.airport?.iata ?? "",
    arr_iata: f.arrival.airport?.iata ?? "",
    dep_city: f.departure.airport?.municipalityName ?? null,
    arr_city: f.arrival.airport?.municipalityName ?? null,
    dep_country: f.departure.airport?.countryCode?.toUpperCase() ?? null,
    arr_country: f.arrival.airport?.countryCode?.toUpperCase() ?? null,
    sched_dep_utc: utcIso(f.departure.scheduledTime?.utc),
    sched_dep_local: f.departure.scheduledTime?.local ?? null,
    sched_arr_utc: utcIso(f.arrival.scheduledTime?.utc),
    sched_arr_local: f.arrival.scheduledTime?.local ?? null,
    dep_terminal: f.departure.terminal ?? null,
    arr_terminal: f.arrival.terminal ?? null,
    booking_group: group,
  };
}

const utcMs = (t: string | undefined) => Date.parse(utcIso(t) ?? "");
/** Does this leg connect to one of the known legs (same airport, within 24 h)? */
function connects(f: AdbFlight, known: VerifiedLeg[]): boolean {
  const dep = utcMs(f.departure.scheduledTime?.utc), arr = utcMs(f.arrival.scheduledTime?.utc);
  const DAY = 24 * 3600_000;
  return known.some((k) => {
    const kArr = Date.parse(k.sched_arr_utc ?? ""), kDep = Date.parse(k.sched_dep_utc ?? "");
    const after = k.arr_iata === f.departure.airport?.iata && dep > kArr && dep - kArr < DAY;
    const before = k.dep_iata === f.arrival.airport?.iata && kDep > arr && kDep - arr < DAY;
    return after || before;
  });
}

export async function verifyLegs(
  wants: WantedLeg[],
  group: string | null,
  lookup: (n: string, d: string) => Promise<AdbFlight[]> = flightStatus,
): Promise<{ ok: VerifiedLeg[]; problems: LegProblem[] }> {
  const ok: VerifiedLeg[] = [];
  const problems: LegProblem[] = [];
  const multi: { w: WantedLeg; legs: AdbFlight[] }[] = [];
  for (const w of wants) {
    let legs: AdbFlight[];
    try {
      legs = await lookup(w.flight_number, w.date);
    } catch (e) {
      console.error("[flightIntake] lookup failed", e instanceof AdbError ? e.message : String(e));
      problems.push({ flight_number: w.flight_number, date: w.date, reason: "lookup_unavailable" });
      continue;
    }
    const match = legs.filter((f) =>
      (!w.from || f.departure.airport?.iata === w.from) && (!w.to || f.arrival.airport?.iata === w.to)
    );
    // Multi-leg flight number with no airports given: if the photo/text named
    // none, prefer the full leg set only when there's exactly one.
    if (match.length === 1) ok.push(toVerified(match[0], w, group));
    else if (match.length) multi.push({ w, legs: match });
    else problems.push({ flight_number: w.flight_number, date: w.date, reason: "not_found" });
  }
  // A multi-leg flight number: the leg that connects to the traveler's other
  // flights (departs where one lands, or lands where one departs, within 24 h).
  for (let changed = true; changed && multi.length;) {
    changed = false;
    for (const m of [...multi]) {
      const fit = m.legs.filter((f) => connects(f, ok));
      if (fit.length !== 1) continue;
      ok.push(toVerified(fit[0], m.w, group));
      multi.splice(multi.indexOf(m), 1);
      changed = true;
    }
  }
  for (const m of multi) problems.push({ flight_number: m.w.flight_number, date: m.w.date, reason: "ambiguous" });
  ok.sort((a, b) => String(a.sched_dep_utc).localeCompare(String(b.sched_dep_utc)));
  return { ok, problems };
}

// ------------------------------------------------------------ trip match

export type TripLite = {
  id: string; destination_name: string; country_code: string | null; start_date: string; end_date: string;
  /** Only the flight home is known; start_date is a placeholder (= end_date). */
  open_start?: boolean;
  /** Only the outbound flight is known; end_date is a placeholder (= start_date). */
  open_end?: boolean;
};
export type Plan =
  | { kind: "existing"; trip: TripLite }
  | { kind: "new"; city: string; country: string | null; start: string; end: string | null }
  | { kind: "return_only"; city: string; country: string | null; end: string };

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const localDate = (l: string | null, fallback: string) => (l ? l.slice(0, 10) : fallback);
/** How far apart the outbound and return flights of one trip can be. */
const OPEN_DAYS = 90;

/** Which watched trip these flights belong to, or the trip they imply. */
export function planTrip(legs: VerifiedLeg[], trips: TripLite[], homeCountry: string | null = null): Plan | null {
  if (!legs.length) return null;
  let best: { trip: TripLite; score: number } | null = null;
  for (const t of trips) {
    if (!t.country_code) continue;
    let score = 0;
    for (const l of legs) {
      const arr = localDate(l.sched_arr_local, l.dep_date), dep = l.dep_date;
      if (l.arr_country === t.country_code && arr >= addDays(t.start_date, -2) && arr <= addDays(t.start_date, 1)) score += 2;
      if (l.dep_country === t.country_code && dep >= addDays(t.end_date, -1) && dep <= addDays(t.end_date, 2)) score += 2;
      // Flying home from the trip's country during the trip: its last leg.
      else if (homeCountry && l.arr_country === homeCountry && l.dep_country === t.country_code && dep >= t.start_date && dep <= addDays(t.end_date, 2)) score += 2;
      if (dep >= t.start_date && dep <= t.end_date) score += 1;
      // A trip with one date missing: the flight that supplies it.
      if (t.open_start && l.arr_country === t.country_code && l.dep_country !== t.country_code &&
        arr <= t.end_date && arr >= addDays(t.end_date, -OPEN_DAYS)) score += 3;
      if (t.open_end && l.dep_country === t.country_code && l.arr_country !== t.country_code &&
        dep >= t.start_date && dep <= addDays(t.start_date, OPEN_DAYS)) score += 3;
    }
    if (score >= 2 && (!best || score > best.score)) best = { trip: t, score };
  }
  if (best) return { kind: "existing", trip: best.trip };

  // New trip: the stay is the longest gap (>= 20 h) between legs.
  let stay: { i: number; gap: number } | null = null;
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = Date.parse(legs[i].sched_arr_utc ?? ""), b = Date.parse(legs[i + 1].sched_dep_utc ?? "");
    const gap = b - a;
    if (Number.isFinite(gap) && gap >= 20 * 3600_000 && (!stay || gap > stay.gap)) stay = { i, gap };
  }
  // Only flights home (e.g. BAQ → MIA for a US traveler): the trip is where they fly from.
  const last = legs[legs.length - 1];
  if (!stay && homeCountry && last.arr_country === homeCountry && legs[0].dep_country !== homeCountry) {
    return { kind: "return_only", city: legs[0].dep_city ?? legs[0].dep_iata, country: legs[0].dep_country, end: legs[0].dep_date };
  }
  const arrive = stay ? legs[stay.i] : last;
  return {
    kind: "new",
    city: arrive.arr_city ?? arrive.arr_iata,
    country: arrive.arr_country,
    start: localDate(arrive.sched_arr_local, arrive.dep_date),
    end: stay ? legs[stay.i + 1].dep_date : null,
  };
}

/** A trip's dates as its flights set them. */
export type TripDateFields = { start_date: string; end_date: string; open_start?: boolean; open_end?: boolean; country_code: string | null };

/**
 * Fix a trip's dates from its flights: a flight into the trip's country fills
 * a missing start or moves the start earlier (up to 2 days); a flight out of
 * it fills a missing end or moves the end later (up to 2 days); a flight home
 * never ends before the trip does. Pure: the caller saves.
 */
export function datesFromFlights<T extends TripDateFields>(trip: T, legs: VerifiedLeg[], home: string | null): T {
  const cc = trip.country_code;
  let start = trip.start_date, end = trip.end_date, openStart = !!trip.open_start, openEnd = !!trip.open_end;
  for (const l of legs) {
    const arr = localDate(l.sched_arr_local, l.dep_date);
    const into = !!cc && l.arr_country === cc && l.dep_country !== cc;
    const outOf = !!cc && l.dep_country === cc && l.arr_country !== cc;
    if (into && openStart && arr <= end) [start, openStart] = [arr, false];
    else if (into && !openStart && arr < start && arr >= addDays(start, -2)) start = arr;
    if (outOf && openEnd && l.dep_date >= start) [end, openEnd] = [l.dep_date, false];
    else if (outOf && !openEnd && l.dep_date > end && l.dep_date <= addDays(end, 2)) end = l.dep_date;
    else if (home && l.arr_country === home && l.dep_date > end) end = l.dep_date;
  }
  if (openStart) start = end;
  return { ...trip, start_date: start, end_date: end, open_start: openStart, open_end: openEnd };
}

// ------------------------------------------------------------------ copy

function clock(local: string | null): string {
  const m = /(\d{2}):(\d{2})/.exec(local?.slice(10) ?? "");
  if (!m) return "";
  const h = Number(m[1]), mm = m[2];
  return `${h % 12 || 12}${mm === "00" ? "" : ":" + mm} ${h < 12 ? "am" : "pm"}`;
}
function day(d: string): string {
  const t = new Date(d + "T12:00:00Z");
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][t.getUTCDay()]} ${MONTH_LABEL[t.getUTCMonth()]} ${t.getUTCDate()}`;
}
const range = (a: string, b: string) => {
  if (a === b) return day(a).slice(4);
  const [x, y] = [new Date(a + "T12:00:00Z"), new Date(b + "T12:00:00Z")];
  return x.getUTCMonth() === y.getUTCMonth()
    ? `${MONTH_LABEL[x.getUTCMonth()]} ${x.getUTCDate()}–${y.getUTCDate()}`
    : `${MONTH_LABEL[x.getUTCMonth()]} ${x.getUTCDate()}–${MONTH_LABEL[y.getUTCMonth()]} ${y.getUTCDate()}`;
};

export function legLine(l: VerifiedLeg): string {
  const from = l.dep_city ?? l.dep_iata, to = l.arr_city ?? l.arr_iata;
  const t = clock(l.sched_dep_local), a = clock(l.sched_arr_local);
  const nextDay = l.sched_arr_local && l.sched_arr_local.slice(0, 10) !== l.dep_date ? " the next day" : "";
  const depTerm = l.dep_terminal ? ` from Terminal ${l.dep_terminal}` : "";
  const arrTerm = l.arr_terminal ? ` at Terminal ${l.arr_terminal}` : "";
  return `${l.flight_number} ${from} → ${to}, ${day(l.dep_date)}: departs ${t || "time not listed"}${depTerm}, lands ${a || "time not listed"}${nextDay}${arrTerm}.`;
}

/** What Travis will watch, worded for how far away the first flight is. */
export function watchLine(legs: VerifiedLeg[]): string {
  return `I'll watch ${legs.length > 1 ? "them" : "it"} for schedule changes, delays and cancellations until you land.`;
}

export function problemLine(p: LegProblem): string {
  if (p.reason === "lookup_unavailable") return `I couldn't check ${p.flight_number} right now.`;
  if (p.reason === "ambiguous") return `${p.flight_number} on ${day(p.date)} has more than one leg; tell me where you board.`;
  return `I couldn't find ${p.flight_number} on ${day(p.date)} in flight data.`;
}

/**
 * (a) what Travis understood, from flight data; (b) up to 2 insights computed
 * for this traveler (passed in; empty when nothing qualifies); (c) what it
 * will watch; then the one question.
 */
export function confirmText(legs: VerifiedLeg[], problems: LegProblem[], plan: Plan | null, insights: string[] = []): string {
  const lines = [legs.length > 1 ? "Here's what I read:" : "Got it:", ...legs.map(legLine)];
  if (problems.length) lines.push(...problems.map(problemLine));
  if (!legs.length) return lines.slice(1).join("\n") + "\nSend the flight number and date, like DL1234 Dec 15.";
  lines.push(...insights.slice(0, SHOWN_INSIGHTS));
  lines.push(watchLine(legs));
  if (plan?.kind === "existing") {
    lines.push(`Add ${legs.length > 1 ? "these" : "this"} to your ${plan.trip.destination_name} trip (${range(plan.trip.start_date, plan.trip.end_date)})? Reply YES, or tell me what's wrong.`);
  } else if (plan?.kind === "new" && plan.end) {
    lines.push(`Start watching a ${plan.city} trip, ${range(plan.start, plan.end)}, with ${legs.length > 1 ? "these flights" : "this flight"}? Reply YES, or tell me what's wrong.`);
  } else if (plan?.kind === "return_only") {
    lines.push(`Is this the end of a ${plan.city} trip? Reply with the day you got there and I'll set it up, or YES to just watch the flight.`);
  } else if (plan?.kind === "new") {
    lines.push(`When do you leave ${plan.city}? Send your return flight or the date, and I'll set up the trip.`);
  }
  return lines.join("\n");
}

type TripDates = { destination_name: string; start_date: string; end_date: string; open_start?: boolean; open_end?: boolean };

/** "Barranquilla trip, Dec 8–13" / "return from Barranquilla, Dec 13" / "Lisbon trip, from Dec 20". */
export function tripPhrase(t: TripDates): string {
  if (t.open_start) return `return from ${t.destination_name}, ${range(t.end_date, t.end_date)}`;
  if (t.open_end) return `${t.destination_name} trip, from ${range(t.start_date, t.start_date)}`;
  return `${t.destination_name} trip, ${range(t.start_date, t.end_date)}`;
}

/** After an automatic save: where the flights went, and how to undo. */
export function savedLine(trip: TripDates, created: boolean): string {
  const undo = `Reply "wrong" if that's not right.`;
  if (!created) return `Added to your ${tripPhrase(trip)}. ${undo}`;
  const what = trip.open_start
    ? `your return from ${trip.destination_name}, ${range(trip.end_date, trip.end_date)}`
    : `your trip to ${trip.destination_name}, ${trip.open_end ? `from ${range(trip.start_date, trip.start_date)}` : range(trip.start_date, trip.end_date)}`;
  return `Now watching ${what}. It's in your Monitoring list in the app. ${undo}`;
}

/**
 * Reply text for flights saved automatically: what I read, flight insights,
 * watching, where it went, then (new trips only) the trip's top 1–2 items,
 * since the traveler hasn't seen this trip in the app.
 */
/** Insights shown in an intake reply (2, or 3 when coming home qualifies). */
export const SHOWN_INSIGHTS = 3;

export function savedText(legs: VerifiedLeg[], problems: LegProblem[], insights: string[], saved: string, items: string[] = []): string {
  const lines = [legs.length > 1 ? "Here's what I read:" : "Got it:", ...legs.map(legLine), ...problems.map(problemLine)];
  lines.push(...insights.slice(0, SHOWN_INSIGHTS), watchLine(legs), saved, ...items.slice(0, 2));
  return lines.join("\n");
}

export const isWrong = (t: string) => /^["'“”]?(wrong|that'?s wrong|not right|that'?s not right|incorrect|wrong trip)["'“”]?[.!\s]*$/i.test(t.trim());

export const isYes = (t: string) => /^(y|yes|yep|yeah|yup|correct|confirm|ok|okay|looks good|that'?s right|right)[.!\s]*$/i.test(t.trim());
export const isNo = (t: string) => /^(n|no|nope|wrong|cancel|not right|that'?s wrong|incorrect)[.!\s]*$/i.test(t.trim());
