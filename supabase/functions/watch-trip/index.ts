// watch-trip — "Watch this trip" on the results page.
//
// POST (signed-in user's JWT required)
//   { destination: { name, formatted_address, place_id?, country_code?, latitude, longitude },
//     start_date: "YYYY-MM-DD", end_date: "YYYY-MM-DD", brief_text?, link_code? }
// → 200 { trip: { id, destination_name, start_date, end_date }, existing, linked,
//         text?: { number, body } }   // text: only when the phone isn't linked yet
//
// POST { set_status: { trip_id, status: "watching" | "paused" | "removed" } } → 200 { status }
//   The pause/resume switch. Turning a trip on needs access (402 otherwise);
//   before the opt-in text arrives it becomes "pending", not "watching".
//
// POST { sync_subscription: true } → 200 { access }
//   After a purchase or Restore: reads the subscription from RevenueCat now.
//
// Saving needs access: 402 { error: "subscription required" } without it.
// Before the opt-in text arrives, a saved trip is "pending" (nothing runs).
//
// POST { set_texting: { on } } → 200 { on, text? }
//   Settings switch. Off pauses every trip text (an opt-out like STOP). On lifts
//   an opt-out the switch made; after a STOP by text it returns a START text to send.
//
// POST { link_only: true } → 200 { linked, text? }
//   A link text whose code isn't tied to a trip yet. The app fetches one ahead
//   of time so "Monitor this trip" can open Messages straight away; passing it
//   back as `link_code` when saving points the code at the saved trip.
//
// Saves the trip (idempotent), snapshots entry/weather/events in the background
// as the alert baseline, and — if Travis has never heard from the user's phone —
// returns a pre-filled first text carrying a one-time link code.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.54.0";
import { adminClient, sendblueSetOptOut } from "../_shared/sendblue.ts";
import { APP_SWITCH, switchPlan } from "../_shared/textingSwitch.ts";
import { attachLinkCode, createLinkCode, dateRangeLabel, saveTrip } from "../_shared/trips.ts";
import { hasAccess, hasAccessFresh, SUBSCRIPTION_REQUIRED, syncSubscription } from "../_shared/billing.ts";
import { resolvePlace, timeZoneAt, type Place, type ToolContext } from "../_shared/tripTools.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

