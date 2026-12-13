// Flight intake inside the texting assistant. Returns true when it handled
// the message (the assistant doesn't answer it then).

import {
  confirmText, isNo, isYes, parseDate, parseTypedFlights, type Plan, planTrip, readFlightImage, type TripLite,
  type VerifiedLeg, verifyLegs, type WantedLeg,
} from "../_shared/flightIntake.ts";
import { dateRangeLabel, listWatchedTrips, saveTrip } from "../_shared/trips.ts";
import { entry, resolvePlace, type ToolContext } from "../_shared/tripTools.ts";
import { customsLine, type Programs } from "../_shared/customs.ts";
import { atCutoff, cutoffWithDate, EXPIRY_RE, formatExpiry, needPhrase, parseValidity, passportOk, validUntil } from "../_shared/passportRules.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
type User = { id: string; home_city: string | null; passport_country: string | null };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDay = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;
const ctxFor = (u: User): ToolContext => ({ passport: u.passport_country, homeCity: u.home_city, homeTimeZone: null, placeCache: new Map() });

async function homeCountry(u: User): Promise<string | null> {
  if (!u.home_city) return null;
  return (await resolvePlace(ctxFor(u), u.home_city).catch(() => null))?.country_code ?? null;
}

const hm = (ms: number) => `${Math.floor(ms / 3600_000)}h ${Math.round((ms % 3600_000) / 60_000)}m`;

/**
 * Up to 2 facts for THIS traveler and THESE flights, computed from data.
 * Nothing qualifies → nothing is said. (Customs wait at the arrival hour and
 * Customs at US arrival airports uses CBP data + their travel programs.)
 */
export async function insightsFor(db: Db, u: User, legs: VerifiedLeg[], plan: Plan | null, home: string | null): Promise<string[]> {
  const out: string[] = [];
  const { data: me } = await db.from("users").select("passport_expires, travel_programs").eq("id", u.id).maybeSingle();
  // Separate bookings at a connection.
  for (let i = 0; i + 1 < legs.length; i++) {
    const a = legs[i], b = legs[i + 1];
    const gap = Date.parse(b.sched_dep_utc ?? "") - Date.parse(a.sched_arr_utc ?? "");
    if (a.arr_iata === b.dep_iata && gap > 0 && gap < 24 * 3600_000 && a.booking_group && b.booking_group && a.booking_group !== b.booking_group) {
      out.push(`${a.flight_number} and ${b.flight_number} are on separate bookings, with ${hm(gap)} to change planes in ${a.arr_city ?? a.arr_iata}.`);
    }
  }
  // Passport against the destination's rule, for these dates (only when it's a problem).
  const dest = plan?.kind === "existing" ? { cc: plan.trip.country_code, start: plan.trip.start_date, end: plan.trip.end_date }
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
          out.push(`Your passport expires ${formatExpiry(exp)}, right at ${cutoffWithDate(rule, name, longDay(until))}. Check the exact date.`);
        } else if (!passportOk(exp, rule, dest.start, dest.end)) {
          out.push(`Your passport expires ${formatExpiry(exp)}; ${name} needs it valid until ${longDay(until)} (${needPhrase(rule)}).`);
        }
      }
    }
  }
  // Customs on arrival in the US from abroad (CBP data, where it exists).
  const usPassport = /^(us|usa|united states)/i.test(u.passport_country ?? "");
  for (const l of legs) {
    if (out.length >= 2) break;
    if (l.arr_country !== "US" || !l.dep_country || l.dep_country === "US") continue;
    const line = await customsLine(db, {
      arr_iata: l.arr_iata, arr_city: l.arr_city, arr_terminal: l.arr_terminal, arr_local: l.sched_arr_local,
      usCitizen: usPassport, programs: (me?.travel_programs ?? {}) as Programs,
    }).catch(() => null);
    if (line) out.push(line);
  }
  return out.slice(0, 2);
}
type Reply = (body: string, kind: string) => Promise<void>;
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

/** New legs (merged with flights still waiting for a YES) → "Here's what I read". */
async function readAndConfirm(db: Db, user: User, pending: Pending | null, wants: WantedLeg[], group: string | null, source: "photo" | "typed", reply: Reply) {
  const { ok, problems } = await verifyLegs(wants, group);
  const key = (l: VerifiedLeg) => `${l.flight_number}:${l.dep_date}`;
  const merged = new Map<string, VerifiedLeg>();
  for (const l of [...(pending?.legs ?? []), ...ok]) merged.set(key(l), l);
  const legs = [...merged.values()].sort((a, b) => String(a.sched_dep_utc).localeCompare(String(b.sched_dep_utc)));
  const home = await homeCountry(user);
  const plan = planTrip(legs, await tripsLite(db, user.id), home);
  const insights = legs.length ? await insightsFor(db, user, legs, plan, home).catch(() => []) : [];
  if (pending) await db.from("flight_intake_pending").update({ status: "discarded" }).eq("id", pending.id);
  if (legs.length) await db.from("flight_intake_pending").insert({ user_id: user.id, legs, plan, source });
  await reply(confirmText(legs, problems, plan, insights), "flight_intake");
}

