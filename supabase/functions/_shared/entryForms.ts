// Entry/exit forms: one source for the Entry card (Going in / Leaving), the
// brief and the timed reminder texts.
//
// One source: curated rules (public.entry_forms), only once the owner approves
// them, each with its official link. Travel Buddy's registration field is not
// used: it isn't checked against the passport and goes stale (it listed a
// retired US "Health Declaration", the 2021 CDC attestation order, for UK
// passports). No approved rule → nothing is said.
import { statusPhrase } from "./formStatus.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type FormRule = {
  country_code: string;
  name: string;
  short_label: string;
  direction: "entry" | "exit" | "both";
  anchor: "departure" | "arrival";
  opens_hours_before: number | null;
  closes_hours_before: number;
  requirement: "required" | "recommended";
  /** Short qualifier after the requirement ("airlines may ask"). */
  requirement_note?: string | null;
  official_url: string;
  fee: string | null;
  scam_warning: boolean;
  exempt_nationalities: string[];
  air_only: boolean;
  notes: string | null;
  last_verified: string | null;
  source: "curated";
};

/** An http(s) link: every stated form carries its official page. */
export function isOfficialUrl(u: string | null | undefined): boolean {
  try {
    const url = new URL(String(u ?? ""));
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** A flight into or out of the form's country (UTC and local times). */
export type FormFlight = {
  flight_number: string;
  dep_utc: string | null;
  dep_local: string | null;
  arr_utc: string | null;
  arr_local: string | null;
};

export type FormWindow = { opens_utc: string | null; opens_local?: string | null; closes_utc: string; closes_local: string | null };

export const RULE_COLS =
  "country_code, name, short_label, direction, anchor, opens_hours_before, closes_hours_before, requirement, requirement_note, official_url, fee, scam_warning, exempt_nationalities, air_only, notes, last_verified";

/** Rules that apply to this passport going into (entry) or leaving (exit) a country. */
export async function formsFor(db: Db, a: { country: string; passport: string | null; direction: "entry" | "exit" }): Promise<FormRule[]> {
  const cc = a.country.toUpperCase();
  const pp = (a.passport ?? "").toUpperCase();
  if (pp && pp === cc) return [];
  const { data: curated } = await db.from("entry_forms").select(RULE_COLS)
    .eq("country_code", cc).eq("status", "approved").in("direction", [a.direction, "both"]);
  const out: FormRule[] = ((curated ?? []) as Omit<FormRule, "source">[])
    .filter((r) => !pp || !(r.exempt_nationalities ?? []).includes(pp))
    .map((r) => ({ ...r, source: "curated" as const }))
    .filter((r) => isOfficialUrl(r.official_url));
  return out;
}

const H = 3600_000;

/** The window for one flight: anchored on its departure or its arrival. */
export function formWindow(r: FormRule, f: FormFlight): FormWindow | null {
  const anchorUtc = r.anchor === "departure" ? f.dep_utc : f.arr_utc;
  const anchorLocal = r.anchor === "departure" ? f.dep_local : f.arr_local;
  const t = Date.parse(anchorUtc ?? "");
  if (!Number.isFinite(t)) return null;
  const closes = t - r.closes_hours_before * H;
  return {
    opens_utc: r.opens_hours_before == null ? null : new Date(t - r.opens_hours_before * H).toISOString(),
    opens_local: r.opens_hours_before == null || !anchorLocal ? null : shiftLocal(anchorLocal, -r.opens_hours_before * 60),
    closes_utc: new Date(closes).toISOString(),
    // Local clock at the anchor airport, shifted by the closing offset.
    closes_local: anchorLocal ? shiftLocal(anchorLocal, -r.closes_hours_before * 60) : null,
  };
}

/** "2026-12-14 14:36-05:00" shifted by minutes, same offset. */
export function shiftLocal(local: string, minutes: number): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::\d{2})?([+-]\d{2}:?\d{2})$/.exec(local.trim());
  if (!m) return null;
  const off = m[4].includes(":") ? m[4] : `${m[4].slice(0, 3)}:${m[4].slice(3)}`;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:00${off}`) + minutes * 60_000;
  const sign = off.startsWith("-") ? -1 : 1;
  const [oh, om] = off.slice(1).split(":").map(Number);
  const d = new Date(t + sign * (oh * 60 + om) * 60_000);
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}${off}`;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Sun 1:36 PM" from a local time string. */
export function dayClock(local: string): string {
  const d = new Date(local.slice(0, 10) + "T12:00:00Z");
  const h = Number(local.slice(11, 13)), m = local.slice(14, 16);
  return `${DAYS[d.getUTCDay()]} ${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

/** "Colombia exit form (Check-Mig) for AA1134 is open now and closes Sun 1:36 PM. Free on the official site: <url>" */
export function reminderText(r: FormRule, f: FormFlight, w: FormWindow, now = new Date()): string | null {
  if (Date.parse(w.closes_utc) <= now.getTime() || !w.closes_local) return null;
  const label = r.short_label === r.name ? r.name : `${r.short_label} (${r.name})`;
  // Sent when the window opens: before that, nothing to say yet.
  if (w.opens_utc && Date.parse(w.opens_utc) > now.getTime()) return null;
  const when = `is open now and closes ${dayClock(w.closes_local)}`;
  const where = r.fee && /^free$/i.test(r.fee) ? "Free on the official site" : "Official site";
  // Same status word as the Entry card and the brief (formStatus.ts).
  const status = r.requirement === "required" ? "" : ` It's ${statusPhrase(r.requirement)}.`;
  return `${label} for ${f.flight_number} ${when}.${status} ${where}: ${r.official_url}`;
}
