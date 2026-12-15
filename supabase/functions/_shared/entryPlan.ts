// The Entry card's three sections, from one source:
//   Going in    visa (Travel Buddy), passport validity, blank pages (State
//               Department), arrival forms with their window + official link.
//   Leaving     exit forms, tied to the flight out of the country.
//   Coming home re-entry for the traveler's passport, customs "usually runs"
//               (CBP data) and their trusted traveler programs.
// The badge, the brief and the reminder texts read the same forms (entryForms.ts).
// Nothing here is model-written; no data → the line is left out.

import { customsLine, type Programs } from "./customs.ts";
import { type FormFlight, type FormRule, type FormWindow, formsFor, formWindow, reminderText } from "./entryForms.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** A trip leg with countries resolved (comingHome.locateLegs). */
export type PlanLeg = {
  flight_number: string;
  dep_date: string;
  dep_iata: string;
  arr_iata: string;
  arr_city: string | null;
  dep_country?: string | null;
  arr_country?: string | null;
  sched_dep_utc: string | null;
  sched_dep_local?: string | null;
  sched_arr_utc: string | null;
  sched_arr_local: string | null;
  arr_terminal: string | null;
};

export type FormItem = {
  rule: FormRule;
  direction: "entry" | "exit";
  /** The flight the window is worked out from (null: no flight on the trip yet). */
  flight: string | null;
  dep_date: string | null;
  /** Departure of that flight (UTC): reminders must go before it. */
  dep_utc: string | null;
  window: FormWindow | null;
};

export type ComingHomeEntry = {
  home_country: string;
  /** One plain line for this passport going home, or null when we have no source for it. */
  reentry: string | null;
  reentry_source: string | null;
  customs: string | null;
  flight: string | null;
  /** Anything on the ground at the arrival city (from checks already run). */
  ground?: { city: string; lines: string[]; sources: string[] } | null;
};

const toFlight = (l: PlanLeg): FormFlight => ({
  flight_number: l.flight_number,
  dep_utc: l.sched_dep_utc,
  dep_local: l.sched_dep_local ?? null,
  arr_utc: l.sched_arr_utc,
  arr_local: l.sched_arr_local,
});

/** Flights that cross into (entry) or out of (exit) the country. */
export function crossings(legs: PlanLeg[], cc: string, direction: "entry" | "exit"): PlanLeg[] {
  return legs.filter((l) =>
    direction === "entry"
      ? l.arr_country === cc && !!l.dep_country && l.dep_country !== cc
      : l.dep_country === cc && !!l.arr_country && l.arr_country !== cc
  );
}

/** Each rule against each crossing flight; one undated item per rule when the trip has none. */
export function formItems(rules: FormRule[], legs: PlanLeg[], cc: string, direction: "entry" | "exit"): FormItem[] {
  const flights = crossings(legs, cc, direction);
  const out: FormItem[] = [];
  for (const rule of rules) {
    if (!flights.length) {
      out.push({ rule, direction, flight: null, dep_date: null, dep_utc: null, window: null });
      continue;
    }
    for (const l of flights) {
      out.push({ rule, direction, flight: l.flight_number, dep_date: l.dep_date, dep_utc: l.sched_dep_utc, window: formWindow(rule, toFlight(l)) });
    }
  }
  return out;
}

/** Reminder for an item that is open now (null if not open yet, closed, or undated). */
export function itemReminder(it: FormItem, legs: PlanLeg[], now = new Date()): string | null {
  if (!it.window || !it.flight) return null;
  const l = legs.find((x) => x.flight_number === it.flight && x.dep_date === it.dep_date);
  if (!l) return null;
  // Never after the flight has left, even if the rule's window runs past departure.
  if (l.sched_dep_utc && Date.parse(l.sched_dep_utc) <= now.getTime()) return null;
  return reminderText(it.rule, toFlight(l), it.window, now);
}

/** Going in + Leaving forms for a passport and a country, with windows from the trip's flights. */
export async function formsPlan(db: Db, a: { country: string; passport: string | null; legs: PlanLeg[] }) {
  const [inRules, outRules] = await Promise.all([
    formsFor(db, { country: a.country, passport: a.passport, direction: "entry" }).catch(() => []),
    formsFor(db, { country: a.country, passport: a.passport, direction: "exit" }).catch(() => []),
  ]);
  return {
    goingIn: formItems(inRules, a.legs, a.country, "entry"),
    leaving: formItems(outRules, a.legs, a.country, "exit"),
  };
}

const US_REENTRY = "Fly home on your valid US passport book (a passport card isn't accepted for flights).";
const US_REENTRY_SOURCE = "https://www.cbp.gov/travel/us-citizens/western-hemisphere-travel-initiative";

