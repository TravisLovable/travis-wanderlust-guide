// Watched-trip change alerts: state collection, diff, and fixed wording.
//
// No AI anywhere in an alert: every text is a fixed template filled from source
// data (a rewrite can keep the facts and flip the meaning; see #63).
// Texts: no "Travis:" prefix (the contact card shows it), lead with the action,
// keep the source, max 320 characters. No weather.

import { canonicalIata } from "./airportCodes.ts";
import { advisoryFor, blankPagesFor, onTheGround } from "./onTheGround.ts";
import {
  atCutoff, cutoffWithDate, EXPIRY_RE, formatExpiry, isUSPassport, needPhrase, parseValidity, passportOk,
  ruleText, validUntil,
} from "./passportRules.ts";
import { entry, events, type Place, type ToolContext } from "./tripTools.ts";
import { groundForStop, homePlace, locateLegs, type StopLeg, stopsFor, surfaced } from "./comingHome.ts";
import { type AirportRef, airportByCode, aviationFor, leadFor, nearestAirport, signalItem, type TripAirports } from "./airportStatus.ts";
import type { LiveResult } from "./groundLive.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

export const MAX_CHARS = 320;

// ------------------------------------------------------------------ state

/** A section that's undefined was unavailable this run: carry the old one over. */
export type AlertState = {
  v: 1;
  entry?: { status: string | null; validity: string | null; link: string | null };
  advisory?: { level: number; url: string } | null;
  ground?: Record<string, GroundAlertItem>;
  events?: Record<string, { title: string; date: string; venue: string | null; people: number }>;
  holidays?: Record<string, { name: string; date: string; which: "arrival" | "departure" }>;
  passport?: PassportState;
  blank?: { pages: number; consecutive: boolean } | null;
  /** Ground live layer, every stop (destination, connections, port of entry, home). */
  live?: Record<string, LiveAlertItem>;
  /** Consecutive runs a previously listed event has been missing (removal needs 2). */
  missing?: Record<string, number>;
};
type GroundAlertItem = {
  headline: string;
  short: string;
  what_to_do: string | null;
  source_name: string;
  urgent: boolean;
  /** A dated alert (US embassy) that drops off after a week: its leaving isn't news. */
  ages_out?: boolean;
  /** US embassy alerts: the text's key fact, and the alert's link. */
  fact?: string;
  fact_short?: string;
  url?: string;
};
type LiveAlertItem = {
  line: string; city: string; role: string; major: boolean; source_name: string; start_date: string; end_date: string;
  /** The next flight through the airport it's about (UTC). */
  flight_utc?: string | null;
  /** That flight's scheduled departure (UTC): within 4 hours, the text goes out at any hour. */
  flight_dep_utc?: string | null;
  /** Live category (crime, protest, strike...): decides whether it's an urgent safety item. */
  category?: string;
  /** FAA / flight-data signal (airportStatus.ts) rather than a news item. */
  aviation?: boolean;
};
type PassportState =
  | { kind: "unknown" }
  | { kind: "ok" | "short" | "cutoff"; expires: string; validity: string; until: string };

export type Trip = {
  id: string;
  destination_name: string;
  formatted_address: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
  start_date: string;
  end_date: string;
  /** Only the flight home is known (texted return flight). */
  open_start?: boolean;
  /** Only the outbound flight is known. */
  open_end?: boolean;
};
export type Traveler = {
  passport_country: string | null;
  passport_expires: string | null;
  home_city: string | null;
};

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const longDay = (d: string) => `${md(d)}, ${d.slice(0, 4)}`;
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
const noDot = (s: string) => s.trim().replace(/[.\s]+$/, "");

export function tripLabel(t: Trip): string {
  const s = t.start_date, e = t.end_date;
  if (t.open_start) return `${t.destination_name} trip (return ${md(e)})`;
  if (t.open_end) return `${t.destination_name} trip (from ${md(s)})`;
  const range = s === e ? md(s) : s.slice(0, 7) === e.slice(0, 7) ? `${md(s)}–${Number(e.slice(8, 10))}` : `${md(s)}–${md(e)}`;
  return `${t.destination_name} trip (${range})`;
}

