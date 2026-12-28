// revenuecat-webhook — keeps public.subscriptions current from RevenueCat.
//
// RevenueCat → Project settings → Integrations → Webhooks:
//   URL:    https://<project>.supabase.co/functions/v1/revenuecat-webhook
//   Authorization header value: the REVENUECAT_WEBHOOK_SECRET secret (exactly).
// Deploy with --no-verify-jwt (RevenueCat sends no Supabase JWT; the header
// secret is the check).
//
// The app user id is users.id (the app configures RevenueCat after sign-in).
// On each event the subscriber is re-read from RevenueCat's REST API when
// REVENUECAT_SECRET_KEY is set (the current state, whatever order events
// arrive in); otherwise the row is built from the event itself.

import { adminClient } from "../_shared/sendblue.ts";
import { ENTITLEMENT, isUserId, statusFromEvent, syncSubscription } from "../_shared/billing.ts";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

/** Constant-time compare, so the secret can't be guessed a character at a time. */
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// deno-lint-ignore no-explicit-any
const userIdsOf = (e: any): string[] => [
  e.app_user_id, e.original_app_user_id, ...(e.aliases ?? []), ...(e.transferred_to ?? []), ...(e.transferred_from ?? []),
].filter(isUserId);

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const secret = Deno.env.get("REVENUECAT_WEBHOOK_SECRET");
  if (!secret) return json({ error: "not configured" }, 503);
  const given = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!sameSecret(given, secret.replace(/^Bearer\s+/i, ""))) return json({ error: "unauthorized" }, 401);

  const body = await req.json().catch(() => null);
  const e = body?.event;
  if (!e?.type) return json({ error: "no event" }, 400);
  if (e.type === "TEST") return json({ ok: true, test: true });

  const db = adminClient();
  // Only users that exist (an id from another environment is ignored).
  const ids = [...new Set(userIdsOf(e))];
  const { data: known } = ids.length ? await db.from("users").select("id").in("id", ids) : { data: [] };
  const users = ((known ?? []) as { id: string }[]).map((u) => u.id);
  if (!users.length) return json({ ok: true, ignored: "unknown user" });

  // Entitlement filter: events for other products don't change monitoring access.
  const ents: string[] = Array.isArray(e.entitlement_ids) ? e.entitlement_ids : e.entitlement_id ? [e.entitlement_id] : [];
  if (ents.length && !ents.includes(ENTITLEMENT) && e.type !== "TRANSFER") return json({ ok: true, ignored: "other entitlement" });

  const out: Record<string, string> = {};
  for (const uid of users) {
    if (await syncSubscription(db, uid)) {
      out[uid] = "synced";
      continue;
    }
    const status = statusFromEvent(e);
    if (!status) {
      out[uid] = "no change";
      continue;
    }
    const at = new Date(Number(e.event_timestamp_ms) || Date.now()).toISOString();
    // Out-of-order delivery: never let an older event overwrite a newer one.
    const { data: cur } = await db.from("subscriptions").select("last_event_at").eq("user_id", uid).maybeSingle();
    if (cur?.last_event_at && cur.last_event_at > at) {
      out[uid] = "older event";
      continue;
    }
    const { error } = await db.from("subscriptions").upsert({
      user_id: uid, status,
      product: e.new_product_id ?? e.product_id ?? null,
      expires_at: e.expiration_at_ms ? new Date(Number(e.expiration_at_ms)).toISOString() : null,
      is_trial: e.period_type === "TRIAL",
      store: e.store ?? null,
      original_transaction_id: e.original_transaction_id ?? null,
      last_event: e.type, last_event_at: at, updated_at: new Date().toISOString(),
    });
    if (error) {
      console.error("[revenuecat-webhook] upsert", error.message);
      return json({ error: "store failed" }, 500); // RevenueCat retries
    }
    out[uid] = status;
  }
  return json({ ok: true, users: out });
});
