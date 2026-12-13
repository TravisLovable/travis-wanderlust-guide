// trip-alerts — scheduled sender for watched-trip change alerts.
//
// Called hourly by pg_cron (x-sync-secret). Two steps per run:
//   1. Detect: each watched trip that hasn't ended and wasn't checked in the
//      last 20 h is re-checked (entry, Ground, events, holidays, passport) and
//      compared with its alert baseline. One trip_alerts row per material
//      change (unique per trip + change key, so nothing is queued twice).
//      The first check of a trip only stores the baseline.
//   2. Deliver: queued alerts go out within 9 am–8 pm in the traveler's home
//      time zone, at most 2 per trip per local day unless urgent.
//      ALERTS_MODE != "live" (the default) only RECORDS them; nothing is sent.

import { adminClient, sendText } from "../_shared/sendblue.ts";
import {
  collectState, deliveryDecision, diffStates, hoursUntil, mergeBaseline, URGENT_ANY_HOUR_WITHIN_H, type AlertState, type Trip,
} from "../_shared/tripAlerts.ts";
import { resolvePlace, timeZoneAt, type ToolContext } from "../_shared/tripTools.ts";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

const RECHECK_MS = 20 * 60 * 60 * 1000;
const RECHECK_SOON_MS = 4 * 60 * 60 * 1000; // trips starting within 48 h or under way
const FALLBACK_TZ = "America/New_York";

// deno-lint-ignore no-explicit-any
type Db = any;

Deno.serve(async (req) => {
  const secret = Deno.env.get("SYNC_SECRET");
  if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
  const mode = Deno.env.get("ALERTS_MODE") === "live" ? "live" : "record_only";
  const body = await req.json().catch(() => ({}));
  const db = adminClient();

  const detected = body?.skip_detect ? null : await detect(db, body?.trip_id ?? null).catch((e) => ({ error: String(e) }));
  const delivered = await deliver(db, mode, body?.now ? new Date(body.now) : new Date()).catch((e) => ({ error: String(e) }));
  return json({ mode, detected, delivered });
});

// ----------------------------------------------------------------- detect

async function detect(db: Db, onlyTrip: string | null) {
  const today = new Date().toISOString().slice(0, 10);
  let q = db
    .from("trips")
    .select(
      "id, user_id, destination_name, formatted_address, country_code, latitude, longitude, start_date, end_date, open_start, open_end, alert_baseline, alert_checked_at, users!inner(passport_country, passport_expires, home_city)",
    )
    .eq("status", "watching")
    .gte("end_date", today);
  if (onlyTrip) q = q.eq("id", onlyTrip);
  const { data: trips, error } = await q;
  if (error) throw new Error(error.message);

  const summary = { checked: 0, baselined: 0, queued: 0, skipped_recent: 0 };
  for (const t of trips ?? []) {
    const soon = hoursUntil(t.start_date, new Date()) <= URGENT_ANY_HOUR_WITHIN_H;
    if (!onlyTrip && t.alert_checked_at && Date.now() - Date.parse(t.alert_checked_at) < (soon ? RECHECK_SOON_MS : RECHECK_MS)) {
      summary.skipped_recent++;
      continue;
    }
    const trip = t as Trip;
    const next = await collectState(db, trip, t.users);
    const prev = (t.alert_baseline ?? null) as AlertState | null;
    summary.checked++;

    let baseline: AlertState;
    if (!prev) {
      baseline = next; // first check: nothing to compare against yet
      summary.baselined++;
    } else {
      const merged = mergeBaseline(prev, next);
      const r = diffStates(trip, prev, merged);
      baseline = r.baseline;
      for (const c of r.changes) {
        const { error: e } = await db.from("trip_alerts").insert({
          trip_id: t.id,
          user_id: t.user_id,
          change_key: c.key,
          kind: c.kind,
          urgent: c.urgent,
          resolution: c.resolution,
          body: c.body,
          detail: c.detail,
        });
        if (!e) summary.queued++;
        else if (!/duplicate key/i.test(e.message)) console.error("[trip-alerts] queue failed", t.id, e.message);
      }
    }
    await db.from("trips").update({ alert_baseline: baseline, alert_checked_at: new Date().toISOString() }).eq("id", t.id);
  }
  return summary;
}

