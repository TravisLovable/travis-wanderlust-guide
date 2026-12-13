// Sendblue (iMessage/SMS) client + the shared sendText() helper.
//
// API facts (docs.sendblue.com, checked 2026-12-05):
//   POST {base}/api/send-message
//   headers: sb-api-key-id, sb-api-secret-key
//   body:    { number (E.164, required), content, from_number (E.164; required on
//             shared-line plans), status_callback? }
//   200 →    { message_handle, status, error_code, error_message, error_key, ... }
//   error_key "OPTED_OUT" / status "DECLINED" = Sendblue refused to deliver.
// The docs show two hosts (api.sendblue.co in the API reference, api.sendblue.com
// in the guides), so the base is overridable with SENDBLUE_API_BASE.
//
// Secrets: SENDBLUE_API_KEY_ID, SENDBLUE_API_SECRET, optional SENDBLUE_FROM_NUMBER.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.54.0";

const API_BASE = (Deno.env.get("SENDBLUE_API_BASE") || "https://api.sendblue.co").replace(/\/$/, "");

export type SendResult =
  | { ok: true; messageId: string | null; status: string | null }
  | { ok: false; reason: string };

export function adminClient(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

/** "+1 (555) 123-4567" → "+15551234567"; null if it can't be E.164. */
export function toE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

/** Hard gate: true if this number has texted STOP (phone-level, survives profile changes). */
export async function isSuppressed(db: SupabaseClient, phone: string): Promise<boolean> {
  const { data, error } = await db.from("sms_suppressions").select("phone_e164").eq("phone_e164", phone).maybeSingle();
  // Fail closed: if we can't check, treat as suppressed.
  return error ? true : !!data;
}

/** Low-level send. Callers must have already applied consent rules. */
export async function sendblueSend(
  to: string,
  content: string,
  fromNumber?: string | null,
): Promise<SendResult> {
  const keyId = Deno.env.get("SENDBLUE_API_KEY_ID");
  const secret = Deno.env.get("SENDBLUE_API_SECRET");
  if (!keyId || !secret) return { ok: false, reason: "sendblue_not_configured" };
  const from = fromNumber || Deno.env.get("SENDBLUE_FROM_NUMBER") || undefined;
  try {
    const r = await fetch(`${API_BASE}/api/send-message`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "sb-api-key-id": keyId, "sb-api-secret-key": secret },
      body: JSON.stringify({ number: to, content, ...(from ? { from_number: from } : {}) }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.status === "ERROR" || j?.status === "DECLINED" || j?.error_key) {
      const why = [j?.error_key ?? j?.error_code ?? j?.status ?? "error", j?.error_message ?? j?.message]
        .filter(Boolean).join(":");
      return { ok: false, reason: `sendblue:${r.status}:${String(why).slice(0, 200)}` };
    }
    return { ok: true, messageId: j?.message_handle ?? null, status: j?.status ?? null };
  } catch (e) {
    return { ok: false, reason: `sendblue_request_failed:${String(e).slice(0, 120)}` };
  }
}

/**
 * Set Sendblue's own opt-out flag for a number (POST /api/v2/contacts/opt-out,
 * docs.sendblue.com, checked 2026-12-05). Sendblue suppresses on STOP by itself;
 * this keeps its list in step with ours. Returns true on success.
 */
export async function sendblueSetOptOut(number: string, optedOut: boolean): Promise<boolean> {
  const keyId = Deno.env.get("SENDBLUE_API_KEY_ID");
  const secret = Deno.env.get("SENDBLUE_API_SECRET");
  if (!keyId || !secret) return false;
  try {
    const r = await fetch(`${API_BASE}/api/v2/contacts/opt-out`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "sb-api-key-id": keyId, "sb-api-secret-key": secret },
      body: JSON.stringify({ number, opted_out: optedOut }),
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j?.opted_out !== optedOut) {
      console.error("[sendblue] opt-out update failed", r.status, JSON.stringify(j).slice(0, 200));
      return false;
    }
    return true;
  } catch (e) {
    console.error("[sendblue] opt-out update failed", String(e).slice(0, 120));
    return false;
  }
}

/**
 * One message by its handle (GET /api/v2/messages/:id; docs.sendblue.com,
 * checked 2026-12-13): media_url, service, content. Ops use only.
 */
