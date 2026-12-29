// Ground canary. Called hourly by pg_cron (x-sync-secret).
//
// 1. A probe trip through each hub (canary.ts HUBS), flying today, run
//    through tripLive like a traveler's trip. Airport sources every hour
//    (FAA, flight data; baselines fill in a day per hub per run); the news
//    check for one hub at a time, so each hub's news is checked about every
//    ops_settings.canary_news_hours (default 24; 0 = off).
// 2. Raw data vs Ground: a disruption in the raw data (canary.rawSignals)
//    with no Ground item for that airport → ops text, once per hub, day and kind.
// 3. Source health: the Anthropic API (1-token ping), the scheduled sources
//    for the hubs' countries, and every source's state in source_health; a
//    source failing over an hour → ops text, and another when it recovers.
// Each run is recorded in canary_runs.

import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { adminClient, sendText } from "../_shared/sendblue.ts";
import { airportByCode, faaEvents } from "../_shared/airportStatus.ts";
import { type Health, healthActions, HUBS, misses, missKind, missText, rawSignals } from "../_shared/canary.ts";
import { tripLive } from "../_shared/groundTrip.ts";
import type { LiveStop } from "../_shared/groundLive.ts";
import { onTheGround } from "../_shared/onTheGround.ts";
import { noteSource } from "../_shared/sourceHealth.ts";

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
const CITY: Record<string, string> = { MIA: "Miami", JFK: "New York", LAX: "Los Angeles", ORD: "Chicago", ATL: "Atlanta", LHR: "London", CDG: "Paris", NRT: "Tokyo", MEX: "Mexico City", BOG: "Bogotá" };

// deno-lint-ignore no-explicit-any
type Db = any;

async function setting(db: Db, key: string, dflt: number): Promise<number> {
  const { data } = await db.from("ops_settings").select("value").eq("key", key).maybeSingle();
  const v = Number(data?.value);
  return Number.isFinite(v) && v >= 0 ? v : dflt;
}

async function opsText(db: Db, kind: string, body: string): Promise<boolean> {
  const { error } = await db.from("ops_alerts_sent").insert({ month: new Date().toISOString().slice(0, 7), kind, spend_usd: 0 });
  if (error) return false; // already sent
  const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
  if (typeof who?.value !== "string") return (console.error("[canary] no ops_alert_user_id"), false);
  const r = await sendText(who.value, body, "ops");
  if (!r.ok) console.error("[canary] text not sent", r);
  return r.ok;
}

async function pingAnthropic(db: Db) {
  try {
    await new Anthropic().messages.create({ model: "claude-haiku-4-5", max_tokens: 1, messages: [{ role: "user", content: "ok" }] });
    await noteSource(db, "anthropic_api", true);
  } catch (e) {
    await noteSource(db, "anthropic_api", false, String((e as Error)?.message ?? e).slice(0, 300));
  }
}

/** The scheduled sources (advisories, embassy alerts, Canada) for the hubs' countries. */
async function checkScheduled(db: Db, today: string) {
  const ccs = [...new Set(HUBS.map((h) => airportByCode(h)!.country_code))];
  const errs: string[] = [];
  for (const cc of ccs) {
    await onTheGround(db, { country_code: cc, start_date: today, end_date: today, places: [] }).catch((e) => errs.push(`${cc}: ${String(e).slice(0, 80)}`));
  }
  const { data: adv } = await db.from("travel_advisories").select("fetched_at").order("fetched_at", { ascending: false }).limit(1);
  const advAgeH = adv?.[0]?.fetched_at ? (Date.now() - Date.parse(adv[0].fetched_at)) / 3_600_000 : Infinity;
  await noteSource(db, "advisories", advAgeH < 36, advAgeH < 36 ? undefined : `US advisories last read ${Number.isFinite(advAgeH) ? `${Math.round(advAgeH)} h ago` : "never"}`);
  for (const [table, source] of [["embassy_alerts", "embassy_alerts"], ["canada_travel_advice", "canada_advice"]]) {
    const { data } = await db.from(table).select("country_code, last_error").in("country_code", ccs);
    const bad = ((data ?? []) as { country_code: string; last_error: string | null }[]).filter((r) => r.last_error);
    await noteSource(db, source, !bad.length, bad.map((r) => `${r.country_code}: ${r.last_error}`).join("; ").slice(0, 300) || undefined);
  }
  if (errs.length) await noteSource(db, "scheduled", false, errs.join("; "));
  else await noteSource(db, "scheduled", true);
}

