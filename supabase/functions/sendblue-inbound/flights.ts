// Flight intake inside the texting assistant. Returns true when it handled
// the message (the assistant doesn't answer it then).

import {
  confirmText, isNo, isYes, parseDate, parseTypedFlights, type Plan, planTrip, readFlightImage, type TripLite,
  type VerifiedLeg, verifyLegs, type WantedLeg,
} from "../_shared/flightIntake.ts";
import { dateRangeLabel, listWatchedTrips, saveTrip } from "../_shared/trips.ts";
import { resolvePlace, type ToolContext } from "../_shared/tripTools.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
type User = { id: string; home_city: string | null; passport_country: string | null };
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
  const plan = planTrip(legs, await tripsLite(db, user.id));
  if (pending) await db.from("flight_intake_pending").update({ status: "discarded" }).eq("id", pending.id);
  if (legs.length) await db.from("flight_intake_pending").insert({ user_id: user.id, legs, plan, source });
  await reply(confirmText(legs, problems, plan), "flight_intake");
}

async function commit(db: Db, user: User, p: Pending, reply: Reply) {
  let trip: { id: string; destination_name: string; start_date: string; end_date: string } | null = null;
  if (p.plan?.kind === "existing") trip = p.plan.trip;
  else if (p.plan?.kind === "new" && p.plan.end) {
    const ctx: ToolContext = { passport: user.passport_country, homeCity: user.home_city, homeTimeZone: null, placeCache: new Map() };
    const place = await resolvePlace(ctx, [p.plan.city, p.plan.country].filter(Boolean).join(", "));
    const r = place ? await saveTrip(db, { userId: user.id, place, start: p.plan.start, end: p.plan.end, source: "sms", ctx }) : { error: "place" };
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