function countryName(cc: string | null): string {
  if (!cc) return "the country";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(cc) ?? cc;
  } catch {
    return cc;
  }
}

/** Re-check every alert source for one trip. Unavailable sections stay undefined. */
export async function collectState(db: Db, trip: Trip, who: Traveler): Promise<AlertState> {
  const cc = trip.country_code;
  const place: Place = {
    name: trip.destination_name,
    formatted_address: trip.formatted_address ?? trip.destination_name,
    country_code: cc,
    lat: trip.latitude,
    lng: trip.longitude,
    is_country: !(trip.formatted_address ?? "").includes(","),
  };
  const ctx: ToolContext = { passport: who.passport_country, homeCity: who.home_city, homeTimeZone: null, placeCache: new Map() };
  const places = (trip.formatted_address ?? "").split(",").slice(0, -1).map((s) => s.trim()).filter(Boolean);
  const safe = <T>(p: Promise<T>) => p.catch((e) => {
    console.error("[trip-alerts] source failed:", String(e).slice(0, 160));
    return undefined;
  });

  const [en, gr, ev, adv, blank] = await Promise.all([
    safe(entry(ctx, place)),
    cc ? safe(onTheGround(db, { country_code: cc, start_date: trip.start_date, end_date: trip.end_date, places })) : undefined,
    safe(events(place, trip.start_date, trip.end_date)),
    cc ? safe(advisoryFor(db, cc)) : undefined,
    cc && isUSPassport(who.passport_country) ? safe(blankPagesFor(db, cc)) : Promise.resolve(null),
  ]);

  const s: AlertState = { v: 1 };

  if (en && (en as Json).ok) {
    const e = en as Json;
    s.entry = { status: e.status ?? null, validity: e.passport_validity ?? null, link: e.evisa_link ?? null };
  }

  if (gr) {
    s.ground = {};
    for (const it of gr.items) {
      // Seasonal rules are on the cards and in the brief, never a text.
      if (!it.dot || it.seasonal) continue;
      s.ground[`${it.headline}:${it.start_date ?? ""}`] = {
        headline: it.headline,
        short: it.short,
        what_to_do: it.what_to_do,
        source_name: it.source_name,
        // Area safety warnings are urgent (sent at any hour); dated embassy alerts follow quiet hours and the daily limit.
        urgent: it.kind === "safety" && !it.ages_out,
        ...(it.ages_out ? { ages_out: true } : {}),
        ...(it.alert_text ? { fact: it.alert_text.fact, fact_short: it.alert_text.fact_short, url: it.source_url } : {}),
      };
    }
  }

  if (adv !== undefined) s.advisory = adv ? { level: Number(adv.level), url: String(adv.url) } : null;

  const evj = ev as Json | undefined;
  if (evj?.ok) {
    const sf = evj.sports_and_festivals;
    if (Array.isArray(sf?.list)) {
      s.events = {};
      for (const e of sf.list as Json[]) {
        if (!e.affects_trip) continue;
        const date = String(e.startDate ?? "").slice(0, 10);
        const parts = String(e.title).split(" - ");
        const title = parts.length > 1 && / vs\.? /i.test(parts[parts.length - 1]) ? parts[parts.length - 1] : String(e.title);
        s.events[String(e.id ?? `${title}:${date}`)] = { title, date, venue: e.venue ?? null, people: Number(e.attendance ?? 0) };
      }
    }
    const hl = evj.public_holidays;
    if (Array.isArray(hl?.list)) {
      s.holidays = {};
      for (const h of hl.list as Json[]) {
        const date = String(h.date);
        const which = date === trip.start_date ? "arrival" : date === trip.end_date ? "departure" : null;
        if (which) s.holidays[date] = { name: String(h.name), date, which };
      }
    }
  }

  // Passport check against the (possibly just-refreshed) entry rule.
  const validity = s.entry?.validity ?? null;
  const rule = parseValidity(validity);
  const exp = who.passport_expires && EXPIRY_RE.test(who.passport_expires) ? who.passport_expires : null;
  if (s.entry) {
    if (!rule || !exp) s.passport = { kind: "unknown" };
    else {
      const until = validUntil(rule, trip.start_date, trip.end_date);
      const kind = atCutoff(exp, rule, trip.start_date, trip.end_date)
        ? "cutoff"
        : passportOk(exp, rule, trip.start_date, trip.end_date) ? "ok" : "short";
      s.passport = { kind, expires: exp, validity: validity!, until };
    }
  }
  if (blank !== undefined) s.blank = blank && blank.pages >= 2 ? { pages: blank.pages, consecutive: blank.consecutive } : null;

  return s;
}