export async function sendblueGetMessage(handle: string): Promise<Record<string, unknown> | null> {
  const keyId = Deno.env.get("SENDBLUE_API_KEY_ID");
  const secret = Deno.env.get("SENDBLUE_API_SECRET");
  if (!keyId || !secret) return null;
  for (const base of [...new Set([API_BASE, "https://api.sendblue.com"])]) {
    const r = await fetch(`${base}/api/v2/messages/${encodeURIComponent(handle)}`, {
      headers: { "sb-api-key-id": keyId, "sb-api-secret-key": secret },
      signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (r?.ok) {
      const j = await r.json().catch(() => null);
      return (j?.data ?? j) as Record<string, unknown> | null;
    }
  }
  return null;
}

/**
 * Typing bubble (POST /api/send-typing-indicator; docs.sendblue.com, checked
 * 2026-12-13). iMessage 1:1 only, needs an existing conversation, best effort.
 * It shows for max_duration_ms (default 60 s, max 300 s) or until state "stop"
 * (a no-op if none is showing). Lines on older firmware answer 503 to
 * stop/duration requests; then a plain start is used and stop is skipped.
 */
export async function sendblueTyping(
  number: string,
  fromNumber: string | null,
  state: "start" | "stop",
  maxDurationMs?: number,
): Promise<{ ok: boolean; legacy?: boolean }> {
  const from = fromNumber || Deno.env.get("SENDBLUE_FROM_NUMBER") || undefined;
  const body: Record<string, unknown> = { number, state, ...(from ? { from_number: from } : {}) };
  if (state === "start" && maxDurationMs) body.max_duration_ms = maxDurationMs;
  let r = await sbPost("/api/send-typing-indicator", body);
  if (r.status === 503) {
    if (state === "stop") return { ok: false, legacy: true };
    r = await sbPost("/api/send-typing-indicator", { number, ...(from ? { from_number: from } : {}) });
    if (r.ok) return { ok: true, legacy: true };
  }
  if (!r.ok) console.warn("[sendblue] typing", state, "failed", r.status, r.body.slice(0, 160));
  return { ok: r.ok };
}

async function sbPost(path: string, body: unknown): Promise<{ ok: boolean; status: number; body: string }> {
  const keyId = Deno.env.get("SENDBLUE_API_KEY_ID");
  const secret = Deno.env.get("SENDBLUE_API_SECRET");
  if (!keyId || !secret) return { ok: false, status: 0, body: "sendblue_not_configured" };
  try {
    const r = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "sb-api-key-id": keyId, "sb-api-secret-key": secret },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const text = await r.text().catch(() => "");
    let j: Record<string, unknown> = {};
    try { j = JSON.parse(text); } catch { /* not JSON */ }
    const bad = j.status === "ERROR" || j.status === "DECLINED" || !!j.error_key;
    return { ok: r.ok && !bad, status: r.status, body: text };
  } catch (e) {
    return { ok: false, status: 0, body: String(e) };
  }
}

/** Log an outbound attempt (sent or blocked). */
export async function logOutbound(
  db: SupabaseClient,
  row: {
    userId: string | null;
    phone: string;
    body: string;
    kind: string;
    line?: string | null;
    result: SendResult;
    tools?: unknown[] | null;
  },
) {
  await db.from("messages").insert({
    user_id: row.userId,
    phone_e164: row.phone,
    direction: "outbound",
    body: row.body,
    kind: row.kind,
    sendblue_line: row.line ?? null,
    sendblue_message_id: row.result.ok ? row.result.messageId : null,
    status: row.result.ok ? row.result.status : "failed",
    error: row.result.ok ? null : row.result.reason,
    tools: row.tools ?? null,
  });
}

/**
 * Text a Travis user. This is what the future alert system calls.
 *
 * Refuses (and logs why) unless the user has a phone number, has opted in,
 * and has not texted STOP. Replies to a line the user last texted when known.
 */
export async function sendText(userId: string, body: string, kind = "alert"): Promise<SendResult> {
  const db = adminClient();
  const text = body.trim();
  if (!text) return { ok: false, reason: "empty_body" };

  const { data: user, error } = await db
    .from("users")
    .select("id, phone_e164, sms_opt_in, sms_opted_out_at")
    .eq("id", userId)
    .maybeSingle();
  if (error || !user) return { ok: false, reason: "user_not_found" };
  const phone = user.phone_e164 as string | null;
  if (!phone) return { ok: false, reason: "no_phone" };

  let blocked: string | null = null;
  if (user.sms_opted_out_at || (await isSuppressed(db, phone))) blocked = "opted_out";
  else if (!user.sms_opt_in) blocked = "not_opted_in";
  if (blocked) {
    const result: SendResult = { ok: false, reason: blocked };
    await logOutbound(db, { userId, phone, body: text, kind, result });
    return result;
  }

  // Use the Sendblue line this user last texted, so the thread stays in one place.
  const { data: last } = await db
    .from("messages")
    .select("sendblue_line")
    .eq("phone_e164", phone)
    .eq("direction", "inbound")
    .not("sendblue_line", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const line = (last?.sendblue_line as string | null) ?? null;

  const result = await sendblueSend(phone, text, line);
  await logOutbound(db, { userId, phone, body: text, kind, line, result });
  return result;
}
