import { assert, assertEquals } from "jsr:@std/assert@1";
import { monitorPlan, shouldAskPassport } from "./monitorFlow.ts";

Deno.test("monitor: the first tap saves the trip and starts the opt-in, whether or not the link text is ready", () => {
  for (const linkReady of [true, false]) {
    const p = monitorPlan({ connected: false, linkReady });
    assertEquals(p.save, true);
    assertEquals(p.status, "pending");
    // Exactly one way to open the opt-in text: this tap, or right after the save.
    assertEquals(Number(p.openTextNow) + Number(p.openTextAfterSave), 1, `linkReady=${linkReady}`);
  }
});

Deno.test("monitor: texts already on, the tap saves as monitoring and opens nothing", () => {
  assertEquals(monitorPlan({ connected: true, linkReady: false }), { save: true, status: "watching", openTextNow: false, openTextAfterSave: false });
  assertEquals(monitorPlan({ connected: true, linkReady: true }).openTextNow, false);
});

const base = { signedIn: true, international: true, hasExpiry: false, alreadyAsked: false, justMonitored: true, appVisible: true, otherSheetOpen: false };

Deno.test("passport ask: never before a Monitor tap has saved the trip (no timer over the button)", () => {
  assert(!shouldAskPassport({ ...base, justMonitored: false }));
  assert(shouldAskPassport(base));
});

Deno.test("passport ask: waits until back from Messages and no other sheet is open", () => {
  assert(!shouldAskPassport({ ...base, appVisible: false }));
  assert(!shouldAskPassport({ ...base, otherSheetOpen: true }));
});

Deno.test("passport ask: once, only for international trips with no expiry saved", () => {
  assert(!shouldAskPassport({ ...base, alreadyAsked: true }));
  assert(!shouldAskPassport({ ...base, hasExpiry: true }));
  assert(!shouldAskPassport({ ...base, international: false }));
  assert(!shouldAskPassport({ ...base, signedIn: false }));
});
