import { assertEquals } from "jsr:@std/assert@1";
import { acceptFocus, focusHeldUntil, HOLD_MS, holdFocusAfterSignIn, TAP_MS } from "./focusGuard.ts";

Deno.test("focus after sign-in: a focus nobody tapped for is refused (no keyboard on its own)", () => {
  holdFocusAfterSignIn(1_000);
  assertEquals(focusHeldUntil(), 1_000 + HOLD_MS);
  assertEquals(acceptFocus({ now: 1_200, heldUntil: focusHeldUntil(), lastTapAt: null }), false);
  // A tap long before sign-in doesn't count.
  assertEquals(acceptFocus({ now: 1_200, heldUntil: focusHeldUntil(), lastTapAt: 0 }), false);
});

Deno.test("focus after sign-in: the traveler's own tap on the field always focuses it", () => {
  assertEquals(acceptFocus({ now: 1_500, heldUntil: 1_000 + HOLD_MS, lastTapAt: 1_450 }), true);
  assertEquals(acceptFocus({ now: 1_500 + TAP_MS + 1, heldUntil: 1_000 + HOLD_MS + TAP_MS * 2, lastTapAt: 1_500 }), false);
});

Deno.test("focus: outside the hold, focus works as before (Back from dates, FROM pick)", () => {
  assertEquals(acceptFocus({ now: 10_000, heldUntil: 1_000 + HOLD_MS, lastTapAt: null }), true);
  assertEquals(acceptFocus({ now: 0, heldUntil: 0, lastTapAt: null }), true);
});
