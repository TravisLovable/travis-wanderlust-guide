// Passport validity rules (Travel Buddy wording) checked against the traveler's
// passport expiry (YYYY-MM, treated as the 1st of that month: conservative).
// The client has a copy of this logic in src/lib/passportExpiry.ts; keep in sync.

export type ValidityRule = { from: "arrival" | "departure"; months: number };

export const EXPIRY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Wordings seen in the cache (41 destinations, 2026-12-09):
 *   "Valid for period of stay", "Valid on arrival", "6 months", "5 months",
 *   "3 months longer than the duration of stay", "1 month longer than the duration of stay".
 * Anything else -> null (no check, no claim).
 */
export function parseValidity(s?: string | null): ValidityRule | null {
  const t = String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!t) return null;
  if (/^valid on arrival$/.test(t)) return { from: "arrival", months: 0 };
  if (/^valid (for|during) (the )?(period|duration) of (the )?stay$/.test(t)) return { from: "departure", months: 0 };
  let m = t.match(/^(\d+) months?$/);
  if (m) return { from: "arrival", months: Number(m[1]) };
  m = t.match(/^(\d+) months? (longer than|beyond|after) (the )?(period|duration) of (the )?stay$/);
  if (m) return { from: "departure", months: Number(m[1]) };
  return null;
}

/** YYYY-MM-DD plus n months, clamped to the month's last day. */
export function addMonths(d: string, n: number): string {
  const [y, mo, da] = d.slice(0, 10).split("-").map(Number);
  const first = new Date(Date.UTC(y, mo - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const p = (x: number) => String(x).padStart(2, "0");
  return `${first.getUTCFullYear()}-${p(first.getUTCMonth() + 1)}-${p(Math.min(da, last))}`;
}

/** The date the passport must still be valid on. */
export function validUntil(rule: ValidityRule, start: string, end: string): string {
  return addMonths(rule.from === "arrival" ? start : end, rule.months);
}

/** True when the rule asks for more than 6 months past arrival. */
export function stricterThanSixMonths(rule: ValidityRule, start: string, end: string): boolean {
  return validUntil(rule, start, end) > addMonths(start, 6);
}

export function passportOk(expires: string, rule: ValidityRule, start: string, end: string): boolean {
  return `${expires}-01` >= validUntil(rule, start, end);
}

/** Expiry falls in the same month as the cutoff: month precision can't tell. */
export function atCutoff(expires: string, rule: ValidityRule, start: string, end: string): boolean {
  return validUntil(rule, start, end).slice(0, 7) === expires;
}

/** "Nepal's 6-month cutoff", "Portugal's cutoff (3 months after your stay)", ... */
export function cutoffPhrase(rule: ValidityRule, country: string): string {
  if (rule.from === "arrival") return rule.months ? `${country}'s ${rule.months}-month cutoff` : `your arrival date`;
  return rule.months ? `${country}'s cutoff (${monthsWord(rule.months)} after your stay)` : `the end of your stay`;
}

const monthsWord = (n: number) => `${n} month${n === 1 ? "" : "s"}`;

/** The cutoff with its date, for alerts: "Nepal's 6-month cutoff (Jun 14, 2027)". */
export function cutoffWithDate(rule: ValidityRule, country: string, dateLabel: string): string {
  if (rule.from === "arrival") return rule.months ? `${country}'s ${rule.months}-month cutoff (${dateLabel})` : `your arrival date (${dateLabel})`;
  return rule.months
    ? `${country}'s cutoff of ${dateLabel} (${monthsWord(rule.months)} after your stay)`
    : `the end of your stay (${dateLabel})`;
}

/** The rule on its own: "6 months' validity", "valid on arrival", ... */
export function ruleText(rule: ValidityRule): string {
  if (rule.from === "arrival") return rule.months ? needPhrase(rule) : "valid on arrival";
  return rule.months ? needPhrase(rule) : "valid for your whole stay";
}

/** "2027-04" -> "Apr 2027" */
export function formatExpiry(expires: string): string {
  return `${MON[Number(expires.slice(5, 7)) - 1]} ${expires.slice(0, 4)}`;
}

/** "6 months' validity", "3 months' validity beyond your stay", ... */
export function needPhrase(rule: ValidityRule): string {
  const mo = (n: number) => `${n} month${n === 1 ? "'s" : "s'"} validity`;
  if (rule.from === "arrival") return rule.months ? mo(rule.months) : "it valid when you arrive";
  return rule.months ? `${mo(rule.months)} beyond your stay` : "it valid for your whole stay";
}

export const isUSPassport = (country?: string | null) =>
  /^(united states( of america)?|us|usa)$/i.test(String(country ?? "").trim());
