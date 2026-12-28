// Flight intake inside the texting assistant. Returns true when it handled
// the message (the assistant doesn't answer it then).

import {
  confirmText, isNo, isWrong, isYes, type LegProblem, parseDate, parseTypedFlights, type Plan, planTrip, readFlightImage,
  datesFromFlights, savedLine, savedText, SHOWN_INSIGHTS, type TripLite, type VerifiedLeg, verifyLegs, type WantedLeg,
} from "../_shared/flightIntake.ts";
import { dateRangeLabel, listWatchedTrips, saveTrip, type TripRow } from "../_shared/trips.ts";
import { hasAccessFresh, subscribeLine } from "../_shared/billing.ts";
import { entry, type Place, resolvePlace, type ToolContext } from "../_shared/tripTools.ts";
import { buildBrief } from "../_shared/briefInsights.ts";
import { customsLine, type Programs } from "../_shared/customs.ts";
import { comingHome, groundForStop, homePlace, LONG_LAYOVER_HOURS, locateLegs, planLeg, returnLeg, surfaced } from "../_shared/comingHome.ts";
import { planB } from "../_shared/planB.ts";
import type { LiveStop } from "../_shared/groundLive.ts";
import { atCutoff, cutoffWithDate, EXPIRY_RE, formatExpiry, needPhrase, parseValidity, passportOk, validUntil } from "../_shared/passportRules.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
type User = { id: string; home_city: string | null; passport_country: string | null };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDay = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
const ctxFor = (u: User): ToolContext => ({ passport: u.passport_country, homeCity: u.home_city, homeTimeZone: null, placeCache: new Map() });

export async function homeCountry(u: User): Promise<string | null> {
  if (!u.home_city) return null;
  return (await resolvePlace(ctxFor(u), u.home_city).catch(() => null))?.country_code ?? null;
}

const hm = (ms: number) => `${Math.floor(ms / 3600_000)}h ${Math.round((ms % 3600_000) / 60_000)}m`;

/** links: plan B status links, sent as a second short bubble. */
export type Insight = { text: string; key?: string; links?: string };
const timeout = <T>(p: Promise<T>, ms: number, v: T) => Promise.race([p.catch(() => v), new Promise<T>((r) => setTimeout(() => r(v), ms))]);

/**
 * Facts for THIS traveler and THESE flights, computed from data. Nothing
 * qualifies → nothing is said. Up to 2, or 3 when coming home to the US has
 * something that qualifies (Ground items, a tight connection) plus the
 * customs line. Ground items carry a key so alerts don't repeat them.
 */
