import { assertEquals } from "jsr:@std/assert@1";
import { offerUseMyLocation, readOnLaunch } from "./locationAsk.ts";

Deno.test("launch: no location prompt; reads it only when already allowed", () => {
  assertEquals(readOnLaunch({ permission: "prompt", manualPicked: false, sharePage: false }), false);
  assertEquals(readOnLaunch({ permission: "unknown", manualPicked: false, sharePage: false }), false);
  assertEquals(readOnLaunch({ permission: "granted", manualPicked: false, sharePage: false }), true);
  assertEquals(readOnLaunch({ permission: "granted", manualPicked: true, sharePage: false }), false);
  assertEquals(readOnLaunch({ permission: "granted", manualPicked: false, sharePage: true }), false);
});

Deno.test("'Use my location' shows until there's a location, and not when blocked", () => {
  assertEquals(offerUseMyLocation({ haveDeviceLocation: false, permission: "prompt" }), true);
  assertEquals(offerUseMyLocation({ haveDeviceLocation: true, permission: "granted" }), false);
  assertEquals(offerUseMyLocation({ haveDeviceLocation: false, permission: "denied" }), false);
});
