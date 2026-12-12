// The first text after "Monitor this trip": the specific things Travis is now
// watching for this traveler and trip (from the same sources as trip alerts),
// then one ask: their flight.

import { collectState, type Trip } from "../_shared/tripAlerts.ts";
import { dateRangeLabel } from "../_shared/trips.ts";
import { parseValidity, needPhrase } from "../_shared/passportRules.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
const country = (cc: string | null) => (cc ? new Intl.DisplayNames(["en"], { type: "region" }).of(cc) ?? cc : "the country");
const demonym = (p: string | null) => (p && /united states|^us$|usa/i.test(p) ? "US" : p ?? "your");

export const FLIGHT_ASK = "Send me your flight (a screenshot of the confirmation, or the number and date like DL1234 Dec 15) and I'll watch it too.";

export function watchStartText(trip: Trip, who: { passport_country: string | null; passport_expires: string | null }, s: Awaited<ReturnType<typeof collectState>>): string {
  const c = country(trip.country_code);
  const items: string[] = [];
  if (s.entry) items.push(`entry rules for your ${demonym(who.passport_country)} passport`);
  if (s.advisory) items.push(`the US State Department advisory for ${c}`);
  const rule = parseValidity(s.entry?.validity ?? null);
  if (rule && s.passport && s.passport.kind !== "unknown") items.push(`your passport (exp ${s.passport.expires.slice(5, 7)}/${s.passport.expires.slice(0, 4)}) against ${c}'s ${needPhrase(rule).replace(/ validity$/, "")} rule`);
  if (s.blank) items.push(`${c}'s ${s.blank.pages} blank pages rule`);
  const dated = Object.values(s.ground ?? {}).slice(0, 2).map((g) => g.headline);
  if (dated.length) items.push(dated.join(" and "));
  const ev = Object.values(s.events ?? {}).sort((a, b) => b.people - a.people)[0];
  if (ev) items.push(`${ev.title} (${md(ev.date)})`);
  const list = items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0];
  return [
    `Watching your ${trip.destination_name} trip, ${dateRangeLabel(trip.start_date, trip.end_date)}.`,
    list ? `I'll text you if any of these change: ${list}.` : "I'll text you if entry rules or anything on the ground changes before you go.",
    FLIGHT_ASK,
    "Reply STOP to opt out.",
  ].join(" ");
}

export async function buildWatchStart(db: Db, tripId: string): Promise<string | null> {
  const { data: t } = await db.from("trips")
    .select("id, destination_name, formatted_address, country_code, latitude, longitude, start_date, end_date, users!inner(passport_country, passport_expires, home_city)")
    .eq("id", tripId).maybeSingle();
  if (!t) return null;
  const s = await collectState(db, t as Trip, t.users);
  return watchStartText(t as Trip, t.users, s);
}
