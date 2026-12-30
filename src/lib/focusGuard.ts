// After sign-in, the search fields take focus only from the traveler's own tap
// (no keyboard popping up on its own). Plain logic plus a module-level clock,
// so the rule runs under `deno test`.

/** How long after sign-in a focus without a tap is refused. */
export const HOLD_MS = 2000;
/** A tap on the field this recently counts as the traveler's. */
export const TAP_MS = 800;

/** Accept a field's focus? Always outside the hold; inside it, only right after a tap on that field. */
export function acceptFocus(a: { now: number; heldUntil: number; lastTapAt: number | null }): boolean {
  if (a.now >= a.heldUntil) return true;
  return a.lastTapAt != null && a.now - a.lastTapAt <= TAP_MS;
}

let heldUntil = 0;

/** Called when sign-in succeeds. */
export function holdFocusAfterSignIn(now = Date.now()): void {
  heldUntil = now + HOLD_MS;
}

export function focusHeldUntil(): number {
  return heldUntil;
}