export async function insightsDetailed(db: Db, u: User, legs: VerifiedLeg[], plan: Plan | null, home: string | null): Promise<Insight[]> {
  const out: Insight[] = [];
  const { data: me } = await db.from("users").select("passport_expires, travel_programs").eq("id", u.id).maybeSingle();
  // Separate bookings at a connection.
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = legs[i], b = legs[i + 1];
    const gap = Date.parse(b.sched_dep_utc ?? "") - Date.parse(a.sched_arr_utc ?? "");
    if (a.arr_iata === b.dep_iata && gap > 0 && gap < 24 * 3600_000 && a.booking_group && b.booking_group && a.booking_group !== b.booking_group) {
      out.push({ text: `${a.flight_number} and ${b.flight_number} are on separate bookings, with ${hm(gap)} to change planes in ${a.arr_city ?? a.arr_iata}.` });
    }
  }
  // Passport against the destination's rule, for these dates (only when it's a problem).
  const fixed = plan?.kind === "existing" ? datesFromFlights(plan.trip, legs, home) : null;
  const dest = fixed ? { cc: fixed.country_code, start: fixed.start_date, end: fixed.end_date }
    : plan?.kind === "new" ? { cc: plan.country, start: plan.start, end: plan.end ?? plan.start } : null;
  if (dest?.cc && dest.cc !== home) {
    const exp = me?.passport_expires && EXPIRY_RE.test(me.passport_expires) ? me.passport_expires : null;
    if (exp) {
      const place = { name: dest.cc, formatted_address: dest.cc, country_code: dest.cc, lat: 0, lng: 0, is_country: true };
      // deno-lint-ignore no-explicit-any
      const e = (await entry(ctxFor(u), place as any).catch(() => null)) as Record<string, unknown> | null;
      const rule = parseValidity((e?.passport_validity as string) ?? null);
      if (rule) {
        const name = new Intl.DisplayNames(["en"], { type: "region" }).of(dest.cc) ?? dest.cc;
        const until = validUntil(rule, dest.start, dest.end);
        if (atCutoff(exp, rule, dest.start, dest.end)) {
          out.push({ text: `Your passport expires ${formatExpiry(exp)}, right at ${cutoffWithDate(rule, name, longDay(until))}. Check the exact date.` });
        } else if (!passportOk(exp, rule, dest.start, dest.end)) {
          out.push({ text: `Your passport expires ${formatExpiry(exp)}; ${name} needs it valid until ${longDay(until)} (${needPhrase(rule)}).` });
        }
      }
    }
  }
  const ctx = ctxFor(u);
  const usPassport = /^(us|usa|united states)/i.test(u.passport_country ?? "");
  const programs = (me?.travel_programs ?? {}) as Programs;
  const located = await locateLegs(ctx, legs);

  // Tight connections: plan B ("just in case" next flights). The connection
  // after the flight home into the US is covered by coming home below.
  const ret = home === "US" ? returnLeg(located, "US") : null;
  const plans = await Promise.all(located.slice(0, -1).map((a, i) => {
    const b = located[i + 1];
    if (a.arr_iata !== b.dep_iata || a === ret) return null;
    return planB(db, planLeg(a), planLeg(b), { usCitizen: usPassport, connCity: a.arr_city ?? a.arr_iata, destCity: b.arr_city ?? b.arr_iata })
      .catch((e) => (console.error("[flights] plan b", String(e).slice(0, 160)), null));
  }));
  for (const p of plans) if (p) out.push({ text: p.text, key: p.key, links: p.links || undefined });

  // Landing day in each city they arrive in abroad (and long layovers): Ground items for that day.
  const arrivals: LiveStop[] = [];
  located.forEach((l, i) => {
    const next = located[i + 1];
    const gapH = next ? (Date.parse(next.sched_dep_utc ?? "") - Date.parse(l.sched_arr_utc ?? "")) / 3_600_000 : Infinity;
    if (!l.arr_place?.country_code || (home && l.arr_country === home) || gapH < LONG_LAYOVER_HOURS) return;
    const day = l.sched_arr_local?.slice(0, 10) ?? l.dep_date;
    arrivals.push({
      role: next ? "connection" : "destination", city: l.arr_city ?? l.arr_iata, region: null, country_code: l.arr_place.country_code,
      lat: l.arr_place.lat, lng: l.arr_place.lng, start: day, end: day,
    });
  });
  const [cm, ...landed] = await Promise.all([
    home === "US"
      ? comingHome(db, { ctx, legs: located, usCitizen: usPassport, programs, home: await homePlace(ctx, u.home_city) }).catch((e) => {
        console.error("[flights] coming home", String(e));
        return null;
      })
      : Promise.resolve(null),
    ...arrivals.map((s) => timeout(groundForStop(db, s), 45_000, { ok: false as const, error: "timeout" })),
  ]);
  const keys = new Set<string>();
  arrivals.forEach((s, i) => {
    const r = landed[i];
    if (r.ok) for (const it of surfaced(s, r.items)) if (!keys.has(it.key)) (keys.add(it.key), out.push({ text: it.line, key: it.key }));
  });

  if (cm) {
    // One Ground line per city (its first: the model lists the biggest first),
    // and room for the customs line: qualifying lines fill at most 2 of 3.
    const cities = new Set<string>();
    const q = cm.lines.filter((l) => l.qualifies && !keys.has(l.key) && (!l.city || (!cities.has(l.city) && !!cities.add(l.city))));
    const customs = cm.lines.filter((l) => !l.qualifies).map((l) => ({ text: l.text }));
    if (!q.length) return [...out, ...customs].slice(0, 2);
    const room = customs.length ? 2 : 3;
    return [...out, ...q.map((l) => ({ text: l.text, key: l.key, links: l.links }))].slice(0, room).concat(customs).slice(0, 3);
  }
  // Customs on arrival in the US from abroad for travelers who don't live in the US (CBP data, where it exists).
  for (const l of legs) {
    if (out.length >= 2) break;
    if (l.arr_country !== "US" || !l.dep_country || l.dep_country === "US") continue;
    const line = await customsLine(db, {
      arr_iata: l.arr_iata, arr_city: l.arr_city, arr_terminal: l.arr_terminal, arr_local: l.sched_arr_local, usCitizen: usPassport, programs,
    }).catch(() => null);
    if (line) out.push({ text: line });
  }
  return out.slice(0, 2);
}

