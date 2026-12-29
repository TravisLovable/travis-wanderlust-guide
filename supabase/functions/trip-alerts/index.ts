// trip-alerts — scheduled sender for watched-trip change alerts.
//
// Called hourly by pg_cron (x-sync-secret). Two steps per run:
//   1. Detect: each watched trip that hasn't ended and wasn't checked in the
//      last 20 h is re-checked (entry, Ground, events, holidays, passport) and
//      compared with its alert baseline. One trip_alerts row per material
//      change (unique per trip + change key, so nothing is queued twice).
//      The first check of a trip only stores the baseline.
//      Ground's live layer runs for every place the traveler is in (destination,
//      long connections, port of entry, home); new items are queued unless
//      the traveler was already told by text (trips.seen_items).
//      Coming home: 24–48 h before a return flight to the US, one check of the
//      port of entry, the home city and the onward connection. Queued if
//      something new qualifies, or as an "all clear" ("nothing unusual in …")
//      when nothing qualifies and every check ran.
//      Entry/exit forms: once a form's window opens (approved rules only, see
//      _shared/entryForms.ts), one reminder per form per flight. Exit forms
//      follow the flight out of the country.
//   2. Deliver: nothing goes out 9 pm–6 am in the traveler's current local
//      time (where the itinerary puts them; home otherwise), at most 2 per trip
//      per local day unless urgent. Always sent, at any hour: urgent safety
//      items, and texts about a flight departing within 4 hours.
//      A form reminder that 6 am would deliver too late goes out now instead;
//      one whose deadline (or flight) has passed is skipped.
//      ALERTS_MODE != "live" (the default) only RECORDS them; nothing is sent —
//      except for beta testers (public.alert_testers), who get real texts.
//      Same caps, quiet hours and daily limit for everyone.

import { adminClient, sendText } from "../_shared/sendblue.ts";
import { usersWithAccess } from "../_shared/billing.ts";
import {
  collectLive, collectState, deliveryDecision, diffStates, hoursUntil, isUrgentSafety, liveChanges, whereNow, MAX_CHARS, mergeBaseline, URGENT_ANY_HOUR_WITHIN_H,
  type AlertChange, type AlertState, type Trip,
} from "../_shared/tripAlerts.ts";
import { comingHome, homePlace, locateLegs, returnLeg, type StopLeg } from "../_shared/comingHome.ts";
import type { Programs } from "../_shared/customs.ts";
import { dueFormReminders, formDeliveryOverride, passportCode, type PlanLeg } from "../_shared/entryPlan.ts";
import { resolvePlace, timeZoneAt, type ToolContext } from "../_shared/tripTools.ts";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