Deno.serve(async (req) => {
  const secret = Deno.env.get("SYNC_SECRET");
  if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
  const db = adminClient();
  const at = new Date(), today = at.toISOString().slice(0, 10);
  const report: Record<string, unknown> = {};
  try {
    const newsHours = await setting(db, "canary_news_hours", 24);
    const epochH = Math.floor(at.getTime() / 3_600_000);
    const step = Math.max(1, Math.round(newsHours / HUBS.length));
    const newsHub = newsHours > 0 && epochH % step === 0 ? HUBS[Math.floor(epochH / step) % HUBS.length] : null;

    await Promise.all([pingAnthropic(db), checkScheduled(db, today).catch((e) => console.error("[canary] scheduled", String(e).slice(0, 120)))]);

    const events = await faaEvents(db).catch(() => null);
    const hubs: Record<string, unknown> = {};
    const sent: string[] = [];
    for (const iata of HUBS) {
      const a = airportByCode(iata)!;
      const stop = { role: "departure", city: CITY[iata], region: null, country_code: a.country_code, lat: a.lat, lng: a.lng, start: today, end: today, airports: [`${a.name} (${iata})`] } as LiveStop;
      const live = await tripLive(db, [stop], 45_000, { news: iata === newsHub, maxFetch: 1 });
      const anomaly = live.traffic?.[iata] ?? null;
      const raw = rawSignals(iata, a.country_code === "US" ? events : null, anomaly);
      const headlines = live.items.map((i) => i.headline);
      const missed = misses(raw, headlines);
      for (const m of missed) if (await opsText(db, missKind(m, today), missText(m, today))) sent.push(missKind(m, today));
      hubs[iata] = {
        ground: headlines, raw: raw.map((r) => r.what), missed: missed.map((m) => m.kind), news: iata === newsHub, failed: [...live.failed, ...(live.aviation_failed ?? [])],
        traffic: anomaly && { day: anomaly.day, window: anomaly.window, baseline_days: anomaly.baseline_days.length, triggers: anomaly.triggers },
      };
    }
    report.hubs = hubs;

    const { data: rows } = await db.from("source_health").select("source, ok, failing_since, last_error, alerted_at, last_ok_at");
    for (const act of healthActions((rows ?? []) as Health[], at)) {
      const r = await sendTextOps(db, act.text);
      if (r) {
        await db.from("source_health").update({ alerted_at: act.action === "alert" ? at.toISOString() : null }).eq("source", act.source);
        sent.push(`${act.action}:${act.source}`);
      }
    }
    report.health = rows;
    report.sent = sent;
    await db.from("canary_runs").insert({ ran_at: at.toISOString(), ok: true, report });
    return json({ ok: true, sent, news_hub: newsHub });
  } catch (e) {
    const err = String((e as Error)?.message ?? e).slice(0, 500);
    console.error("[canary]", err);
    await db.from("canary_runs").insert({ ran_at: at.toISOString(), ok: false, report: { ...report, error: err } });
    return json({ ok: false, error: err }, 500);
  }
});

/** Health texts aren't deduped by ops_alerts_sent: source_health.alerted_at does it. */
async function sendTextOps(db: Db, body: string): Promise<boolean> {
  const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
  if (typeof who?.value !== "string") return false;
  const r = await sendText(who.value, body, "ops");
  return r.ok;
}