export async function insightsFor(db: Db, u: User, legs: VerifiedLeg[], plan: Plan | null, home: string | null): Promise<string[]> {
  return (await insightsDetailed(db, u, legs, plan, home)).map((i) => i.text);
}

/** Ground items told by text count as seen for this trip: alerts won't repeat them. */
export async function markSeen(db: Db, tripId: string, keys: string[]) {
  if (!keys.length) return;
  const { data } = await db.from("trips").select("seen_items").eq("id", tripId).maybeSingle();
  const now = new Date().toISOString();
  const seen = { ...((data?.seen_items ?? {}) as Record<string, string>), ...Object.fromEntries(keys.map((k) => [k, now])) };
  await db.from("trips").update({ seen_items: seen }).eq("id", tripId);
}

type Reply = (body: string, kind: string, tools?: unknown[] | null) => Promise<void>;
export const PHOTO_FAIL = "I couldn't read that photo. Try a screenshot, or type the flight number and date.";
type Pending = { id: string; legs: VerifiedLeg[]; plan: Plan | null; source: "photo" | "typed" };

async function activePending(db: Db, userId: string): Promise<Pending | null> {
  const { data } = await db.from("flight_intake_pending").select("id, legs, plan, source")
    .eq("user_id", userId).eq("status", "pending").gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data ?? null;
}

async function tripsLite(db: Db, userId: string): Promise<TripLite[]> {
  return ((await listWatchedTrips(db, userId).catch(() => [])) as TripLite[]);
}

type TripRef = {
  id: string; destination_name: string; start_date: string; end_date: string;
  country_code: string | null; open_start?: boolean; open_end?: boolean;
};
type SavedInfo = { trip_id: string; created: boolean; base: Plan | null; options?: string[] };
const legKey = (l: VerifiedLeg) => `${l.flight_number}:${l.dep_date}`;
const TRIP_REF = "id, destination_name, start_date, end_date, country_code, open_start, open_end";
/** "Dec 8–13" / "return Dec 13" / "from Dec 20". */
const tripWhen = (t: TripRef) =>
  t.open_start ? `return ${dateRangeLabel(t.end_date, t.end_date)}`
  : t.open_end ? `from ${dateRangeLabel(t.start_date, t.start_date)}`
  : dateRangeLabel(t.start_date, t.end_date);

/**
 * Write the flights onto a trip and fix its dates from them (datesFromFlights).
 */
async function attach(db: Db, user: User, trip: TripRef, legs: VerifiedLeg[], home: string | null): Promise<TripRef | null> {
  const rows = legs.map((l) => ({
    trip_id: trip.id, user_id: user.id, flight_number: l.flight_number, dep_date: l.dep_date,
    airline_iata: l.airline_iata, airline_name: l.airline_name, dep_iata: l.dep_iata, arr_iata: l.arr_iata,
    dep_city: l.dep_city, arr_city: l.arr_city, sched_dep_utc: l.sched_dep_utc, sched_dep_local: l.sched_dep_local,
    sched_arr_utc: l.sched_arr_utc, sched_arr_local: l.sched_arr_local, dep_terminal: l.dep_terminal, arr_terminal: l.arr_terminal,
    booking_group: l.booking_group, source: "text", last_checked_at: new Date().toISOString(),
  }));
  const { error } = await db.from("trip_flights").upsert(rows, { onConflict: "trip_id,flight_number,dep_date" });
  if (error) return (console.error("[flights] save failed", error.message), null);
  const d = datesFromFlights(trip, legs, home);
  const next = { start_date: d.start_date, end_date: d.end_date, open_start: !!d.open_start, open_end: !!d.open_end };
  if (next.start_date === trip.start_date && next.end_date === trip.end_date && next.open_start === !!trip.open_start && next.open_end === !!trip.open_end) return trip;
  const { error: e2 } = await db.from("trips").update(next).eq("id", trip.id);
  if (e2) console.error("[flights] trip dates", e2.message);
  return { ...trip, ...next };
}

/**
 * Every flight goes on a monitored trip, no question asked: the trip it
 * matches, or a new one (the outbound's arrival city, dates from the legs;
 * only a flight home = "your return from [City]"). Null only if the place
 * or dates can't be saved.
 */
