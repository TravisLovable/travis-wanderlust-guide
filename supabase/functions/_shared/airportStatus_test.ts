import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  airportByCode, airportFromLabel, approx, compare, faaReason, faaSignals, inWindow, isSpike, minutesOf, nearestAirport,
  parseFlowPrograms, routeCrosses, routeSignals, signalItem, tally, trafficSignal,
} from "./airportStatus.ts";
import { signalGroundItem, toGroundItem, tripAirports } from "./groundTrip.ts";
import { deliveryDecision, liveChanges, watchedAirports } from "./tripAlerts.ts";
import type { LiveStop } from "./groundLive.ts";

const dir = new URL("./testdata/faa/", import.meta.url);
const EVENTS = JSON.parse(Deno.readTextFileSync(new URL("airport-events.json", dir)));
const XML = Deno.readTextFileSync(new URL("airport-status.xml", dir));
const TODAY = "2026-12-28";
const MIA = airportByCode("MIA")!, BAQ = airportByCode("BAQ")!, EWR = airportByCode("EWR")!;

Deno.test("airports: codes, labels and the nearest airport", () => {
  assertEquals(MIA.country_code, "US");
  assertEquals(airportFromLabel("Ernesto Cortissoz Airport (BAQ)")?.iata, "BAQ");
  // Google's name for the home airport, near Miami Beach.
  assertEquals(airportFromLabel("Miami International Airport", { lat: 25.79, lng: -80.13 })?.iata, "MIA");
  assertEquals(nearestAirport(25.79, -80.13)?.iata, "MIA"); // Miami Beach
  assertEquals(nearestAirport(10.96, -74.80)?.iata, "BAQ"); // Barranquilla
  assertEquals(nearestAirport(0, -140), null); // mid-ocean
});

Deno.test("FAA reasons in plain words", () => {
  assertEquals(faaReason("WX:Wind"), "wind");
  assertEquals(faaReason("VOL:Compacted Demand"), "heavy traffic");
  assertEquals(faaReason("TM Initiatives:MIT:VOL"), "air traffic control spacing (heavy traffic)");
  assertEquals(minutesOf("1 hour and 15 minutes"), 75);
  assertEquals(minutesOf("45"), 45);
  assertEquals(minutesOf(48.0), 48);
});

Deno.test("FAA: today's MIA departure delay (real feed, Dec 28)", () => {
  const s = faaSignals(EVENTS, MIA, TODAY);
  assertEquals(s.length, 1);
  assertEquals(s[0].kind, "delay");
  assertEquals(s[0].event, "Departures delayed 30–44 min");
  assertEquals(s[0].effect, "Departures at MIA are running 30–44 min late because of air traffic control spacing (heavy traffic) (decreasing).");
  assertEquals(s[0].severe, false);
  // Not a US airport: no FAA check.
  assertEquals(faaSignals(EVENTS, BAQ, TODAY), []);
});

Deno.test("FAA: ground delay program and a ground stop", () => {
  const gdp = faaSignals(EVENTS, EWR, TODAY).find((x) => x.kind === "ground_delay")!;
  assert(gdp.severe); // 114 min average
  assert(gdp.effect.startsWith("Flights to EWR are being held at their origin, 1 h 54 min on average (up to 3 h 15 min), because of wind"));
  assert(gdp.source_url.includes("fly.faa.gov/adv"));
  const stop = faaSignals([{ airportId: "MIA", groundStop: { id: "x1", impactingCondition: "security", startTime: "2026-12-28T15:00:00Z", endTime: "2026-12-28T19:00:00Z" } }], MIA, TODAY);
  assertEquals(stop[0].kind, "ground_stop");
  assert(stop[0].severe);
  assertEquals(stop[0].effect, "The FAA has stopped flights to MIA from leaving their origin airports (security), until about 19:00 UTC. Expect delays and cancellations.");
});

Deno.test("FAA airspace flow programs: only ones the route crosses", () => {
  const fps = parseFlowPrograms(XML);
  assertEquals(fps.map((f) => f.name), ["FCAMC1", "FCA013", "FCASD1"]);
  assertEquals(fps[0].line, [[19.93, -73.42], [24.98, -68.48]]);
  assertEquals(fps[2].circle, { radius_nm: 25, lat: 23.15, lng: -109.7166667 });
  // Today: BAQ–MIA crosses none of them.
  assertEquals(routeSignals(fps, BAQ, MIA, TODAY), []);
  // Santo Domingo – Boston crosses FCAMC1 (the line north of Hispaniola); San Juan – New York passes east of it.
  const sdq = airportByCode("SDQ")!, bos = airportByCode("BOS")!;
  assert(routeCrosses(fps[0], sdq, bos));
  assert(!routeCrosses(fps[0], airportByCode("SJU")!, airportByCode("JFK")!));
  const r = routeSignals(fps, sdq, bos, TODAY);
  assertEquals(r.length, 1);
  assertEquals(r[0].event, "FAA airspace flow program on the SDQ–BOS route");
  assert(r[0].severe); // 2 h 14 min average
  // A circle: Los Cabos (SJD) sits inside FCASD1.
  assert(routeCrosses(fps[2], airportByCode("SJD")!, airportByCode("LAX")!));
});

