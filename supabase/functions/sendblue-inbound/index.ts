// sendblue-inbound — Sendblue "receive" webhook for the Travis texting assistant.
//
// Webhook facts (docs.sendblue.com, checked 2026-12-05):
//   - Sendblue sends the configured webhook secret verbatim in the
//     `sb-signing-secret` header (a shared secret, not an HMAC).
//   - Payload fields used: from_number, to_number, sendblue_number, content,
//     message_handle, is_outbound, group_id, media_url.
//   - Must answer 2xx; Sendblue waits 45 s and retries 5xx up to 3 times, and
//     delivery is at-least-once → we ack fast, do the work in the background,
//     and dedupe on message_handle.
//
// verify_jwt = false (Sendblue can't send a Supabase JWT); auth is the shared
// secret SENDBLUE_WEBHOOK_SECRET, fail-closed.

import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { handleFlightIntake } from "./flights.ts";
import { subscribeLine, SUBSCRIPTION_REQUIRED } from "../_shared/billing.ts";
import { buildWatchStart, FLIGHT_ASK } from "./watchStart.ts";
import { adminClient, isSuppressed, logOutbound, sendblueSend, sendblueSetOptOut, toE164 } from "../_shared/sendblue.ts";
import { parseTypedFlights } from "../_shared/flightIntake.ts";
import { startTyping, type Typing } from "./typing.ts";
import { resolvePlace, runTool, timeZoneAt, type ToolContext, TOOLS } from "../_shared/tripTools.ts";
import { dateRangeLabel, LINK_CODE_RE, listWatchedTrips, pauseByText, redeemLinkCode, saveTrip } from "../_shared/trips.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

// Same model and key as the AI brief (travis-insights), per "use the existing AI setup".
const MODEL = "claude-sonnet-4-6";
const SIGNUP_URL = "poweredbytravis.netlify.app"; // sign-up/HELP texts only
const HISTORY_LIMIT = 12;
const HISTORY_HOURS = 6; // older texts are a different conversation
const MAX_REPLY_CHARS = 320; // one bubble

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "OPT OUT"]);
const START_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE", "OPTIN", "OPT IN"]);
const HELP_WORDS = new Set(["HELP", "INFO"]);

const HELP_TEXT =
  `Travis: your trip assistant. Text me any trip question. Reply STOP to stop texts, START to turn them back on. More at ${SIGNUP_URL}`;
const STOP_TEXT = "You're unsubscribed from Travis texts and won't get any more. Reply START to turn them back on.";
const START_TEXT = "You're back on. Text me any trip question anytime. Reply STOP to opt out.";
const SIGNUP_TEXT =
  `Hi, this is Travis. I don't recognize this number yet. Sign up at ${SIGNUP_URL} with this phone number and I can help with your trips.`;
const FALLBACK_TEXT = "I hit a snag answering that. Try again in a minute.";
// If no reply has gone out by then, send one short status line first.
const SLOW_MS = 8_000;

type Payload = {
  from_number?: string;
  to_number?: string;
  sendblue_number?: string;
  content?: string;
  message_handle?: string;
  is_outbound?: boolean;
  group_id?: string | null;
  media_url?: string | null;
  service?: string | null; // "iMessage" | "SMS" | ...
};

type UserRow = {
  id: string;
  full_name: string | null;
  home_city: string | null;
  passport_country: string | null;
  travel_styles: string[] | null;
  travel_frequency: string | null;
  travel_pace: string | null;
  airlines: string[] | null;
  alert_preferences: Record<string, boolean> | null;
  sms_opt_in: boolean;
  sms_opted_out_at: string | null;
  phone_verified_at: string | null;
};

const ok = (body: Record<string, unknown> = { ok: true }) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