async function commit(db: Db, user: User, p: Pending, reply: Reply) {
  let trip: { id: string; destination_name: string; start_date: string; end_date: string } | null = null;
  if (p.plan?.kind === "existing") trip = p.plan.trip;
  else if ((p.plan?.kind === "new" && p.plan.end) || p.plan?.kind === "return_only") {
    const ctx = ctxFor(user);
    const today = new Date().toISOString().slice(0, 10);
    const start = p.plan.kind === "new" ? p.plan.start : (p.plan.end < today ? p.plan.end : today);
    const end = p.plan.kind === "new" ? p.plan.end! : p.plan.end;
    const place = await resolvePlace(ctx, [p.plan.city, p.plan.country].filter(Boolean).join(", "));
    const r = place ? await saveTrip(db, { userId: user.id, place, start, end, source: "sms", ctx }) : { error: "place" };
    if ("error" in r) {
      await reply(`I couldn't set up a ${p.plan.city} trip from these flights. Text me the city and dates and I'll start watching it.`, "flight_intake");
      return;
    }
    trip = r.trip;
  }
  if (!trip) {
    await reply("Send your return flight or the date you leave, and I'll set up the trip.", "flight_intake");
    return;
  }
  const rows = p.legs.map((l) => ({
    trip_id: trip!.id, user_id: user.id, flight_number: l.flight_number, dep_date: l.dep_date,
    airline_iata: l.airline_iata, airline_name: l.airline_name, dep_iata: l.dep_iata, arr_iata: l.arr_iata,
    dep_city: l.dep_city, arr_city: l.arr_city, sched_dep_utc: l.sched_dep_utc, sched_dep_local: l.sched_dep_local,
    sched_arr_utc: l.sched_arr_utc, sched_arr_local: l.sched_arr_local, dep_terminal: l.dep_terminal, arr_terminal: l.arr_terminal,
    booking_group: l.booking_group, source: "text", last_checked_at: new Date().toISOString(),
  }));
  const { error } = await db.from("trip_flights").upsert(rows, { onConflict: "trip_id,flight_number,dep_date" });
  if (error) {
    console.error("[flights] save failed", error.message);
    await reply("Something went wrong saving those flights. Send them again in a minute.", "flight_intake");
    return;
  }
  await db.from("flight_intake_pending").update({ status: "confirmed" }).eq("id", p.id);
  const n = p.legs.map((l) => l.flight_number).join(", ");
  await reply(`Saved ${n} to your ${trip.destination_name} trip, ${dateRangeLabel(trip.start_date, trip.end_date)}.`, "flight_intake");
}

export async function handleFlightIntake(db: Db, user: User, text: string, mediaUrl: string | null, reply: Reply): Promise<boolean> {
  const pending = await activePending(db, user.id);

  if (mediaUrl) {
    let read;
    try {
      read = await readFlightImage(mediaUrl);
    } catch (e) {
      console.error("[flights] image read failed", String(e).slice(0, 200));
      await reply("I couldn't open that picture. Send it again, or text the flight number and date, like DL1234 Dec 15.", "flight_intake");
      return true;
    }
    if (!read.legs.length) {
      if (text) return false; // a picture with a question: let the assistant answer the question
      await reply("I couldn't find flight details in that picture. Send a screenshot of your booking confirmation, or the flight number and date, like DL1234 Dec 15.", "flight_intake");
      return true;
    }
    await readAndConfirm(db, user, pending, read.legs, read.group, "photo", reply);
    return true;
  }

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
    await readAndConfirm(db, user, pending, typed, null, pending?.source ?? "typed", reply);
    return true;
  }

  // Flights home only: a short reply with the day they got there.
  if (pending?.plan?.kind === "return_only" && text.length <= 30) {
    let start = parseDate(text);
    if (start && start > pending.plan.end) start = `${Number(start.slice(0, 4)) - 1}${start.slice(4)}`; // "Dec 1" = this past Dec 1
    if (start && start <= pending.plan.end) {
      const plan: Plan = { kind: "new", city: pending.plan.city, country: pending.plan.country, start, end: pending.plan.end };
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
      await db.from("flight_intake_pending").update({ plan }).eq("id", pending.id);
      await reply(confirmText(pending.legs, [], plan), "flight_intake");
      return true;
    }
  }
  return false;
}
