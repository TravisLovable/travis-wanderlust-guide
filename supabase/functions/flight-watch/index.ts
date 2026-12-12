// flight-watch — watches the flights on watched trips (step 2 of "What this changes").
//
//   pg_cron every 10 min (x-sync-secret): poll flights that are due.
//   AeroDataBox webhook (?token=…): live updates in the final 24 h.
//
// Changes are recorded in flight_events. Nothing is texted from here yet.

import { adbRequest, flightStatus, type AdbFlight } from "../_shared/aerodatabox.ts";
import { diffFlight, type FlightEvent, nextCheck, pickLeg, refreshColumns, type StoredFlight } from "../_shared/flightWatch.ts";
import { adminClient } from "../_shared/sendblue.ts";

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
    const { data } = await db.from("trip_flights").select(COLS).eq("flight_number", number).eq("dep_date", date).eq("watch_done", false);
    for (const f of (data ?? []) as Row[]) {
      if (it.departure?.airport?.iata && it.departure.airport.iata !== f.dep_iata) continue;
      changed += await apply(db, f, it, "webhook");
    }
  }
  return { items: items.length, events: changed };
}

// -------------------------------------------------------------------- poll

async function poll(db: Db) {
  const { data } = await db.from("trip_flights").select(COLS).eq("watch_done", false)
    .lte("next_check_at", new Date().toISOString()).order("next_check_at").limit(MAX_PER_RUN);
  const out = { checked: 0, events: 0, errors: 0 };
  for (const f of (data ?? []) as Row[]) {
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
