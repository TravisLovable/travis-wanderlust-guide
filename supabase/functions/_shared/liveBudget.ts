// Live layer cost guardrails.
//
// - Checks are shared: one per city and one per airport, for every user and
//   trip (groundLive.checksFor). A check's refresh follows the soonest trip
//   that reads it: once a day while the dates are more than 7 days out, every
//   6 hours within 7 days, every 3 hours within 2 days or while under way.
//   Airports: FAA and flight data (free) are always checked first; the
//   airport's web search runs every 6 hours within 2 days of a flight through
//   it, and otherwise only to find the cause of a disruption they show.
// - Every place on the trip is checked (departure, connection and return
//   airports included) until its dates are past.
// - Monthly cap (ops_settings.live_search_cap_usd, default $100) on what live
//   checks cost: web searches ($10 per 1,000) plus the model tokens they use
//   (search results are billed as input tokens). At the cap only urgent checks
//   run: places whose dates start within 48 hours or are under way.
// - The owner gets one text at 80% and one at 100% each month.

import { sendText } from "./sendblue.ts";
import { nowMs, todayUtc } from "./clock.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

// List prices per token (platform.claude.com/docs/en/about-claude/pricing).
// Haiku 5.5: $0.10 / $0.50 per MTok for prompts up to 100K tokens, $0.50 / $2.50 above
// (cache prices assumed at the usual 0.1x read / 1.25x write).
type Price = { input: number; output: number; cacheRead: number; cacheWrite: number };
const M = 1e6;
const PRICES: Record<string, Price | ((promptTokens: number) => Price)> = {
  "claude-haiku-5-5": (n) => n <= 100_000
    ? { input: 0.1 / M, output: 0.5 / M, cacheRead: 0.01 / M, cacheWrite: 0.125 / M }
    : { input: 0.5 / M, output: 2.5 / M, cacheRead: 0.05 / M, cacheWrite: 0.625 / M },
  "claude-sonnet-5-5": { input: 2 / M, output: 10 / M, cacheRead: 0.1 / M, cacheWrite: 2.5 / M },
  "claude-sonnet-4-6": { input: 3 / M, output: 15 / M, cacheRead: 0.3 / M, cacheWrite: 3.75 / M },
};
const PRICE = { search: 10 / 1000 };
const priceFor = (model: string, promptTokens: number): Price => {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"];
  return typeof p === "function" ? p(promptTokens) : p;
};
const DEFAULT_CAP_USD = 100;
const DAY = 86_400_000;

export type Usage = {
  input_tokens?: number; output_tokens?: number;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number } | null;
};

/** Running cost of one live check (all model turns, every model tried). */
export class Spend {
  input = 0; output = 0; searches = 0; usd = 0;
  add(u: Usage | undefined, model = "claude-sonnet-5-5") {
    if (!u) return;
    const inp = u.input_tokens ?? 0, out = u.output_tokens ?? 0;
    const cr = u.cache_read_input_tokens ?? 0, cw = u.cache_creation_input_tokens ?? 0;
    const s = u.server_tool_use?.web_search_requests ?? 0;
    const p = priceFor(model, inp + cr + cw);
    this.input += inp + cr + cw;
    this.output += out;
    this.searches += s;
    this.usd += inp * p.input + out * p.output + cr * p.cacheRead + cw * p.cacheWrite + s * PRICE.search;
  }
}

const today = () => todayUtc();
const daysUntil = (iso: string) => Math.floor((Date.parse(iso + "T00:00:00Z") - Date.parse(today() + "T00:00:00Z")) / DAY);

/** Hours a city check stays fresh for a trip: 24 while >7 days out, 6 within 7 days, 3 within 2 days or under way. */
export function refreshHours(stop: { start: string; end?: string; role?: string }): number {
  if (stop.role === "country") return 24; // one shared check a day
  const d = daysUntil(stop.start);
  return d > 7 ? 24 : d > 2 ? 6 : 3;
}

/**
 * Airport news checks: every 6 hours within 2 days of a flight through the
 * airport (its stop's first or last day). Further out, null: no web search
 * unless FAA or flight data (free, always checked) shows a disruption to explain.
 */
export function airportRefreshHours(stop: { start: string; end?: string }): number | null {
  const d = daysUntil(stop.start);
  // The next flight: on the first day, or once under way, on the last.
  const next = d >= 0 ? d : daysUntil(stop.end ?? stop.start);
  return next <= 2 ? 6 : null;
}

