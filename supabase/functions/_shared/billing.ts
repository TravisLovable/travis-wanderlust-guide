// Billing on the server: who may monitor trips (public.has_access) and
// keeping public.subscriptions current from RevenueCat.
//
// RevenueCat's app user id is users.id. The webhook (revenuecat-webhook)
// updates a row on every event; syncSubscription() reads the subscriber from
// RevenueCat's REST API, so a purchase made a second ago counts before the
// webhook lands (watch-trip calls it once when access is missing).

// deno-lint-ignore no-explicit-any
type Db = any;

/** The RevenueCat entitlement that unlocks monitoring. */
export const ENTITLEMENT = Deno.env.get("REVENUECAT_ENTITLEMENT") ?? "travis";
export const SUBSCRIPTION_REQUIRED = "subscription required";

export type SubStatus = "active" | "cancelled" | "billing_issue" | "expired" | "refunded";
export type SubRow = {
  user_id: string; status: SubStatus; product: string | null; expires_at: string | null; is_trial: boolean;
  store: string | null; original_transaction_id: string | null; last_event: string | null; last_event_at: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUserId = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

export async function hasAccess(db: Db, userId: string): Promise<boolean> {
  const { data, error } = await db.rpc("has_access", { uid: userId });
  if (error) throw new Error(`has_access: ${error.message}`);
  return data === true;
}

/** The users in `ids` who have access (one query). */
export async function usersWithAccess(db: Db, ids: string[]): Promise<Set<string>> {
  const uniq = [...new Set(ids.filter(isUserId))];
  if (!uniq.length) return new Set();
  const { data, error } = await db.rpc("users_with_access", { ids: uniq });
  if (error) throw new Error(`users_with_access: ${error.message}`);
  return new Set(((data ?? []) as (string | { users_with_access: string })[]).map((r) => (typeof r === "string" ? r : r.users_with_access)));
}

/**
 * Subscription row from a RevenueCat subscriber (REST API v1). Null when the
 * subscriber has never had the entitlement.
 */
// deno-lint-ignore no-explicit-any
export function rowFromSubscriber(userId: string, sub: any, now = Date.now()): SubRow | null {
  const ent = sub?.entitlements?.[ENTITLEMENT];
  if (!ent) return null;
  const product = typeof ent.product_identifier === "string" ? ent.product_identifier : null;
  const s = product ? sub?.subscriptions?.[product] ?? {} : {};
  const expires = ent.expires_date ?? s.expires_date ?? null;
  const live = !expires || Date.parse(expires) > now;
  const status: SubStatus = s.refunded_at ? "refunded"
    : !live ? "expired"
    : s.billing_issues_detected_at ? "billing_issue"
    : s.unsubscribe_detected_at ? "cancelled"
    : "active";
  return {
    user_id: userId, status, product, expires_at: expires, is_trial: s.period_type === "trial",
    store: s.store ?? null, original_transaction_id: s.original_transaction_id ?? null, last_event: "SYNC", last_event_at: new Date(now).toISOString(),
  };
}

/** Read the subscriber from RevenueCat and store it. False when RevenueCat isn't configured or can't be reached. */
export async function syncSubscription(db: Db, userId: string): Promise<boolean> {
  const key = Deno.env.get("REVENUECAT_SECRET_KEY");
  if (!key || !isUserId(userId)) return false;
  const r = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!r?.ok) return false;
  const row = rowFromSubscriber(userId, (await r.json().catch(() => null))?.subscriber);
  if (!row) return true;
  const { error } = await db.from("subscriptions").upsert({ ...row, updated_at: new Date().toISOString() });
  if (error) console.error("[billing] sync upsert", error.message);
  return !error;
}

/** Has access now, syncing from RevenueCat once if not (a purchase the webhook hasn't delivered yet). */
export async function hasAccessFresh(db: Db, userId: string): Promise<boolean> {
  if (await hasAccess(db, userId)) return true;
  return (await syncSubscription(db, userId)) && await hasAccess(db, userId);
}

/** Subscription status from one RevenueCat webhook event (used when the REST API isn't available). Null: no change. */
// deno-lint-ignore no-explicit-any
export function statusFromEvent(e: any, now = Date.now()): SubStatus | null {
  const exp = Number(e.expiration_at_ms) || null;
  const live = exp == null || exp > now;
  switch (e.type) {
    case "INITIAL_PURCHASE": case "RENEWAL": case "UNCANCELLATION": case "PRODUCT_CHANGE":
    case "NON_RENEWING_PURCHASE": case "SUBSCRIPTION_EXTENDED": case "TEMPORARY_ENTITLEMENT_GRANT":
      return live ? "active" : "expired";
    case "CANCELLATION":
      // Refund (CUSTOMER_SUPPORT) ends access now; otherwise it won't renew but runs to expiry.
      return e.cancel_reason === "CUSTOMER_SUPPORT" ? "refunded" : live ? "cancelled" : "expired";
    case "BILLING_ISSUE": return live ? "billing_issue" : "expired";
    case "EXPIRATION": return "expired";
    default: return null; // TEST, TRANSFER, SUBSCRIPTION_PAUSED, ...: no change from the event alone
  }
}

/** Where to subscribe, for texts. APP_STORE_URL is set once the app is in the App Store. */
export function subscribeLine(): string {
  const url = Deno.env.get("APP_STORE_URL");
  return url
    ? `Monitoring needs a Travis subscription. Subscribe in the Travis iPhone app: ${url}`
    : "Monitoring needs a Travis subscription. Subscribe in the Travis iPhone app.";
}