// Matches the shared checks' refresh (liveBudget.refreshHours): a trip's checks are rerun
// about daily while it's more than 7 days out, every 6 h within 7 days, every 3 h within 48 h or under way.
const RECHECK_MS = 20 * 60 * 60 * 1000;
const RECHECK_WEEK_MS = 6 * 60 * 60 * 1000;
const RECHECK_SOON_MS = 3 * 60 * 60 * 1000; // trips starting within 48 h or under way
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
      "id, user_id, destination_name, formatted_address, country_code, latitude, longitude, start_date, end_date, open_start, open_end, alert_baseline, alert_checked_at, seen_items, coming_home_checked_at, users!inner(passport_country, passport_expires, home_city, travel_programs)",
    )
    .eq("status", "watching")
    .gte("end_date", today);
  if (onlyTrip) q = q.eq("id", onlyTrip);
  const { data: all, error } = await q;
  if (error) throw new Error(error.message);
  // Only trips whose traveler has access (subscription or comp).
  const access = await usersWithAccess(db, (all ?? []).map((t: { user_id: string }) => t.user_id));
  const trips = (all ?? []).filter((t: { user_id: string }) => access.has(t.user_id));

  const summary = { checked: 0, baselined: 0, queued: 0, skipped_recent: 0, coming_home: 0, forms: 0 };
  const ids = (trips ?? []).map((t: { id: string }) => t.id);
  const { data: flights } = ids.length
    ? await db.from("trip_flights").select("id, trip_id, flight_number, airline_iata, airline_name, dep_date, dep_iata, arr_iata, dep_city, arr_city, sched_dep_utc, sched_dep_local, sched_arr_utc, sched_arr_local, dep_terminal, arr_terminal").in("trip_id", ids)
    : { data: [] };
  const legsOf = (id: string) => ((flights ?? []) as (StopLeg & { trip_id: string })[]).filter((f) => f.trip_id === id);
  const queue = async (t: { id: string; user_id: string }, c: AlertChange) => {
    const { error: e } = await db.from("trip_alerts").insert({
      trip_id: t.id, user_id: t.user_id, change_key: c.key, kind: c.kind, urgent: c.urgent, resolution: c.resolution, body: c.body, detail: c.detail,
    });
    if (!e) summary.queued++;
    else if (!/duplicate key/i.test(e.message)) console.error("[trip-alerts] queue failed", t.id, e.message);
  };

  for (const t of trips ?? []) {
    const seen = { ...((t.seen_items ?? {}) as Record<string, string>) };
    const homeCC = await homeCountryOf(t.users.home_city);
    // Coming home: once, 24–48 h before the flight home (not gated by the recheck interval).
    if (homeCC === "US" && !t.coming_home_checked_at && legsOf(t.id).length) {
      const r = await checkComingHome(db, t, legsOf(t.id), seen).catch((e) => (console.error("[trip-alerts] coming home", t.id, String(e)), null));
      if (r) {
        summary.coming_home++;
        if (r.change) await queue(t, r.change);
        await db.from("trips").update({ coming_home_checked_at: new Date().toISOString(), seen_items: seen }).eq("id", t.id);
      }
    }
    // Entry/exit forms: every hour, only while a flight is within the longest window (72 h + slack).
    if (legsOf(t.id).some((l) => departsWithin(l, FORM_LOOKAHEAD_H))) {
      const due = await formReminders(db, t, legsOf(t.id)).catch((e) => (console.error("[trip-alerts] forms", t.id, String(e)), []));
      for (const f of due) {
        summary.forms++;
        await queue(t, { key: f.key, kind: "entry_form", urgent: false, resolution: false, body: f.body, detail: { deadline_utc: f.deadline_utc, url: f.url } } as AlertChange);
      }
    }
    const hrs = hoursUntil(t.start_date, new Date());
    const every = hrs <= URGENT_ANY_HOUR_WITHIN_H ? RECHECK_SOON_MS : hrs <= 7 * 24 ? RECHECK_WEEK_MS : RECHECK_MS;
    // A few minutes' slack so an hourly run doesn't miss the slot by seconds.
    if (!onlyTrip && t.alert_checked_at && Date.now() - Date.parse(t.alert_checked_at) < every - 10 * 60_000) {
      summary.skipped_recent++;
      continue;
    }
    const trip = t as Trip;
    const next = await collectState(db, trip, t.users);
    const prev = (t.alert_baseline ?? null) as AlertState | null;
    const lv = await collectLive(db, trip, t.users, legsOf(t.id), homeCC).catch((e) => (console.error("[trip-alerts] live", t.id, String(e).slice(0, 160)), null));
    // A place that couldn't be checked keeps its previous items (nothing is reported as gone); what did come in still counts.
    next.live = lv ? (lv.complete ? lv.items : { ...(prev?.live ?? {}), ...lv.items }) : prev?.live;
    summary.checked++;

    let baseline: AlertState;
    if (!prev) {
      baseline = next; // first check: nothing to compare against yet (except live items, below)
      summary.baselined++;
    } else {
      const merged = mergeBaseline(prev, next);
      const r = diffStates(trip, prev, merged);
      baseline = r.baseline;
      for (const c of r.changes) await queue(t, c);
    }
    // Live items aren't shown in the app, so they count as unseen until told by text.
    const live = liveChanges(trip, prev?.live, next.live, seen);
    for (const c of live) {
      await queue(t, c);
      seen[(c.detail as { key: string }).key] = new Date().toISOString();
    }
    await db.from("trips").update({
      alert_baseline: baseline, alert_checked_at: new Date().toISOString(), ...(live.length ? { seen_items: seen } : {}),
    }).eq("id", t.id);
  }
  return summary;
}

/** Hours until the departure of the flight a text is about (detail.flight_dep_utc), if any. */
const departureHours = (detail: unknown, now: Date) => {
  const t = Date.parse(String((detail as { flight_dep_utc?: string } | null)?.flight_dep_utc ?? ""));
  return Number.isFinite(t) ? (t - now.getTime()) / 3_600_000 : null;
};

// ------------------------------------------------------------ entry/exit forms

const FORM_LOOKAHEAD_H = 96;
const departsWithin = (l: StopLeg & { sched_dep_utc?: string | null }, h: number) => {
  const t = Date.parse(l.sched_dep_utc ?? "");
  return Number.isFinite(t) && t > Date.now() && t - Date.now() <= h * 3_600_000;
};

// deno-lint-ignore no-explicit-any
async function formReminders(db: Db, t: any, legs: StopLeg[]) {
  const u = t.users;
  const ctx: ToolContext = { passport: u.passport_country, homeCity: u.home_city, homeTimeZone: null, placeCache: new Map() };
  const located = await locateLegs(ctx, legs);
  return dueFormReminders(db, { passport: passportCode(u.passport_country), legs: located as unknown as PlanLeg[] });
}

