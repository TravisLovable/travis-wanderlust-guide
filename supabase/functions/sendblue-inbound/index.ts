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
import { adminClient, isSuppressed, logOutbound, sendblueSend, toE164 } from "../_shared/sendblue.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

// Same model and key as the AI brief (travis-insights), per "use the existing AI setup".
const MODEL = "claude-sonnet-4-6";
const SIGNUP_URL = "poweredbytravis.netlify.app";
const HISTORY_LIMIT = 12;
const MAX_REPLY_CHARS = 600;

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "OPT OUT"]);
const START_WORDS = new Set(["START", "UNSTOP", "SUBSCRIBE", "OPTIN", "OPT IN"]);
const HELP_WORDS = new Set(["HELP", "INFO"]);

const HELP_TEXT =
  `Travis: your trip assistant. Text me any trip question. Reply STOP to stop texts, START to turn them back on. More at ${SIGNUP_URL}`;
const START_TEXT = "You're back on. Text me any trip question anytime. Reply STOP to opt out.";
const SIGNUP_TEXT =
  `Hi, this is Travis. I don't recognize this number yet. Sign up at ${SIGNUP_URL} with this phone number and I can help with your trips.`;
const FALLBACK_TEXT = "Sorry, I hit a snag answering that. Try again in a minute.";

type Payload = {
  from_number?: string;
  to_number?: string;
  sendblue_number?: string;
  content?: string;
  message_handle?: string;
  is_outbound?: boolean;
  group_id?: string | null;
  media_url?: string | null;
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

  const work = handle(db, { phone, line, text, hasMedia: !!p.media_url, user }).catch((e) =>
    console.error("[sendblue-inbound] handler error", String(e))
  );
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(work);
  else await work;
  return ok();
});

// deno-lint-ignore no-explicit-any
async function findUser(db: any, phone: string): Promise<UserRow | null> {
  const { data, error } = await db
    .from("users")
    .select(
      "id, full_name, home_city, passport_country, travel_styles, travel_frequency, travel_pace, airlines, alert_preferences, sms_opt_in, sms_opted_out_at",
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
  m: { phone: string; line: string | null; text: string; hasMedia: boolean; user: UserRow | null },
) {
  const { phone, line, text, user } = m;
  const now = new Date().toISOString();
  const reply = async (body: string, kind: string) => {
    const result = await sendblueSend(phone, body, line);
    await logOutbound(db, { userId: user?.id ?? null, phone, body, kind, line, result });
    if (!result.ok) console.error("[sendblue-inbound] send failed", result.reason);
  };

  const kw = keyword(text);

  // STOP: record opt-out at the phone level and on the profile. Send nothing.
  if (kw === "stop") {
    await db.from("sms_suppressions").upsert({ phone_e164: phone, opted_out_at: now, source: "keyword_stop" });
    if (user) await db.from("users").update({ sms_opt_in: false, sms_opted_out_at: now }).eq("id", user.id);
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
    await reply(START_TEXT, "keyword");
    return;
  }

  // Opted out: never text, whatever they send (HELP included).
  if (user?.sms_opted_out_at || (await isSuppressed(db, phone))) return;

  if (kw === "help") {
    await reply(HELP_TEXT, "keyword");
    return;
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

  // Texting Travis first is the opt-in moment ("Text Travis" button flow).
  if (!user.sms_opt_in) {
    await db.from("users").update({ sms_opt_in: true, sms_opt_in_at: now, sms_opt_in_source: "inbound_text" })
      .eq("id", user.id);
  }

  if (!text) {
    await reply("I can only read text messages for now. What would you like to know?", "chat");
    return;
  }

  let answer: string;
  try {
    answer = await generateReply(db, user, phone);
  } catch (e) {
    console.error("[sendblue-inbound] AI error", String(e));
    answer = FALLBACK_TEXT;
  }
  await reply(answer, "chat");
}

// deno-lint-ignore no-explicit-any
async function generateReply(db: any, user: UserRow, phone: string): Promise<string> {
  const [{ data: trips }, { data: history }] = await Promise.all([
    db.from("pinned_locations")
      .select("name, formatted_address, country_code, pinned_at")
      .eq("user_id", user.id)
      .order("pinned_at", { ascending: false })
      .limit(10),
    db.from("messages")
      .select("direction, body")
      .eq("phone_e164", phone)
      .neq("body", "")
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT),
  ]);

  const profile = {
    name: user.full_name,
    home_city: user.home_city,
    passport_country: user.passport_country,
    travel_styles: user.travel_styles,
    travel_frequency: user.travel_frequency,
    travel_pace: user.travel_pace,
    airlines: user.airlines,
    alert_preferences: user.alert_preferences,
  };

  const system = [
    "You are Travis, a travel assistant replying by text message (iMessage/SMS).",
    "Write plain text only: no markdown, no bullet symbols, no links other than the one below. Keep replies under 3 short sentences unless the user asks for detail.",
    "Use the traveler's profile and saved destinations below to personalize answers.",
    "Facts rule: do not state specific entry/visa rules, vaccine requirements, prices, schedules, weather, or safety conditions from memory. Those come from Travis's verified data sources. If asked, say you'll keep it short and point them to search the destination at " + SIGNUP_URL + " for the verified answer.",
    "You may help with general planning, packing, and how-to questions, and say when you're not sure.",
    "Never invent trips, dates, or bookings that aren't in the context.",
    "",
    "TRAVELER PROFILE (JSON):",
    JSON.stringify(profile),
    "",
    "SAVED DESTINATIONS (most recent first; no travel dates are stored yet):",
    JSON.stringify(trips ?? []),
  ].join("\n");

  // Oldest → newest; the API requires the first turn to be the user.
  const turns = ((history ?? []) as { direction: string; body: string }[]).reverse()
    .map((h) => ({ role: h.direction === "inbound" ? "user" as const : "assistant" as const, content: h.body }));
  while (turns.length && turns[0].role !== "user") turns.shift();
  if (!turns.length) throw new Error("no user turn");

  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system,
    messages: turns,
  });
  if (res.stop_reason === "refusal") return FALLBACK_TEXT;
  const out = res.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join(" ")
    .replace(/\*\*|__|`/g, "")
    .trim();
  if (!out) return FALLBACK_TEXT;
  return out.length > MAX_REPLY_CHARS ? out.slice(0, MAX_REPLY_CHARS - 1).trimEnd() + "…" : out;
}
