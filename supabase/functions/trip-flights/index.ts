// trip-flights — add, list and remove the flight legs on a watched trip.
//
//   { action: "add", trip_id, flight_number, date }   typed flight
//   { action: "add", trip_id, boarding_pass }         raw barcode text (BCBP)
//   { action: "list", trip_id }
//   { action: "remove", trip_id, id }
//   { action: "probe" } + x-sync-secret               ops check of the AeroDataBox key
//
// Every leg is looked up in AeroDataBox before it's saved, so the times,
// airports and terminals come from flight data, not from what was typed.

import { canonicalIata } from "../_shared/airportCodes.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.54.0";
import { adbChannel, AdbError, adbGet, flightStatus, type AdbFlight } from "../_shared/aerodatabox.ts";
import { hashPnr, julianToDate, parseBcbp } from "../_shared/bcbp.ts";
import { adminClient, sendblueGetMessage } from "../_shared/sendblue.ts";
import { confirmText, datesFromFlights, parseTypedFlights, planTrip, readFlightBytes, readFlightImage, savedLine, savedText, SHOWN_INSIGHTS, type TripLite, verifyLegs } from "../_shared/flightIntake.ts";
import { homeCountry, insightsDetailed, insightsFor } from "../sendblue-inbound/flights.ts";
import { listWatchedTrips } from "../_shared/trips.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-sync-secret",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const FLIGHT_RE = /^([A-Z0-9]{2})\s*0*(\d{1,4}[A-Z]?)$/;
export function normalizeFlight(s: string): string | null {
  const m = FLIGHT_RE.exec(String(s ?? "").toUpperCase().trim());
  return m ? `${m[1]}${m[2]}` : null;
}

/** "2026-12-15 18:10-05:00" → keep as published; Postgres gets the UTC. */
function row(f: AdbFlight) {
  return {
    airline_iata: f.airline?.iata ?? null,
    airline_name: f.airline?.name ?? null,
    dep_iata: f.departure.airport?.iata ?? "",
    arr_iata: f.arrival.airport?.iata ?? "",
    dep_city: f.departure.airport?.municipalityName ?? null,
    arr_city: f.arrival.airport?.municipalityName ?? null,
    sched_dep_utc: f.departure.scheduledTime?.utc ? new Date(f.departure.scheduledTime.utc.replace(" ", "T")).toISOString() : null,
    sched_dep_local: f.departure.scheduledTime?.local ?? null,
    sched_arr_utc: f.arrival.scheduledTime?.utc ? new Date(f.arrival.scheduledTime.utc.replace(" ", "T")).toISOString() : null,
    sched_arr_local: f.arrival.scheduledTime?.local ?? null,
    dep_terminal: f.departure.terminal ?? null,
    arr_terminal: f.arrival.terminal ?? null,
    last_status: f,
    last_checked_at: new Date().toISOString(),
  };
}