// ------------------------------------------------------------ coming home

const ccCache = new Map<string, Promise<string | null>>();
function homeCountryOf(homeCity: string | null): Promise<string | null> {
  if (!homeCity) return Promise.resolve(null);
  if (!ccCache.has(homeCity)) {
    const ctx: ToolContext = { passport: null, homeCity, homeTimeZone: null, placeCache: new Map() };
    ccCache.set(homeCity, resolvePlace(ctx, homeCity).then((p) => p?.country_code ?? null).catch(() => null));
  }
  return ccCache.get(homeCity)!;
}

const COMING_HOME_FROM_H = 24, COMING_HOME_TO_H = 48;

/**
 * Null = not time yet (no flight home in the next 24–48 h). Otherwise the
 * check ran; `change` is set only if something qualifies that the traveler
 * hasn't been told. Marks what it reports as seen (in `seen`).
 */
async function checkComingHome(
  db: Db,
  // deno-lint-ignore no-explicit-any
  t: any,
  legs: StopLeg[],
  seen: Record<string, string>,
): Promise<{ change: AlertChange | null } | null> {
  const u = t.users;
  const ctx: ToolContext = { passport: u.passport_country, homeCity: u.home_city, homeTimeZone: null, placeCache: new Map() };
  const located = await locateLegs(ctx, legs);
  const ret = returnLeg(located, "US");
  const h = ret?.sched_dep_utc ? (Date.parse(ret.sched_dep_utc) - Date.now()) / 3_600_000 : NaN;
  if (!ret || !(h > COMING_HOME_FROM_H && h <= COMING_HOME_TO_H)) return null;
  const cm = await comingHome(db, {
    ctx, legs: located, usCitizen: /^(us|usa|united states)/i.test(u.passport_country ?? ""),
    programs: (u.travel_programs ?? {}) as Programs, home: await homePlace(ctx, u.home_city),
  });
  if (!cm) return { change: null };
  const day = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
    .format(new Date(cm.dep_date + "T12:00:00Z"));
  const customs = cm.lines.find((l) => !l.qualifies)?.text;
  const qualifying = cm.lines.filter((l) => l.qualifies);
  // One new Ground line per city per text (the first is the biggest).
  const cities = new Set<string>();
  const fresh = qualifying.filter((l) => !seen[l.key] && (!l.city || (!cities.has(l.city) && !!cities.add(l.city))));
  // All clear: nothing qualifies anywhere, and every check actually ran.
  if (!qualifying.length) {
    if (!cm.complete) return { change: null };
    const where = cm.checked.length > 1 ? `${cm.checked.slice(0, -1).join(", ")} or ${cm.checked[cm.checked.length - 1]}` : cm.checked[0];
    let body = `Coming home ${day} on ${cm.flight}: nothing unusual in ${where}.`;
    if (customs && `${body} ${customs}`.length <= MAX_CHARS) body = `${body} ${customs}`;
    return {
      change: {
        key: `coming_home_clear:${cm.flight}:${cm.dep_date}`, kind: "coming_home_clear", urgent: false, resolution: false, body,
        detail: { port: cm.port_iata, checked: cm.checked, lines: cm.lines },
      },
    };
  }
  // Something qualifies but they've been told all of it already: no text.
  if (!fresh.length) return { change: null };
  // Fit 320: drop the customs line first, then extra items.
  let lines = [...fresh.map((l) => l.text), ...(customs ? [customs] : [])];
  let body = `Coming home ${day} on ${cm.flight}: ${lines.join(" ")}`;
  while (body.length > MAX_CHARS && lines.length > 1) {
    lines = lines.slice(0, -1);
    body = `Coming home ${day} on ${cm.flight}: ${lines.join(" ")}`;
  }
  if (body.length > MAX_CHARS) body = body.slice(0, MAX_CHARS - 1).replace(/\s+\S*$/, "") + "…";
  const now = new Date().toISOString();
  const told = fresh.filter((l) => body.includes(l.text.slice(0, 40)));
  for (const l of told) seen[l.key] = now;
  const links = told.map((l) => l.links).filter(Boolean).join("\n") || undefined;
  return {
    change: {
      key: `coming_home:${cm.flight}:${cm.dep_date}`, kind: "coming_home", urgent: false, resolution: false, body,
      detail: { port: cm.port_iata, lines: cm.lines, links },
    },
  };
}

// ---------------------------------------------------------------- deliver

