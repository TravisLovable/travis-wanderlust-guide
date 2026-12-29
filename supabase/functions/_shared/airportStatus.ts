// Airport and airspace status for the airports on a trip (automated, official
// or measured; no model involved).
//
//   - FAA NAS status (nasstatus.faa.gov), US airports: ground stops, ground
//     delay programs, closures, and departure/arrival delays of 30+ minutes.
//   - FAA airspace flow programs whose area the trip's route crosses (e.g. a
//     Caribbean flow program on BAQ–MIA).
//   - AeroDataBox flight boards, any airport: today's cancellations and
//     delays against the median of the same weekday over 8 weeks (the anomaly
//     rule, below). An anomaly becomes an item ("MIA: 80+ cancellations and
//     150+ delays so far today") even before the news explains why; the news
//     check is then told to look for the cause.
//
// Each source stands alone: one that fails doesn't stop the others, and its
// state goes to source_health (the canary texts when one fails over an hour).
// Feeds are cached in aviation_feeds and shared by every trip: FAA 10 min,
// today's board 1 h, past boards 90 days, time zones and holidays 30 days.

import { canonicalIata } from "./airportCodes.ts";
import airportsData from "./data/airports.json" with { type: "json" };
import { AdbError, adbGet } from "./aerodatabox.ts";
import { now, nowMs } from "./clock.ts";
import { noteSource } from "./sourceHealth.ts";

const nowIso = () => now().toISOString();

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Json = any;

const MIN = 60_000;
const UA = { "User-Agent": "Travis/1.0 (travel safety checks)", Accept: "application/json, application/xml;q=0.9" };

// ------------------------------------------------------------------ airports

type Row = [string, number, number, "L" | "M", string, string];
const AIRPORTS = (airportsData as unknown as { airports: Row[] }).airports;
const BY_CODE = new Map(AIRPORTS.map((r) => [r[0], r]));

/** major: a large airport (OurAirports "large_airport"): the absolute floor applies. */
export type AirportRef = { iata: string; name: string; country_code: string; lat: number; lng: number; major: boolean };
const ref = (r: Row): AirportRef => ({ iata: r[0], lat: r[1], lng: r[2], country_code: r[4], name: r[5], major: r[3] === "L" });

export const airportByCode = (iata: string): AirportRef | null => {
  const r = BY_CODE.get(canonicalIata(iata));
  return r ? ref(r) : null;
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

export function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(h));
}

/** The airport most travelers from here would use: the nearest large one within 60 km, else the nearest medium one within 40 km. */
export function nearestAirport(lat: number, lng: number): AirportRef | null {
  let best: { r: Row; d: number; score: number } | null = null;
  for (const r of AIRPORTS) {
    const d = km(lat, lng, r[1], r[2]);
    if (d > (r[3] === "L" ? 60 : 40)) continue;
    const score = d + (r[3] === "L" ? 0 : 40);
    if (!best || score < best.score) best = { r, d, score };
  }
  return best ? ref(best.r) : null;
}

/** The IATA code in an airport label ("Haneda Airport (HND)"), or the airport of that name near (lat, lng). */
export function airportFromLabel(label: string, near?: { lat: number; lng: number }): AirportRef | null {
  const m = label.match(/\(([A-Za-z]{3})\)/);
  if (m) return airportByCode(m[1]);
  const f = fold(label).replace(/\b(international|intl|airport|aeropuerto|aeroporto|aéroport)\b/g, "").replace(/\s+/g, " ").trim();
  if (!f) return null;
  const hits = AIRPORTS.filter((r) => {
    const n = fold(r[5]).replace(/\b(international|intl|airport|aeropuerto|aeroporto|aeroport)\b/g, "").replace(/\s+/g, " ").trim();
    return n === f || (n.length >= 6 && (n.includes(f) || f.includes(n)));
  });
  const close = near ? hits.filter((r) => km(near.lat, near.lng, r[1], r[2]) <= 80) : hits;
  if (close.length === 1) return ref(close[0]);
  return near ? nearestAirport(near.lat, near.lng) : null;
}

// --------------------------------------------------------------- the signals

export type SignalKind = "ground_stop" | "ground_delay" | "closure" | "delay" | "route_program" | "traffic_spike";

