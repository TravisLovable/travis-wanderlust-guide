// The Settings "Texts from Travis" switch, kept in step with STOP/START by text.
// Off is an opt-out like STOP (phone-level suppression, profile, Sendblue's own
// list), so every trip text pauses; trips stay as they are. On lifts an opt-out
// the switch made. An opt-out made by texting STOP is lifted only by texting
// START: the app opens Messages with START instead.

export type TextingState = {
  phone: string | null;
  optedIn: boolean;
  optedOutAt: string | null;
  /** sms_suppressions.source for this phone, or null if not suppressed. */
  suppression: string | null;
};

export const APP_SWITCH = "app_switch";

export type SwitchPlan =
  | { kind: "noop"; on: boolean }
  | { kind: "turn_off" }
  | { kind: "turn_on" }
  | { kind: "text_start" }
  | { kind: "first_text" }
  | { kind: "no_phone" };

export function isOn(s: TextingState): boolean {
  return !!s.phone && s.optedIn && !s.optedOutAt && !s.suppression;
}

export function switchPlan(s: TextingState, want: boolean): SwitchPlan {
  if (!s.phone) return { kind: "no_phone" };
  const optedOut = !!s.optedOutAt || !!s.suppression;
  if (!want) return optedOut ? { kind: "noop", on: false } : s.optedIn ? { kind: "turn_off" } : { kind: "noop", on: false };
  if (isOn(s)) return { kind: "noop", on: true };
  if (!optedOut) return { kind: "first_text" }; // never opted in: the first text is the opt-in
  // Lifted here only if the switch made it; a STOP (or anything else) needs START by text.
  return s.suppression === APP_SWITCH ? { kind: "turn_on" } : { kind: "text_start" };
}