/** Constant-time string compare. */
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function keyword(text: string): "stop" | "start" | "help" | null {
  const k = text.trim().toUpperCase().replace(/[.!]+$/, "");
  if (STOP_WORDS.has(k)) return "stop";
  if (START_WORDS.has(k)) return "start";
  if (HELP_WORDS.has(k)) return "help";
  return null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const expected = Deno.env.get("SENDBLUE_WEBHOOK_SECRET");
  const got = req.headers.get("sb-signing-secret") ?? "";
  if (!expected) {
    console.error("[sendblue-inbound] SENDBLUE_WEBHOOK_SECRET not set; rejecting");
    return new Response("Not configured", { status: 401 });
  }
  if (!safeEqual(got, expected)) return new Response("Unauthorized", { status: 401 });

  const p: Payload = await req.json().catch(() => ({}));
  // Only 1:1 inbound messages. Outbound status callbacks and group chats are ignored.
  if (p.is_outbound || p.group_id) return ok({ ignored: true });
  const phone = toE164(p.from_number);
  if (!phone) return ok({ ignored: "no_sender" });
  const line = toE164(p.sendblue_number ?? p.to_number);
  const text = (p.content ?? "").trim();

  const db = adminClient();
  const user = await findUser(db, phone);

  const { error: insErr } = await db.from("messages").insert({
    user_id: user?.id ?? null,
    phone_e164: phone,
    direction: "inbound",
    body: text || (p.media_url ? "[media]" : ""),
    sendblue_message_id: p.message_handle ?? null,
    sendblue_line: line,
    status: "RECEIVED",
  });
  if (insErr?.code === "23505") return ok({ duplicate: true }); // Sendblue retry
  if (insErr) {
    console.error("[sendblue-inbound] log failed", insErr.message);
    return new Response("Log failed", { status: 500 }); // let Sendblue retry
  }

  // Typing bubble right away, before any slow work. iMessage only (not SMS
  // fallback), never for STOP/START/HELP or opted-out numbers. No read receipts.
  const imessage = String(p.service ?? "").toLowerCase() === "imessage";
  let typing: Typing | null = null;
  if (imessage && !keyword(text) && !user?.sms_opted_out_at && !(await isSuppressed(db, phone))) {
    typing = startTyping(phone, line);
  }

  const work = handle(db, { phone, line, text, hasMedia: !!p.media_url, mediaUrl: p.media_url ?? null, user, typing })
    .catch((e) => console.error("[sendblue-inbound] handler error", String(e)))
    .finally(() => typing?.stop());
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
  else await work;
  return ok();
});

// deno-lint-ignore no-explicit-any
async function findUser(db: any, phone: string): Promise<UserRow | null> {
  const { data, error } = await db
    .from("users")
    .select(
      "id, full_name, home_city, passport_country, travel_styles, travel_frequency, travel_pace, airlines, alert_preferences, sms_opt_in, sms_opted_out_at, phone_verified_at",
    )
    .eq("phone_e164", phone)
    .limit(2);
  // Two profiles with the same number: don't guess whose data to use.
  if (error || !data || data.length !== 1) return null;
  return data[0] as UserRow;
}

