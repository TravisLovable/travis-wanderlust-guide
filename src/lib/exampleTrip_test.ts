import { assertEquals } from "jsr:@std/assert@1";
import { EXAMPLE_TRIP, monitoringCount } from "./exampleTrip.ts";

Deno.test("signed out: no count in the heading (no 'Monitoring · 4')", () => {
  assertEquals(monitoringCount({ signedIn: false, busy: false, trips: 0 }), 0);
  assertEquals(monitoringCount({ signedIn: true, busy: false, trips: 2 }), 2);
  assertEquals(monitoringCount({ signedIn: true, busy: true, trips: 2 }), 0);
});

Deno.test("the example trip is labeled Example and states no entry facts", () => {
  assertEquals(EXAMPLE_TRIP.badge, "Example");
  assertEquals(/required|visa|clear to enter|days/i.test(`${EXAMPLE_TRIP.meta} ${EXAMPLE_TRIP.status}`), false);
});
