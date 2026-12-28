// flight-watch — watches the flights on watched trips (step 2 of "What this changes").
//
//   pg_cron every 10 min (x-sync-secret): poll flights that are due.
//   AeroDataBox webhook (?token=…): live updates in the final 24 h.
//
// Changes are recorded in flight_events. When a delay or cancellation breaks
// a connection on the trip, a "What this changes" alert (urgent) is queued and
// trip-alerts is asked to deliver it right away (it applies ALERTS_MODE).

import { adbRequest, flightStatus, type AdbFlight } from "../_shared/aerodatabox.ts";
import { diffFlight, type FlightEvent, nextCheck, pickLeg, refreshColumns, type StoredFlight } from "../_shared/flightWatch.ts";
import { adminClient } from "../_shared/sendblue.ts";
import { usersWithAccess } from "../_shared/billing.ts";
import { locateLegs, planLeg, type StopLeg } from "../_shared/comingHome.ts";
import { connectionBroken, requiredMin } from "../_shared/planB.ts";
import type { ToolContext } from "../_shared/tripTools.ts";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
type Db = any;
type Row = StoredFlight & { trip_id: string; user_id: string; webhook_id: string | null };

const COLS = "id, trip_id, user_id, flight_number, dep_date, dep_iata, arr_iata, sched_dep_utc, sched_arr_utc, dep_terminal, last_status, misses, webhook_id";
const MAX_PER_RUN = 60;
const REFILL_BELOW = 150;
const REFILL_CREDITS = 500;

async function webhookToken(): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(Deno.env.get("SYNC_SECRET") ?? ""), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("adb-webhook")));
  return Array.from(sig.slice(0, 16)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const usage = (db: Db, kind: string, units: number) => db.rpc("adb_usage_add", { p_kind: kind, p_units: units }).then(() => {}, () => {});

async function record(db: Db, f: Row, events: FlightEvent[], via: "poll" | "webhook") {
  for (const e of events) {
    const { error } = await db.from("flight_events").insert({
      flight_id: f.id, trip_id: f.trip_id, user_id: f.user_id, kind: e.kind, material: e.material, detail: e.detail, event_key: e.key, via,
    });
    if (error && !/duplicate key/i.test(error.message)) console.error("[flight-watch] event", f.id, error.message);
  }
}

/** Apply one fresh status (or a miss) to a stored flight. */
async function apply(db: Db, f: Row, fresh: AdbFlight | null, via: "poll" | "webhook", now = Date.now()) {
  const { events, misses } = diffFlight(f, fresh);
  await record(db, f, events, via);
  if (fresh && events.some((e) => e.material && ["delayed", "cancelled", "retimed"].includes(e.kind))) {
    await checkConnection(db, f, fresh, events.some((e) => e.kind === "cancelled"))
      .catch((e) => console.error("[flight-watch] connection check", f.id, String(e).slice(0, 160)));
  }
  const updated: StoredFlight = { ...f, ...(fresh ? refreshColumns(fresh) : {}), misses };
  const next = nextCheck(updated, now, !!f.webhook_id);
  await db.from("trip_flights").update({
    ...(fresh ? refreshColumns(fresh) : {}),
    misses,
    last_checked_at: new Date(now).toISOString(),
    next_check_at: next?.toISOString() ?? null,
    watch_done: !next,
  }).eq("id", f.id);
  if (!next && f.webhook_id) await maybeUnsubscribe(db, f);
  return events.length;
}

// ------------------------------------------------------- what this changes

const LEG_COLS = "id, flight_number, airline_iata, airline_name, dep_date, dep_iata, arr_iata, dep_city, arr_city, sched_dep_utc, sched_dep_local, sched_arr_utc, sched_arr_local, dep_terminal, arr_terminal";

/** Does this flight's change break the connection after it? Queue "What this changes" if so. */
async function checkConnection(db: Db, f: Row, fresh: AdbFlight, cancelled: boolean) {
  const { data: rows } = await db.from("trip_flights").select(LEG_COLS).eq("trip_id", f.trip_id);
  const { data: u } = await db.from("users").select("passport_country, home_city").eq("id", f.user_id).maybeSingle();
  const ctx: ToolContext = { passport: u?.passport_country ?? null, homeCity: u?.home_city ?? null, homeTimeZone: null, placeCache: new Map() };
  const legs = await locateLegs(ctx, (rows ?? []) as StopLeg[]);
  const i = legs.findIndex((l) => l.flight_number === f.flight_number && l.dep_date === f.dep_date);
  const inbound = legs[i], outbound = legs[i + 1];
  if (!inbound || !outbound || outbound.dep_iata !== inbound.arr_iata) return;
  const a = fresh.arrival;
  const est = a.revisedTime ?? a.predictedTime ?? a.scheduledTime;
  const usCitizen = /^(us|usa|united states)/i.test(u?.passport_country ?? "");
  const required = await requiredMin(db, planLeg(inbound), planLeg(outbound), usCitizen);
  const r = await connectionBroken(planLeg(inbound), planLeg(outbound), {
    cancelled, newArrUtc: est?.utc ? new Date(Date.parse(est.utc.replace(" ", "T"))).toISOString() : null, newArrLocal: est?.local ?? null,
  }, { required, connCity: inbound.arr_city ?? inbound.arr_iata, destCity: outbound.arr_city ?? outbound.arr_iata });
  if (!r) return;
  const { error } = await db.from("trip_alerts").insert({
    trip_id: f.trip_id, user_id: f.user_id, change_key: r.key, kind: "connection_broken", urgent: true, resolution: false,
    body: r.text, detail: { links: r.links || undefined, inbound: inbound.flight_number, outbound: outbound.flight_number },
  });
  if (error) {
    if (!/duplicate key/i.test(error.message)) console.error("[flight-watch] queue", error.message);
    return; // already told
  }
  // Deliver now (urgent texts go out any hour); trip-alerts applies ALERTS_MODE.
  await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/trip-alerts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-sync-secret": Deno.env.get("SYNC_SECRET") ?? "" },
    body: JSON.stringify({ skip_detect: true }),
  }).catch((e) => console.error("[flight-watch] deliver", String(e).slice(0, 120)));
}

