// AI brief, rebuilt as "pick the best insight" (no free writing).
//
// Each source emits candidate insights with fixed, plain wording taken from its
// data. Candidates are scored, the top 1-2 above a threshold become the brief,
// and every candidate + score is logged (brief_logs) so a pick can be explained.
//
// By construction the brief never contains weather, values already shown in a
// tile (visa status, stay length, exchange rate, time difference) or generic
// advice: no candidate template produces them.

import { entryDocLabel } from "./entryAuth.ts";
import { blankPagesFor, type GroundItem, onTheGround } from "./onTheGround.ts";
import {
  atCutoff, cutoffPhrase, EXPIRY_RE, formatExpiry, isUSPassport, needPhrase, parseValidity, passportOk,
  stricterThanSixMonths,
} from "./passportRules.ts";
import { airport, events, type Place } from "./tripTools.ts";
import { dayClock } from "./entryForms.ts";
import { type FormItem, formsPlan, passportCode, type PlanLeg } from "./entryPlan.ts";
import { type BriefPart, fitBreaking } from "./briefBreaking.ts";
import { mustKeep, pairPhrase, statusPhrase } from "./formStatus.ts";
import { conditionText, spanText } from "./formWindow.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

/** Priority tiers (higher wins). A passport that's too short can stop you boarding. */
export const TIER = { blocker: 5, disruption: 4, timing: 3, entry: 2, practical: 1 } as const;
type TierName = keyof typeof TIER;

/** specific + non_obvious + actionable (each 0-3) must reach this. */
export const THRESHOLD = 6;
const MAX_CHARS = 200;
export const FALLBACK = "Straightforward trip. Nothing that should change your plans.";
/** When the news check failed: nothing found isn't the same as nothing there. */
export const FALLBACK_UNCHECKED = "Couldn't check the news for this trip just now. Nothing in official advisories.";

/** "Evening, Maya." — or just "Evening." when the name is unknown. Never "Traveler". */
export function greetingFor(timeOfDay: string, firstName: string | null | undefined): string {
  const name = firstName?.trim();
  return name && !/^traveler$/i.test(name) ? `${timeOfDay}, ${name}.` : `${timeOfDay}.`;
}

export type Candidate = {
  source: "ground" | "events" | "holidays" | "entry" | "exit" | "passport" | "airport" | "money" | "health" | "weather";
  tier: TierName;
  text: string;
  dates: string | null;
  source_name: string;
  scores: { specific: number; non_obvious: number; actionable: number };
  shown_in_tile: boolean;
  /** tier * 10 + the three scores; used for ordering. */
  total: number;
  eligible: boolean;
  note?: string;
  /** The Breaking summary: worded by code from reported facts, never rephrased. */
  breaking?: boolean;
  /** A form the line names, linked to its official site (approved curated forms only). */
  link?: { text: string; url: string } | null;
  /** Status words from entry_forms that a reworded line must keep (formStatus.mustKeep). */
  keep?: string[];
};

export type BriefInput = {
  place: Place;
  start: string;
  end: string;
  firstName: string;
  timeOfDay: string;
  /** Verified facts the app already holds (entry + currency are tiles). */
  entry?: Json | null;
  currency?: Json | null;
  /** Traveler's passport: country name and expiry (YYYY-MM), when known. */
  passport?: { country?: string | null; expires?: string | null } | null;
  /**
   * Traveler is there now: entry, passport and airport-transfer items are
   * behind them, so only what matters from today on (Ground, events,
   * holidays) is picked. Dates should start today.
   */
  here?: boolean;
  /** Live Ground items (news and official sites) already checked for this trip. */
  liveGround?: GroundItem[];
  /** The disruption story (breaking.ts): when there is one, it is the brief. */
  breaking?: { brief_parts: BriefPart[]; facts: string[]; story: { sources: { name: string }[] } } | null;
  /** The news check didn't complete for every place: no "straightforward trip". */
  newsUnchecked?: boolean;
  /** The trip's flights (countries resolved), so form windows can be dated. */
  legs?: PlanLeg[];
  /**
   * The yellow fever rule that applies to this traveler (src/lib/cdcHealth.ts
   * yellowFeverFor): entry (CDC, from the US), or an area rule naming the
   * destination (it's on the country's official high-risk list). Absent: nothing applies.
   */
  yellowFever?: YellowFeverInput | null;
};