// ------------------------------------------------------------------- diff

export type AlertChange = {
  key: string;
  kind: string;
  urgent: boolean;
  resolution: boolean;
  body: string;
  detail: Json;
};

/** Keep sections that were unavailable this run from the previous baseline. */
export function mergeBaseline(prev: AlertState | null, next: AlertState): AlertState {
  if (!prev) return next;
  const out: AlertState = { ...next };
  for (const k of ["entry", "advisory", "ground", "events", "holidays", "passport", "blank", "live"] as const) {
    // deno-lint-ignore no-explicit-any
    if ((next as any)[k] === undefined) (out as any)[k] = (prev as any)[k];
  }
  return out;
}

const LEVEL = ["", "Exercise normal precautions", "Exercise increased caution", "Reconsider travel", "Do not travel"];
const restrictive = (s: string | null) => /visa required|e-?visa|eta\b|electronic|authori[sz]ation|not (allowed|admitted)/i.test(s ?? "");

/** Fit to 320: the optional clause goes first; facts and the source stay. */
function fit(parts: { lead: string; extra?: string; source?: string }): string {
  const join = (withExtra: boolean) =>
    [parts.lead, withExtra ? parts.extra : undefined, parts.source ? `Source: ${parts.source}.` : undefined]
      .filter(Boolean).join(" ");
  const full = join(true);
  if (full.length <= MAX_CHARS) return full;
  const short = join(false);
  return short.length <= MAX_CHARS ? short : short.slice(0, MAX_CHARS - 1).replace(/\s+\S*$/, "") + "…";
}

/**
 * A US embassy alert as a text: "Heads up for your Mexico City trip (Dec 30–
 * Jan 3): the US Embassy reports a demonstration planned in Mexico City, from
 * … on Dec 30. Embassy alert: https://…". The link is never cut: the location
 * detail goes first when the text would run long.
 */
export function embassyAlertText(T: string, fact: string, factShort: string, url: string): string {
  const make = (f: string) => `Heads up for your ${T}: ${f}. Embassy alert: ${url}`;
  const full = make(fact);
  if (full.length <= MAX_CHARS) return full;
  const short = make(factShort);
  if (short.length <= MAX_CHARS) return short;
  const room = MAX_CHARS - make("").length - 1;
  return make(factShort.slice(0, Math.max(0, room)).replace(/\s+\S*$/, "") + "…");
}

/**
 * Material changes between the baseline and today. Weather is never compared.
 * `prev` null = first check: the caller stores a baseline and sends nothing.
 */
