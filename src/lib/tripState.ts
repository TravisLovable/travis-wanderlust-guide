// How a saved trip shows on the home list and the results page. Plain logic
// (no React, no app imports) so it runs under `deno test`.
//
// Monitoring and the texting opt-in are one thing: a trip is monitored only
// once the account's opt-in text has arrived. Until then a saved trip is
// waiting for that text. It is listed, never hidden.

export type TripDisplay =
  /** Texts on, checks and alerts running. */
  | "monitoring"
  /** Listed; nothing runs until it's turned back on. */
  | "paused"
  /** Saved, but the opt-in text hasn't arrived: nothing is sent yet. */
  | "waiting_text"
  /** The account texted STOP: nothing is sent until it texts START. */
  | "texts_off";

export function tripDisplay(a: { status: string; connected: boolean; optedOut: boolean }): TripDisplay {
  if (a.status === "paused") return "paused";
  if (a.optedOut) return "texts_off";
  if (!a.connected || a.status === "pending") return "waiting_text";
  return "monitoring";
}

/** The status line for a trip that isn't simply monitoring or paused. */
export const WAITING_LABEL = "Waiting for your first text";
export const TEXTS_OFF_LABEL = "Texts are off";

/** The button that finishes the opt-in from a waiting row. */
export function waitingAction(d: TripDisplay): { label: string } | null {
  if (d === "waiting_text") return { label: "Open Messages" };
  if (d === "texts_off") return { label: "Text START" };
  return null;
}
