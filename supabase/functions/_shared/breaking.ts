// Breaking: one disruption story for the trip, complete and from reported
// sources only. It answers, in order:
//   1. What happened: the cause, when, where (news).
//   2. Outlook: ongoing or over, and when restrictions end or are extended,
//      only as an official source states it (the FAA's own end time or live
//      status, an official page the news check found). Unknown: left out.
//   3. The traveler's places: advisory and embassy changes for the
//      destination since it began ("No US advisory or embassy alert changes
//      for Colombia so far" is a line too), and conditions reported at the
//      trip's airports and cities (security, protests, lines).
//   4. Flight scale at the trip's airports and on its routes (FAA, flight
//      data, counts the news reports).
// The brief is at most three short sentences of it; the Ground card's
// Breaking section has every part with its linked sources.
//
// Never: a guess (SPECULATION), or what the traveler's airline already tells
// them (their flight's status, rebooking, waivers, baggage: AIRLINE_OWN).

import { AIRLINE_OWN, cleanEffect, composeHeadline } from "./groundHeadline.ts";
import { type LiveStop, outletName, rangeLabel, sourceLabel, SPECULATION } from "./groundLive.ts";
import type { AirportCounts } from "./groundHeadline.ts";
import type { AviationSignal } from "./airportStatus.ts";
import type { GroundItem } from "./onTheGround.ts";
import type { Entry } from "./groundTrip.ts";
import { advisoryFor } from "./onTheGround.ts";
import { embassyAlertsFor } from "./embassyAlerts.ts";
import { nowMs } from "./clock.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type Src = { name: string; url: string };
/** short: the brief's wording, when it differs from the card's. */
export type Part = { text: string; short?: string; sources: Src[] };
export type Breaking = {
  /** "U.S. military airstrikes on Cuba". */
  headline: string;
  when: string;
  story: Part;
  outlook: Part[];
  places: Part[];
  flights: Part[];
  /** At most three short sentences, for the brief. */
  brief: string;
  /** Ground items told here, so the card doesn't list them again (their headlines). */
  folded: string[];
};

/** An airport where the cancellation floor fired, and the item that took the counts. */
export type Merged = { iata: string; card: GroundItem; ex: Entry; faa?: Entry; counts: AirportCounts };

/** Advisory and embassy changes for the destination since the story began. Null: not checked (said nothing). */
export type AdvisoryCheck = { country: string; checked: string[]; changes: Part[]; sources: Src[] };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const cap = (s: string) => s.replace(/^[a-z]/, (c) => c.toUpperCase());
const lc = (s: string) => s.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
const minus = (d: string, n: number) => new Date(Date.parse(d) - n * 86_400_000).toISOString().slice(0, 10);
/** A line Breaking may say: no guess, nothing the airline already tells. */
/** The brief's Breaking summary, greeting not counted. */
export const BRIEF_MAX = 300;
export const sayable = (t: string) => !!t && !SPECULATION.test(t) && !AIRLINE_OWN.test(t);
const srcOf = (it: { source_name: string; sources: { url: string }[] }, n = 2): Src[] =>
  it.sources.slice(0, n).map((s) => ({ name: urlName(s.url, it.source_name), url: s.url }))
    .filter((s, i, a) => a.findIndex((x) => x.url === s.url) === i);

/** Each link by its own site ("NBC Miami"), else the item's source name. */
function urlName(u: string, fallback: string): string {
  try {
    const h = new URL(u).hostname.replace(/^www\./, "");
    const n = outletName(h);
    return n !== h ? n : outletName(h.split(".").slice(-2).join(".")) !== h.split(".").slice(-2).join(".") ? outletName(h.split(".").slice(-2).join(".")) : sourceLabel(fallback).split(" and ")[0];
  } catch {
    return sourceLabel(fallback);
  }
}

/** The story's root: a cause ranks over its effects (airstrikes over the airspace closure they led to). */
const ROOT: Record<string, number> = { military: 6, state_action: 5, security_event: 4, shutdown: 3, strike: 2, airport_disruption: 1 };
/** The place's own conditions: security, protests, lines. */
const CONDITIONS = new Set(["protest", "security_event", "state_action", "airport_disruption", "enforcement", "strike"]);
/** Words that tie any two disruption stories together, so they don't count as a link. */
const COMMON = new Set(["flight", "flights", "airport", "airports", "delay", "delays", "delayed", "cancellations", "cancelled", "closure", "closed", "traffic", "security", "event", "events", "international", "airspace", "ground", "stop", "mass", "widespread", "major", "with", "from", "after", "over", "into", "that", "this"]);
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !COMMON.has(w));
/** Two items about the same story: a shared word ("Cuba" / "Cuban"). */
export function linked(a: string, b: string, skip: string[] = []): boolean {
  const sk = new Set(skip.flatMap(words));
  const wa = words(a).filter((w) => !sk.has(w)), wb = words(b).filter((w) => !sk.has(w));
  return wa.some((x) => wb.some((y) => x.slice(0, 4) === y.slice(0, 4) && (x.startsWith(y) || y.startsWith(x))));
}