export function diffStates(trip: Trip, prev: AlertState, next: AlertState): { changes: AlertChange[]; baseline: AlertState } {
  const out: AlertChange[] = [];
  const T = tripLabel(trip);
  const country = countryName(trip.country_code);
  const add = (c: Omit<AlertChange, "body"> & { parts: { lead: string; extra?: string; source?: string } }) =>
    out.push({ key: c.key, kind: c.kind, urgent: c.urgent, resolution: c.resolution, detail: c.detail, body: fit(c.parts) });

  // Entry status.
  if (prev.entry && next.entry && prev.entry.status !== next.entry.status && next.entry.status) {
    const was = prev.entry.status ?? "unknown", now = next.entry.status;
    const harder = restrictive(now) && !restrictive(was);
    const easier = restrictive(was) && !restrictive(now);
    const lead = /e-?visa|eta\b|electronic/i.test(now)
      ? `Apply for your ${now} before your ${T}: entry rules for your passport changed.`
      : /visa required/i.test(now)
      ? `Get a visa before your ${T}: entry rules for your passport changed.`
      : easier
      ? `Good news for your ${T}: entry got easier for your passport.`
      : `Check your entry plans for your ${T}: the rules for your passport changed.`;
    add({
      key: `entry:${was}>${now}`, kind: "entry_status", urgent: harder, resolution: easier, detail: { was, now },
      parts: { lead, extra: `It's now "${now}"; before, "${was}".${next.entry.link && harder ? ` Apply: ${next.entry.link}` : ""}`, source: "Travel Buddy visa data" },
    });
  }

  // Passport validity rule (only when the expiry is unknown; otherwise the passport check below speaks).
  if (prev.entry && next.entry && prev.entry.validity !== next.entry.validity && next.entry.validity) {
    const r = parseValidity(next.entry.validity), o = parseValidity(prev.entry.validity);
    if (r && next.passport?.kind === "unknown") {
      add({
        key: `validity:${prev.entry.validity}>${next.entry.validity}`, kind: "passport_rule", urgent: false, resolution: false,
        detail: { was: prev.entry.validity, now: next.entry.validity },
        parts: {
          lead: `Check your passport's expiry date before your ${T}: ${country} now needs ${ruleText(r)}${o ? ` (before: ${ruleText(o)})` : ""}.`,
          source: "Travel Buddy visa data",
        },
      });
    }
  }

  // Passport check.
  const pp = prev.passport, np = next.passport;
  if (np && np.kind !== "unknown" && np.kind !== "ok" && (pp?.kind !== np.kind || (pp && "expires" in pp && pp.expires !== np.expires))) {
    const rule = parseValidity(np.validity)!;
    add(np.kind === "short"
      ? {
        key: `passport:short:${np.expires}:${np.validity}`, kind: "passport_short", urgent: true, resolution: false, detail: np,
        parts: {
          lead: `Renew your passport before your ${T}: it expires ${formatExpiry(np.expires)}, and ${country} needs it valid until ${longDay(np.until)} (${needPhrase(rule)}).`,
          source: "Travel Buddy visa data",
        },
      }
      : {
        key: `passport:cutoff:${np.expires}:${np.validity}`, kind: "passport_cutoff", urgent: true, resolution: false, detail: np,
        parts: {
          lead: `Check the exact expiry date in your passport before your ${T}: it expires ${formatExpiry(np.expires)}, right at ${cutoffWithDate(rule, country, longDay(np.until))}.`,
          source: "Travel Buddy visa data",
        },
      });
  }
  if (pp && (pp.kind === "short" || pp.kind === "cutoff") && np?.kind === "ok") {
    add({
      key: `passport:ok:${np.expires}`, kind: "passport_resolved", urgent: false, resolution: true, detail: np,
      parts: { lead: `Your passport is set for your ${T}: it expires ${formatExpiry(np.expires)}, after ${country}'s cutoff of ${longDay(np.until)}.` },
    });
  }

  // Blank pages (US passports, 2+ pages).
  if (next.blank && !prev.blank) {
    add({
      key: `blank:${next.blank.pages}`, kind: "blank_pages", urgent: true, resolution: false, detail: next.blank,
      parts: {
        lead: `Make sure your passport has ${next.blank.pages} ${next.blank.consecutive ? "consecutive " : ""}blank pages before your ${T}: ${country} requires them on arrival.`,
        source: "US State Department",
      },
    });
  }

  // Advisory level.
  const pa = prev.advisory, na = next.advisory;
  if (pa && na && pa.level !== na.level) {
    const up = na.level > pa.level;
    if (up) {
      add({
        key: `advisory:${pa.level}>${na.level}`, kind: "advisory_up", urgent: na.level >= 3, resolution: false, detail: { was: pa.level, now: na.level },
        parts: {
          lead: `Read the new US State Department advisory before your ${T}: ${country} is now Level ${na.level} (${LEVEL[na.level]}); it was Level ${pa.level}.`,
          extra: na.url,
          source: "US State Department",
        },
      });
    } else if (pa.level >= 3) {
      add({
        key: `advisory:${pa.level}>${na.level}`, kind: "advisory_down", urgent: false, resolution: true, detail: { was: pa.level, now: na.level },
        parts: {
          lead: `Good news for your ${T}: the US State Department lowered ${country} to Level ${na.level} (${LEVEL[na.level]}); it was Level ${pa.level}.`,
          source: "US State Department",
        },
      });
    }
  }

  // Ground items (civic + seasonal rules; area safety warnings are urgent).
  if (prev.ground && next.ground) {
    for (const [k, it] of Object.entries(next.ground)) {
      if (prev.ground[k]) continue;
      const action = it.what_to_do ? noDot(it.what_to_do) : `Heads up for your ${T}`;
      add({
        key: `ground+:${k}`, kind: "ground_new", urgent: it.urgent, resolution: false, detail: it,
        parts: it.fact && it.url
          // The key fact, then the link: the link names the source.
          ? { lead: embassyAlertText(T, it.fact, it.fact_short ?? it.fact, it.url) }
          : {
            lead: it.what_to_do ? `${action}: ${it.short} during your ${T}.` : `${action}: ${it.short}.`,
            source: it.source_name,
          },
      });
    }
    for (const [k, it] of Object.entries(prev.ground)) {
      if (next.ground[k] || !it.urgent || it.ages_out) continue;
      add({
        key: `ground-:${k}`, kind: "ground_resolved", urgent: false, resolution: true, detail: it,
        parts: { lead: `Good news for your ${T}: "${it.headline}" no longer applies.`, source: it.source_name },
      });
    }
  }

  // Big events: new ones, and ones gone for two checks in a row.
  const missing: Record<string, number> = { ...(prev.missing ?? {}) };
  const kept: NonNullable<AlertState["events"]> = {}; // missing once: stays in the baseline
  if (prev.events && next.events) {
    for (const [k, e] of Object.entries(next.events)) {
      delete missing[k];
      if (prev.events[k]) continue;
      const people = e.people >= 1000 ? `${Math.round(e.people / 1000)}k` : String(e.people);
      add({
        key: `event+:${k}`, kind: "event_new", urgent: false, resolution: false, detail: e,
        parts: {
          lead: `Expect busier transport${e.venue ? ` near ${e.venue}` : ""} on ${md(e.date)}: ${e.title} draws about ${people} people during your ${T}.`,
          source: "PredictHQ",
        },
      });
    }
    for (const [k, e] of Object.entries(prev.events)) {
      if (next.events[k]) continue;
      missing[k] = (missing[k] ?? 0) + 1;
      if (missing[k] < 2) kept[k] = e;
      else {
        delete missing[k];
        add({
          key: `event-:${k}`, kind: "event_dropped", urgent: false, resolution: true, detail: e,
          parts: { lead: `${e.title} (${md(e.date)}) is no longer listed for your ${T}, so you can drop it from your plans.`, source: "PredictHQ" },
        });
      }
    }
  }

  // Public holiday landing on arrival or departure day.
  if (prev.holidays && next.holidays) {
    for (const [k, h] of Object.entries(next.holidays)) {
      if (prev.holidays[k]) continue;
      add({
        key: `holiday+:${k}`, kind: "holiday", urgent: false, resolution: false, detail: h,
        parts: {
          lead: `Plan bank or government errands for another day: ${md(h.date)}, your ${h.which} day, is ${h.name}, a public holiday in ${country}, and banks and government offices may be closed.`,
          source: "Nager.Date holiday calendar",
        },
      });
    }
  }

  const baseline: AlertState = { ...next, missing, ...(next.events ? { events: { ...next.events, ...kept } } : {}) };
  return { changes: out, baseline };
}

