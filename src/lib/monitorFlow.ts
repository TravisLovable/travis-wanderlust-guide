// What one tap on "Monitor this trip" does, and when the passport sheet may
// ask. Plain logic (no React, no app imports) so it runs under `deno test`.

export type MonitorPlan = {
  /** Every tap saves the trip. */
  save: true;
  /** Saved as monitoring (texts already on) or pending (waiting for the opt-in text). */
  status: "watching" | "pending";
  /** Open Messages with the opt-in text in the same tap (the link text is ready). */
  openTextNow: boolean;
  /** Open it once the save answers (the link text wasn't ready yet). */
  openTextAfterSave: boolean;
};

/** The first tap and every later one: save, and if texts aren't on, start the opt-in. */
export function monitorPlan(a: { connected: boolean; linkReady: boolean }): MonitorPlan {
  if (a.connected) return { save: true, status: "watching", openTextNow: false, openTextAfterSave: false };
  return { save: true, status: "pending", openTextNow: a.linkReady, openTextAfterSave: !a.linkReady };
}

/**
 * The one-time passport expiry ask. Never on a timer over the results (it
 * slid up over the Monitor button and took the tap): only after the traveler
 * has monitored an international trip, once they're back in the app (after
 * Messages), with no other sheet open.
 */
export function shouldAskPassport(a: {
  signedIn: boolean;
  international: boolean;
  hasExpiry: boolean;
  alreadyAsked: boolean;
  justMonitored: boolean;
  appVisible: boolean;
  otherSheetOpen: boolean;
}): boolean {
  return a.signedIn && a.international && !a.hasExpiry && !a.alreadyAsked &&
    a.justMonitored && a.appVisible && !a.otherSheetOpen;
}

/** Fired on window once a Monitor tap has saved the trip. */
export const TRIP_MONITORED_EVENT = "travis:trip-monitored";