export type AviationSignal = {
  /** Stable per event (FAA) or per airport and day (traffic). */
  key: string;
  iata: string;
  kind: SignalKind;
  /** "Miami International Airport (MIA)". */
  airport: string;
  /** What, for the item headline: "FAA ground stop", "80+ cancellations and 150+ delays so far today". */
  event: string;
  /** One plain sentence with the detail. */
  effect: string;
  /** Severe: worth an urgent text within 72 hours of a flight. */
  severe: boolean;
  source_name: string;
  source_url: string;
  /** UTC days. */
  start_date: string;
  end_date: string;
};

const day = (iso: string | null | undefined, fallback: string) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : fallback);
const label = (a: AirportRef) => `${a.name} (${a.iata})`;
const FAA_STATUS_URL = "https://nasstatus.faa.gov/";

/** "WX:Wind" → "wind"; "VOL:Compacted Demand" → "heavy traffic"; "TM Initiatives:MIT:VOL" → "air traffic control spacing (heavy traffic)". */
export function faaReason(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  const parts = s.split(":").map((p) => p.trim()).filter(Boolean);
  const head = parts[0].toUpperCase();
  const tail = parts.slice(1).join(" ").replace(/\bVOL\b/i, "heavy traffic").replace(/\bMIT\b/i, "").trim().toLowerCase();
  if (head === "WX") return tail || "weather";
  if (head === "VOL") return "heavy traffic";
  if (/^TM INITIATIVES/.test(head)) return /VOL/i.test(s) ? "air traffic control spacing (heavy traffic)" : "air traffic control spacing";
  if (head === "RWY") return tail ? `runway (${tail})` : "runway work";
  if (head === "EQ") return "equipment outage";
  if (/^(ARPT|AIRPORT) VOLUME$/i.test(s)) return "heavy traffic";
  if (/^AIRSPACE VOLUME$/i.test(s)) return "busy airspace";
  return s.toLowerCase().replace(/:/g, ", ");
}

/** Minutes from "1 hour and 15 minutes", "45", 48.0. */
export function minutesOf(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v);
  const s = String(v ?? "");
  if (/^\s*\d+(\.\d+)?\s*$/.test(s)) return Math.round(Number(s));
  const h = s.match(/(\d+)\s*hour/i), m = s.match(/(\d+)\s*min/i);
  return h || m ? Number(h?.[1] ?? 0) * 60 + Number(m?.[1] ?? 0) : null;
}
const dur = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}` : `${min} min`);
const hhmmUtc = (iso: string | null | undefined) => (iso && /T\d{2}:\d{2}/.test(iso) ? `${iso.slice(11, 16)} UTC` : null);

/** FAA airport events (nasstatus.faa.gov/api/airport-events) for one US airport. */
export function faaSignals(events: Json[], a: AirportRef, today: string): AviationSignal[] {
  if (a.country_code !== "US") return [];
  const e = (events ?? []).find((x: Json) => canonicalIata(String(x?.airportId ?? "")) === a.iata);
  if (!e) return [];
  const out: AviationSignal[] = [];
  const base = { iata: a.iata, airport: label(a), source_name: "FAA" };
  const gs = e.groundStop;
  if (gs) {
    const why = faaReason(gs.impactingCondition ?? gs.reason);
    const until = hhmmUtc(gs.endTime);
    out.push({
      ...base, kind: "ground_stop", key: `faa:${a.iata}:gs:${gs.id ?? day(gs.startTime ?? gs.createdAt, today)}`,
      event: "FAA ground stop", severe: true,
      effect: `The FAA has stopped flights to ${a.iata} from leaving their origin airports${why ? ` (${why})` : ""}${until ? `, until about ${until}` : ""}. Expect delays and cancellations.`,
      source_url: gs.advisoryUrl ?? FAA_STATUS_URL, start_date: day(gs.startTime ?? gs.createdAt, today), end_date: day(gs.endTime, today),
    });
  }
  const gd = e.groundDelay;
  if (gd) {
    const avg = minutesOf(gd.avgDelay), max = minutesOf(gd.maxDelay), why = faaReason(gd.impactingCondition);
    out.push({
      ...base, kind: "ground_delay", key: `faa:${a.iata}:gdp:${gd.id ?? day(gd.startTime, today)}`,
      event: "FAA ground delay program", severe: (avg ?? 0) >= 45,
      effect: `Flights to ${a.iata} are being held at their origin${avg ? `, ${dur(avg)} on average` : ""}${max ? ` (up to ${dur(max)})` : ""}${why ? `, because of ${why}` : ""}.`,
      source_url: gd.advisoryUrl ?? FAA_STATUS_URL, start_date: day(gd.startTime, today), end_date: day(gd.endTime, today),
    });
  }
  const cl = e.airportClosure;
  if (cl) {
    out.push({
      ...base, kind: "closure", key: `faa:${a.iata}:closed:${cl.id ?? day(cl.startTime, today)}`,
      event: "Airport closed", severe: true,
      effect: `The FAA lists ${a.iata} as closed${cl.reason ? ` (${String(cl.reason).toLowerCase()})` : ""}${hhmmUtc(cl.endTime) ? ` until about ${hhmmUtc(cl.endTime)}` : ""}.`,
      source_url: FAA_STATUS_URL, start_date: day(cl.startTime, today), end_date: day(cl.endTime, today),
    });
  }
  for (const [k, dir] of [["departureDelay", "Departures"], ["arrivalDelay", "Arrivals"]] as const) {
    const d = e[k];
    if (!d) continue;
    const lo = minutesOf(d.arrivalDeparture?.min), hi = minutesOf(d.arrivalDeparture?.max);
    // The FAA's own range decides (its average can read 30 while the range says 15–29).
    const avg = hi ?? minutesOf(d.averageDelay);
    if ((avg ?? 0) < 30) continue;
    const range = lo && hi ? `${lo}–${hi} min` : avg ? dur(avg) : "";
    const why = faaReason(d.reason);
    const trend = String(d.arrivalDeparture?.trend ?? d.trend ?? "").toLowerCase();
    out.push({
      ...base, kind: "delay", key: `faa:${a.iata}:${k}:${today}`,
      event: `${dir} delayed ${range}`.trim(), severe: (avg ?? 0) >= 60,
      effect: `${dir} at ${a.iata} are running ${range} late${why ? ` because of ${why}` : ""}${trend ? ` (${trend})` : ""}.`,
      source_url: FAA_STATUS_URL, start_date: today, end_date: today,
    });
  }
  return out;
}

// ------------------------------------------------------- airspace on the route

export type FlowProgram = {
  name: string; reason: string; avg_min: number | null; start_utc: string | null; end_utc: string | null;
  line?: [number, number][]; circle?: { lat: number; lng: number; radius_nm: number };
};

const tagText = (s: string, tag: string) => s.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]?.trim() ?? null;
const fcaTime = (v: string | null) => (v && /^\d{12}/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}T${v.slice(8, 10)}:${v.slice(10, 12)}:00Z` : null);