export type YellowFeverInput =
  | { rule: "entry" }
  | { rule: "area"; place: string; level: "high" | "very_high"; source: string; url: string };

/**
 * Countries whose yellow fever requirement is about areas inside the country,
 * not entry from the US (WHO International Travel and Health Annex 1: proof
 * only from travelers arriving from risk countries; Colombia's Ministry of
 * Health: vaccination for travel to high-risk municipalities). An "entry"
 * line is never stated for these, whatever the client sends.
 */
export const YF_AREA_ONLY = new Set(["CO"]);

/** The client's yellow fever field, validated (anything else, including the old `true`, is dropped). */
export function yellowFeverInput(v: unknown): YellowFeverInput | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (o.rule === "entry") return { rule: "entry" };
  if (o.rule === "area" && typeof o.place === "string" && o.place.length <= 120 && (o.level === "high" || o.level === "very_high")) {
    return { rule: "area", place: o.place, level: o.level, source: String(o.source ?? "").slice(0, 80), url: String(o.url ?? "").slice(0, 300) };
  }
  return null;
}

/** The trip is under way (today is within its dates). */
export const inProgress = (start: string, end: string, today = new Date().toISOString().slice(0, 10)) => start <= today && today <= end;

/** Sources that are about getting there; skipped once the traveler is there. */
const ARRIVAL_SOURCES = new Set(["entry", "passport", "airport"]);

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const nights = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

function candidate(
  c: Omit<Candidate, "total" | "eligible">,
): Candidate {
  const sum = c.scores.specific + c.scores.non_obvious + c.scores.actionable;
  const eligible = !c.shown_in_tile && sum >= THRESHOLD;
  return {
    ...c,
    total: TIER[c.tier] * 10 + sum,
    eligible,
    note: c.note ?? (c.shown_in_tile ? "already shown in a tile" : sum < THRESHOLD ? `below threshold (${sum} < ${THRESHOLD})` : undefined),
  };
}

function countryName(cc: string | null): string {
  if (!cc) return "the country";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(cc) ?? cc;
  } catch {
    return cc;
  }
}

// ------------------------------------------------------------- per source

const FLIGHT_DATA = "AeroDataBox flight data";

async function groundCandidates(db: Db, i: BriefInput): Promise<Candidate[]> {
  if (!i.place.country_code) return [];
  const places = i.place.formatted_address.split(",").slice(0, -1).map((s) => s.trim()).filter(Boolean);
  const g = await onTheGround(db, { country_code: i.place.country_code, start_date: i.start, end_date: i.end, places });
  // Each item goes to its own card's dot: Ground (civic), Events (festival
  // seasons) or Weather (weather seasons). Live items are Ground.
  return [...g.items, ...(i.liveGround ?? [])].map((it) =>
    candidate({
      source: it.section === "events" ? "events" : it.section === "weather" ? "weather" : "ground",
      tier: "disruption",
      text: `Heads up: ${it.short}.`,
      dates: it.start_date ? `${it.start_date}..${it.end_date}` : null,
      source_name: it.source_name,
      // Dated rules and "do not travel" areas (dot) are concrete and change plans.
      // Raw flight counts ("MIA: 20+ cancellations…") rank under an item that
      // says what's happening (an airspace closure, a ground stop).
      scores: it.source_name === FLIGHT_DATA ? { specific: 2, non_obvious: 2, actionable: 2 }
        : it.dot ? { specific: 3, non_obvious: 3, actionable: 2 } : { specific: 2, non_obvious: 2, actionable: 1 },
      shown_in_tile: false,
    })
  );
}

