// deno test --no-lock supabase/functions/_shared/planB_test.ts
// (named *_test.ts so the app's vitest run doesn't pick it up)

import { assert, assertEquals } from "https://deno.land/std@0.168.0/testing/asserts.ts";
import { BUFFER_MIN, clock, gapMin, intoUS, isTight, linksBubble, MCT_DOMESTIC_MIN, type Option, optionsSentence, partners, type PlanLeg, statusLink } from "./planB.ts";

const baq: PlanLeg = {
  flight_number: "AA1134", dep_date: "2026-12-14", airline_iata: "AA", airline_name: "American Airlines", dep_iata: "BAQ", arr_iata: "MIA",
  arr_city: "Miami", dep_country: "CO", arr_country: "US", sched_dep_utc: "2026-12-14T19:36:00.000Z", sched_dep_local: "2026-12-14 14:36-05:00",
  sched_arr_utc: "2026-12-14T22:34:00.000Z", sched_arr_local: "2026-12-14 17:34-05:00", dep_terminal: null, arr_terminal: "D",
};
const tpa: PlanLeg = {
  ...baq, flight_number: "AA2002", dep_iata: "MIA", arr_iata: "TPA", arr_city: "Tampa", dep_country: "US", arr_country: "US",
  sched_dep_utc: "2026-12-14T23:45:00.000Z", sched_dep_local: "2026-12-14 18:45-05:00", sched_arr_utc: "2026-12-15T00:50:00.000Z",
  sched_arr_local: "2026-12-14 19:50-05:00", dep_terminal: "D",
};

Deno.test("gap and into-US", () => {
  assertEquals(gapMin(baq, tpa), 71);
  assert(intoUS(baq));
  assert(!intoUS(tpa));
});

Deno.test("tight: CBP upper bound + minimum, with margin", () => {
  const required = 40 + MCT_DOMESTIC_MIN; // CBP usually runs 15–40 min
  assert(isTight(71, required)); // 71 < 85 + 15
  assert(isTight(99, required));
  assert(!isTight(100, required));
  assert(!isTight(-5, required));
  assertEquals(BUFFER_MIN, 15);
});

Deno.test("alliances", () => {
  assert(partners("AA", "AA"));
  assert(partners("AA", "BA")); // oneworld
  assert(partners("UA", "AV")); // Star
  assert(!partners("AA", "DL"));
  assert(!partners("B6", "AA")); // no alliance
});

Deno.test("status links (templates checked in Safari)", () => {
  assertEquals(statusLink("AA1520", "2027-01-05", "MIA", "TPA"), "https://www.aa.com/travelInformation/flights/status/detail?search=AA%7C1520%7C2027,1,5&ref=search");
  assertEquals(statusLink("UA1", "2026-12-14", "SFO", "SIN"), "https://www.united.com/en/us/flightstatus/details/1/2026-12-14/SFO/SIN/UA");
  assertEquals(statusLink("AS1", "2026-12-14", "DCA", "SEA"), "https://www.alaskaair.com/status/1/2026-12-14");
  assert(statusLink("WN100", "2026-12-14", "MCO", "SAT").includes("flightNumber=100&originationAirportCode=MCO&destinationAirportCode=SAT"));
  assertEquals(statusLink("B6100", "2026-12-14", "LAX", "FLL"), "https://www.jetblue.com/flight-tracker-and-status?by=flight&number=100&date=2026-12-14");
  assertEquals(statusLink("DL100", "2026-12-14", "DTW", "MUC"), "https://www.flightaware.com/live/flight/DL100");
});

Deno.test("wording", () => {
  assertEquals(clock("2026-12-14 20:15-05:00"), "8:15 pm");
  assertEquals(clock("2026-12-14 00:05-05:00"), "12:05 am");
  const o = (flight: string, t: string): Option => ({ flight, airline_iata: "AA", dep_local: `2026-12-14 ${t}-05:00`, dep_utc: "", terminal: null, link: `https://x/${flight}` });
  assertEquals(optionsSentence(tpa, [o("AA1520", "20:15"), o("AA2433", "22:05")], "Tampa"),
    "Just in case, the next flights to Tampa are AA1520 at 8:15 pm and AA2433 at 10:05 pm.");
  assertEquals(optionsSentence(tpa, [o("AA1520", "20:15")], "Tampa"), "Just in case, the next flight to Tampa is AA1520 at 8:15 pm.");
  assertEquals(optionsSentence(tpa, [], "Tampa"), "It's the last flight to Tampa today on American Airlines and its partners.");
  assertEquals(linksBubble([o("AA1520", "20:15"), o("AA2433", "22:05")]), "AA1520: https://x/AA1520\nAA2433: https://x/AA2433");
});
