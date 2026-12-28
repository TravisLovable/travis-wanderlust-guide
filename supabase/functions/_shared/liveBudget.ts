// Live layer cost guardrails.
//
// - Refresh policy: a place is re-checked once a day while its dates are more
//   than 7 days out, every 12 hours within 7 days.
// - Departure, connection and return airports are checked only within 3 days
//   of their flight; the destination and the country check every time.
// - Monthly cap (ops_settings.live_search_cap_usd, default $100) on what live
//   checks cost: web searches ($10 per 1,000) plus the model tokens they use
//   (search results are billed as input tokens). At the cap only urgent checks
//   run: places whose dates start within 48 hours or are under way.
// - The owner gets one text at 80% and one at 100% each month.

import { sendText } from "./sendblue.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

// claude-sonnet-4-6 list prices (platform.claude.com/docs/en/about-claude/pricing).
const PRICE = { input: 3 / 1e6, output: 15 / 1e6, cacheRead: 0.3 / 1e6, cacheWrite: 3.75 / 1e6, search: 10 / 1000 };
const DEFAULT_CAP_USD = 100;
const DAY = 86_400_000;

export type Usage = {
  input_tokens?: number; output_tokens?: number;
  cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null;
  server_tool_use?: { web_search_requests?: number } | null;
};

/** Running cost of one live check (all model turns). */
export class Spend {
  input = 0; output = 0; searches = 0; usd = 0;
  add(u: Usage | undefined) {
    if (!u) return;
    const inp = u.input_tokens ?? 0, out = u.output_tokens ?? 0;
    const cr = u.cache_read_input_tokens ?? 0, cw = u.cache_creation_input_tokens ?? 0;
    const s = u.server_tool_use?.web_search_requests ?? 0;
    this.input += inp + cr + cw;
    this.output += out;
    this.searches += s;
    this.usd += inp * PRICE.input + out * PRICE.output + cr * PRICE.cacheRead + cw * PRICE.cacheWrite + s * PRICE.search;
  }
}

const today = () => new Date().toISOString().slice(0, 10);
const daysUntil = (iso: string) => Math.floor((Date.parse(iso + "T00:00:00Z") - Date.parse(today() + "T00:00:00Z")) / DAY);

/** Hours a live check stays fresh: 24 while >7 days out, 12 within 7 days. */
export function refreshHours(stop: { start: string; role?: string }): number {
  if (stop.role === "country") return 24; // one shared check a day
  return daysUntil(stop.start) > 7 ? 24 : 12;
}

/** Destination and country: always due. Other stops (airports on the way): within 3 days of the flight, until it's past. */
export function isDue(stop: { role?: string; start: string; end: string }): boolean {
  if (!stop.role || stop.role === "destination" || stop.role === "country") return true;
  return daysUntil(stop.start) <= 3 && stop.end >= today();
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
