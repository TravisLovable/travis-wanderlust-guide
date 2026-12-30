import { assertEquals } from "jsr:@std/assert@1";
import { tripDisplay, waitingAction } from "./tripState.ts";

Deno.test("trip state: saved before the opt-in text arrives, the trip is waiting (listed, not hidden)", () => {
  assertEquals(tripDisplay({ status: "pending", connected: false, optedOut: false }), "waiting_text");
  // A trip the server holds as watching still waits while texts aren't connected.
  assertEquals(tripDisplay({ status: "watching", connected: false, optedOut: false }), "waiting_text");
  assertEquals(waitingAction("waiting_text"), { label: "Open Messages" });
});

Deno.test("trip state: texts connected, watching trips are monitoring and paused stay paused", () => {
  assertEquals(tripDisplay({ status: "watching", connected: true, optedOut: false }), "monitoring");
  assertEquals(tripDisplay({ status: "paused", connected: true, optedOut: false }), "paused");
  assertEquals(tripDisplay({ status: "paused", connected: false, optedOut: false }), "paused");
  assertEquals(waitingAction("monitoring"), null);
});

Deno.test("trip state: after STOP, trips say texts are off and offer START", () => {
  assertEquals(tripDisplay({ status: "watching", connected: false, optedOut: true }), "texts_off");
  assertEquals(waitingAction("texts_off"), { label: "Text START" });
});
