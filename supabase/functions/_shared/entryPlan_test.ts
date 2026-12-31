import { assertEquals } from "jsr:@std/assert@1";
import { crossings, formDeliveryOverride, formItems, itemReminder, passportCode, type PlanLeg } from "./entryPlan.ts";
import type { FormRule } from "./entryForms.ts";

const checkMig = (direction: "entry" | "exit"): FormRule => ({
  country_code: "CO", name: "Check-Mig", short_label: `Colombia ${direction} form`, direction, anchor: "departure",
  opens_hours_before: 72, closes_hours_before: 1, requirement: "recommended",
  official_url: "https://apps.migracioncolombia.gov.co/pre-registro/", fee: "Free", scam_warning: true,
  exempt_nationalities: [], air_only: true, notes: null, last_verified: "2026-12-13", source: "curated",
});
const legs: PlanLeg[] = [
  { flight_number: "AA1135", dep_date: "2026-12-06", dep_iata: "MIA", arr_iata: "BAQ", arr_city: "Barranquilla", dep_country: "US", arr_country: "CO",
    sched_dep_utc: "2026-12-06T15:00:00Z", sched_dep_local: "2026-12-06 10:00-05:00", sched_arr_utc: "2026-12-06T18:00:00Z", sched_arr_local: "2026-12-06 13:00-05:00", arr_terminal: null },
  { flight_number: "AA1134", dep_date: "2026-12-14", dep_iata: "BAQ", arr_iata: "MIA", arr_city: "Miami", dep_country: "CO", arr_country: "US",
    sched_dep_utc: "2026-12-14T19:36:00Z", sched_dep_local: "2026-12-14 14:36-05:00", sched_arr_utc: "2026-12-14T22:34:00Z", sched_arr_local: "2026-12-14 17:34-05:00", arr_terminal: null },
];

Deno.test("exit form ties to the flight out; entry to the flight in", () => {
  assertEquals(crossings(legs, "CO", "exit").map((l) => l.flight_number), ["AA1134"]);
  assertEquals(crossings(legs, "CO", "entry").map((l) => l.flight_number), ["AA1135"]);
  const [it] = formItems([checkMig("exit")], legs, "CO", "exit");
  assertEquals(it.flight, "AA1134");
  assertEquals(it.window?.opens_utc, "2026-12-11T19:36:00.000Z");
  assertEquals(it.window?.closes_utc, "2026-12-14T18:36:00.000Z");
});

Deno.test("reminder only while open and before departure", () => {
  const [it] = formItems([checkMig("exit")], legs, "CO", "exit");
  assertEquals(itemReminder(it, legs, new Date("2026-12-11T12:00:00Z")), null); // not open yet
  assertEquals(
    itemReminder(it, legs, new Date("2026-12-13T15:00:00Z")),
    "Colombia exit form (Check-Mig) for AA1134 is open now and closes Mon 1:36 PM. It's recommended, not required. Free on the official site: https://apps.migracioncolombia.gov.co/pre-registro/",
  );
  assertEquals(itemReminder(it, legs, new Date("2026-12-14T18:40:00Z")), null); // closed
});

Deno.test("no flight on the trip: undated item, no reminder", () => {
  const [it] = formItems([checkMig("exit")], [], "CO", "exit");
  assertEquals(it.window, null);
  assertEquals(itemReminder(it, [], new Date()), null);
});

Deno.test("quiet hours give way only when 6 am would miss the deadline", () => {
  const now = new Date("2026-12-14T03:00:00Z");
  // 10 pm, deadline in 20 h: wait for 6 am.
  assertEquals(formDeliveryOverride({ localHour: 22, localMinute: 0, now, deadlineUtc: "2026-12-14T23:00:00Z", decision: "wait_hours" }), "wait");
  // 10 pm, deadline in 8 h: 6 am is 8 h away, too late with the 1-hour margin: send now.
  assertEquals(formDeliveryOverride({ localHour: 22, localMinute: 0, now, deadlineUtc: "2026-12-14T11:00:00Z", decision: "wait_hours" }), "deliver");
  // 10 pm, deadline in 10 h: 6 am leaves 2 hours, so it waits.
  assertEquals(formDeliveryOverride({ localHour: 22, localMinute: 0, now, deadlineUtc: "2026-12-14T13:00:00Z", decision: "wait_hours" }), "wait");
  assertEquals(formDeliveryOverride({ localHour: 12, localMinute: 0, now, deadlineUtc: "2026-12-14T02:00:00Z", decision: "deliver" }), "skip");
});

Deno.test("passport names to codes", () => {
  assertEquals(passportCode("United States"), "US");
  assertEquals(passportCode("Colombia"), "CO");
  assertEquals(passportCode("us"), "US");
  assertEquals(passportCode("Atlantis"), null);
});

Deno.test("brief: Check-Mig both ways is one line, dated by the flight out", async () => {
  const { formLines } = await import("./briefInsights.ts");
  const goingIn = formItems([checkMig("entry")], legs, "CO", "entry");
  const leaving = formItems([checkMig("exit")], legs, "CO", "exit");
  const [c] = formLines("Colombia", goingIn, leaving, "2099-12-14");
  assertEquals(c.text, "Colombia's Check-Mig form is recommended, not required, filed online twice, for entry and for exit, 72 to 1 hours before each flight; for AA1134 it closes Mon 1:36 PM. It's free on the official site.");
  assertEquals(c.tier, "entry");
});