export const capFirst = cap;

// --------------------------------------------------------------- delivery

/** Quiet hours, in the traveler's current local time: nothing goes out from 9 pm to 6 am, except the two cases below. */
export const QUIET_FROM_HOUR = 21; // local, inclusive
export const QUIET_UNTIL_HOUR = 6; // local, exclusive
export const DAILY_CAP = 2;
/** Trips starting within this many hours (or under way) are rechecked more often. */
export const URGENT_ANY_HOUR_WITHIN_H = 48;
/** A text about a flight departing within this many hours goes out at any hour. */
export const FLIGHT_ANY_HOUR_WITHIN_H = 4;

export const hoursUntil = (startDate: string, now: Date) => (Date.parse(`${startDate}T00:00:00Z`) - now.getTime()) / 3_600_000;

export const isQuietHour = (h: number) => h >= QUIET_FROM_HOUR || h < QUIET_UNTIL_HOUR;

/** Live categories that are about the traveler's safety (strikes, elections and closures are not). */
const SAFETY_LIVE = new Set(["crime", "enforcement", "protest", "military", "state_action", "security_event", "weather_warning"]);

/**
 * An urgent safety item: an area safety warning (Ground), a travel advisory
 * raised to level 3 or 4, or major live news about crime, enforcement,
 * unrest, military or state action, a security operation or a weather warning.
 */
