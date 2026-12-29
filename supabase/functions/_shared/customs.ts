// Customs at US arrival airports: typical CBP passport-control wait around the
// arrival hour, and what the traveler's Global Entry / NEXUS means there.
// Facts only from cbp_wait_stats (CBP data) and the traveler's own profile.

import { canonicalIata, codeVariants } from "./airportCodes.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type CbpRow = {
  airport: string; terminal: string; flight_date: unknown; hour_of_day: number;
  us_citizen_avg_wait: number | null; non_us_citizen_avg_wait: number | null;
  us_citizen_count: number | null; non_us_citizen_count: number | null;
};
export type StatRow = { airport: string; terminal: string; hour: number; traveler: "us" | "non_us"; p25: number; p50: number; p75: number; samples: number; data_from: string; data_to: string };

export const WINDOW_DAYS = 120;
export const MIN_SAMPLES = 10;
const num = (v: unknown) => (typeof v === "bigint" ? Number(v) : v == null ? NaN : Number(v));
const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

function pct(sorted: number[], p: number): number {
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

/** Hourly CBP rows → typical ranges per airport/terminal (and '*'), hour, traveler type. */
export function summarize(rows: CbpRow[], now = new Date()): StatRow[] {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const groups = new Map<string, { v: number[]; from: string; to: string }>();
  const add = (k: string, w: number, d: string) => {
    const g = groups.get(k) ?? { v: [], from: d, to: d };
    g.v.push(w);
    if (d < g.from) g.from = d;
    if (d > g.to) g.to = d;
    groups.set(k, g);
  };
  for (const r of rows) {
    const d = day(r.flight_date);
    if (d < since) continue;
    const h = num(r.hour_of_day);
    if (!(h >= 0 && h <= 23)) continue;
    for (const t of ["us", "non_us"] as const) {
      const w = num(t === "us" ? r.us_citizen_avg_wait : r.non_us_citizen_avg_wait);
      const n = num(t === "us" ? r.us_citizen_count : r.non_us_citizen_count);
      if (!Number.isFinite(w) || !(n > 0)) continue;
      const ap = canonicalIata(String(r.airport));
      add(`${ap}|${r.terminal}|${h}|${t}`, w, d);
      add(`${ap}|*|${h}|${t}`, w, d);
    }
  }
  const out: StatRow[] = [];
  for (const [k, g] of groups) {
    if (g.v.length < MIN_SAMPLES) continue;
    const [airport, terminal, h, traveler] = k.split("|");
    const s = g.v.sort((a, b) => a - b);
    out.push({ airport, terminal, hour: Number(h), traveler: traveler as "us" | "non_us", p25: pct(s, 0.25), p50: pct(s, 0.5), p75: pct(s, 0.75), samples: s.length, data_from: g.from, data_to: g.to });
  }
  return out;
}

/** AeroDataBox terminal ("N", "4", "D") → CBP terminal name, if one clearly matches. */
export function matchTerminal(adb: string | null, names: string[]): string | null {
  if (!adb) return null;
  const t = adb.trim().toUpperCase();
  const hits = names.filter((n) => {
    const words = n.toUpperCase().replace(/[()]/g, " ").split(/\s+/);
    return words.includes(t) || words.includes(`T${t}`) || (t.length === 1 && words[0] === t) ||
      (t === "N" && words[0] === "NORTH") || (t === "S" && words[0] === "SOUTH") || (t === "C" && words[0] === "CENTRAL");
  });
  return hits.length === 1 ? hits[0] : null;
}

function hourWord(h: number): string {
  if (h === 0) return "midnight";
  if (h === 12) return "noon";
  return `${h % 12} ${h < 12 ? "am" : "pm"}`;
}

export type Programs = Partial<Record<"global_entry" | "precheck" | "clear" | "nexus" | "mpc", { expires?: string | null }>>;

/**
 * Airports with Mobile Passport Control for arrivals, per CBP
 * (cbp.gov/travel/us-citizens/mobile-passport-control, updated 2026-10-26).
 * Open to US citizens, US permanent residents, Canadian B1/B2 visitors and
 * returning ESTA travelers. Recheck the list when CBP updates the page.
 */
export const MPC_AIRPORTS = new Set([
  "ANC", "ATL", "BWI", "BOS", "CLT", "ORD", "CLE", "DFW", "DEN", "DTW", "IAD", "FAI", "FLL", "HNL", "IAH", "HOU",
  "JFK", "MCI", "LAS", "LAX", "MIA", "MSP", "EWR", "OAK", "MCO", "PHL", "PHX", "PIT", "PDX", "SMF", "SLC", "SAN",
  "SFO", "SJC", "SEA", "TPA", "STT", "STX", "SJU",
]);
/** Held, and not expired before the month of `date` (expiry is month-only). */
const validOn = (p: { expires?: string | null } | undefined, date: string) => !!p && (!p.expires || p.expires >= date.slice(0, 7));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmtYm = (ym: string) => `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/**
 * The customs line for one international arrival into the US, or null when
 * CBP has no data for that airport/hour. arrLocal = "2026-12-13 17:34-05:00".
 */
/**
 * CBP's usual wait (25th–75th percentile, minutes) for one arrival: the
 * airport/terminal and local hour, US citizens or visitors. Null without data.
 */
export async function cbpWait(
  db: Db,
  a: { arr_iata: string; arr_terminal: string | null; arr_local: string | null; usCitizen: boolean },
): Promise<{ p25: number; p75: number; term: string | null; hour: number } | null> {
  const h = Number(a.arr_local?.slice(11, 13));
  if (!Number.isFinite(h)) return null;
  const traveler = a.usCitizen ? "us" : "non_us";
  const { data } = await db.from("cbp_wait_stats").select("terminal, p25, p75, samples").in("airport", codeVariants(a.arr_iata)).eq("hour", h).eq("traveler", traveler);
  const rows = (data ?? []) as { terminal: string; p25: number; p75: number }[];
  if (!rows.length) return null;
  const term = matchTerminal(a.arr_terminal, rows.map((r) => r.terminal).filter((t) => t !== "*"));
  const r = rows.find((x) => x.terminal === term) ?? rows.find((x) => x.terminal === "*");
  return r ? { p25: r.p25, p75: r.p75, term, hour: h } : null;
}

export async function customsLine(
  db: Db,
  a: { arr_iata: string; arr_city: string | null; arr_terminal: string | null; arr_local: string | null; usCitizen: boolean; programs: Programs },
): Promise<string | null> {
  const r = await cbpWait(db, a);
  if (!r) return null;
  const { term, hour: h } = r;
  const where = term ? `${a.arr_city ?? a.arr_iata}'s ${term}` : (a.arr_city ?? a.arr_iata);
  const range = r.p25 === r.p75 ? `about ${r.p25} min` : `${r.p25}–${r.p75} min`;
  const who = a.usCitizen ? "US citizens" : "visitors";
  let line = `Customs at ${where} usually runs ${range} around ${hourWord(h)} for ${who} (CBP data).`;
  // Trusted traveler programs, from their profile.
  const date = a.arr_local!.slice(0, 10);
  const ge = a.programs.global_entry, nx = a.programs.nexus;
  if (validOn(ge, date) || validOn(nx, date)) {
    line += ` Your ${validOn(ge, date) ? "Global Entry" : "NEXUS"} lets you use the Global Entry kiosks, which CBP doesn't time separately.`;
  } else if (a.programs.mpc && a.usCitizen && MPC_AIRPORTS.has(canonicalIata(a.arr_iata))) {
    line += ` ${a.arr_city ?? a.arr_iata} takes Mobile Passport Control, so you can use the MPC lane.`;
  } else if (ge?.expires && ge.expires < date.slice(0, 7)) {
    const past = ge.expires < new Date().toISOString().slice(0, 7);
    line += ` Your Global Entry ${past ? "expired" : "expires"} ${fmtYm(ge.expires)}, before this flight.`;
  }
  return line;
}