const view = (r: Record<string, unknown>) => ({
  id: r.id, flight_number: r.flight_number, airline: r.airline_name, dep_date: r.dep_date,
  from: r.dep_iata, to: r.arr_iata, from_city: r.dep_city, to_city: r.arr_city,
  departs: r.sched_dep_local, arrives: r.sched_arr_local, dep_terminal: r.dep_terminal, arr_terminal: r.arr_terminal,
  same_ticket_group: r.booking_group ? String(r.booking_group).slice(0, 4) : null, source: r.source,
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const body = await req.json().catch(() => ({}));
  const db = adminClient();

  // Ops: confirm the AeroDataBox key works and returns terminals.
  if (body?.action === "probe") {
    const secret = Deno.env.get("SYNC_SECRET");
    if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
    try {
      const legs = await flightStatus(String(body.flight_number ?? "DL1"), String(body.date ?? new Date().toISOString().slice(0, 10)));
      return json({ ok: true, channel: adbChannel(), legs: legs.map((f) => ({ number: f.number, status: f.status, from: f.departure.airport?.iata, to: f.arrival.airport?.iata, dep: f.departure.scheduledTime?.local, dep_terminal: f.departure.terminal ?? null, arr_terminal: f.arrival.terminal ?? null })) });
    } catch (e) {
      return json({ ok: false, channel: adbChannel(), error: String((e as Error).message ?? e) }, 502);
    }
  }

  // Ops: an airport's departures board (AeroDataBox), e.g. to find real
  // connections. { action: "departures", iata, date, from: "HH:mm", to: "HH:mm" } (max 12h).
  if (body?.action === "departures") {
    const secret = Deno.env.get("SYNC_SECRET");
    if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
    const iata = canonicalIata(String(body.iata ?? "")), date = String(body.date ?? ""), from = String(body.from ?? ""), to = String(body.to ?? "");
    if (!/^[A-Z]{3}$/.test(iata) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) return json({ error: "iata, date, from, to" }, 400);
    try {
      // deno-lint-ignore no-explicit-any
      const r = (await adbGet(`/flights/airports/iata/${iata}/${date}T${from}/${date}T${to}?direction=Departure&withLeg=true&withCodeshared=false&withCancelled=false&withCargo=false&withPrivate=false&withLocation=false`)) as any;
      // deno-lint-ignore no-explicit-any
      const deps = (r?.departures ?? []).map((f: any) => ({
        number: String(f.number ?? "").replace(/\s+/g, ""), to: f.arrival?.airport?.iata ?? null,
        dep: f.departure?.scheduledTime?.local ?? null, terminal: f.departure?.terminal ?? null,
      }));
      return json({ ok: true, departures: deps });
    } catch (e) {
      return json({ ok: false, error: String((e as Error).message ?? e).slice(0, 300) }, 502);
    }
  }

  // Ops: dry run of text intake (what Travis would reply). Saves and sends nothing.
  // Ops: re-read a photo texted earlier (by its Sendblue message handle) and
  // show the reply Travis would send now. Reads and looks up only; saves nothing.
  if (body?.action === "media_rerun") {
    const secret = Deno.env.get("SYNC_SECRET");
    if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
    try {
      const msg = await sendblueGetMessage(String(body.message_handle ?? ""));
      const mediaUrl = typeof msg?.media_url === "string" ? msg.media_url : null;
      if (!mediaUrl) return json({ error: "no media_url for that message", found: !!msg, keys: msg ? Object.keys(msg) : [] }, 404);
      const read = await readFlightImage(mediaUrl);
      const { data: u } = await db.from("users").select("id, home_city, passport_country").eq("id", String(body.user_id ?? "")).maybeSingle();
      const { ok, problems } = await verifyLegs(read.legs, read.group);
      const home = u ? await homeCountry(u) : null;
      const trips = u ? ((await listWatchedTrips(db, u.id).catch(() => [])) as TripLite[]) : [];
      const plan = planTrip(ok, trips, home);
      const insights = u && ok.length ? await insightsFor(db, u, ok, plan, home).catch(() => []) : [];
      // The line an automatic save would add (preview only).
      const preview = plan?.kind === "existing" ? savedLine(datesFromFlights(plan.trip, ok, home), false)
        : plan?.kind === "new" ? savedLine({ destination_name: plan.city, start_date: plan.start, end_date: plan.end ?? plan.start, open_end: !plan.end }, true)
        : plan?.kind === "return_only" ? savedLine({ destination_name: plan.city, start_date: plan.end, end_date: plan.end, open_start: true }, true)
        : null;
      return json({
        service: msg?.service ?? null,
        diag: read.diag,
        read: { kind: read.kind, legs: read.legs },
        plan,
        reply: ok.length && preview ? savedText(ok, problems, insights, preview) : confirmText(ok, problems, plan, insights),
      });
    } catch (e) {
      return json({ error: String((e as Error).message ?? e).slice(0, 300) }, 502);
    }
  }

  // Ops dry run of the full flight reply with Ground + Coming home, optionally
  // with another home city (e.g. "Tampa, FL"). Saves nothing except the
  // Ground search cache.
  if (body?.action === "reply_preview") {
    const secret = Deno.env.get("SYNC_SECRET");
    if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
    try {
      const wants = parseTypedFlights(String(body.text ?? "")) ?? [];
      const { ok, problems } = await verifyLegs(wants, null);
      const { data: u0 } = await db.from("users").select("id, home_city, passport_country").eq("id", String(body.user_id ?? "")).maybeSingle();
      if (!u0) return json({ error: "user not found" }, 404);
      const u = { ...u0, home_city: body.home_city ? String(body.home_city) : u0.home_city };
      const home = await homeCountry(u);
      const trips = (await listWatchedTrips(db, u.id).catch(() => [])) as TripLite[];
      const plan = planTrip(ok, trips, home);
      const t0 = Date.now();
      const insights = await insightsDetailed(db, u, ok, plan, home);
      const preview = plan?.kind === "existing" ? savedLine(datesFromFlights(plan.trip, ok, home), false)
        : plan?.kind === "new" ? savedLine({ destination_name: plan.city, start_date: plan.start, end_date: plan.end ?? plan.start, open_end: !plan.end }, true)
        : plan?.kind === "return_only" ? savedLine({ destination_name: plan.city, start_date: plan.end, end_date: plan.end, open_start: true }, true)
        : null;
      const { data: checks } = await db.from("ground_live_checks").select("place_key, start_date, end_date, ok, items, rejected, searches, error, checked_at")
        .gte("checked_at", new Date(t0 - 60_000).toISOString()).order("checked_at");
      return json({
        home_city: u.home_city, plan, insights, ms: Date.now() - t0, ground_checks: checks,
        reply: ok.length && preview ? savedText(ok, problems, insights.map((i) => i.text), preview) : confirmText(ok, problems, plan, insights.map((i) => i.text)),
        // Second bubble (plan B status links), as the intake reply sends it.
        links: insights.slice(0, SHOWN_INSIGHTS).map((i) => i.links).filter(Boolean).join("\n") || null,
      });
    } catch (e) {
      return json({ error: String((e as Error).message ?? e).slice(0, 300) }, 502);
    }
  }

  if (body?.action === "intake_preview") {
    const secret = Deno.env.get("SYNC_SECRET");
    if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
    try {
      const read = body.image_base64
        ? await readFlightBytes(Uint8Array.from(atob(String(body.image_base64)), (c) => c.charCodeAt(0)), String(body.media_type ?? "image/png"))
        : { legs: parseTypedFlights(String(body.text ?? "")) ?? [], group: null, kind: "typed" as const };
      const { ok, problems } = await verifyLegs(read.legs, read.group);
      const trips = body.user_id ? ((await listWatchedTrips(db, String(body.user_id)).catch(() => [])) as TripLite[]) : [];
      const plan = planTrip(ok, trips);
      return json({ read: { kind: read.kind, legs: read.legs, same_ticket_marker: !!read.group }, plan, reply: confirmText(ok, problems, plan) });
    } catch (e) {
      return json({ error: String((e as Error).message ?? e) }, 502);
    }
  }

  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: auth } = await asUser.auth.getUser();
  if (!auth?.user) return json({ error: "sign in required" }, 401);
  const { data: user } = await db.from("users").select("id").eq("auth_id", auth.user.id).maybeSingle();
  if (!user) return json({ error: "profile not found" }, 404);

  const { data: trip } = await db.from("trips").select("id, user_id, start_date, end_date, destination_name")
    .eq("id", body?.trip_id ?? "").eq("user_id", user.id).maybeSingle();
  if (!trip) return json({ error: "trip not found" }, 404);

  const list = async () => {
    const { data } = await db.from("trip_flights").select("*").eq("trip_id", trip.id).order("sched_dep_utc", { ascending: true });
    return (data ?? []).map(view);
  };

  if (body.action === "list") return json({ flights: await list() });

  if (body.action === "remove") {
    await db.from("trip_flights").delete().eq("trip_id", trip.id).eq("id", body.id ?? "");
    return json({ flights: await list() });
  }

  if (body.action !== "add") return json({ error: "unknown action" }, 400);

  // What to look up: one typed flight, or every leg on a boarding pass.
  type Want = { number: string; date: string; from?: string; to?: string; group: string | null; source: "flight_number" | "boarding_pass" };
  const wants: Want[] = [];
  if (body.boarding_pass) {
    const p = parseBcbp(String(body.boarding_pass));
    if (!p) return json({ error: "That barcode isn't a boarding pass Travis can read. Add the flight number and date instead." }, 422);
    const salt = Deno.env.get("SYNC_SECRET") ?? "travis";
    for (const l of p.legs) {
      const number = normalizeFlight(l.flightNumber);
      if (!number) continue;
      wants.push({ number, date: julianToDate(l.julianDay), from: l.from, to: l.to, group: l.pnr ? await hashPnr(l.pnr, salt) : null, source: "boarding_pass" });
    }
  } else {
    const number = normalizeFlight(body.flight_number);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date ?? "")) ? String(body.date) : null;
    if (!number || !date) return json({ error: "Add a flight number like DL1234 and the departure date." }, 422);
    wants.push({ number, date, from: body.from ? String(body.from).toUpperCase() : undefined, group: null, source: "flight_number" });
  }

  const added: unknown[] = [];
  const problems: { flight: string; date: string; error: string; choices?: { from: string; to: string; departs: string }[] }[] = [];
  for (const w of wants) {
    let legs: AdbFlight[];
    try {
      legs = await flightStatus(w.number, w.date);
    } catch (e) {
      problems.push({ flight: w.number, date: w.date, error: e instanceof AdbError && e.status === 401 ? "flight lookup unavailable" : "flight lookup failed" });
      continue;
    }
    // A flight number can have several legs (e.g. TPA→ATL→LIS); pick the one asked for.
    const match = legs.filter((f) => (!w.from || f.departure.airport?.iata === w.from) && (!w.to || f.arrival.airport?.iata === w.to));
    if (!match.length) {
      problems.push({ flight: w.number, date: w.date, error: legs.length ? "no leg matches those airports" : "no such flight on that date" });
      continue;
    }
    if (match.length > 1) {
      problems.push({
        flight: w.number, date: w.date, error: "this flight has more than one leg; pick where you board",
        choices: match.map((f) => ({ from: f.departure.airport?.iata ?? "", to: f.arrival.airport?.iata ?? "", departs: f.departure.scheduledTime?.local ?? "" })),
      });
      continue;
    }
    const r = { trip_id: trip.id, user_id: user.id, flight_number: w.number, dep_date: w.date, booking_group: w.group, source: w.source, ...row(match[0]) };
    const { data, error } = await db.from("trip_flights").upsert(r, { onConflict: "trip_id,flight_number,dep_date" }).select("*").single();
    if (error) problems.push({ flight: w.number, date: w.date, error: "couldn't save" });
    else added.push(view(data));
  }
  return json({ added, problems, flights: await list() }, added.length || !problems.length ? 200 : 422);
});