async function autoSave(db: Db, user: User, legs: VerifiedLeg[], plan: Plan | null, home: string | null):
  Promise<{ trip: TripRef; created: boolean; row?: TripRow } | null> {
  if (!plan) return null;
  if (plan.kind === "existing") {
    const t = await attach(db, user, plan.trip, legs, home);
    return t ? { trip: t, created: false } : null;
  }
  const [start, end, open] = plan.kind === "return_only"
    ? [plan.end, plan.end, "start" as const]
    : [plan.start, plan.end ?? plan.start, plan.end ? null : ("end" as const)];
  const ctx = ctxFor(user);
  const place = await resolvePlace(ctx, [plan.city, plan.country].filter(Boolean).join(", ")).catch(() => null);
  const r = place ? await saveTrip(db, { userId: user.id, place, start, end, source: "sms", ctx, open }) : { error: "place" };
  if ("error" in r) return (console.error("[flights] trip not saved", r.error), null);
  // Keep the alert baseline snapshot running after the reply goes out.
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime?.waitUntil?.(r.snapshot);
  const t = await attach(db, user, r.trip, legs, home);
  return t ? { trip: t, created: !r.existing, row: r.trip } : null;
}

/**
 * A trip started by text was never seen in the app, so the confirmation
 * carries its top 1–2 items: the same picks as the app's brief (fixed
 * wording from data). Nothing qualifies → nothing is added.
 */
async function tripItems(db: Db, user: User, trip: TripRow, insights: string[], legs: VerifiedLeg[] = []): Promise<string[]> {
  const place: Place = {
    name: trip.destination_name, formatted_address: trip.formatted_address ?? trip.destination_name,
    country_code: trip.country_code, lat: trip.latitude, lng: trip.longitude, is_country: false,
  } as Place;
  const work = (async () => {
    const [{ data: me }, e] = await Promise.all([
      db.from("users").select("passport_expires").eq("id", user.id).maybeSingle(),
      entry(ctxFor(user), place).catch(() => null) as Promise<Record<string, unknown> | null>,
    ]);
    const r = await buildBrief(db, {
      place, start: trip.start_date, end: trip.end_date, firstName: "", timeOfDay: "",
      entry: e?.ok
        ? { statusLabel: e.status, maxStayDays: e.max_stay_days, passportValidity: e.passport_validity, arrivalFormality: e.arrival_form }
        : null,
      currency: null,
      passport: { country: user.passport_country, expires: me?.passport_expires ?? null },
      legs,
    });
    const saidPassport = insights.some((x) => /passport/i.test(x));
    return r.picked
      // Only the flight home is known: they're already there, so entry and arrival items don't apply.
      .filter((c) => !trip.open_start || ["ground", "events", "holidays", "exit"].includes(c.source))
      .filter((c) => !(saidPassport && c.source === "passport"))
      .map((c) => c.text).slice(0, 2);
  })();
  const timeout = new Promise<string[]>((res) => setTimeout(() => res([]), 8000));
  return await Promise.race([work.catch((e) => (console.error("[flights] trip items", String(e)), [])), timeout]);
}

async function rememberSaved(db: Db, user: User, legs: VerifiedLeg[], source: "photo" | "typed", info: SavedInfo) {
  await db.from("flight_intake_pending").insert({
    user_id: user.id, legs, source, status: "saved", plan: { saved: info },
    expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
  });
}

/** New legs (merged with flights still waiting) → saved automatically, or one question. */
async function readAndConfirm(
  db: Db, user: User, pending: Pending | null, wants: WantedLeg[], group: string | null, source: "photo" | "typed", reply: Reply,
  tools: unknown[] | null = null,
) {
  const { ok, problems } = await verifyLegs(wants, group);
  const merged = new Map<string, VerifiedLeg>();
  for (const l of [...(pending?.legs ?? []), ...ok]) merged.set(legKey(l), l);
  const legs = [...merged.values()].sort((a, b) => String(a.sched_dep_utc).localeCompare(String(b.sched_dep_utc)));
  const home = await homeCountry(user);
  const plan = planTrip(legs, await tripsLite(db, user.id), home);
  const detailed = legs.length ? await insightsDetailed(db, user, legs, plan, home).catch(() => [] as Insight[]) : [];
  const insights = detailed.map((i) => i.text);
  if (pending) await db.from("flight_intake_pending").update({ status: "discarded" }).eq("id", pending.id);
  const saved = legs.length ? await autoSave(db, user, legs, plan, home) : null;
  if (saved) {
    await rememberSaved(db, user, legs, source, { trip_id: saved.trip.id, created: saved.created, base: plan });
    await markSeen(db, saved.trip.id, detailed.flatMap((i) => (i.key ? [i.key] : [])));
    const items = saved.created && saved.row ? await tripItems(db, user, { ...saved.row, ...saved.trip }, insights, legs) : [];
    await reply(savedText(legs, problems, insights, savedLine(saved.trip, saved.created), items), "flight_intake", tools);
    await sendLinks(detailed, reply);
    return;
  }
  if (legs.length) await db.from("flight_intake_pending").insert({ user_id: user.id, legs, plan, source });
  await reply(confirmText(legs, problems, plan, insights), "flight_intake", tools);
  await sendLinks(detailed, reply);
}

