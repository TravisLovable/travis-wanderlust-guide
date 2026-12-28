// Billing in the app: who may monitor trips, and Apple purchases through RevenueCat.
//
// Access is decided on the server (public.has_access: an active subscription
// or the comp flag). The app only asks (my_access) and, on iPhone, sells the
// subscription. RevenueCat's app user id is users.id, set after sign-in and
// cleared on sign-out. The web never sells: it says "Subscribe in the Travis
// iPhone app."
//
// Purchases need VITE_REVENUECAT_IOS_KEY (RevenueCat's public Apple key,
// "appl_…"). Without it, purchasing is unavailable and the paywall says so.

import { useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { supabase } from "@/integrations/supabase/client";

export const canPurchase = () => Capacitor.getPlatform() === "ios" && !!import.meta.env.VITE_REVENUECAT_IOS_KEY;
export const isIos = () => Capacitor.getPlatform() === "ios";
export const WEB_SUBSCRIBE_LINE = "Subscribe in the Travis iPhone app.";
/** Apple's subscription settings (Manage). */
export const MANAGE_URL = "itms-apps://apps.apple.com/account/subscriptions";

// Loaded only on iPhone, so the web bundle never touches the native plugin.
const rc = () => import("@revenuecat/purchases-capacitor").then((m) => m.Purchases);

let configuredFor: string | null = null;

/** After sign-in: purchases belong to this account (users.id). */
export async function startPurchases(userId: string): Promise<void> {
  if (!canPurchase() || configuredFor === userId) return;
  try {
    const P = await rc();
    if ((await P.isConfigured()).isConfigured) await P.logIn({ appUserID: userId });
    else await P.configure({ apiKey: import.meta.env.VITE_REVENUECAT_IOS_KEY as string, appUserID: userId });
    configuredFor = userId;
  } catch (e) {
    console.warn("[billing] configure failed", e);
  }
}

/** On sign-out: the next account doesn't inherit this one's purchases. */
export async function stopPurchases(): Promise<void> {
  if (!canPurchase() || !configuredFor) return;
  configuredFor = null;
  try {
    await (await rc()).logOut();
  } catch {
    /* already anonymous */
  }
}

export type Plan = {
  id: "annual" | "monthly";
  price: string;      // "$29.99", localized by Apple
  period: string;     // "year" | "month"
  trial: string | null; // "1 month free" (annual only, when Apple says it's eligible)
  pkg: import("@revenuecat/purchases-capacitor").PurchasesPackage;
};

/** The two plans from the current offering. Empty when purchasing isn't available or Apple doesn't answer in 12 s. */
export function loadPlans(): Promise<Plan[]> {
  return Promise.race([plansNow(), new Promise<Plan[]>((r) => setTimeout(() => r([]), 12_000))]);
}

async function plansNow(): Promise<Plan[]> {
  if (!canPurchase()) return [];
  const P = await rc();
  const cur = (await P.getOfferings()).current;
  if (!cur) return [];
  const out: Plan[] = [];
  const intro = (p: { product?: { introPrice?: { price?: number; periodNumberOfUnits?: number; periodUnit?: string } | null } }) => {
    const i = p.product?.introPrice;
    if (!i || i.price !== 0) return null;
    const n = i.periodNumberOfUnits ?? 1, u = String(i.periodUnit ?? "MONTH").toLowerCase();
    return `${n} ${u}${n === 1 ? "" : "s"} free`;
  };
  if (cur.annual) out.push({ id: "annual", price: cur.annual.product.priceString, period: "year", trial: intro(cur.annual), pkg: cur.annual });
  if (cur.monthly) out.push({ id: "monthly", price: cur.monthly.product.priceString, period: "month", trial: intro(cur.monthly), pkg: cur.monthly });
  return out;
}

/** Ask the server to read the subscription now (the webhook may not have landed yet). */
async function syncAccess(): Promise<boolean> {
  const { data } = await supabase.functions.invoke("watch-trip", { body: { sync_subscription: true } });
  return data?.access === true;
}

export type BuyResult = "ok" | "cancelled" | "pending" | { error: string };

/** Apple purchase, then the server confirms access. */
export async function buy(plan: Plan): Promise<BuyResult> {
  try {
    await (await rc()).purchasePackage({ aPackage: plan.pkg });
  } catch (e) {
    const err = e as { userCancelled?: boolean | null; code?: string; message?: string };
    if (err.userCancelled || err.code === "1") return "cancelled";
    return { error: err.message || "The purchase didn't go through." };
  }
  // Paid but not confirmed yet (Ask to Buy, slow webhook): the server re-checks on the next save.
  return (await syncAccess()) ? "ok" : "pending";
}

/** Restore purchases (new phone, reinstall). True if access came back. */
export async function restore(): Promise<boolean> {
  if (canPurchase()) {
    const done = await Promise.race([(await rc()).restorePurchases().then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 20_000))]);
    if (!done) throw new Error("Apple didn't answer");
  }
  return syncAccess();
}

// ------------------------------------------------------------------ status

export type Subscription = {
  status: "active" | "cancelled" | "billing_issue" | "expired" | "refunded";
  product: string | null;
  expires_at: string | null;
  is_trial: boolean;
};
export type Access = { loading: boolean; access: boolean; comp: boolean; sub: Subscription | null };

/** The signed-in user's access and subscription row (RLS: own row only). */
export function useAccess(userId: string | null | undefined): Access & { refresh: () => Promise<boolean> } {
  const [s, setS] = useState<Access>({ loading: true, access: false, comp: false, sub: null });
  const refresh = useCallback(async () => {
    if (!userId) {
      setS({ loading: false, access: false, comp: false, sub: null });
      return false;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabase as any;
    const [a, sub, me] = await Promise.all([
      db.rpc("my_access"),
      db.from("subscriptions").select("status, product, expires_at, is_trial").eq("user_id", userId).maybeSingle(),
      db.from("users").select("comp_access").eq("id", userId).maybeSingle(),
    ]);
    const access = a.data === true;
    setS({ loading: false, access, comp: me.data?.comp_access === true, sub: (sub.data as Subscription | null) ?? null });
    return access;
  }, [userId]);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { ...s, refresh };
}

/** "Free trial until Feb 26", "Renews Jan 27, 2028", "Ends Jan 27, 2028", ... */
export function statusLine(a: Access): { label: string; tone: "ok" | "warn" | "off"; detail: string | null } {
  if (a.comp) return { label: "Free access", tone: "ok", detail: null };
  const s = a.sub;
  const d = s?.expires_at ? new Date(s.expires_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null;
  if (!s || !a.access) return { label: s?.status === "refunded" ? "Refunded" : s ? "Expired" : "Not subscribed", tone: "off", detail: null };
  if (s.status === "billing_issue") return { label: "Payment issue", tone: "warn", detail: d ? `Update payment in Apple settings before ${d}` : "Update payment in Apple settings" };
  if (s.is_trial) return { label: "Free trial", tone: "ok", detail: d ? (s.status === "cancelled" ? `Trial ends ${d}` : `Trial ends ${d}, then renews`) : null };
  if (s.status === "cancelled") return { label: "Active", tone: "ok", detail: d ? `Ends ${d}, won't renew` : null };
  return { label: "Active", tone: "ok", detail: d ? `Renews ${d}` : null };
}

export const planName = (product: string | null) =>
  !product ? "Travis" : /month/i.test(product) ? "Travis · Monthly" : /year|annual/i.test(product) ? "Travis · Annual" : "Travis";
