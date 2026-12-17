// Texting state, shared by the LIVE chip, the monitoring list and the
// Monitor this trip bar. "Connected" matches watch-trip's `linked`: a verified
// phone that opted in and hasn't texted STOP.

/** The Sendblue line Travis texts from. Public (it's in every text Travis sends). */
export const TRAVIS_NUMBER = "+13472682624";

type TextingProfile = {
  phone_e164?: string | null;
  phone_verified_at?: string | null;
  sms_opt_in?: boolean | null;
  sms_opted_out_at?: string | null;
} | null | undefined;

export function textsConnected(p: TextingProfile): boolean {
  return !!(p?.phone_e164 && p.phone_verified_at && p.sms_opt_in && !p.sms_opted_out_at);
}

/** Opens Messages with the first text pre-filled (iOS uses "&body=", others "?body="). */
export function smsHref(number: string, body: string): string {
  const apple = typeof navigator !== "undefined" && /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent);
  return `sms:${number}${apple ? "&" : "?"}body=${encodeURIComponent(body)}`;
}

/** A pre-filled first text carrying a one-time link code. */
export type LinkText = { number: string; body: string };