export function isUrgentSafety(a: { kind: string; urgent: boolean; detail?: unknown }): boolean {
  if (!a.urgent) return false;
  if (a.kind === "ground_new" || a.kind === "advisory_up") return true;
  const cat = (a.detail as { category?: string } | null)?.category;
  return a.kind === "live_new" && !!cat && SAFETY_LIVE.has(cat);
}

/**
 * Quiet hours (9 pm to 6 am, traveler's current local time) and the per-trip
 * daily cap. Two kinds of text always go out, at any hour and past the cap:
 * urgent safety items, and texts about a flight departing within 4 hours.
 * Other urgent texts wait out quiet hours but are never capped and never count
 * toward the cap (deliveredTodayForTrip counts non-urgent texts only).
 */
export function deliveryDecision(a: { localHour: number; urgent: boolean; urgentSafety: boolean; deliveredTodayForTrip: number; hoursUntilDeparture?: number | null }):
  "deliver" | "wait_hours" | "wait_cap" {
  if (a.urgentSafety) return "deliver";
  if (a.hoursUntilDeparture != null && a.hoursUntilDeparture > 0 && a.hoursUntilDeparture <= FLIGHT_ANY_HOUR_WITHIN_H) return "deliver";
  if (isQuietHour(a.localHour)) return "wait_hours";
  if (!a.urgent && a.deliveredTodayForTrip >= DAILY_CAP) return "wait_cap";
  return "deliver";
}

/**
 * Where the traveler is now, for quiet hours. With flights: the arrival
 * airport of the last flight that has departed (home before the first one).
 * Without: the destination during the trip's dates, home otherwise.
 */
export function whereNow(
  trip: { start_date: string; end_date: string; latitude: number | null; longitude: number | null },
  legs: { arr_iata: string; sched_dep_utc?: string | null; dep_date: string }[],
  now: Date,
  localDay: string,
): { lat: number; lng: number } | "home" {
  const timed = legs.filter((l) => Date.parse(l.sched_dep_utc ?? "") > 0);
  if (timed.length) {
    const gone = timed.filter((l) => Date.parse(l.sched_dep_utc!) <= now.getTime()).sort((x, y) => x.sched_dep_utc!.localeCompare(y.sched_dep_utc!));
    const last = gone[gone.length - 1];
    const a = last ? airportByCode(last.arr_iata) : null;
    return a ? { lat: a.lat, lng: a.lng } : "home";
  }
  if (trip.latitude != null && trip.longitude != null && localDay >= trip.start_date && localDay <= trip.end_date) {
    return { lat: trip.latitude, lng: trip.longitude };
  }
  return "home";
}