async function handle(
  // deno-lint-ignore no-explicit-any
  db: any,
  m: {
    phone: string; line: string | null; text: string; hasMedia: boolean; mediaUrl?: string | null; user: UserRow | null;
    typing?: Typing | null;
  },
) {
  const { phone, line, text, user } = m;
  const now = new Date().toISOString();
  let sent = 0;
  const reply = async (body: string, kind: string, tools: unknown[] | null = null) => {
    sent++;
    // Stop refreshing first so the bubble can't reappear after the reply lands.
    await m.typing?.stop();
    const result = await sendblueSend(phone, body, line);
    await logOutbound(db, { userId: user?.id ?? null, phone, body, kind, line, result, tools });
    if (!result.ok) console.error("[sendblue-inbound] send failed", result.reason);
  };

  const kw = keyword(text);

  // STOP: record opt-out at the phone level and on the profile, send one
  // confirmation, then silence. Repeat STOPs don't re-confirm.
  if (kw === "stop") {
    const already = await isSuppressed(db, phone);
    await db.from("sms_suppressions").upsert({ phone_e164: phone, opted_out_at: now, source: "keyword_stop" });
    if (user) {
      await db.from("users").update({ sms_opt_in: false, sms_opted_out_at: now }).eq("id", user.id);
      // Monitoring and texting are one opt-in: STOP ends monitoring on every
      // trip, so they all go back to "Monitor this trip" in the app.
      await db.from("trips").update({ status: "removed", updated_at: now })
        .eq("user_id", user.id).in("status", ["watching", "pending", "paused"]);
    }
    if (already) return;
    let result = await sendblueSend(phone, STOP_TEXT, line);
    // Sendblue applies its own STOP suppression before we see the text, which
    // blocks the confirmation. Lift it for this one message, then restore it.
    if (!result.ok && /OPTED_OUT/i.test(result.reason)) {
      if (await sendblueSetOptOut(phone, false)) {
        result = await sendblueSend(phone, STOP_TEXT, line);
        await sendblueSetOptOut(phone, true);
      }
    }
    await logOutbound(db, { userId: user?.id ?? null, phone, body: STOP_TEXT, kind: "keyword", line, result });
    if (!result.ok) console.error("[sendblue-inbound] STOP confirmation failed", result.reason);
    return;
  }

  // START: the only thing that lifts an opt-out.
  if (kw === "start") {
    await db.from("sms_suppressions").delete().eq("phone_e164", phone);
    if (user) {
      await db.from("users").update({
        sms_opt_in: true,
        sms_opt_in_at: now,
        sms_opt_in_source: "keyword_start",
        sms_opted_out_at: null,
      }).eq("id", user.id);
    }
    await sendblueSetOptOut(phone, false); // keep Sendblue's list in step (it also honors START itself)
    await reply(START_TEXT, "keyword");
    return;
  }

  // Opted out: never text, whatever they send (HELP included).
  if (user?.sms_opted_out_at || (await isSuppressed(db, phone))) return;

  if (kw === "help") {
    await reply(HELP_TEXT, "keyword");
    return;
  }

  // "Text Travis" from the results page: the pre-filled text carries a one-time
  // code that links this phone to the account and confirms the watched trip.
  const link = text.match(LINK_CODE_RE);
  if (link) {
    const linked = await redeemLinkCode(db, link[1], phone);
    if (linked) {
      await db.from("messages").update({ user_id: linked.userId })
        .eq("phone_e164", phone).eq("direction", "inbound").is("user_id", null)
        .gte("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
      const t = linked.trip;
      const specific = t && t.status === "watching"
        ? await buildWatchStart(db, t.id).catch((e) => (console.error("[sendblue-inbound] watch start", String(e)), null))
        : null;
      const body = specific ?? (t && t.status === "watching"
        ? `Watching your ${t.destination_name} trip, ${dateRangeLabel(t.start_date, t.end_date)}. I'll text you if entry rules or anything on the ground changes before you go. ${FLIGHT_ASK} Reply STOP to opt out.`
        : `You're set. I'll text you if anything changes on trips you watch. Text me any trip question. Reply STOP to opt out.`);
      await m.typing?.stop();
      const result = await sendblueSend(phone, body, line);
      await logOutbound(db, { userId: linked.userId, phone, body, kind: "link_confirm", line, result });
      return;
    }
    if (!user) {
      await reply("That link has expired. Tap Monitor this trip on the results page again and I'll send a new one.", "keyword");
      return;
    }
    // Known user with a stale code: carry on and answer the text normally.
  }

  // Unknown number: one sign-up nudge per 24 h, so a chatty stranger can't loop us.
  if (!user) {
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { count } = await db
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("phone_e164", phone)
      .eq("direction", "outbound")
      .eq("kind", "signup_prompt")
      .gte("created_at", since);
    if (!count) await reply(SIGNUP_TEXT, "signup_prompt");
    return;
  }

  if (!user.phone_verified_at) {
    await db.from("users").update({ phone_verified_at: now }).eq("id", user.id);
  }
  // Texting Travis first is the opt-in moment ("Text Travis" button flow).
  if (!user.sms_opt_in) {
    await db.from("users").update({ sms_opt_in: true, sms_opt_in_at: now, sms_opt_in_source: "inbound_text" })
      .eq("id", user.id);
  }

  // Slow replies (photos, flight lookups, AI with tools) get one short status
  // line first: right away for a photo, otherwise if nothing has gone out by
  // SLOW_MS. Only while the typing bubble is on (iMessage, not keywords).
  let statusSent = false;
  const status = async (body: string) => {
    if (!m.typing || statusSent || sent) return;
    statusSent = true;
    const result = await sendblueSend(phone, body, line);
    await logOutbound(db, { userId: user.id, phone, body, kind: "status", line, result });
    m.typing.kick(); // the status bubble cleared the typing bubble
  };
  const slowLine = m.mediaUrl
    ? "Reading your confirmation…"
    : parseTypedFlights(text, new Date())?.length
    ? "Looking up your flight…"
    : "Checking on that…";
  if (m.mediaUrl) await status(slowLine);
  const slowTimer = setTimeout(() => void status(slowLine).catch(() => {}), SLOW_MS);
  try {
    await answer(db, user, phone, text, m.mediaUrl ?? null, reply);
  } finally {
    clearTimeout(slowTimer);
  }
}

async function answer(
  // deno-lint-ignore no-explicit-any
  db: any,
  user: UserRow,
  phone: string,
  text: string,
  mediaUrl: string | null,
  reply: (body: string, kind: string, tools?: unknown[] | null) => Promise<void>,
) {
  // Flights by text: a photo of a confirmation/boarding pass, a typed
  // "DL1234 Dec 15", or the YES/NO/return date for flights already read.
  if (await handleFlightIntake(db, user, text, mediaUrl, reply)) return;

  // "stop watching Lisbon" / "resume watching Lisbon": same as the app's row toggle.
  const paused = text && !mediaUrl ? await pauseByText(db, user.id, text) : null;
  if (paused) {
    await reply(paused, "trip_pause");
    return;
  }

  if (!text) {
    await reply("I can read flight confirmations and boarding passes, and text messages. What would you like to know?", "chat");
    return;
  }

  let out: string;
  let tools: ToolLog[] = [];
  try {
    const note = mediaUrl
      ? "The traveler sent a photo with this text. The photo step found no flight details in it; answer their text."
      : null;
    ({ text: out, tools } = await generateReply(db, user, phone, note));
  } catch (e) {
    console.error("[sendblue-inbound] AI error", String(e));
    out = FALLBACK_TEXT;
  }
  await reply(out, "chat", tools.length ? tools : null);
}

type ToolLog = { name: string; input: unknown; ok: boolean; ms: number };

const ALL_TOOLS: Anthropic.Tool[] = [
  ...TOOLS,
  {
    name: "watch_trip",
    description:
      "Start watching a trip for the traveler: Travis will alert them if entry rules, weather or events change before they go. Needs a city (not a whole country) and exact dates.",
    input_schema: {
      type: "object",
      properties: {
        destination: { type: "string", description: "City, e.g. 'Lisbon' or 'Kyoto, Japan'." },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["destination", "start_date", "end_date"],
    },
  },
];

async function watchTripTool(
  // deno-lint-ignore no-explicit-any
  db: any,
  user: UserRow,
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const dest = String(input.destination ?? "").trim();
  const place = dest ? await resolvePlace(ctx, dest) : null;
  if (!place) return { ok: false, unavailable: `couldn't find "${dest}" on the map` };
  const r = await saveTrip(db, {
    userId: user.id,
    place,
    start: String(input.start_date ?? ""),
    end: String(input.end_date ?? ""),
    source: "sms",
    ctx,
  });
  if ("error" in r && r.error === SUBSCRIPTION_REQUIRED) return { ok: false, subscription_required: true };
  if ("error" in r) return { ok: false, unavailable: `couldn't save the trip: ${r.error}` };
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(r.snapshot);
  else await r.snapshot;
  return {
    ok: true,
    already_watching: r.existing,
    destination: r.trip.destination_name,
    dates: dateRangeLabel(r.trip.start_date, r.trip.end_date),
  };
}

const VOICE = `You are Travis, a travel assistant who answers by text message.

How you answer:
- Reply to their latest message only; earlier messages are context. If it's thanks, "ok" or small talk, answer in a few words and call no tools.
- Answer first, in 2 to 4 short sentences, 300 characters at most (hard limit: one text bubble). No opener like "Here is everything" or "Here's what you need to know". Start with the answer.
- Lead with the thing they wouldn't know or might need to act on: entry that needs action (visa on arrival, e-visa, fee, arrival form, passport validity), a public holiday or big event during their dates, an unusual time difference. Routine weather comes after, if at all.
- Pick the 2 or 3 facts that matter most and leave the rest out; they can ask. No padding or commentary ("expect some activity", "should be fine", "worth noting").
- Events: mention only items with affects_trip true, using their impact. Leave out the rest. If none affect the trip and they asked about events, say none are listed that would affect the trip.
- On the ground (get_on_the_ground): in a normal reply, mention at most one item, and only if affects_trip_dates is true, as one short clause in its "short" words (e.g. "Heads up: no alcohol sales election weekend, May 30-Jun 1."). No reason, no source, no explanation. Only if they ask ("why?", "tell me more", "what's that?") give the item's details: when in local terms, what it means, what to do, the why in its own words, and the source named plainly ("per the Colombian government"); send source_url only if they ask for a link. Always: no jargon ("level", "advisory", "decree", "public order"), no opinions on governments, parties or politicians, no speculation beyond the item. Empty list: nothing unusual on the ground.
- Visa on arrival: the entry data has no fee or payment method. Never state a fee amount or how to pay, and don't tell them to bring cash. If they ask about the fee, say it isn't in your entry data.
- Time difference: when a tool result has mention_time_difference true, add time_difference as a short clause (e.g. "10h 45m ahead of New York"). Otherwise leave it out.
- Weather: use the tool's summary and temp_range as given (they match the results page), in its unit; never convert or re-count rain days. For typical weather, use the given ranges and say it's from past years.
- Photos: Travis reads photos and screenshots of flight booking confirmations and boarding passes (another step reads them before you see the message; an inbound "[media]" is a photo it already handled). Never say you can't read images or attachments. If they ask why a photo didn't work, or the photo step couldn't read it, say: "I couldn't read that photo. Try a screenshot, or type the flight number and date."
- Never send the user to a website or app to look something up. You have the data tools; use them and answer.
- No "Great question", no exclamation marks, no filler, no emojis. Plain text only: no markdown or lists, and no links unless they ask for an on-the-ground source.
- No sign-off. Travis just talks.

Facts:
- Every fact about a destination (entry rules, weather, holidays, events, money, time, airports) must come from a tool result in this conversation. Never fill gaps from memory.
- If a tool returns unavailable, say exactly what you couldn't get (e.g. "I can't get event listings for Kathmandu right now"). Don't guess.
- Don't draw conclusions the data doesn't state, such as crowd levels, "peak season", or what to pack. An empty event list means only that nothing is listed: say "no public holidays or major sports or festivals listed".
- Weather results labeled typical_from_past_years are not a forecast. Say "usually" or "the last few years", not "will".
- Entry rules are for the traveler's own passport; the tool already knows it.

Destination and dates:
- "This week" means: if they have a WATCHED TRIP to that place, that trip's dates; otherwise exactly the THIS WEEK dates given below. Never pick other dates for "this week".
- Work out the destination and dates from the conversation. Today's date is below; resolve "next week" as next Monday to Sunday, "first week of April" as April 1-7 of the next April.
- If the user names only a country, use national data for it, and for city-level data (weather, events, airports) use the city they mentioned before, otherwise the capital, and say which city you used.
- WATCHED TRIPS (below) have exact dates. If the question is about a watched trip's destination (same city, or its country), use that trip's dates instead of guessing, and say so briefly ("for your Dec 7-11 trip"). Dates the user gives in the text win over a watched trip.
- To watch a new trip ("watch Lisbon March 3-9"), call watch_trip with a city and exact dates. If the dates are missing, ask once. After it succeeds, confirm in one sentence with the destination and dates, e.g. "Watching Lisbon, Mar 3-9. I'll text you if entry rules, weather or events change."
- Saved destinations have no dates.
- If dates matter and are missing, ask once, briefly, and stop. If you already asked earlier in this thread and still have no dates, use the next 7 days and say so.
- Only call the tools you need for what they asked. For a broad "what should I know" question, get entry, events, on the ground and weather; add others only if asked. Call independent tools in parallel.`;

// deno-lint-ignore no-explicit-any
async function generateReply(db: any, user: UserRow, phone: string, photoNote: string | null = null): Promise<{ text: string; tools: ToolLog[] }> {
  const ctx: ToolContext = {
    passport: user.passport_country,
    homeCity: user.home_city,
    homeTimeZone: null,
    placeCache: new Map(),
  };
  const homeTzP = (async () => {
    if (!user.home_city) return null;
    const p = await resolvePlace(ctx, user.home_city);
    ctx.fahrenheit = p?.country_code === "US";
    const a = p ? await timeZoneAt(p.lat, p.lng) : null;
    return (a?.timezone as string | undefined) ?? null;
  })().catch(() => null);

  const [{ data: trips }, { data: history }, homeTz, watched] = await Promise.all([
    db.from("pinned_locations")
      .select("name, formatted_address, country_code, pinned_at")
      .eq("user_id", user.id)
      .order("pinned_at", { ascending: false })
      .limit(10),
    db.from("messages")
      .select("direction, body, kind, error")
      .eq("phone_e164", phone)
      .neq("body", "")
      .neq("kind", "status") // "Checking on that…" isn't conversation
      .gte("created_at", new Date(Date.now() - HISTORY_HOURS * 3600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT),
    homeTzP,
    listWatchedTrips(db, user.id).catch(() => []),
  ]);
  ctx.homeTimeZone = homeTz;

  const tz = homeTz ?? "UTC";
  // Same question, same dates: "this week" is computed here, not by the model.
  const weekStart = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
  const weekEnd = new Date(Date.parse(weekStart + "T12:00:00Z") + 6 * 86_400_000).toISOString().slice(0, 10);
  const today = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "long", year: "numeric", month: "long", day: "numeric",
  }).format(new Date());

  const profile = {
    name: user.full_name,
    home_city: user.home_city,
    passport_country: user.passport_country,
    travel_styles: user.travel_styles,
    travel_frequency: user.travel_frequency,
    travel_pace: user.travel_pace,
    airlines: user.airlines,
  };

  const system = [
    VOICE,
    "",
    `Today is ${today} (${tz}).`,
    `THIS WEEK (when they say "this week" and have no watched trip to that place): ${weekStart} to ${weekEnd}.`,
    ...(photoNote ? [photoNote] : []),
    "TRAVELER PROFILE: " + JSON.stringify(profile),
    "WATCHED TRIPS: " + JSON.stringify(watched.map((t) => ({
      destination: t.formatted_address ?? t.destination_name,
      country_code: t.country_code,
      start_date: t.start_date,
      end_date: t.end_date,
    }))),
    "SAVED DESTINATIONS (no dates stored): " + JSON.stringify(trips ?? []),
  ].join("\n");

  const messages = buildHistory((history ?? []) as HistoryRow[]);
  if (!messages.length) throw new Error("no user turn");

  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const log: ToolLog[] = [];
  const started = Date.now();

  for (let round = 0; round < 5; round++) {
    const res = await client.messages.create({ model: MODEL, max_tokens: 1024, system, tools: ALL_TOOLS, messages });
    if (res.stop_reason === "refusal") return { text: FALLBACK_TEXT, tools: log };

    if (res.stop_reason !== "tool_use") {
      const out = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
      return { text: tidy(out) || FALLBACK_TEXT, tools: log };
    }

    // Run every tool call from this turn in parallel; return all results in one message.
    messages.push({ role: "assistant", content: res.content });
    const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const results = await Promise.all(calls.map(async (c) => {
      const t0 = Date.now();
      let out: Record<string, unknown>;
      try {
        out = c.name === "watch_trip"
          ? await watchTripTool(db, user, ctx, c.input as Record<string, unknown>)
          : await runTool(ctx, c.name, c.input as Record<string, unknown>);
      } catch (e) {
        out = { ok: false, unavailable: `${c.name} failed`, detail: String(e).slice(0, 120) };
      }
      log.push({ name: c.name, input: c.input, ok: out.ok === true, ms: Date.now() - t0 });
      return { type: "tool_result" as const, tool_use_id: c.id, content: JSON.stringify(out) };
    }));
    messages.push({ role: "user", content: results });
    // No access: the reply is the fixed subscribe text (with the App Store link), not the model's wording.
    if (results.some((r) => r.content.includes('"subscription_required":true'))) return { text: subscribeLine(), tools: log };

    if (Date.now() - started > 90_000) break; // keep well inside the background-task limit
  }
  return { text: FALLBACK_TEXT, tools: log };
}

type HistoryRow = { direction: string; body: string; kind: string | null; error: string | null };
const KEYWORD_RE = /^\s*(stop|start|help|unstop|unsubscribe|cancel|end|quit|revoke|opt ?out|info)\s*$/i;

/**
 * Turn the logged thread (newest first) into chat turns, oldest first.
 * Leaves out STOP/START/HELP exchanges, replies that never reached the phone,
 * and earlier questions that never got a delivered answer, so the model only
 * answers the latest message. Consecutive same-role turns are merged.
 */
function buildHistory(rows: HistoryRow[]): Anthropic.MessageParam[] {
  const chrono = [...rows].reverse();
  const turns: { role: "user" | "assistant"; text: string }[] = [];
  chrono.forEach((r, i) => {
    const isLast = i === chrono.length - 1;
    if (r.direction === "inbound") {
      if (KEYWORD_RE.test(r.body)) return;
      // Answered = the first reply after it (skipping follow-up texts) was delivered.
      const next = chrono.slice(i + 1).find((x) => x.direction === "outbound");
      const answered = !!next && !next.error && next.kind !== "keyword";
      if (!isLast && !answered) return;
      turns.push({ role: "user", text: r.body });
    } else {
      if (r.error || r.kind === "keyword") return;
      turns.push({ role: "assistant", text: r.body });
    }
  });
  const merged: { role: "user" | "assistant"; text: string }[] = [];
  for (const t of turns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === t.role) prev.text += "\n" + t.text;
    else merged.push({ ...t });
  }
  while (merged.length && merged[0].role !== "user") merged.shift();
  return merged.map((t) => ({ role: t.role, content: t.text }));
}

/** Enforce the voice rules the model might slip on. */
function tidy(s: string): string {
  let t = s.replace(/\*\*|__|`|^#+\s*/gm, "")
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/!+/g, ".")
    .replace(/^(great|good|excellent) question[.,]?\s*/i, "")
    .replace(/^here('s| is) (everything|what you need to know|the rundown)[^.:]*[.:]\s*/i, "")
    .replace(/\s+/g, " ")
    .trim();
  // Drop any sentence that points the user elsewhere to look things up.
  const sentences = t.match(/[^.?]+[.?]+|[^.?]+$/g) ?? [t];
  t = sentences.filter((x) => !/poweredbytravis|website|the app\b/i.test(x)).join(" ").replace(/\s+/g, " ").trim();
  if (t.length <= MAX_REPLY_CHARS) return t;
  const cut = t.slice(0, MAX_REPLY_CHARS);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "));
  return end > 80 ? cut.slice(0, end + 1) : cut.trimEnd() + "…";
}