// The Sendblue line Travis texts from. Public (it's in every text Travis sends).
const TRAVIS_NUMBER = Deno.env.get("SENDBLUE_FROM_NUMBER") || "+13472682624";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // Who is asking: verify the caller's JWT.
  const authHeader = req.headers.get("Authorization") ?? "";
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: auth } = await asUser.auth.getUser();
  if (!auth?.user) return json({ error: "sign in required" }, 401);

  const db = adminClient();
  const { data: user } = await db.from("users")
    .select("id, home_city, passport_country, phone_e164, phone_verified_at, sms_opt_in, sms_opted_out_at")
    .eq("auth_id", auth.user.id).maybeSingle();
  if (!user) return json({ error: "profile not found" }, 404);

  const body = await req.json().catch(() => ({}));
  const linked = !!(user.phone_e164 && user.phone_verified_at && user.sms_opt_in && !user.sms_opted_out_at);

  if (body?.sync_subscription === true) {
    await syncSubscription(db, user.id);
    return json({ access: await hasAccess(db, user.id) });
  }

  if (body?.set_status && typeof body.set_status === "object") {
    const tripId = String(body.set_status.trip_id ?? "");
    const want = String(body.set_status.status ?? "");
    if (!["watching", "paused", "removed"].includes(want)) return json({ error: "status" }, 400);
    const { data: trip } = await db.from("trips").select("id, status").eq("id", tripId).eq("user_id", user.id).maybeSingle();
    if (!trip) return json({ error: "trip not found" }, 404);
    if (want === "watching" && !(await hasAccessFresh(db, user.id).catch(() => false))) return json({ error: SUBSCRIPTION_REQUIRED }, 402);
    // Not linked yet: on means "pending" until the opt-in text arrives.
    const next = want === "watching" && !linked ? "pending" : want;
    const { error } = await db.from("trips").update({ status: next, updated_at: new Date().toISOString() }).eq("id", tripId);
    if (error) return json({ error: /subscription required/i.test(error.message) ? SUBSCRIPTION_REQUIRED : "update failed" }, /subscription required/i.test(error.message) ? 402 : 500);
    return json({ status: next });
  }

  // Settings "Texts from Travis" switch (see _shared/textingSwitch.ts).
  if (body?.set_texting && typeof body.set_texting === "object") {
    const want = body.set_texting.on === true;
    const phone = user.phone_e164 as string | null;
    const { data: sup } = phone
      ? await db.from("sms_suppressions").select("source").eq("phone_e164", phone).maybeSingle()
      : { data: null };
    const plan = switchPlan({ phone, optedIn: !!user.sms_opt_in, optedOutAt: user.sms_opted_out_at, suppression: sup ? String(sup.source ?? "unknown") : null }, want);
    const now = new Date().toISOString();
    if (plan.kind === "turn_off") {
      await db.from("sms_suppressions").upsert({ phone_e164: phone, opted_out_at: now, source: APP_SWITCH });
      await db.from("users").update({ sms_opt_in: false, sms_opted_out_at: now }).eq("id", user.id);
      await sendblueSetOptOut(phone!, true);
      return json({ on: false });
    }
    if (plan.kind === "turn_on") {
      await db.from("sms_suppressions").delete().eq("phone_e164", phone).eq("source", APP_SWITCH);
      await db.from("users").update({ sms_opt_in: true, sms_opt_in_at: now, sms_opt_in_source: APP_SWITCH, sms_opted_out_at: null }).eq("id", user.id);
      await sendblueSetOptOut(phone!, false);
      return json({ on: true });
    }
    if (plan.kind === "text_start") return json({ on: false, text: { number: TRAVIS_NUMBER, body: "START" } });
    if (plan.kind === "first_text") {
      const code = await createLinkCode(db, user.id, null);
      return json({ on: false, text: { number: TRAVIS_NUMBER, body: `Hi Travis, turn on alerts for my trips (ref ${code})` } });
    }
    if (plan.kind === "no_phone") return json({ on: false, error: "no phone" }, 400);
    return json({ on: plan.on });
  }

  if (body?.link_only === true) {
    if (linked) return json({ linked: true });
    const code = await createLinkCode(db, user.id, null);
    return json({ linked: false, text: { number: TRAVIS_NUMBER, body: `Hi Travis, turn on alerts for my trips (ref ${code})` } });
  }
  const d = body?.destination ?? {};
  const lat = Number(d.latitude), lng = Number(d.longitude);
  const name = String(d.name ?? "").trim();
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return json({ error: "destination required" }, 400);
  const placeId = typeof d.place_id === "string" && !d.place_id.startsWith("place_") ? d.place_id : null;
  const place: Place = {
    name,
    formatted_address: String(d.formatted_address ?? name),
    country_code: typeof d.country_code === "string" ? d.country_code.toUpperCase() : null,
    lat,
    lng,
    is_country: false,
    place_id: placeId,
  };

  const ctx: ToolContext = {
    passport: user.passport_country,
    homeCity: user.home_city,
    homeTimeZone: null,
    placeCache: new Map(),
  };
  // Home time zone feeds the snapshot's time-difference fields. Looked up in
  // the background with the snapshot, so saving the trip answers right away.
  const homeTimeZone = async () => {
    if (!user.home_city) return;
    const home = await resolvePlace(ctx, user.home_city).catch(() => null);
    if (home) ctx.homeTimeZone = ((await timeZoneAt(home.lat, home.lng).catch(() => null))?.timezone as string) ?? null;
  };

  const res = await saveTrip(db, {
    userId: user.id,
    place,
    start: String(body?.start_date ?? ""),
    end: String(body?.end_date ?? ""),
    source: "web",
    briefText: typeof body?.brief_text === "string" ? body.brief_text : null,
    ctx,
    beforeSnapshot: homeTimeZone,
    // Monitoring starts when the opt-in text arrives (redeemLinkCode turns pending → watching).
    status: linked ? "watching" : "pending",
  });
  if ("error" in res) return json({ error: res.error }, res.error === SUBSCRIPTION_REQUIRED ? 402 : 400);
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(res.snapshot);
  else await res.snapshot;

  const out: Record<string, unknown> = {
    trip: {
      id: res.trip.id,
      destination_name: res.trip.destination_name,
      start_date: res.trip.start_date,
      end_date: res.trip.end_date,
    },
    existing: res.existing,
    linked,
    status: res.trip.status,
  };
  if (!linked) {
    const given = typeof body?.link_code === "string" ? body.link_code : null;
    const code = given && await attachLinkCode(db, user.id, given, res.trip.id)
      ? given.toUpperCase()
      : await createLinkCode(db, user.id, res.trip.id);
    out.text = {
      number: TRAVIS_NUMBER,
      body: `Hi Travis, watch my ${res.trip.destination_name} trip ${
        dateRangeLabel(res.trip.start_date, res.trip.end_date)
      } (ref ${code})`,
    };
  }
  return json(out);
});
