import { assertEquals } from "jsr:@std/assert@1";
import { deliveryDecision, isQuietHour, isUrgentSafety, whereNow } from "./tripAlerts.ts";

const base = { urgent: false, urgentSafety: false, deliveredTodayForTrip: 0, hoursUntilDeparture: null };

Deno.test("quiet hours: 9 pm to 6 am", () => {
  assertEquals([20, 21, 23, 0, 5, 6].map(isQuietHour), [false, true, true, true, true, false]);
  assertEquals(deliveryDecision({ ...base, localHour: 20 }), "deliver");
  assertEquals(deliveryDecision({ ...base, localHour: 21 }), "wait_hours");
  assertEquals(deliveryDecision({ ...base, localHour: 5 }), "wait_hours");
  assertEquals(deliveryDecision({ ...base, localHour: 6 }), "deliver");
  // Daily cap: non-urgent only.
  assertEquals(deliveryDecision({ ...base, localHour: 12, deliveredTodayForTrip: 2 }), "wait_cap");
  assertEquals(deliveryDecision({ ...base, localHour: 12, urgent: true, deliveredTodayForTrip: 2 }), "deliver");
});

Deno.test("quiet hours: urgent safety items always send", () => {
  assertEquals(deliveryDecision({ ...base, localHour: 2, urgent: true, urgentSafety: true, deliveredTodayForTrip: 9 }), "deliver");
  // Urgent but not safety (passport, entry rules): waits for 6 am.
  assertEquals(deliveryDecision({ ...base, localHour: 2, urgent: true }), "wait_hours");
});

Deno.test("quiet hours: a text about a flight departing within 4 hours always sends", () => {
  assertEquals(deliveryDecision({ ...base, localHour: 23, hoursUntilDeparture: 4 }), "deliver");
  assertEquals(deliveryDecision({ ...base, localHour: 23, hoursUntilDeparture: 0.5, deliveredTodayForTrip: 5 }), "deliver");
  assertEquals(deliveryDecision({ ...base, localHour: 23, hoursUntilDeparture: 4.5 }), "wait_hours");
  // Already departed: no exception.
  assertEquals(deliveryDecision({ ...base, localHour: 23, hoursUntilDeparture: -1 }), "wait_hours");
});

Deno.test("urgent safety: which items count", () => {
  assertEquals(isUrgentSafety({ kind: "ground_new", urgent: true }), true);
  assertEquals(isUrgentSafety({ kind: "ground_new", urgent: false }), false);
  assertEquals(isUrgentSafety({ kind: "advisory_up", urgent: true }), true);
  assertEquals(isUrgentSafety({ kind: "live_new", urgent: true, detail: { category: "protest" } }), true);
  assertEquals(isUrgentSafety({ kind: "live_new", urgent: true, detail: { category: "weather_warning" } }), true);
  assertEquals(isUrgentSafety({ kind: "live_new", urgent: true, detail: { category: "strike" } }), false);
  assertEquals(isUrgentSafety({ kind: "live_new", urgent: true, detail: { category: "election" } }), false);
  assertEquals(isUrgentSafety({ kind: "passport_cutoff", urgent: true }), false);
  assertEquals(isUrgentSafety({ kind: "airport_disruption", urgent: true }), false);
});

Deno.test("traveler's current place: the last flight that left, else the trip's dates", () => {
  const trip = { start_date: "2026-12-29", end_date: "2026-12-31", latitude: 35.68, longitude: 139.77 };
  const legs = [
    { arr_iata: "NRT", dep_date: "2026-12-29", sched_dep_utc: "2026-12-29T15:00:00Z" },
    { arr_iata: "MIA", dep_date: "2026-12-31", sched_dep_utc: "2026-12-31T08:00:00Z" },
  ];
  assertEquals(whereNow(trip, legs, new Date("2026-12-29T10:00:00Z"), "2026-12-29"), "home");
  const tokyo = whereNow(trip, legs, new Date("2026-12-30T10:00:00Z"), "2026-12-30");
  assertEquals(typeof tokyo === "object" && Math.round(tokyo.lng), 140);
  const miami = whereNow(trip, legs, new Date("2026-12-31T20:00:00Z"), "2026-12-31");
  assertEquals(typeof miami === "object" && Math.round(miami.lng), -80);
  // No flights: the destination during the dates, home otherwise.
  assertEquals(whereNow(trip, [], new Date("2026-12-30T10:00:00Z"), "2026-12-30"), { lat: 35.68, lng: 139.77 });
  assertEquals(whereNow(trip, [], new Date("2027-01-02T10:00:00Z"), "2027-01-02"), "home");
});