const tzCache = new Map<string, Promise<string>>();
/** Time zone at a point (the traveler's current place), home's if it can't be found. */
function tzAt(p: { lat: number; lng: number }, fallback: string): Promise<string> {
  const k = `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
  if (!tzCache.has(k)) {
    tzCache.set(k, timeZoneAt(p.lat, p.lng).then((a) => (a?.timezone as string | undefined) ?? "").catch(() => ""));
  }
  return tzCache.get(k)!.then((tz) => tz || fallback);
}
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
  return { day: `${v("year")}-${v("month")}-${v("day")}`, hour: Number(v("hour")), minute: now.getUTCMinutes() };
}

async function deliver(db: Db, mode: "live" | "record_only", now: Date) {
  // Beta allowlist: these users get real texts even while the mode is record-only.
  const { data: testerRows, error: testerErr } = await db.from("alert_testers").select("user_id");
  if (testerErr) console.error("[trip-alerts] testers", testerErr.message); // fail safe: record-only
  const testers = new Set(((testerRows ?? []) as { user_id: string }[]).map((t) => t.user_id));
  const { data: queued, error } = await db
    .from("trip_alerts")
    .select("id, trip_id, user_id, kind, urgent, body, detail, created_at, users!inner(home_city, sms_opt_in, sms_opted_out_at, phone_e164, phone_verified_at), trips!inner(status, start_date, end_date, latitude, longitude)")
    .eq("status", "queued")
    .order("urgent", { ascending: false })
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const out = { delivered: 0, sent_live: 0, waiting_hours: 0, waiting_cap: 0, skipped: 0, testers: testers.size };
  const access = await usersWithAccess(db, (queued ?? []).map((a: { user_id: string }) => a.user_id));
  const sentToday = new Map<string, number>(); // trip -> count this local day (this run + earlier)
  const tripIds = [...new Set((queued ?? []).map((a: { trip_id: string }) => a.trip_id))];
  const { data: legRows } = tripIds.length
    ? await db.from("trip_flights").select("trip_id, arr_iata, dep_date, sched_dep_utc").in("trip_id", tripIds)
    : { data: [] };
  const legs = (legRows ?? []) as { trip_id: string; arr_iata: string; dep_date: string; sched_dep_utc: string | null }[];

  for (const a of queued ?? []) {
    const u = a.users, tr = a.trips;
    // Trip removed or over, or the traveler can't be texted: never deliver.
    const today = now.toISOString().slice(0, 10);
    const reason = tr.status !== "watching" ? "trip no longer watched"
      : !access.has(a.user_id) ? "no subscription"
      : tr.end_date < today ? "trip ended"
      : !u.sms_opt_in || u.sms_opted_out_at ? "not opted in to texts"
      : !u.phone_e164 ? "no phone number"
      : null;
    if (reason) {
      await db.from("trip_alerts").update({ status: "skipped", status_note: reason }).eq("id", a.id);
      out.skipped++;
      continue;
    }

    // Quiet hours follow the traveler: home time, or where the itinerary puts them now.
    const home = await homeTz(u.home_city);
    const here = whereNow(tr, legs.filter((x) => x.trip_id === a.trip_id), now, local(now, home).day);
    const tz = here === "home" ? home : await tzAt(here, home);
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
    let decision = deliveryDecision({
      localHour: l.hour,
      urgent: a.urgent,
      urgentSafety: isUrgentSafety(a),
      deliveredTodayForTrip: sentToday.get(a.trip_id)!,
      hoursUntilDeparture: departureHours(a.detail, now),
    });
    // Forms: deadline first. Past it → skip; 6 am would be too late → send now.
    const deadline = a.kind === "entry_form" ? (a.detail as { deadline_utc?: string } | null)?.deadline_utc : undefined;
    if (deadline) {
      const f = formDeliveryOverride({ localHour: l.hour, localMinute: l.minute, now, deadlineUtc: deadline, decision });
      if (f === "skip") {
        await db.from("trip_alerts").update({ status: "skipped", status_note: "form deadline passed" }).eq("id", a.id);
        out.skipped++;
        continue;
      }
      if (f === "deliver") decision = "deliver";
    }
    if (decision === "wait_hours") {
      out.waiting_hours++;
      continue;
    }
    if (decision === "wait_cap") {
      out.waiting_cap++;
      continue;
    }

    if (mode === "live" || testers.has(a.user_id)) {
      const r = await sendText(a.user_id, a.body, "trip_alert");
      const ok = r.ok;
      // Plan B status links: a second short bubble (a lone link would become a preview card).
      const links = (a.detail as { links?: string } | null)?.links;
      if (ok && links) await sendText(a.user_id, links, "trip_alert_links");
      if (ok) out.sent_live++;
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