// ------------------------------------------------------------ live layer

/** Airports and routes of a watched trip: from its flights, else the nearest airports to home and the destination on the trip's first and last days. */
export function watchedAirports(trip: Trip, legs: StopLeg[], home: { lat: number; lng: number } | null): {
  trip: TripAirports;
  flightUtc: (iata: string) => string | null;
  /** The scheduled departure of that same flight (null without flight times). */
  flightDepUtc: (iata: string) => string | null;
} {
  const out: TripAirports = { airports: [], routes: [] };
  const times = new Map<string, { at: string; dep: string | null }[]>();
  const add = (a: AirportRef | null, day: string, utc: string | null, dep: string | null) => {
    if (!a) return;
    const x = out.airports.find((y) => y.ref.iata === a.iata);
    if (x) x.days = [...new Set([...x.days, day])];
    else out.airports.push({ ref: a, days: [day] });
    times.set(a.iata, [...(times.get(a.iata) ?? []), { at: utc ?? `${day}T12:00:00Z`, dep }]);
  };
  if (legs.length) {
    for (const l of legs) {
      const dep = airportByCode(l.dep_iata), arr = airportByCode(l.arr_iata);
      const arrDay = (l.sched_arr_utc ?? "").slice(0, 10) || l.dep_date;
      add(dep, l.dep_date, l.sched_dep_utc, l.sched_dep_utc ?? null);
      add(arr, arrDay, l.sched_arr_utc, l.sched_dep_utc ?? null);
      if (dep && arr) out.routes.push({ from: dep, to: arr, day: l.dep_date });
    }
  } else {
    const dest = nearestAirport(trip.latitude, trip.longitude), from = home ? nearestAirport(home.lat, home.lng) : null;
    if (dest && from && dest.iata !== from.iata) {
      add(from, trip.start_date, null, null);
      add(dest, trip.start_date, null, null);
      add(dest, trip.end_date, null, null);
      add(from, trip.end_date, null, null);
      out.routes.push({ from, to: dest, day: trip.start_date }, { from: dest, to: from, day: trip.end_date });
    }
  }
  // The next flight through this airport that hasn't happened more than 6 hours ago.
  const next = (iata: string) => {
    const now = Date.now();
    return (times.get(iata) ?? []).filter((t) => Date.parse(t.at) > now - 6 * 3_600_000).sort((x, y) => x.at.localeCompare(y.at))[0] ?? null;
  };
  return { trip: out, flightUtc: (iata) => next(iata)?.at ?? null, flightDepUtc: (iata) => next(iata)?.dep ?? null };
}

/**
 * Ground live items for every place the traveler is in on this trip, for the
 * days they're there, plus FAA and flight-data disruptions at the trip's
 * airports within 72 hours of a flight. complete: false if any place couldn't
 * be checked (the caller keeps the previous items, so nothing is reported as gone).
 */
