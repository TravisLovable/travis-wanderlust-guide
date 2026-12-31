import { assertEquals } from "jsr:@std/assert@1";
import { APP_SWITCH, isOn, switchPlan, type TextingState } from "./textingSwitch.ts";

const on: TextingState = { phone: "+12125552123", optedIn: true, optedOutAt: null, suppression: null };
const offBySwitch: TextingState = { phone: on.phone, optedIn: false, optedOutAt: "2026-12-30T10:00:00Z", suppression: APP_SWITCH };
const offByStop: TextingState = { ...offBySwitch, suppression: "keyword_stop" };

Deno.test("switch off: opts out like STOP (all trip texts pause)", () => {
  assertEquals(switchPlan(on, false).kind, "turn_off");
  assertEquals(switchPlan(offBySwitch, false), { kind: "noop", on: false });
  assertEquals(isOn(offBySwitch), false);
});

Deno.test("switch on after switching off in the app: lifted in the app", () => {
  assertEquals(switchPlan(offBySwitch, true).kind, "turn_on");
  assertEquals(switchPlan(on, true), { kind: "noop", on: true });
});

Deno.test("after STOP by text the switch shows off, and on means texting START", () => {
  assertEquals(isOn(offByStop), false);
  assertEquals(switchPlan(offByStop, true).kind, "text_start");
  // START by text clears the suppression and opt-out: the switch shows on.
  assertEquals(isOn({ ...offByStop, optedIn: true, optedOutAt: null, suppression: null }), true);
});

Deno.test("no phone, or never opted in", () => {
  assertEquals(switchPlan({ ...on, phone: null }, true).kind, "no_phone");
  assertEquals(switchPlan({ ...on, optedIn: false }, true).kind, "first_text");
  assertEquals(switchPlan({ ...on, optedIn: false }, false).kind, "noop");
});