// ---------------------------------------------------------------- webhooks

async function ensureBalance(db: Db) {
  const b = (await adbRequest("GET", "/subscriptions/balance").catch(() => null)) as { creditsRemaining?: number } | null;
  if (b && Number(b.creditsRemaining ?? 0) < REFILL_BELOW) {
    await adbRequest("POST", "/subscriptions/balance/refill", { credits: REFILL_CREDITS });
    await usage(db, "refill", REFILL_CREDITS);
  }
}

/** Final 24 h: subscribe to the flight number (shared by every watched flight with that number). */
async function maybeSubscribe(db: Db, f: Row) {
  if (f.webhook_id || !f.sched_dep_utc || Date.parse(f.sched_dep_utc) - Date.now() > 24 * 3600_000) return;
  const { data: other } = await db.from("trip_flights").select("webhook_id").eq("flight_number", f.flight_number)
    .eq("watch_done", false).not("webhook_id", "is", null).limit(1).maybeSingle();
  let id = other?.webhook_id ?? null;
  if (!id) {
    try {
      await ensureBalance(db);
      const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/flight-watch?token=${await webhookToken()}`;
      const sub = (await adbRequest("POST", `/subscriptions/webhook/FlightByNumber/${encodeURIComponent(f.flight_number)}`, { url })) as { id?: string } | null;
      id = sub?.id ?? null;
    } catch (e) {
      console.error("[flight-watch] subscribe failed", f.flight_number, String(e).slice(0, 160));
    }
  }
  if (id) {
    f.webhook_id = id;
    await db.from("trip_flights").update({ webhook_id: id }).eq("id", f.id);
  }
}

async function maybeUnsubscribe(db: Db, f: Row) {
  const { count } = await db.from("trip_flights").select("id", { count: "exact", head: true })
    .eq("webhook_id", f.webhook_id).eq("watch_done", false);
  if (!count) await adbRequest("DELETE", `/subscriptions/webhook/${f.webhook_id}`).catch(() => {});
}

async function onWebhook(db: Db, body: { flights?: AdbFlight[] }) {
  const items = Array.isArray(body.flights) ? body.flights : [];
  await usage(db, "webhook_credit", items.length);
  let changed = 0;
  for (const it of items) {
    const number = String(it.number ?? "").replace(/\s+/g, "").toUpperCase();
    const date = String(it.departure?.scheduledTime?.local ?? "").slice(0, 10);
    // Only flights on trips that are being monitored (paused/removed trips get no checks or alerts).
    const { data } = await db.from("trip_flights").select(`${COLS}, trips!inner(status)`).eq("trips.status", "watching")
      .eq("flight_number", number).eq("dep_date", date).eq("watch_done", false);
    const access = await usersWithAccess(db, ((data ?? []) as Row[]).map((f) => f.user_id));
    for (const f of ((data ?? []) as Row[]).filter((f) => access.has(f.user_id))) {
      if (it.departure?.airport?.iata && it.departure.airport.iata !== f.dep_iata) continue;
      changed += await apply(db, f, it, "webhook");
    }
  }
  return { items: items.length, events: changed };
}

// -------------------------------------------------------------------- poll

async function poll(db: Db) {
  // Only flights on trips that are being monitored: a paused or removed trip costs no API calls.
  const { data } = await db.from("trip_flights").select(`${COLS}, trips!inner(status)`).eq("trips.status", "watching")
    .eq("watch_done", false).lte("next_check_at", new Date().toISOString()).order("next_check_at").limit(MAX_PER_RUN);
  const out = { checked: 0, events: 0, errors: 0 };
  // No access (subscription or comp): no checks, no API calls.
  const access = await usersWithAccess(db, ((data ?? []) as Row[]).map((f) => f.user_id));
  for (const f of ((data ?? []) as Row[]).filter((f) => access.has(f.user_id))) {
    let legs: AdbFlight[];
    try {
      legs = await flightStatus(f.flight_number, f.dep_date);
      await usage(db, "status", 2);
    } catch (e) {
      out.errors++;
      console.error("[flight-watch] status failed", f.flight_number, String(e).slice(0, 160));
      await db.from("trip_flights").update({ next_check_at: new Date(Date.now() + 30 * 60_000).toISOString() }).eq("id", f.id);
      continue;
    }
    out.checked++;
    await maybeSubscribe(db, f);
    out.events += await apply(db, f, pickLeg(legs, f), "poll");
  }
  return out;
}

Deno.serve(async (req) => {
  const db = adminClient();
  const token = new URL(req.url).searchParams.get("token");
  if (token) {
    if (token !== (await webhookToken())) return json({ error: "unauthorized" }, 401);
    const body = await req.json().catch(() => ({}));
    return json(await onWebhook(db, body).catch((e) => ({ error: String(e) })));
  }
  const secret = Deno.env.get("SYNC_SECRET");
  if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
  return json(await poll(db).catch((e) => ({ error: String(e) })));
});