export async function collectLive(db: Db, trip: Trip, who: Traveler, legs: StopLeg[], homeCC: string | null): Promise<{ items: NonNullable<AlertState["live"]>; complete: boolean }> {
  const ctx: ToolContext = { passport: who.passport_country, homeCity: who.home_city, homeTimeZone: null, placeCache: new Map() };
  const [located, home] = await Promise.all([locateLegs(ctx, legs), homePlace(ctx, who.home_city)]);
  const air = watchedAirports(trip, legs, home?.place ?? null);
  const stops0 = stopsFor(trip, located, home, homeCC);
  // Free signals first (FAA, flight data): what they show goes to the airport's news check as a lead, to find the cause.
  const av = await aviationFor(db, air.trip).catch((e) => (console.error("[trip-alerts] aviation", trip.id, String(e).slice(0, 160)), null));
  const stops = stops0.map((s) => {
    const codes = (s.airports ?? []).map((l) => l.match(/\(([A-Z]{3})\)/)?.[1]).filter((c): c is string => !!c).map(canonicalIata);
    const leads = (av?.signals ?? []).filter((g) => codes.includes(g.iata)).map(leadFor);
    return leads.length ? { ...s, leads } : s;
  });
  const results = await Promise.all(stops.map((s) => groundForStop(db, s, { scheduled: s.role !== "destination" }).catch((e): LiveResult => ({ ok: false, error: String(e) }))));
  const out: NonNullable<AlertState["live"]> = {};
  let complete = !!av?.complete;
  // Severe airport signals only: a 30-minute delay is on the Ground card, not worth a text.
  for (const sig of av?.signals ?? []) {
    if (!sig.severe) continue;
    const it = signalItem(sig);
    out[it.key] = {
      line: it.line, city: sig.airport, role: "airport", major: true, source_name: it.source_name,
      start_date: it.start_date, end_date: it.end_date, flight_utc: air.flightUtc(sig.iata), flight_dep_utc: air.flightDepUtc(sig.iata), aviation: true,
    };
  }
  for (const [i, r] of results.entries()) {
    if (!r.ok) complete = false, console.error("[trip-alerts] live unavailable", stops[i].city, r.error);
    const items = r.ok ? r.items : r.partial ?? [];
    // News about one of the trip's airports counts as an airport disruption for the 72-hour rule.
    const codes = (stops[i].airports ?? []).map((l) => l.match(/\b([A-Z]{3})\b/)?.[1]).filter((c): c is string => !!c).map(canonicalIata);
    const flightCode = codes.filter((c) => air.flightUtc(c)).sort((x, y) => air.flightUtc(x)!.localeCompare(air.flightUtc(y)!))[0];
    const flight = flightCode ? air.flightUtc(flightCode) : null, flightDep = flightCode ? air.flightDepUtc(flightCode) : null;
    for (const it of surfaced(stops[i], items)) {
      out[it.key] ??= {
        line: it.line, city: stops[i].city, role: stops[i].role, major: it.major, source_name: it.source_name,
        start_date: it.start_date, end_date: it.end_date, category: it.category,
        ...(it.category === "airport_disruption" && flight ? { flight_utc: flight, ...(flightDep ? { flight_dep_utc: flightDep } : {}) } : {}),
      };
    }
  }
  return { items: out, complete };
}

/**
 * New live items since the baseline, except ones already told by text
 * (seen). The app doesn't show live items, so the first check of a trip
 * reports them too (nothing is "seen" by being in the baseline alone).
 */
export function liveChanges(trip: Trip, prev: AlertState["live"] | undefined, next: AlertState["live"] | undefined, seen: Record<string, string>): AlertChange[] {
  if (!next) return [];
  const T = tripLabel(trip);
  const out: AlertChange[] = [];
  for (const [k, it] of Object.entries(next)) {
    if (prev?.[k] || seen[k]) continue;
    if (it.aviation) {
      out.push({
        key: `live+:${k}`, kind: "airport_disruption", urgent: true, resolution: false, detail: { key: k, ...it },
        body: fit({ lead: `Heads up for your ${T}: ${it.line} Check your flight with the airline before you go to the airport.` }),
      });
      continue;
    }
    const where = it.role === "destination" ? "" : it.role === "home" ? ` Back home in ${it.city}:` : ` In ${it.city}:`;
    out.push({
      key: `live+:${k}`, kind: "live_new", urgent: it.major, resolution: false, detail: { key: k, ...it },
      body: fit({ lead: `Heads up for your ${T}.${where} ${it.line}` }),
    });
  }
  return out;
}