/** Airspace Flow Programs from nasstatus.faa.gov/api/airport-status-information (XML). */
export function parseFlowPrograms(xml: string): FlowProgram[] {
  const out: FlowProgram[] = [];
  for (const m of xml.matchAll(/<Airspace_Flow>([\s\S]*?)<\/Airspace_Flow>/g)) {
    const b = m[1];
    const pts = [...b.matchAll(/<Point Lat="(-?[\d.]+)" Long="(-?[\d.]+)"\s*\/>/g)].map((p) => [Number(p[1]), Number(p[2])] as [number, number]);
    const c = b.match(/<Circle Radius="([\d.]+)">\s*<Center Lat="(-?[\d.]+)" Long="(-?[\d.]+)"\s*\/>/);
    out.push({
      name: tagText(b, "CTL_Element") ?? "FCA", reason: faaReason(tagText(b, "Reason")), avg_min: minutesOf(tagText(b, "Avg")),
      start_utc: fcaTime(tagText(b, "FCA_StartDateTime")), end_utc: fcaTime(tagText(b, "FCA_EndDateTime")),
      ...(pts.length >= 2 ? { line: pts } : {}),
      ...(c ? { circle: { radius_nm: Number(c[1]), lat: Number(c[2]), lng: Number(c[3]) } } : {}),
    });
  }
  return out;
}