// A board in AeroDataBox's shape: n flights an hour, some cancelled, some late.
function board(perHour: number, cancelled: number, late: number, date = TODAY) {
  const deps = [];
  for (let h = 0; h < 24; h++) {
    for (let k = 0; k < perHour; k++) {
      const t = `${date}T${String(h).padStart(2, "0")}:${String(k).padStart(2, "0")}`;
      const i = h * perHour + k;
      const status = i < cancelled ? "Canceled" : "Departed";
      const rev = i >= cancelled && i < cancelled + late ? `${date}T${String(h).padStart(2, "0")}:${String(k + 40).padStart(2, "0")}Z` : `${t}Z`;
      deps.push({ status, departure: { scheduledTime: { local: `${t}-05:00`, utc: `${t}Z` }, revisedTime: { utc: rev } } });
    }
  }
  return { departures: deps, arrivals: [] };
}

Deno.test("traffic: a spike over the same weekday last week becomes an item", () => {
  const today = tally(board(20, 83, 154)), base = tally(board(20, 6, 40));
  const t = compare(today, base, 14, "Monday", TODAY);
  assertEquals([t.cancelled, t.total], [83, 480]);
  assert(isSpike(t).cancellations && isSpike(t).delays);
  const s = trafficSignal(MIA, t)!;
  assertEquals(s.event, "80+ cancellations and 150+ delays so far today");
  assertEquals(s.effect, "MIA has 80+ cancellations and 150+ delays so far today (flight data, arrivals and departures). A normal Monday by this time: about 6 cancellations and 40 delays.");
  assert(s.severe);
  assertEquals(signalItem(s, TODAY).event, "MIA: 80+ cancellations and 150+ delays so far today");
  assertEquals(signalItem(s, TODAY).line, s.effect);
  // A normal day: nothing.
  assertEquals(trafficSignal(MIA, compare(tally(board(20, 7, 45)), base, 14, "Monday", TODAY)), null);
  // No baseline: judged by share of flights. MIA's real Dec 28 board (562 delays, 23 cancellations
  // of 1,426 flights, 7 pm) is a normal day, which a raw count of 120+ delays had flagged.
  const mia28 = {
    c: [0, 0, 0, 0, 0, 0, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 1, 0, 0, 0],
    d: [13, 3, 2, 1, 1, 8, 20, 17, 29, 28, 44, 28, 39, 35, 31, 36, 37, 52, 39, 35, 20, 16, 19, 9],
    n: [20, 4, 3, 4, 5, 23, 52, 63, 80, 80, 99, 73, 86, 75, 73, 85, 81, 95, 92, 94, 78, 65, 67, 29],
  };
  assertEquals(trafficSignal(MIA, compare(mia28, null, 19, "Monday", "2026-12-28")), null);
  // …and against last Monday's real board (596 delays, 19 cancellations): still normal.
  const mia21 = { c: Array(24).fill(0).map((_, i) => (i < 19 ? 1 : 0)), d: [10, 1, 1, 2, 2, 6, 10, 15, 30, 18, 32, 25, 38, 30, 39, 31, 33, 52, 54, 49, 47, 32, 26, 13], n: mia28.n };
  assertEquals(trafficSignal(MIA, compare(mia28, mia21, 19, "Monday", "2026-12-28")), null);
  assertEquals(trafficSignal(MIA, compare(tally(board(20, 30, 60)), null, 14, "Monday", TODAY)), null);
  assert(trafficSignal(MIA, compare(tally(board(20, 60, 60)), null, 14, "Monday", TODAY)));
  assertEquals([approx(7), approx(83), approx(154)], ["7", "80+", "150+"]);
  // The airport's own date: 7 pm in Miami on Dec 28 is Dec 29 in UTC, and the item says Dec 28.
  const late = trafficSignal(MIA, compare(today, base, 19, "Monday", "2026-12-28"))!;
  assertEquals([late.start_date, late.key], ["2026-12-28", "adb:MIA:traffic:2026-12-28"]);
});