const text = (e: Entry) => `${e.it.event} ${e.it.effect}`;
const recent = (e: Entry, today: string) =>
  (e.it.start_date <= today && e.it.start_date >= minus(today, 2)) || (!!e.it.reported_date && e.it.reported_date >= minus(today, 2) && e.it.end_date >= today);

/** "until about 23:00 UTC" in an FAA effect. */
const until = (effect: string) => effect.match(/until about ([0-9:]+ UTC)/)?.[1] ?? null;

export function buildBreaking(a: { entries: Entry[]; merged: Merged[]; stops: LiveStop[]; today: string; advisory: AdvisoryCheck | null; headlineOf: (e: Entry) => string }): Breaking | null {
  const { entries, merged, today } = a;
  const news = entries.filter((e) => !e.sig);
  const sigs = entries.filter((e) => !!e.sig) as (Entry & { sig: AviationSignal })[];
  const severe = sigs.filter((e) => e.sig.source_name === "FAA" && ["ground_stop", "closure"].includes(e.sig.kind));
  const dest = a.stops.find((s) => s.role === "destination");
  const destRoot = news.filter((e) => e.stop === dest && recent(e, today) && e.it.major && (ROOT[e.it.category] ?? 0) >= 5);
  if (!merged.length && !severe.length && !destRoot.length) return null;

  // 1. The story: the most root-like recent item tied to the disruption; else the item that explains it.
  const anchor = merged[0]?.ex ?? severe[0] ?? destRoot[0];
  const cities = a.stops.map((s) => s.city);
  const roots = news.filter((e) => recent(e, today) && e.it.major && ROOT[e.it.category] != null)
    .filter((e) => e === anchor || linked(text(e), text(anchor), cities))
    .sort((x, y) => (ROOT[y.it.category] ?? 0) - (ROOT[x.it.category] ?? 0));
  const root = roots[0] ?? anchor;
  const rootWhat = root.sig ? composeHeadline({ what: root.sig.event, effect: "", place: root.sig.iata, when: "", source: "" }) : a.headlineOf(root).split(":")[0];
  const story: Part = { text: `${cap(rootWhat)} on ${md(root.it.start_date)}`, sources: srcOf(root.it) };
  const folded = new Set<string>();
  if (!root.sig) folded.add(a.headlineOf(root));

  // 2. Outlook: official statements only.
  const outlook: Part[] = [];
  for (const e of news) {
    const o = e.it.outlook;
    if (o && sayable(o.text) && (e === root || linked(text(e), text(root), cities) || e.it.airport)) outlook.push({ text: cap(o.text), sources: [{ name: o.source_name, url: o.url }] });
  }
  for (const e of sigs.filter((x) => x.sig.source_name === "FAA")) {
    const u = until(e.sig.effect);
    const what = e.sig.kind === "route_program" ? e.sig.event : `${lc(e.sig.event)} at ${e.sig.iata}`;
    outlook.push({ text: u ? `FAA: ${what} until about ${u}` : `The FAA still lists ${what}`, sources: [{ name: "FAA", url: e.sig.source_url }] });
  }

  // 4. Flights: the airports where the floor fired, severe FAA programs, routes, and the story's own reported flight effects.
  const flights: Part[] = [];
  for (const m of merged) {
    flights.push({
      text: m.card.headline,
      sources: [...(m.faa ? [{ name: "FAA", url: m.faa.sig!.source_url }] : []), ...srcOf(m.ex.it, 1), ...(m.counts.flight ? [{ name: "AeroDataBox flight data", url: "https://aerodatabox.com/" }] : [])],
    });
    folded.add(m.card.headline);
  }
  for (const e of sigs.filter((x) => (x.sig.source_name === "FAA" && ["ground_stop", "closure", "ground_delay", "route_program"].includes(x.sig.kind)) || x.sig.kind === "traffic_spike")) {
    if (merged.some((m) => m.faa === e)) continue;
    const h = a.headlineOf(e);
    flights.push({ text: h, sources: [{ name: e.sig.source_name, url: e.sig.source_url }] });
    folded.add(h);
  }
  if (!root.sig) {
    for (const c of cleanEffect(root.it.effect).split(/\s*,\s*/)) {
      // A reported scale or route effect, as a noun phrase ("widespread Caribbean flight disruptions"); a clause that needs its subject ("triggered …") isn't one.
      if (/\b(flights?|airspace|routes?|reroute\w*|air traffic)\b/i.test(c) && !/^[a-z]+ed\b/i.test(c) && sayable(c)) flights.push({ text: `Reported: ${lc(c)}`, sources: srcOf(root.it, 1) });
    }
  }

  // 3. The traveler's places: the destination's advisories, then conditions reported at trip airports and cities.
  const places: Part[] = [];
  const adv = a.advisory;
  if (adv) {
    if (adv.changes.length) places.push(...adv.changes);
    else if (adv.checked.length) places.push({ text: `No ${adv.checked.join(" or ")} changes for ${adv.country} so far`, sources: adv.sources });
  }
  for (const e of news) {
    if (e === root || merged.some((m) => m.ex === e) || !CONDITIONS.has(e.it.category) || !recent(e, today)) continue;
    // Another report of the counts at a merged airport is in Flights already.
    if (merged.some((m) => m.iata === e.it.airport) && (e.it.cancelled != null || e.it.delayed != null)) continue;
    // Another report of the story itself.
    if (ROOT[e.it.category] != null && e.it.category === root.it.category && linked(text(e), text(root), cities)) continue;
    const h = a.headlineOf(e);
    if (!sayable(h)) continue;
    places.push({ text: `${h} (${rangeLabel(e.it.start_date, e.it.end_date)})`, sources: srcOf(e.it) });
    folded.add(h);
  }

  // The brief: 1 (+ 2), 4, 3. At most three short sentences.
  const officialOutlook = outlook.find((o) => !/^The FAA still lists/.test(o.text)) ?? null;
  const s1 = `${story.text}${officialOutlook ? `; ${lc(officialOutlook.text)}` : ""}.`;
  const s2 = flights[0] ? `${flights[0].text}.` : "";
  // Places: the destination's advisories first, then a condition at a trip place if it still fits.
  const said = places.map((p) => (p.short ?? p.text).replace(/ \([^()]*\)$/, ""));
  let s3 = said.length ? `${said[0]}.` : "";
  // The second keeps its capital: it may start with a name ("Air France …").
  if (said[1] && [s1, s2, s3].join(" ").length + said[1].length < BRIEF_MAX) s3 = `${said[0]}; ${said[1]}.`;
  const brief = [s1, s2, s3].filter(Boolean).join(" ");

  return { headline: cap(rootWhat), when: md(root.it.start_date), story, outlook, places, flights, brief, folded: [...folded] };
}