// ---------------------------------------------------------------- deliver

const tzCache = new Map<string, Promise<string>>();
function homeTz(homeCity: string | null): Promise<string> {
  if (!homeCity) return Promise.resolve(FALLBACK_TZ);
  if (!tzCache.has(homeCity)) {
    tzCache.set(homeCity, (async () => {
      const ctx: ToolContext = { passport: null, homeCity, homeTimeZone: null, placeCache: new Map() };
      const p = await resolvePlace(ctx, homeCity).catch(() => null);
      const tz = p ? ((await timeZoneAt(p.lat, p.lng).catch(() => null))?.timezone as string | undefined) : undefined;
      return tz ?? FALLBACK_TZ;
    })());
  }
  return tzCache.get(homeCity)!;
}

function local(now: Date, tz: string) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now);
  const v = (k: string) => p.find((x) => x.type === k)?.value ?? "";
  return { day: `${v("year")}-${v("month")}-${v("day")}`, hour: Number(v("hour")) };
}

async function deliver(db: Db, mode: "live" | "record_only", now: Date) {
  const { data: queued, error } = await db
    .from("trip_alerts")
    .select("id, trip_id, user_id, kind, urgent, body, created_at, users!inner(home_city, sms_opt_in, sms_opted_out_at, phone_e164, phone_verified_at), trips!inner(status, start_date, end_date)")
    .eq("status", "queued")
    .order("urgent", { ascending: false })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const out = { delivered: 0, waiting_hours: 0, waiting_cap: 0, skipped: 0 };
  const sentToday = new Map<string, number>(); // trip -> count this local day (this run + earlier)

  for (const a of queued ?? []) {
    const u = a.users, tr = a.trips;
    // Trip removed or over, or the traveler can't be texted: never deliver.
    const today = now.toISOString().slice(0, 10);
    const reason = tr.status !== "watching" ? "trip no longer watched"
      : tr.end_date < today ? "trip ended"
      : !u.sms_opt_in || u.sms_opted_out_at ? "not opted in to texts"
      : !u.phone_e164 ? "no phone number"
      : null;
    if (reason) {
      await db.from("trip_alerts").update({ status: "skipped", status_note: reason }).eq("id", a.id);
      out.skipped++;
      continue;
    }

    const tz = await homeTz(u.home_city);
    const l = local(now, tz);
    if (!sentToday.has(a.trip_id)) {
        const { data: done } = await db
          .from("trip_alerts")
          .select("delivered_at")
          .eq("trip_id", a.trip_id)
          .in("status", ["sent", "recorded"])
          .eq("urgent", false) // urgent texts don't count toward the daily cap
          .gte("delivered_at", new Date(now.getTime() - 36 * 3600_000).toISOString());
      sentToday.set(a.trip_id, (done ?? []).filter((d: { delivered_at: string }) => local(new Date(d.delivered_at), tz).day === l.day).length);
    }
    const decision = deliveryDecision({
      localHour: l.hour,
      urgent: a.urgent,
      deliveredTodayForTrip: sentToday.get(a.trip_id)!,
      hoursUntilStart: hoursUntil(tr.start_date, now),
    });
    if (decision === "wait_hours") {
      out.waiting_hours++;
      continue;
    }
    if (decision === "wait_cap") {
      out.waiting_cap++;
      continue;
    }

    if (mode === "live") {
      const r = await sendText(a.user_id, a.body, "trip_alert");
      const ok = r.ok;
      await db.from("trip_alerts").update({
        status: ok ? "sent" : "failed",
        status_note: ok ? null : String((r as { reason?: string }).reason ?? "send failed").slice(0, 200),
        delivered_at: now.toISOString(),
      }).eq("id", a.id);
    } else {
      await db.from("trip_alerts").update({ status: "recorded", status_note: `record-only (${tz})`, delivered_at: now.toISOString() })
        .eq("id", a.id);
    }
    if (!a.urgent) sentToday.set(a.trip_id, (sentToday.get(a.trip_id) ?? 0) + 1);
    out.delivered++;
  }
  return out;
}