Deno.test("trip airports: Miami → Barranquilla and back, with routes", () => {
  const stops = [
    { role: "destination", city: "Barranquilla", region: "Atlántico", country_code: "CO", lat: 10.96, lng: -74.8, start: "2026-12-28", end: "2026-12-31", airports: ["Ernesto Cortissoz Airport (BAQ)"] },
    { role: "country", city: "Colombia", region: null, country_code: "CO", lat: 0, lng: 0, start: "2026-12-28", end: "2027-03-28" },
    { role: "departure", city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, start: "2026-12-28", end: "2026-12-28", airports: ["Miami International Airport (MIA)"] },
    { role: "home", city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, start: "2026-12-31", end: "2026-12-31", airports: ["Miami International Airport (MIA)"] },
  ] as LiveStop[];
  const { trip } = tripAirports(stops);
  assertEquals(trip.airports.map((a) => [a.ref.iata, a.days]), [["BAQ", ["2026-12-28", "2026-12-31"]], ["MIA", ["2026-12-28", "2026-12-31"]]]);
  assertEquals(trip.routes.map((r) => `${r.from.iata}-${r.to.iata} ${r.day}`), ["MIA-BAQ 2026-12-28", "BAQ-MIA 2026-12-31"]);
  // Both are flown within 72 hours of Dec 28; a trip in February isn't.
  const now = new Date("2026-12-28T20:00:00Z");
  assert(inWindow(["2026-12-31"], now));
  assert(!inWindow(["2027-02-10"], now));
  assert(!inWindow(["2026-12-27"], now));
});

Deno.test("watched trips: flights give the airports; an airport alert is urgent within 72 h of a flight", () => {
  const trip = { id: "t", destination_name: "Barranquilla", formatted_address: "Barranquilla, Atlántico, Colombia", country_code: "CO", latitude: 10.96, longitude: -74.8, start_date: "2026-12-28", end_date: "2026-12-31" } as never;
  const legs = [
    { flight_number: "AA1", dep_date: "2026-12-28", dep_iata: "MIA", arr_iata: "BAQ", sched_dep_utc: "2026-12-28T22:00:00Z", sched_arr_utc: "2026-12-29T00:45:00Z" },
    { flight_number: "AA2", dep_date: "2026-12-31", dep_iata: "BAQ", arr_iata: "MIA", sched_dep_utc: "2026-12-31T15:00:00Z", sched_arr_utc: "2026-12-31T18:00:00Z" },
  ] as never[];
  const w = watchedAirports(trip, legs, null);
  assertEquals(w.trip.routes.map((r) => `${r.from.iata}-${r.to.iata}`), ["MIA-BAQ", "BAQ-MIA"]);
  assertEquals(w.trip.airports.map((a) => a.ref.iata), ["MIA", "BAQ"]);

  const changes = liveChanges(trip, {}, {
    "adb:MIA:traffic:2026-12-28": {
      line: "MIA has 80+ cancellations and 150+ delays so far today (flight data, arrivals and departures). A normal Monday by this time: about 6 cancellations and 40 delays.",
      city: "Miami International Airport (MIA)", role: "airport", major: true, source_name: "AeroDataBox flight data",
      start_date: "2026-12-28", end_date: "2026-12-28", flight_utc: "2026-12-28T22:00:00Z", aviation: true,
    },
  }, {});
  assertEquals(changes.length, 1);
  assertEquals(changes[0].kind, "airport_disruption");
  assert(changes[0].urgent);
  assertEquals(changes[0].body, "Heads up for your Barranquilla trip (Dec 28–31): MIA has 80+ cancellations and 150+ delays so far today (flight data, arrivals and departures). A normal Monday by this time: about 6 cancellations and 40 delays. Check your flight with the airline before you go to the airport.");

  // 3 am at home, the flight is in 50 hours (trip start 70 h away): still sent now.
  assertEquals(deliveryDecision({ localHour: 3, urgent: true, deliveredTodayForTrip: 5, hoursUntilStart: 70, hoursUntilFlight: 50 }), "deliver");
  // Flight 4 days out: quiet hours apply.
  assertEquals(deliveryDecision({ localHour: 3, urgent: true, deliveredTodayForTrip: 0, hoursUntilStart: 100, hoursUntilFlight: 96 }), "wait_hours");
  // Not urgent: quiet hours apply even close to the flight.
  assertEquals(deliveryDecision({ localHour: 3, urgent: false, deliveredTodayForTrip: 0, hoursUntilStart: 100, hoursUntilFlight: 10 }), "wait_hours");
});

Deno.test("wording: airport codes keep their capitals; airport items have no role prefix", () => {
  const t = compare(tally(board(20, 83, 154)), tally(board(20, 6, 40)), 14, "Monday", TODAY);
  const sig = trafficSignal(MIA, t)!;
  const home = { role: "home", city: "Miami Beach", start: "2026-12-31", end: "2026-12-31" } as LiveStop;
  const g = signalGroundItem(sig, home);
  assertEquals(g.headline, "MIA: 80+ cancellations and 150+ delays so far today");
  assert(g.short.startsWith("MIA: 80+ cancellations"));
  // A news item at the home airport: prefix, first word lowercased, codes untouched.
  const news = toGroundItem({ ...signalItem(sig), event: "Taxi strike" }, home);
  assert(news.short.startsWith("Back home: taxi strike"));
  const code = toGroundItem({ ...signalItem(sig), event: "TSA lines over 2 hours" }, home);
  assert(code.short.startsWith("Back home: TSA lines"));
});