/** State Dept advisory and US embassy alerts for the destination: what changed on or after `since` (YYYY-MM-DD). */
export async function advisoryCheck(db: Db, cc: string, country: string, since: string, now = nowMs()): Promise<AdvisoryCheck | null> {
  if (cc === "US") return null;
  const checked: string[] = [], changes: Part[] = [], sources: Src[] = [];
  const row = await advisoryFor(db, cc).catch(() => null);
  // Only a copy read in the last two days counts as checked.
  if (row && now - Date.parse(row.fetched_at) < 48 * 3_600_000) {
    checked.push("US advisory");
    sources.push({ name: "US State Dept", url: row.url });
    const { data } = await db.from("travel_advisory_history").select("level, published_at, observed_at").eq("advisory_id", row.advisory_id);
    const hist = ((data ?? []) as { level: number; published_at: string | null; observed_at: string }[])
      .filter((h) => (h.published_at ?? h.observed_at).slice(0, 10) >= since);
    const latest = (row.published_at ?? "").slice(0, 10) >= since ? row.published_at!.slice(0, 10) : hist.map((h) => (h.published_at ?? h.observed_at).slice(0, 10)).sort().pop();
    if (latest) changes.push({ text: `The US State Dept updated its ${country} advisory on ${md(latest)} (Level ${row.level})`, sources: [{ name: "US State Dept", url: row.url }] });
  }
  const emb = await embassyAlertsFor(db, cc).catch(() => null);
  if (emb) {
    checked.push("embassy alert");
    sources.push({ name: `US Embassy ${country}`, url: emb.url });
    for (const al of emb.alerts.filter((x) => x.posted_at.slice(0, 10) >= since).slice(0, 2)) {
      // "Demonstration Alert: Planned Protest at U.S. Embassy, December 28, 2026" → "demonstration alert, Dec 28: Planned Protest at U.S. Embassy".
      const m = al.title.match(/^([^:]{3,40}):\s*(.+)$/);
      const kind = m ? m[1].toLowerCase() : "alert", what = (m ? m[2] : al.title).replace(/,?\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}(,\s*\d{4})?$/, "").replace(/\s+[–—-]\s+\w+\s+\d{1,2}$/, "");
      changes.push({ text: `US Embassy ${country} ${kind}, ${md(al.posted_at.slice(0, 10))}: ${what}`, short: `US Embassy ${country} posted a ${kind} on ${md(al.posted_at.slice(0, 10))}`, sources: [{ name: `US Embassy ${country}`, url: al.url }] });
    }
  }
  return checked.length ? { country, checked, changes, sources } : null;
}