async function eventCandidates(i: BriefInput): Promise<Candidate[]> {
  const r = await events(i.place, i.start, i.end) as Json;
  if (!r?.ok) return [];
  const out: Candidate[] = [];
  const hol = r.public_holidays?.list as Json[] | undefined;
  for (const h of hol ?? []) {
    const date = String(h.date);
    const name = String(h.name);
    const arrival = date === i.start;
    const departure = date === i.end && i.end !== i.start;
    out.push(candidate({
      source: "holidays",
      tier: "timing",
      text: arrival
        ? `You arrive on ${name} (${md(date)}), a public holiday; banks and government offices may be closed.`
        : departure
        ? `You leave on ${name} (${md(date)}), a public holiday; banks and government offices may be closed.`
        : `${name} (${md(date)}) is a public holiday; banks and government offices may be closed.`,
      dates: date,
      source_name: String(r.public_holidays?.source ?? "Nager.Date"),
      // Landing or leaving on a holiday is the trap; a mid-trip holiday is milder.
      scores: arrival || departure
        ? { specific: 3, non_obvious: 3, actionable: 1 }
        : { specific: 3, non_obvious: 1, actionable: 1 },
      shown_in_tile: false,
    }));
  }
  const sf = r.sports_and_festivals?.list as Json[] | undefined;
  for (const e of sf ?? []) {
    const big = !!e.affects_trip;
    const n = Number(e.attendance ?? 0);
    const people = n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
    const when = e.startDate ? md(String(e.startDate).slice(0, 10)) : null;
    // "Primeira Liga - Sporting CP vs Estrela" -> "Sporting CP vs Estrela"
    const parts = String(e.title).split(" - ");
    const title = parts.length > 1 && / vs\.? /i.test(parts[parts.length - 1]) ? parts[parts.length - 1] : String(e.title);
    out.push(candidate({
      source: "events",
      tier: "disruption",
      text: `${title}${when ? ` (${when})` : ""} draws about ${people} people${e.venue ? ` at ${e.venue}` : ""}; expect busier transport nearby.`,
      dates: e.startDate ? `${String(e.startDate).slice(0, 10)}..${String(e.endDate ?? e.startDate).slice(0, 10)}` : null,
      source_name: "PredictHQ",
      scores: big ? { specific: 3, non_obvious: 2, actionable: 1 } : { specific: 2, non_obvious: 1, actionable: 0 },
      shown_in_tile: false,
    }));
  }
  return out;
}

export function entryCandidates(i: BriefInput, hasForms = false): Candidate[] {
  const e = i.entry;
  if (!e) return [];
  const out: Candidate[] = [];
  const country = countryName(i.place.country_code);
  // A visa-free status is the Entry tile: logged, never picked. A visa, eVisa,
  // ETA or visa on arrival is something to do before (or on) arrival, so it
  // is picked: the status chip counts the same list, and must agree.
  if (e.statusLabel) {
    const action = !!e.status && e.status !== "green";
    // Same name as the Entry card (ESTA for the US, eTA for Canada, ETA for the UK).
    const label = String(entryDocLabel(String(e.statusLabel), i.place.country_code)).replace(/\.$/, "");
    out.push(candidate({
      source: "entry", tier: "entry",
      text: action
        ? `Entry to ${country} on your passport: ${label}.${/arrival/i.test(label) ? "" : " Apply before you fly."}`
        : label,
      dates: null, source_name: "Travel Buddy",
      scores: action ? { specific: 3, non_obvious: 2, actionable: 3 } : { specific: 2, non_obvious: 1, actionable: 1 },
      shown_in_tile: !action,
    }));
  }
  const stay = Number(e.maxStayDays);
  const n = nights(i.start, i.end);
  if (stay && n > stay) {
    out.push(candidate({
      source: "entry", tier: "entry",
      text: `Your ${n}-night trip is longer than the ${stay} days ${country} allows on this entry.`,
      dates: null, source_name: "Travel Buddy",
      scores: { specific: 3, non_obvious: 3, actionable: 3 }, shown_in_tile: false,
    }));
  }
  // Passport validity. Expiry known: a line only if it's too short (outranks
  // everything). Expiry unknown: a line only if the rule is unusually strict
  // (more than 6 months past arrival); the usual rule lives in the Entry overlay.
  const pv = String(e.passportValidity ?? "").trim();
  const rule = parseValidity(pv);
  const expires = i.passport?.expires && EXPIRY_RE.test(i.passport.expires) ? i.passport.expires : null;
  if (rule && expires) {
    if (atCutoff(expires, rule, i.start, i.end)) {
      // Same month as the cutoff: month precision can't say which side it falls.
      out.push(candidate({
        source: "passport", tier: "blocker",
        text: `Your passport expires ${formatExpiry(expires)}, right at ${cutoffPhrase(rule, country)}. Check the exact date.`,
        dates: null, source_name: "Travel Buddy",
        scores: { specific: 3, non_obvious: 3, actionable: 3 }, shown_in_tile: false,
      }));
    } else if (!passportOk(expires, rule, i.start, i.end)) {
      out.push(candidate({
        source: "passport", tier: "blocker",
        text: `Your passport expires ${formatExpiry(expires)}; ${country} needs ${needPhrase(rule)}.`,
        dates: null, source_name: "Travel Buddy",
        scores: { specific: 3, non_obvious: 3, actionable: 3 }, shown_in_tile: false,
      }));
    }
  } else if (rule && stricterThanSixMonths(rule, i.start, i.end)) {
    out.push(candidate({
      source: "passport", tier: "entry",
      text: rule.from === "arrival"
        ? `${country} requires a passport valid for at least ${rule.months} months.`
        : `${country} requires your passport to be valid ${rule.months} months beyond your stay.`,
      dates: null, source_name: "Travel Buddy",
      scores: { specific: 2, non_obvious: 3, actionable: 2 }, shown_in_tile: false,
    }));
  }
  // Forms with a window and link come from formCandidates instead.
  const form = hasForms ? "" : String(e.arrivalFormality ?? "").trim();
  if (form) {
    out.push(candidate({
      source: "entry", tier: "entry",
      text: `${country} requires a ${form.replace(/^./, (c) => c.toLowerCase())} on arrival.`,
      // Only approved forms reach arrivalFormality, each with its official page.
      dates: null, source_name: "Official entry form",
      // Common paperwork (customs forms) is rarely a surprise.
      scores: { specific: 2, non_obvious: /customs/i.test(form) ? 1 : 2, actionable: 2 }, shown_in_tile: false,
    }));
  }
  return out;
}