/** Plan B status links, as a second short bubble, for the insights the reply showed. */
async function sendLinks(detailed: Insight[], reply: Reply) {
  const links = detailed.slice(0, SHOWN_INSIGHTS).map((i) => i.links).filter(Boolean).join("\n");
  if (links) await reply(links, "flight_intake_links");
}

/** "wrong" after an automatic save: take the flights off, ask which trip. */
async function undoSaved(db: Db, user: User, row: { id: string; legs: VerifiedLeg[]; plan: { saved: SavedInfo } }, reply: Reply) {
  const info = row.plan.saved;
  for (const l of row.legs) {
    await db.from("trip_flights").delete().eq("trip_id", info.trip_id).eq("flight_number", l.flight_number).eq("dep_date", l.dep_date);
  }
  if (info.created) {
    const { count } = await db.from("trip_flights").select("id", { count: "exact", head: true }).eq("trip_id", info.trip_id);
    if (!count) await db.from("trips").update({ status: "removed" }).eq("id", info.trip_id);
  }
  const trips = (await tripsLite(db, user.id)).filter((t) => t.id !== info.trip_id).slice(0, 4);
  await db.from("flight_intake_pending").update({ status: "picking", plan: { saved: { ...info, options: trips.map((t) => t.id) } } })
    .eq("id", row.id);
  const it = row.legs.length > 1 ? "them" : "it";
  const list = trips.map((t, i) => `${i + 1} for ${t.destination_name} (${tripWhen(t)})`).join(", ");
  await reply(
    trips.length
      ? `Okay, I took ${it} off. Which trip is it for? Reply ${list}, or NEW for a new trip.`
      : `Okay, I took ${it} off. Reply NEW and I'll set up a new trip for ${it}, or text me the city and dates.`,
    "flight_intake",
  );
}

/** Answer to "which trip?": a number, or NEW. */
async function pickTrip(db: Db, user: User, row: { id: string; legs: VerifiedLeg[]; source: "photo" | "typed"; plan: { saved: SavedInfo } }, text: string, reply: Reply): Promise<boolean> {
  const info = row.plan.saved;
  const home = await homeCountry(user);
  const n = /^\s*(\d)\s*$/.exec(text)?.[1];
  if (n && info.options?.[Number(n) - 1]) {
    const { data: t } = await db.from("trips").select(TRIP_REF).eq("id", info.options[Number(n) - 1]).maybeSingle();
    const trip = t ? await attach(db, user, t, row.legs, home) : null;
    if (!trip) return false;
    await db.from("flight_intake_pending").update({ status: "saved", plan: { saved: { trip_id: trip.id, created: false, base: info.base } } }).eq("id", row.id);
    await reply(savedLine(trip, false), "flight_intake");
    return true;
  }
  if (!/^\s*new( trip)?\s*[.!]*$/i.test(text)) return false;
  const base = info.base;
  const saved = base && base.kind !== "existing" ? await autoSave(db, user, row.legs, base, home) : null;
  if (saved) {
    await db.from("flight_intake_pending").update({ status: "saved", plan: { saved: { trip_id: saved.trip.id, created: saved.created, base } } }).eq("id", row.id);
    const items = saved.created && saved.row ? await tripItems(db, user, { ...saved.row, ...saved.trip }, [], row.legs) : [];
    await reply([savedLine(saved.trip, saved.created), ...items].join("\n"), "flight_intake");
    return true;
  }
  await db.from("flight_intake_pending").update({ status: "discarded" }).eq("id", row.id);
  await reply("Text me the city and dates of the trip and I'll set it up.", "flight_intake");
  return true;
}

/** YES to a pending question (only asked when saving on its own failed). */
async function commit(db: Db, user: User, p: Pending, reply: Reply) {
  const saved = await autoSave(db, user, p.legs, p.plan, await homeCountry(user));
  if (!saved) {
    await reply("I couldn't set up a trip from these flights. Text me the city and dates and I'll start watching it.", "flight_intake");
    return;
  }
  await db.from("flight_intake_pending").update({
    status: "saved", plan: { saved: { trip_id: saved.trip.id, created: saved.created, base: p.plan } },
    expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
  }).eq("id", p.id);
  await reply(savedLine(saved.trip, saved.created), "flight_intake");
}