/**
 * Coming home: re-entry for this passport into the home country, plus the
 * customs line when the trip has a flight home to the US.
 */
export async function comingHomeEntry(db: Db, a: {
  passport: string | null;
  homeCountry: string | null;
  legs: PlanLeg[];
  programs: Programs;
}): Promise<ComingHomeEntry | null> {
  const home = a.homeCountry?.toUpperCase();
  const pp = a.passport?.toUpperCase() ?? null;
  if (!home || !pp) return null;

  let reentry: string | null = null, source: string | null = null;
  if (pp === home && home === "US") {
    reentry = US_REENTRY;
    source = US_REENTRY_SOURCE;
  } else if (pp !== home) {
    // Not a citizen of home: Travel Buddy's visitor rule for this passport.
    // Residents (green card etc.) use their own documents, so say who it's for.
    const { data } = await db.from("visa_requirements").select("status_label")
      .eq("origin_country_code", pp).eq("destination_country_code", home).maybeSingle();
    if (data?.status_label) {
      reentry = `Visitors on your passport: ${data.status_label}. If you live there, bring your residence document.`;
      source = "Travel Buddy visa data";
    }
  }

  const ret = a.legs.find((l) => l.arr_country === home && !!l.dep_country && l.dep_country !== home) ?? null;
  const customs = ret?.sched_arr_local && home === "US"
    ? await customsLine(db, {
      arr_iata: ret.arr_iata, arr_city: ret.arr_city, arr_terminal: ret.arr_terminal, arr_local: ret.sched_arr_local,
      usCitizen: pp === "US", programs: a.programs,
    }).catch(() => null)
    : null;
  return { home_country: home, reentry, reentry_source: source, customs, flight: ret?.flight_number ?? null };
}

// ------------------------------------------------------------ reminders

const REGION = new Intl.DisplayNames(["en"], { type: "region" });
let NAMES: Map<string, string> | null = null;
const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");
/** "United States" / "US" → "US"; null when it isn't a country we recognise. */
export function passportCode(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  if (!NAMES) {
    NAMES = new Map([["usa", "US"], ["unitedstatesofamerica", "US"], ["uk", "GB"], ["greatbritain", "GB"]]);
    const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    for (const a of A) for (const b of A) {
      try {
        const n = REGION.of(a + b);
        if (n && n !== a + b) NAMES.set(norm(n), a + b);
      } catch { /* not a region */ }
    }
  }
  return NAMES.get(norm(t)) ?? null;
}

/** Countries the trip's flights enter or leave (other than the passport's own). */
export function crossedCountries(legs: PlanLeg[], passport: string | null): string[] {
  const s = new Set<string>();
  for (const l of legs) for (const c of [l.dep_country, l.arr_country]) if (c && c !== passport) s.add(c);
  return [...s];
}

export type FormReminder = { key: string; body: string; deadline_utc: string; url: string };

/** Reminders that are due now: the window is open, the deadline and the flight are still ahead. */
export async function dueFormReminders(db: Db, a: { passport: string | null; legs: PlanLeg[]; now?: Date }): Promise<FormReminder[]> {
  const now = a.now ?? new Date();
  const out: FormReminder[] = [];
  for (const cc of crossedCountries(a.legs, a.passport)) {
    const plan = await formsPlan(db, { country: cc, passport: a.passport, legs: a.legs });
    for (const it of [...plan.goingIn, ...plan.leaving]) {
      const body = itemReminder(it, a.legs, now);
      if (!body || !it.window) continue;
      const deadline = it.dep_utc && Date.parse(it.dep_utc) < Date.parse(it.window.closes_utc) ? it.dep_utc : it.window.closes_utc;
      out.push({
        key: `form:${cc}:${it.direction}:${it.rule.name}:${it.flight}:${it.dep_date}`,
        body, deadline_utc: deadline, url: it.rule.official_url,
      });
    }
  }
  return out;
}

/**
 * Quiet hours and the daily cap hold a text until 9 am home time — unless that
 * would miss the form's deadline. Hours until the next send slot vs. hours left.
 */
export function formDeliveryOverride(a: { localHour: number; localMinute: number; now: Date; deadlineUtc: string; decision: "deliver" | "wait_hours" | "wait_cap" }):
  "deliver" | "skip" | "wait" {
  const left = (Date.parse(a.deadlineUtc) - a.now.getTime()) / 3_600_000;
  if (!(left > 0)) return "skip";
  if (a.decision === "deliver") return "deliver";
  const SEND_FROM = 9;
  const toNine = (a.localHour < SEND_FROM ? SEND_FROM - a.localHour : 24 - a.localHour + SEND_FROM) - a.localMinute / 60;
  // Keep a margin so the traveler has time to fill it in.
  return toNine + 1 >= left ? "deliver" : "wait";
}
