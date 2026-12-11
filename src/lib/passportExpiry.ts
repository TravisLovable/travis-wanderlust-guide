// Passport expiry (YYYY-MM) checked against a destination's validity rule.
// Client copy of supabase/functions/_shared/passportRules.ts; keep in sync.

import { supabase } from '@/integrations/supabase/client';

export type ValidityRule = { from: 'arrival' | 'departure'; months: number };

export const EXPIRY_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseValidity(s?: string | null): ValidityRule | null {
  const t = String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return null;
  if (/^valid on arrival$/.test(t)) return { from: 'arrival', months: 0 };
  if (/^valid (for|during) (the )?(period|duration) of (the )?stay$/.test(t)) return { from: 'departure', months: 0 };
  let m = t.match(/^(\d+) months?$/);
  if (m) return { from: 'arrival', months: Number(m[1]) };
  m = t.match(/^(\d+) months? (longer than|beyond|after) (the )?(period|duration) of (the )?stay$/);
  if (m) return { from: 'departure', months: Number(m[1]) };
  return null;
}

export function addMonths(d: string, n: number): string {
  const [y, mo, da] = d.slice(0, 10).split('-').map(Number);
  const first = new Date(Date.UTC(y, mo - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const p = (x: number) => String(x).padStart(2, '0');
  return `${first.getUTCFullYear()}-${p(first.getUTCMonth() + 1)}-${p(Math.min(da, last))}`;
}

export const validUntil = (rule: ValidityRule, start: string, end: string) =>
  addMonths(rule.from === 'arrival' ? start : end, rule.months);

/** Expiry is month precision; treat it as the 1st of the month (conservative). */
export const passportOk = (expires: string, rule: ValidityRule, start: string, end: string) =>
  `${expires}-01` >= validUntil(rule, start, end);

export const atCutoff = (expires: string, rule: ValidityRule, start: string, end: string) =>
  validUntil(rule, start, end).slice(0, 7) === expires;

export const formatExpiry = (e: string) => `${MONTHS[Number(e.slice(5, 7)) - 1]} ${e.slice(0, 4)}`;

/** "Jun 7, 2027" */
export const formatDay = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}, ${d.slice(0, 4)}`;

/** Save the expiry (or clear it) on the signed-in user's profile row. */
export async function savePassportExpiry(authId: string, expires: string | null) {
  if (expires !== null && !EXPIRY_RE.test(expires)) throw new Error('Pick a month and year');
  const { data, error } = await supabase
    .from('users')
    .update({ passport_expires: expires })
    .eq('auth_id', authId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function markExpiryPrompted(authId: string) {
  await supabase.from('users').update({ passport_expiry_prompted_at: new Date().toISOString() }).eq('auth_id', authId);
}