export async function handleFlightIntake(db: Db, user: User, text: string, mediaUrl: string | null, reply: Reply): Promise<boolean> {
  const pending = await activePending(db, user.id);

  if (mediaUrl) {
    const t0 = Date.now();
    const read = await readFlightImage(mediaUrl);
    // What happened at each step (no image content), kept with the reply in messages.tools.
    const log = [{ name: "photo_read", ok: read.legs.length > 0, ms: Date.now() - t0, input: read.diag ?? {} }];
    console.log("[flights] photo", JSON.stringify(log[0]));
    if (!read.legs.length) {
      if (text && !read.diag?.error) return false; // a non-flight picture with a question: the assistant answers the question
      await reply(PHOTO_FAIL, "flight_intake", log);
      return true;
    }
    if (!(await hasAccessFresh(db, user.id).catch(() => false))) {
      await reply(subscribeLine(), "subscription", log);
      return true;
    }
    await readAndConfirm(db, user, pending, read.legs, read.group, "photo", reply, log);
    return true;
  }

  // "wrong" after an automatic save, or the answer to "which trip?".
  const { data: savedRow } = await db.from("flight_intake_pending").select("id, legs, plan, source, status")
    .eq("user_id", user.id).in("status", ["saved", "picking"]).gt("expires_at", new Date().toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (savedRow?.status === "saved" && isWrong(text)) {
    await undoSaved(db, user, savedRow, reply);
    return true;
  }
  if (savedRow?.status === "picking" && (await pickTrip(db, user, savedRow, text, reply))) return true;

  if (!text) return false;

  if (pending && isYes(text)) {
    await commit(db, user, pending, reply);
    return true;
  }
  if (pending && isNo(text)) {
    await db.from("flight_intake_pending").update({ status: "discarded" }).eq("id", pending.id);
    await reply("Okay, I didn't save them. Send the flight number and date, like DL1234 Dec 15, or another screenshot.", "flight_intake");
    return true;
  }

  const typed = parseTypedFlights(text);
  if (typed) {
    // Flights go on a monitored trip: without access, say where to subscribe (before any paid flight lookups).
    if (!(await hasAccessFresh(db, user.id).catch(() => false))) {
      await reply(subscribeLine(), "subscription");
      return true;
    }
    await readAndConfirm(db, user, pending, typed, null, pending?.source ?? "typed", reply);
    return true;
  }

  // Flights home only: a short reply with the day they got there.
  if (pending?.plan?.kind === "return_only" && text.length <= 30) {
    let start = parseDate(text);
    if (start && start > pending.plan.end) start = `${Number(start.slice(0, 4)) - 1}${start.slice(4)}`; // "Dec 1" = this past Dec 1
    if (start && start <= pending.plan.end) {
      const plan: Plan = { kind: "new", city: pending.plan.city, country: pending.plan.country, start, end: pending.plan.end };
      if (await saveFromPending(db, user, pending, plan, reply)) return true;
      await db.from("flight_intake_pending").update({ plan }).eq("id", pending.id);
      await reply(confirmText(pending.legs, [], plan), "flight_intake");
      return true;
    }
  }
  // Waiting for the date they leave: a short reply that's just a date.
  if (pending?.plan?.kind === "new" && !pending.plan.end && text.length <= 30) {
    const end = parseDate(text);
    if (end && end >= pending.plan.start) {
      const plan: Plan = { ...pending.plan, end };
      if (await saveFromPending(db, user, pending, plan, reply)) return true;
      await db.from("flight_intake_pending").update({ plan }).eq("id", pending.id);
      await reply(confirmText(pending.legs, [], plan), "flight_intake");
      return true;
    }
  }
  return false;
}

/** A pending question was answered with the missing date: save now. */
async function saveFromPending(db: Db, user: User, pending: Pending, plan: Plan, reply: Reply): Promise<boolean> {
  const home = await homeCountry(user);
  const saved = await autoSave(db, user, pending.legs, plan, home);
  if (!saved) return false;
  await db.from("flight_intake_pending").update({
    status: "saved", plan: { saved: { trip_id: saved.trip.id, created: saved.created, base: plan } },
    expires_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
  }).eq("id", pending.id);
  await reply(savedLine(saved.trip, saved.created), "flight_intake");
  return true;
}