/**
 * Entry/exit forms (approved curated rules, else Travel Buddy's). They're
 * entry gotchas: a window that falls in the trip ranks with the top items.
 * Entry forms are "entry" (dropped once there); exit forms stay relevant.
 */
async function formCandidates(db: Db, i: BriefInput): Promise<Candidate[]> {
  const cc = i.place.country_code;
  if (!cc) return [];
  const plan = await formsPlan(db, { country: cc, passport: passportCode(i.passport?.country), legs: i.legs ?? [] });
  return formLines(countryName(cc), plan.goingIn, plan.leaving, i.end);
}

/** Fixed wording from the rule: what, when (window), the deadline when a flight dates it, fee. */
export function formLines(country: string, goingIn: FormItem[], leaving: FormItem[], tripEnd: string): Candidate[] {
  const out: Candidate[] = [];
  const when = (it: FormItem) => {
    const r = it.rule, to = r.anchor === "departure" ? "the flight" : "you land";
    if (r.opens_hours_before == null) return `any time before ${to}`;
    if (!r.closes_hours_before) return `in the ${spanText(r.opens_hours_before)} before ${to}`;
    return `${r.opens_hours_before} to ${r.closes_hours_before} hours before ${to}`;
  };
  const free = (it: FormItem) => (it.rule.fee && /^free$/i.test(it.rule.fee) ? " It's free on the official site." : "");
  const deadline = (it: FormItem) => (it.flight && it.window?.closes_local ? `; for ${it.flight} it closes ${dayClock(it.window.closes_local)}` : "");
  const inTrip = (it: FormItem) => !!it.window && it.window.closes_utc.slice(0, 10) <= tripEnd && Date.parse(it.window.closes_utc) > Date.now();
  const scores = (it: FormItem) =>
    inTrip(it) || it.rule.requirement === "required"
      ? { specific: 3, non_obvious: /customs/i.test(it.rule.name) ? 1 : 3, actionable: 3 }
      : { specific: 2, non_obvious: 2, actionable: 3 };
  const src = (it: FormItem) => (it.rule.source === "curated" ? "Official site" : "Travel Buddy");
  const used = new Set<FormItem>();
  // Only owner-approved curated forms carry a link (never Travel Buddy's).
  const link = (it: FormItem) => (it.rule.source === "curated" && /^https:\/\//.test(it.rule.official_url) ? { text: it.rule.name, url: it.rule.official_url } : null);
  const push = (c: Candidate, l: Candidate["link"]) => out.push(l ? { ...c, link: l } : c);
  // "Canada's Advance Declaration…", but "The Cambodia e-Arrival Card…" (no "Cambodia's Cambodia").
  const owner = (name: string) => (name.toLowerCase().startsWith(country.toLowerCase()) ? `The ${name}` : `${country}'s ${name}`);
  const only = (it: FormItem) => (conditionText(it.rule) ? ` (${conditionText(it.rule)})` : "");
  // Same form both ways (Check-Mig): one line.
  for (const a of goingIn) {
    const b = leaving.find((x) => x.rule.name === a.rule.name && !used.has(x));
    if (!b) continue;
    used.add(a).add(b);
    push(candidate({
      source: "entry", tier: "entry",
      text: `${owner(a.rule.name)} form is ${pairPhrase(a.rule.requirement, b.rule.requirement)}, filed online twice, for entry and for exit, ${when(a).replace("the flight", "each flight")}${deadline(b)}.${free(a)}`,
      dates: null, source_name: src(a), scores: scores(b.window ? b : a), shown_in_tile: false,
      keep: a.rule.requirement === b.rule.requirement ? mustKeep(a.rule.requirement) : [a.rule.requirement, b.rule.requirement],
    }), link(a));
  }
  for (const it of [...goingIn, ...leaving]) {
    if (used.has(it)) continue;
    used.add(it);
    const kind = it.direction === "exit" ? "exit form" : "arrival form";
    const label = it.rule.name.toLowerCase().includes(kind.split(" ")[0]) ? it.rule.name : `${it.rule.name} ${kind}`;
    push(candidate({
      source: it.direction === "exit" ? "exit" : "entry", tier: "entry",
      text: `${owner(label)} is ${statusPhrase(it.rule.requirement)}${only(it)}, filed online ${when(it)}${deadline(it)}.${free(it)}`,
      dates: null, source_name: src(it), scores: scores(it), shown_in_tile: false,
      keep: mustKeep(it.rule.requirement),
    }), link(it));
  }
  return out;
}

/** Blank-page requirement (State Department pages are written for US passports). */
async function blankPageCandidates(db: Db, i: BriefInput): Promise<Candidate[]> {
  if (!i.place.country_code || !isUSPassport(i.passport?.country)) return [];
  const b = await blankPagesFor(db, i.place.country_code);
  if (!b) return [];
  const country = countryName(i.place.country_code);
  return [candidate({
    // 2+ pages: you can be refused entry without them, so it ranks with a short passport.
    source: "passport", tier: b.pages >= 2 ? "blocker" : "entry",
    text: `${country} requires ${b.pages} ${b.consecutive ? "consecutive " : ""}blank page${b.pages === 1 ? "" : "s"} in your passport.`,
    dates: null, source_name: "US State Department",
    // Two or more pages catches people out; one page is the norm and stays logged only.
    scores: b.pages >= 2 ? { specific: 3, non_obvious: 3, actionable: 2 } : { specific: 2, non_obvious: 1, actionable: 2 },
    shown_in_tile: false,
  })];
}

async function airportCandidates(i: BriefInput): Promise<Candidate[]> {
  const r = await airport(i.place) as Json;
  const a = (r?.airports as Json[] | undefined)?.[0];
  if (!r?.ok || !a?.taxi_minutes) return [];
  const taxi = Number(a.taxi_minutes);
  const transit = Number(a.transit_minutes) || null;
  return [candidate({
    source: "airport", tier: "practical",
    text: `From ${a.name}, a taxi to the center takes about ${taxi} minutes${transit ? ` (transit about ${transit})` : ""}.`,
    dates: null, source_name: "Google Maps",
    // Only a long ride is worth knowing ahead.
    scores: { specific: 3, non_obvious: taxi >= 45 ? 2 : 0, actionable: 1 }, shown_in_tile: false,
  })];
}

export function healthCandidates(i: BriefInput): Candidate[] {
  const yf = i.yellowFever;
  const cc = i.place.country_code;
  if (!yf || !cc) return [];
  if (yf.rule === "entry") {
    // Stated only where entry itself requires it for this traveler.
    if (YF_AREA_ONLY.has(cc)) return [];
    return [candidate({
      source: "health", tier: "entry",
      text: `${countryName(cc)} requires proof of a yellow fever vaccine to enter.`,
      dates: null, source_name: "CDC",
      scores: { specific: 3, non_obvious: 3, actionable: 3 }, shown_in_tile: false,
    })];
  }
  // Area rule: only when the destination itself is on the high-risk list.
  const town = yf.place.split(",")[0].trim().toLowerCase();
  if (!town || !i.place.name.toLowerCase().includes(town)) return [];
  return [candidate({
    source: "health", tier: "entry",
    text: `${yf.place.split(",")[0]} is a ${yf.level === "very_high" ? "very-high" : "high"}-risk yellow fever area: get the vaccine at least 10 days before you go.`,
    dates: null, source_name: yf.source || "Ministry of Health",
    scores: { specific: 3, non_obvious: 3, actionable: 3 }, shown_in_tile: false,
  })];
}

function moneyCandidates(i: BriefInput): Candidate[] {
  const c = i.currency;
  if (!c?.code || !c?.perUSD) return [];
  return [candidate({
    source: "money", tier: "practical",
    text: `$1 = ${c.perUSD} ${c.code}.`, dates: null, source_name: "ExchangeRate-API",
    scores: { specific: 2, non_obvious: 0, actionable: 0 }, shown_in_tile: true,
  })];
}

// ------------------------------------------------------------------- main

/**
 * Here now, or the trip is under way: getting-there items (entry rules,
 * passport, airport transfer, entry health requirements) don't lead, or
 * appear in, the brief.
 */
export function dropAlreadyThere(all: Candidate[], i: Pick<BriefInput, "here" | "start" | "end">, today = new Date().toISOString().slice(0, 10)): void {
  if (i.here) for (const c of all) if (ARRIVAL_SOURCES.has(c.source)) (c.eligible = false, c.note = "here now: already arrived");
  if (inProgress(i.start, i.end, today)) {
    for (const c of all) {
      if (c.eligible && (c.tier === "entry" || ARRIVAL_SOURCES.has(c.source) || c.source === "health")) (c.eligible = false, c.note = "trip under way: entry no longer ahead");
    }
  }
}

export async function buildBrief(db: Db, i: BriefInput) {
  const settle = async (p: Promise<Candidate[]>, src: string) => {
    try {
      return await p;
    } catch (e) {
      console.error(`[brief] ${src} failed:`, e);
      return [];
    }
  };
  const forms = await formCandidates(db, i).catch((e) => (console.error("[brief] forms failed:", e), [] as Candidate[]));
  const all = (await Promise.all([
    settle(groundCandidates(db, i), "ground"),
    settle(eventCandidates(i), "events"),
    settle(Promise.resolve(entryCandidates(i, forms.length > 0)), "entry"),
    Promise.resolve(forms),
    settle(blankPageCandidates(db, i), "blank pages"),
    settle(airportCandidates(i), "airport"),
    settle(Promise.resolve(moneyCandidates(i)), "money"),
    settle(Promise.resolve(healthCandidates(i)), "health"),
  ])).flat();

  all.sort((a, b) => b.total - a.total);
  dropAlreadyThere(all, i);
  const greeting = greetingFor(i.timeOfDay, i.firstName);
  // A disruption story: the brief is its summary (at most three short sentences), nothing else.
  if (i.breaking?.brief_parts?.length) {
    // Within the limits for this greeting: 40 words, 3 sentences, 5 lines on an iPhone SE (briefBreaking.ts).
    const b: Candidate = {
      ...candidate({ source: "ground", tier: "disruption", text: fitBreaking(greeting, i.breaking.brief_parts), dates: null, source_name: i.breaking.story.sources[0]?.name ?? "news", scores: { specific: 3, non_obvious: 3, actionable: 3 }, shown_in_tile: false }),
      breaking: true,
    };
    return { greeting, summary: b.text, candidates: [b, ...all], picked: [b] };
  }
  const picked: Candidate[] = [];
  for (const c of all.filter((x) => x.eligible)) {
    if (picked.length === 2) break;
    const text = [greeting, ...picked.map((p) => p.text), c.text].join(" ");
    if (picked.length && text.length > MAX_CHARS) continue; // second one only if it fits
    picked.push(c);
  }
  const summary = picked.length ? picked.map((p) => p.text).join(" ") : i.newsUnchecked ? FALLBACK_UNCHECKED : FALLBACK;
  return { greeting, summary, candidates: all, picked };
}