// Flat geometry in degrees (longitude scaled by the mid-latitude): fine at the scale of one flight.
type P = { x: number; y: number };
const project = (lat: number, lng: number, k: number): P => ({ x: lng * k, y: lat });
const cross = (o: P, a: P, b: P) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
function segmentsCross(p1: P, p2: P, q1: P, q2: P): boolean {
  const d1 = cross(q1, q2, p1), d2 = cross(q1, q2, p2), d3 = cross(p1, p2, q1), d4 = cross(p1, p2, q2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
function pointSegmentDeg(p: P, a: P, b: P): number {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Does the straight route from → to cross this program's line or circle? */
export function routeCrosses(fp: FlowProgram, from: { lat: number; lng: number }, to: { lat: number; lng: number }): boolean {
  if (Math.abs(from.lng - to.lng) > 180) return false; // date-line routes: not handled
  const k = Math.cos(((from.lat + to.lat) / 2) * Math.PI / 180);
  const a = project(from.lat, from.lng, k), b = project(to.lat, to.lng, k);
  if (fp.line) {
    for (let i = 0; i + 1 < fp.line.length; i++) {
      if (segmentsCross(a, b, project(fp.line[i][0], fp.line[i][1], k), project(fp.line[i + 1][0], fp.line[i + 1][1], k))) return true;
    }
  }
  if (fp.circle) return pointSegmentDeg(project(fp.circle.lat, fp.circle.lng, k), a, b) * 111.2 <= fp.circle.radius_nm * 1.852;
  return false;
}

export function routeSignals(programs: FlowProgram[], from: AirportRef, to: AirportRef, today: string): AviationSignal[] {
  return programs.filter((fp) => routeCrosses(fp, from, to)).map((fp) => ({
    key: `faa:afp:${fp.name}:${day(fp.start_utc, today)}:${from.iata}-${to.iata}`, iata: from.iata, kind: "route_program" as const,
    airport: `${from.iata}–${to.iata}`, event: `FAA airspace flow program on the ${from.iata}–${to.iata} route`,
    effect: `Flights crossing the FAA's ${fp.name} area are being held or rerouted${fp.reason ? ` (${fp.reason})` : ""}${fp.avg_min ? `, ${dur(fp.avg_min)} average delay` : ""}${hhmmUtc(fp.end_utc) ? `, until about ${hhmmUtc(fp.end_utc)}` : ""}.`,
    severe: (fp.avg_min ?? 0) >= 60, source_name: "FAA", source_url: FAA_STATUS_URL,
    start_date: day(fp.start_utc, today), end_date: day(fp.end_utc, today),
  }));
}

// ---------------------------------------------------- traffic against normal
//
// The anomaly rule (one place, used by Ground, texts and the canary):
//   Baseline: the median of the same weekday over the last 8 weeks, holidays
//   (the airport country's public holidays, Dec 24–26, Dec 31, Jan 1)
//   excluded. Relative rules need at least 3 baseline days.
//   Absolute floor at a major airport (always triggers): 40+ cancellations,
//   or 10%+ of the day's scheduled flights cancelled.
//   Delays: 30%+ of flights so far delayed 15+ minutes counts only when it's
//   also at least 1.5 times the baseline. A busy hub is often 30–45% delayed
//   on a normal day (MIA, every Monday Nov 16–Dec 21, 2026: 31–45%; the G20
//   Monday, Dec 14: 60%), so the share alone doesn't trigger, and without a
//   baseline delays don't either.
//   Evaluated for the full day and for a rolling 3-hour window (the window:
//   the same rules with 30+ flights, or a jump over its own baseline).

/** Counts by scheduled local hour (0–23). */
export type HourCounts = { c: number[]; d: number[]; n: number[] };

const DELAY_MIN = 15; // FAA/DOT definition of a delayed flight
const empty = (): HourCounts => ({ c: Array(24).fill(0), d: Array(24).fill(0), n: Array(24).fill(0) });

/** Tally one AeroDataBox airport board ({ departures, arrivals }, withLeg=true) into hour buckets. */
export function tally(board: Json, into = empty()): HourCounts {
  for (const [list, side] of [[board?.departures, "departure"], [board?.arrivals, "arrival"]] as const) {
    for (const f of (list ?? []) as Json[]) {
      if (f?.codeshareStatus === "IsCodeshared") continue;
      const mv = f?.[side] ?? f?.movement ?? {};
      const sched = mv?.scheduledTime?.local as string | undefined;
      const h = sched ? Number(sched.slice(11, 13)) : NaN;
      if (!Number.isFinite(h)) continue;
      into.n[h]++;
      if (/^cancel+ed/i.test(String(f.status ?? ""))) {
        into.c[h]++;
        continue;
      }
      // Gate times, as the DOT counts delays. A departure's runway time is its
      // takeoff, 15–25 minutes of taxiing after the gate, and isn't used: it
      // made a normal MIA day look 40% delayed. An arrival's touchdown is
      // before the gate, so it's kept as a fallback (it can only undercount).
      const s = Date.parse(mv?.scheduledTime?.utc ?? "");
      const r = Date.parse(mv?.revisedTime?.utc ?? (side === "arrival" ? mv?.runwayTime?.utc : "") ?? "");
      if (Number.isFinite(s) && Number.isFinite(r) && r - s >= DELAY_MIN * MIN) into.d[h]++;
    }
  }
  return into;
}

const sum = (a: number[], from = 0, to = 24) => a.slice(from, to).reduce((x, y) => x + y, 0);
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export const BASELINE_WEEKS = 8;
export const MIN_BASELINE_DAYS = 3;
export const FLOOR = { cancelled: 40, cancelled_share: 0.10, delayed_share: 0.30, delayed_vs_base: 1.5, min_so_far: 50, window_min_flights: 30 } as const;
export const WINDOW_H = 3;

export type Counts = { cancelled: number; delayed: number; flights: number; base_cancelled: number | null; base_delayed: number | null };
export type Anomaly = {
  iata: string; date: string; local_hour: number; weekday: string; major: boolean;
  /** Cancellations for the whole day (known so far); delays and flights up to this hour. */
  day: Counts & { scheduled: number };
  /** The last 3 hours, this one included. */
  window: Counts & { from_hour: number; to_hour: number };
  baseline_days: string[];
  /** What fired, e.g. ["day:delayed_share", "window:delayed_vs_normal"]. Empty: a normal day. */
  triggers: string[];
};

/** Today against its baseline days (see the rule above). */
export function evaluate(iata: string, today: HourCounts, base: { date: string; h: HourCounts }[], hour: number, weekday: string, date: string, major: boolean): Anomaly {
  const upto = hour + 1, w0 = Math.max(0, upto - WINDOW_H);
  const enough = base.length >= MIN_BASELINE_DAYS;
  const med = (f: (h: HourCounts) => number) => (enough ? median(base.map((b) => f(b.h))) : null);
  const day = {
    cancelled: sum(today.c), scheduled: sum(today.n), delayed: sum(today.d, 0, upto), flights: sum(today.n, 0, upto),
    base_cancelled: med((h) => sum(h.c)), base_delayed: med((h) => sum(h.d, 0, upto)),
  };
  const window = {
    from_hour: w0, to_hour: hour, cancelled: sum(today.c, w0, upto), delayed: sum(today.d, w0, upto), flights: sum(today.n, w0, upto),
    base_cancelled: med((h) => sum(h.c, w0, upto)), base_delayed: med((h) => sum(h.d, w0, upto)),
  };
  const t: string[] = [];
  if (major) {
    if (day.cancelled >= FLOOR.cancelled) t.push("day:cancelled_count");
    else if (day.scheduled >= FLOOR.min_so_far && day.cancelled >= FLOOR.cancelled_share * day.scheduled) t.push("day:cancelled_share");
    const overNormal = (n: number, base: number | null) => base != null && n >= FLOOR.delayed_vs_base * base;
    if (day.flights >= FLOOR.min_so_far && day.delayed >= FLOOR.delayed_share * day.flights && overNormal(day.delayed, day.base_delayed)) t.push("day:delayed_share");
    if (window.flights >= FLOOR.window_min_flights) {
      if (window.cancelled >= FLOOR.cancelled_share * window.flights) t.push("window:cancelled_share");
      if (window.delayed >= FLOOR.delayed_share * window.flights && overNormal(window.delayed, window.base_delayed)) t.push("window:delayed_share");
    }
  }
  if (enough) {
    if (day.cancelled >= Math.max(15, 3 * day.base_cancelled! + 10)) t.push("day:cancelled_vs_normal");
    if (day.delayed >= Math.max(40, 2 * day.base_delayed! + 25)) t.push("day:delayed_vs_normal");
    if (window.cancelled >= Math.max(8, 3 * window.base_cancelled! + 5)) t.push("window:cancelled_vs_normal");
    if (window.delayed >= Math.max(20, 2 * window.base_delayed! + 15)) t.push("window:delayed_vs_normal");
  }
  return { iata, date, local_hour: hour, weekday, major, day, window, baseline_days: base.map((b) => b.date), triggers: t };
}

/** 7 → "7"; 83 → "80+"; 154 → "150+". */
export const approx = (n: number) => (n < 20 ? `${n}` : `${Math.floor(n / 10) * 10}+`);
const pct = (a: number, b: number) => `${Math.round((100 * a) / Math.max(1, b))}%`;
const hh = (h: number) => `${((h + 11) % 12) + 1} ${h < 12 ? "am" : "pm"}`;

/** The Ground item for an anomaly, or null on a normal day. The day is the airport's own. */
export function trafficSignal(a: AirportRef, x: Anomaly): AviationSignal | null {
  if (!x.triggers.length) return null;
  const d = x.day, w = x.window;
  const parts = [
    ...(d.cancelled >= 10 || x.triggers.some((t) => t.includes("cancelled")) ? [`${approx(d.cancelled)} cancellation${d.cancelled === 1 ? "" : "s"}`] : []),
    `${approx(d.delayed)} delays`,
  ];
  const normal = d.base_cancelled != null && d.base_delayed != null
    ? ` A normal ${x.weekday} by this time (median of ${x.baseline_days.length} weeks): ${d.base_cancelled} cancellation${d.base_cancelled === 1 ? "" : "s"} and ${d.base_delayed} delays.`
    : "";
  const win = x.triggers.some((t) => t.startsWith("window:"))
    ? ` ${hh(w.from_hour)}–${hh((w.to_hour + 1) % 24)}: ${w.delayed} of ${w.flights} flights delayed${w.cancelled ? `, ${w.cancelled} cancelled` : ""}.`
    : "";
  return {
    key: `adb:${a.iata}:traffic:${x.date}`, iata: a.iata, kind: "traffic_spike", airport: label(a),
    event: `${parts.join(" and ")} so far today`,
    effect: `${a.iata} has ${parts.join(" and ")} so far today (${pct(d.delayed, d.flights)} of flights delayed; flight data, arrivals and departures).${win}${normal}`,
    severe: true, source_name: "AeroDataBox flight data", source_url: "https://aerodatabox.com/",
    start_date: x.date, end_date: x.date,
  };
}

// ---------------------------------------------------------------- holidays

const FIXED_EXCLUDED = ["12-24", "12-25", "12-26", "12-31", "01-01"];

/** Same weekday, 1–8 weeks back, minus holidays. */
export function baselineDates(date: string, holidays: Set<string>, weeks = BASELINE_WEEKS): { use: string[]; excluded: string[] } {
  const use: string[] = [], excluded: string[] = [];
  for (let k = 1; k <= weeks; k++) {
    const d = minusDays(date, 7 * k);
    (holidays.has(d) || FIXED_EXCLUDED.includes(d.slice(5)) ? excluded : use).push(d);
  }
  return { use, excluded };
}

const sourceOf = (key: string) => (key === "faa:events" ? "faa_events" : key === "faa:flow" ? "faa_flow" : key.startsWith("adb:") ? "aerodatabox" : null);

// --------------------------------------------------------------------- feeds

/** A cached feed row, without loading (no cost). */
async function peek<T>(db: Db, key: string): Promise<T | null> {
  const { data: row } = await db.from("aviation_feeds").select("data, ok").eq("key", key).maybeSingle();
  return row?.ok ? row.data as T : null;
}

async function cached<T>(db: Db, key: string, maxAgeMin: number, load: () => Promise<T>): Promise<T | null> {
  const { data: row } = await db.from("aviation_feeds").select("data, ok, fetched_at").eq("key", key).maybeSingle();
  if (row?.ok && nowMs() - Date.parse(row.fetched_at) < maxAgeMin * MIN) return row.data as T;
  const src = sourceOf(key);
  try {
    const data = await load();
    await db.from("aviation_feeds").upsert({ key, ok: true, data, fetched_at: nowIso(), last_error: null });
    if (src) await noteSource(db, src, true);
    return data;
  } catch (e) {
    const err = String((e as Error)?.message ?? e).slice(0, 500);
    console.error("[aviation]", key, err);
    await db.from("aviation_feeds").upsert(row?.ok ? { key, ok: true, data: row.data, fetched_at: row.fetched_at, last_error: err } : { key, ok: false, data: null, fetched_at: nowIso(), last_error: err });
    if (src) await noteSource(db, src, false, `${key}: ${err}`);
    // The last good copy, up to 6 hours old for FAA (short-lived events), a day otherwise.
    const keep = key.startsWith("faa:") ? 6 * 60 : 24 * 60;
    return row?.ok && nowMs() - Date.parse(row.fetched_at) < keep * MIN ? row.data as T : null;
  }
}

async function getText(url: string): Promise<string> {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return await r.text();
}

export const faaEvents = (db: Db) =>
  cached<Json[]>(db, "faa:events", 10, async () => {
    const j = JSON.parse(await getText("https://nasstatus.faa.gov/api/airport-events"));
    if (!Array.isArray(j)) throw new Error("airport-events: not a list");
    return j;
  });

export const faaFlowPrograms = (db: Db) =>
  cached<FlowProgram[]>(db, "faa:flow", 10, async () => {
    const x = await getText("https://nasstatus.faa.gov/api/airport-status-information");
    if (!/<AIRPORT_STATUS_INFORMATION/.test(x)) throw new Error("airport-status-information: unexpected body");
    return parseFlowPrograms(x);
  });

const airportTz = (db: Db, iata: string) =>
  cached<string>(db, `adb:tz:${iata}`, 30 * 24 * 60, async () => {
    const r = await adbPaced(`/airports/iata/${iata}`) as { timeZone?: string } | null;
    if (!r?.timeZone) throw new Error("no time zone");
    return r.timeZone;
  });

/** Public holidays (date.nager.at), cached 30 days. Empty on failure (no exclusion). */
async function holidays(db: Db, cc: string, years: number[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const y of [...new Set(years)]) {
    const list = await cached<string[]>(db, `holidays:${cc}:${y}`, 30 * 24 * 60, async () => {
      const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/${cc}`, { headers: UA, signal: AbortSignal.timeout(10_000) });
      if (r.status === 204 || r.status === 404) return [];
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      // deno-lint-ignore no-explicit-any
      return ((await r.json()) as any[]).filter((h) => h.global !== false).map((h) => String(h.date));
    }).catch(() => null);
    for (const d of list ?? []) out.add(d);
  }
  return out;
}

/** Local date, hour and weekday at the airport. */
export function localNow(tz: string, at = now()): { date: string; hour: number; weekday: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "long" })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), weekday: p.weekday };
}
const minusDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);

// AeroDataBox allows about one request a second on this plan: calls from
// this instance go one at a time, 1.1 s apart, and a 429 is retried twice.
let pace: Promise<unknown> = Promise.resolve();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function adbPaced(path: string): Promise<unknown> {
  const run = pace.then(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await adbGet(path);
      } catch (e) {
        if (!(e instanceof AdbError && e.status === 429) || attempt >= 2) throw e;
        await sleep(2000 * (attempt + 1));
      }
    }
  });
  pace = run.catch(() => {}).then(() => sleep(1100));
  return run;
}

async function board(iata: string, date: string): Promise<HourCounts> {
  const q = "?direction=Both&withLeg=true&withCancelled=true&withCodeshared=false&withCargo=false&withPrivate=false&withLocation=false";
  const h = empty();
  for (const [a, b] of [["00:00", "11:59"], ["12:00", "23:59"]]) tally(await adbPaced(`/flights/airports/iata/${iata}/${date}T${a}/${date}T${b}${q}`), h);
  return h;
}

/** Hour counts by airport and day (v2: gate-time delays). A past day's doesn't change: kept 90 days. Today's: 1 hour. */
export const BOARD_KEY = "adb:hours2";
const BOARD_TODAY_MIN = 60, BOARD_PAST_MIN = 90 * 24 * 60;

/**
 * Today's traffic at one airport against its baseline. Baseline days already
 * cached are used as they are; at most `maxFetch` missing ones are loaded per
 * call (2 boards = 4 requests), the canary fills in the rest for the hubs.
 */
export async function airportTraffic(db: Db, iata: string, opts: { maxFetch?: number } = {}): Promise<{ anomaly: Anomaly; missing: string[] } | null> {
  iata = canonicalIata(iata);
  const a = airportByCode(iata);
  const tz = await airportTz(db, iata);
  if (!tz || !a) return null;
  const at = localNow(tz);
  const todayH = await cached<HourCounts>(db, `${BOARD_KEY}:${iata}:${at.date}`, BOARD_TODAY_MIN, () => board(iata, at.date));
  if (!todayH) return null;
  const hol = await holidays(db, a.country_code, [Number(at.date.slice(0, 4)), Number(minusDays(at.date, 7 * BASELINE_WEEKS).slice(0, 4))]);
  const { use } = baselineDates(at.date, hol);
  const base: { date: string; h: HourCounts }[] = [], missing: string[] = [];
  let budget = opts.maxFetch ?? 2;
  for (const d of use) {
    const key = `${BOARD_KEY}:${iata}:${d}`;
    const hit = await peek<HourCounts>(db, key);
    if (hit) base.push({ date: d, h: hit });
    else if (budget-- > 0) {
      const h = await cached<HourCounts>(db, key, BOARD_PAST_MIN, () => board(iata, d));
      if (h) base.push({ date: d, h });
      else missing.push(d);
    } else missing.push(d);
  }
  return { anomaly: evaluate(iata, todayH, base, at.hour, at.weekday, at.date, a.major), missing };
}

// ---------------------------------------------------------------- one trip

export type TripAirports = {
  /** Airports with the days the traveler flies through them (UTC dates). */
  airports: { ref: AirportRef; days: string[] }[];
  /** Routes flown, from → to. */
  routes: { from: AirportRef; to: AirportRef; day: string }[];
};

/** Within 72 hours of a flight day, or that day itself (a day's grace: local dates vs UTC). */
export const LOOKAHEAD_H = 72;
export function inWindow(days: string[], at = now()): boolean {
  const yesterday = new Date(at.getTime() - 86_400_000).toISOString().slice(0, 10);
  return days.some((d) => d >= yesterday && Date.parse(d + "T00:00:00Z") - at.getTime() <= LOOKAHEAD_H * 3_600_000);
}

export type AviationResult = {
  signals: (AviationSignal & { days: string[] })[];
  checked: string[];
  complete: boolean;
  /** Per airport: the traffic numbers and the baseline (for the canary and reports). */
  traffic: Record<string, Anomaly>;
  /** Sources that failed this time, e.g. ["faa_events", "aerodatabox:BAQ"]. */
  failed: string[];
};

/**
 * Signals for every airport and route of the trip flown within the next 72
 * hours. Each source on its own: one that fails is left out of `checked`
 * and listed in `failed`; the others still give their items.
 */
export async function aviationFor(db: Db, trip: TripAirports, opts: { maxFetch?: number } = {}): Promise<AviationResult> {
  const at = now(), today = at.toISOString().slice(0, 10);
  const due = trip.airports.filter((a) => inWindow(a.days, at));
  const routes = trip.routes.filter((r) => inWindow([r.day], at));
  const out: AviationResult = { signals: [], checked: [], complete: true, traffic: {}, failed: [] };
  if (!due.length && !routes.length) return out;
  const usDue = due.some((a) => a.ref.country_code === "US") || routes.some((r) => r.from.country_code === "US" || r.to.country_code === "US");
  const [events, flows] = await Promise.all([
    usDue ? faaEvents(db).catch(() => null) : Promise.resolve([]),
    routes.length ? faaFlowPrograms(db).catch(() => null) : Promise.resolve([]),
  ]);
  const traffic = await Promise.all(due.map((a) =>
    airportTraffic(db, a.ref.iata, opts).catch((e) => (console.error("[aviation] traffic", a.ref.iata, String(e).slice(0, 160)), null))
  ));
  const seen = new Set<string>();
  const push = (s: AviationSignal, days: string[]) => !seen.has(s.key) && (seen.add(s.key), out.signals.push({ ...s, days }));
  if (usDue && !events) out.failed.push("faa_events");
  if (routes.length && !flows) out.failed.push("faa_flow");
  due.forEach((a, i) => {
    const us = a.ref.country_code === "US";
    if (us && events) faaSignals(events, a.ref, today).forEach((s) => push(s, a.days));
    const t = traffic[i];
    if (t) {
      out.traffic[a.ref.iata] = t.anomaly;
      const s = trafficSignal(a.ref, t.anomaly);
      if (s) push(s, a.days);
    } else out.failed.push(`aerodatabox:${a.ref.iata}`);
    if ((!us || events) && t) out.checked.push(a.ref.iata);
  });
  if (flows) for (const r of routes) routeSignals(flows, r.from, r.to, today).forEach((s) => push(s, [r.day]));
  out.complete = out.failed.length === 0;
  return out;
}

/** A lead for the news check: what the flight data already shows, so it looks for the cause. */
export const leadFor = (s: AviationSignal) => `${s.airport}: ${s.effect}`;

/** A signal in the live layer's shape (Ground items, texts). */
export function signalItem(s: AviationSignal, today = now().toISOString().slice(0, 10)): import("./groundLive.ts").LiveItem {
  const event = s.kind === "route_program" ? s.event : `${s.iata}: ${s.event.replace(/^./, (c) => c.toLowerCase())}`;
  return {
    key: s.key, category: "airport_disruption", event, effect: s.effect.replace(/\.$/, ""), scope: "airport", area: null,
    start_date: s.start_date, end_date: s.end_date < s.start_date ? s.start_date : s.end_date, where: null, reported_date: today,
    official: s.source_name === "FAA", major: s.severe, source_name: s.source_name,
    sources: [{ url: s.source_url, title: null }],
    // The effect already names the airport; flight-data lines already say "flight data".
    line: s.source_name === "FAA" ? `${s.effect.replace(/\.$/, "")} (FAA).` : s.effect,
  };
}