/**
 * Every place is due until its dates are past. Dates are local and today is
 * UTC: a day's grace keeps a departure at 7 pm in Miami (already "tomorrow"
 * in UTC) on the list.
 */
export function isDue(stop: { role?: string; start: string; end: string }): boolean {
  const yesterday = new Date(nowMs() - DAY).toISOString().slice(0, 10);
  return stop.end >= yesterday;
}

/** Urgent: dates start within 48 hours, or are under way. Runs even at the cap. */
export function isUrgent(stop: { start: string; end: string }): boolean {
  return daysUntil(stop.start) <= 2 && stop.end >= today();
}

const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const monthStart = (d = new Date()) => `${monthKey(d)}-01T00:00:00Z`;

export async function capUsd(db: Db): Promise<number> {
  const { data } = await db.from("ops_settings").select("value").eq("key", "live_search_cap_usd").maybeSingle();
  const v = Number(data?.value);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_CAP_USD;
}

/** Live-layer spend this calendar month (UTC). Older rows without a cost count their searches. */
export async function monthSpend(db: Db): Promise<number> {
  const { data } = await db.from("ground_live_checks").select("cost_usd, searches").gte("checked_at", monthStart());
  return (data ?? []).reduce((t: number, r: { cost_usd: number | null; searches: number | null }) =>
    t + (r.cost_usd != null ? Number(r.cost_usd) : Number(r.searches ?? 0) * PRICE.search), 0);
}

export async function budget(db: Db): Promise<{ spend: number; cap: number; atCap: boolean }> {
  const [spend, cap] = await Promise.all([monthSpend(db), capUsd(db)]);
  return { spend, cap, atCap: spend >= cap };
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/** After a check: text the owner once at 80% and once at 100% of the cap this month. */
export async function alertIfNeeded(db: Db): Promise<void> {
  const { spend, cap } = await budget(db);
  const kind = spend >= cap ? "live_spend_100" : spend >= 0.8 * cap ? "live_spend_80" : null;
  if (!kind) return;
  const month = monthKey();
  // Claim the alert first so parallel checks send it once.
  const { error } = await db.from("ops_alerts_sent").insert({ month, kind, spend_usd: Number(spend.toFixed(2)) });
  if (error) return; // already sent (primary key) or table unavailable
  const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
  const userId = typeof who?.value === "string" ? who.value : null;
  if (!userId) return console.error("[live-budget] no ops_alert_user_id");
  const body = kind === "live_spend_80"
    ? `Travis ops: live Ground checks have cost ${usd(spend)} this month, 80% of the ${usd(cap)} cap. At the cap, only trips starting within 48 hours or under way get fresh checks.`
    : `Travis ops: live Ground checks reached the ${usd(cap)} monthly cap (${usd(spend)}). Non-urgent refreshes are paused until the 1st; trips starting within 48 hours or under way still get checked.`;
  const r = await sendText(userId, body, "ops");
  if (!r.ok) console.error("[live-budget] alert not sent", r);
}

/** The Anthropic API refusing for billing (credits used up, spend limit hit), not a passing error. */
export const isBillingError = (e: unknown) =>
  /credit balance is too low|billing|spend(ing)? limit|insufficient (credit|funds|balance)/i.test(String((e as Error)?.message ?? e));

/**
 * One text a day to the owner when the Anthropic API refuses for billing:
 * every news check and AI brief fails until it's fixed.
 */
export async function alertApiBilling(db: Db, e: unknown): Promise<void> {
  if (!isBillingError(e)) return;
  const kind = `anthropic_billing:${today()}`;
  const { error } = await db.from("ops_alerts_sent").insert({ month: monthKey(), kind, spend_usd: 0 });
  if (error) return; // already sent today
  const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
  const userId = typeof who?.value === "string" ? who.value : null;
  if (!userId) return console.error("[live-budget] no ops_alert_user_id");
  const r = await sendText(userId, "Travis ops: the Anthropic API is refusing requests for billing (credit balance too low). News checks on Ground and AI briefs are failing for every trip until credits are added in the Anthropic Console (Plans & Billing).", "ops");
  if (!r.ok) console.error("[live-budget] billing alert not sent", r);
}
