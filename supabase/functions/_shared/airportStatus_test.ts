import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  airportByCode, airportFromLabel, approx, baselineDates, evaluate, faaReason, faaSignals, type HourCounts, inWindow, median, minutesOf, nearestAirport,
  parseFlowPrograms, routeCrosses, routeSignals, signalItem, tally, trafficSignal,
} from "./airportStatus.ts";
import { alreadyNamed, onStopDays, signalGroundItem, toGroundItem, tripAirports } from "./groundTrip.ts";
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

// Eight normal Mondays (different each week) for the baseline.
const weeks = (f: (k: number) => HourCounts) => Array.from({ length: 8 }, (_, k) => ({ date: `w${k + 1}`, h: f(k) }));
const normal = weeks((k) => tally(board(20, 5 + (k % 3), 36 + 2 * k)));
const ev = (today: HourCounts, base = normal, hour = 14, major = true) => evaluate("MIA", today, base, hour, "Monday", TODAY, major);

Deno.test("anomaly rule: median of 8 same weekdays; a spike becomes an item", () => {
  assertEquals(median([5, 1, 9]), 5);
  assertEquals(median([1, 2, 3, 10]), 3);
  const x = ev(tally(board(20, 83, 154)));
  assertEquals([x.day.cancelled, x.day.scheduled, x.day.base_cancelled, x.baseline_days.length], [83, 480, 6, 8]);
  assert(x.triggers.includes("day:cancelled_count") && x.triggers.includes("day:cancelled_vs_normal"), x.triggers.join());
  const s = trafficSignal(MIA, x)!;
  assertEquals(s.event, "80+ cancellations and 150+ delays so far today");
  assert(s.effect.startsWith("MIA has 80+ cancellations and 150+ delays so far today (51% of flights delayed; flight data, arrivals and departures)."), s.effect);
  assert(s.effect.includes("A normal Monday by this time (median of 8 weeks): 6 cancellations and"), s.effect);
  assert(s.severe);
  assertEquals(signalItem(s, TODAY).event, "MIA: 80+ cancellations and 150+ delays so far today");
  assertEquals([approx(7), approx(83), approx(154)], ["7", "80+", "150+"]);
  // The airport's own date: 7 pm in Miami on Dec 28 is Dec 29 in UTC, and the item says Dec 28.
  const late = trafficSignal(MIA, ev(tally(board(20, 83, 154)), normal, 19))!;
  assertEquals([late.start_date, late.key], ["2026-12-28", "adb:MIA:traffic:2026-12-28"]);
});

Deno.test("anomaly rule: a normal day gives nothing", () => {
  const x = ev(tally(board(20, 7, 45)));
  assertEquals(x.triggers, []);
  assertEquals(trafficSignal(MIA, x), null);
});

Deno.test("anomaly rule: the absolute floor at a major airport, with or without a baseline", () => {
  // 40+ cancellations: always (no baseline at all).
  assertEquals(ev(tally(board(20, 40, 20)), []).triggers, ["day:cancelled_count"]);
  // 10% of the day's flights cancelled (48 of 480 → count; 30 of 300 → share).
  assert(ev(tally(board(12, 30, 10)), []).triggers.includes("day:cancelled_share"));
  // 30% of flights so far delayed (300 flights by 2 pm → 90+), and 1.5× a normal Monday (43 → 65+).
  assert(ev(tally(board(20, 0, 95))).triggers.includes("day:delayed_share"));
  assertEquals(ev(tally(board(20, 0, 80)), []).triggers, []);
  // No baseline: the delay share alone doesn't trigger (busy hubs are often 30–45% delayed).
  assertEquals(ev(tally(board(20, 0, 95)), []).triggers, []);
  // Not a major airport: the floor doesn't apply, only the baseline.
  assertEquals(ev(tally(board(20, 40, 20)), [], 14, false).triggers, []);
  for (const hub of ["MIA", "JFK", "LAX", "ORD", "ATL", "LHR", "CDG", "NRT", "MEX", "BOG"]) assert(airportByCode(hub)!.major, hub);
  assert(!airportByCode("SMR")!.major); // Santa Marta: medium
});

Deno.test("anomaly rule: MIA's real Mondays (hour counts recorded Dec 29): a normal day isn't flagged, the G20 Monday is", () => {
  const ev28 = JSON.parse(Deno.readTextFileSync(new URL("./golden/events/mia-2026-12-28.json", import.meta.url)));
  const h = (d: string) => ev28.feeds[`adb:hours2:MIA:${d}`] as HourCounts;
  const mondays = ["2026-12-21", "2026-12-14", "2026-12-07", "2026-11-30", "2026-11-23", "2026-11-16"];
  // Dec 28, 7 pm: 43% delayed against a median Monday of about 40%.
  const x = evaluate("MIA", h("2026-12-28"), mondays.map((d) => ({ date: d, h: h(d) })), 19, "Monday", "2026-12-28", true);
  assertEquals(x.triggers, []);
  assert(x.day.delayed >= 0.3 * x.day.flights); // the old 30% floor would have fired
  // Dec 14 (the G20 summit), against the other five: 60% delayed.
  const g20 = evaluate("MIA", h("2026-12-14"), mondays.filter((d) => d !== "2026-12-14").map((d) => ({ date: d, h: h(d) })), 19, "Monday", "2026-12-14", true);
  assert(g20.triggers.includes("day:delayed_share"), g20.triggers.join() || JSON.stringify(g20.day));
});

Deno.test("anomaly rule: a rolling 3-hour window catches a sudden disruption", () => {
  // A normal morning, then a ground stop from noon: most of 12–2 pm late, the day as a whole under 30%.
  const today = tally(board(20, 0, 0));
  for (const h of [12, 13, 14]) today.d[h] = 16;
  const x = ev(today);
  assertEquals([x.window.from_hour, x.window.to_hour, x.window.flights, x.window.delayed], [12, 14, 60, 48]);
  assert(x.triggers.includes("window:delayed_share") && x.triggers.includes("window:delayed_vs_normal"), x.triggers.join());
  assert(!x.triggers.includes("day:delayed_share"));
  const s = trafficSignal(MIA, x)!;
  assert(s.effect.includes("12 pm–3 pm: 48 of 60 flights delayed."), s.effect);
});

Deno.test("anomaly rule: holidays are left out of the baseline", () => {
  const { use, excluded } = baselineDates("2027-01-25", new Set(["2027-01-18"]));
  assertEquals(use.length + excluded.length, 8);
  // MLK Day (a US public holiday) is left out; the other seven Mondays are used.
  assertEquals(excluded, ["2027-01-18"]);
  // Fixed dates whatever the country: Dec 24–26, Dec 31, Jan 1.
  assertEquals(baselineDates("2027-01-07", new Set()).excluded, ["2026-12-31", "2026-12-24"]);
  // Fewer than 3 baseline days: the relative rules don't apply (the floor still does).
  const x = ev(tally(board(20, 20, 60)), normal.slice(0, 2));
  assertEquals([x.day.base_cancelled, x.triggers.includes("day:cancelled_vs_normal")], [null, false]);
});

Deno.test("delays are counted at the gate: a departure's takeoff time isn't a delay", () => {
  const f = (side: "departure" | "arrival", t: Record<string, unknown>) => ({ status: "Departed", [side]: { scheduledTime: { local: `${TODAY}T10:00-05:00`, utc: `${TODAY}T15:00Z` }, ...t } });
  const h = tally({
    departures: [
      f("departure", { runwayTime: { utc: `${TODAY}T15:25Z` } }), // 25 min of taxiing: not late
      f("departure", { revisedTime: { utc: `${TODAY}T15:40Z` }, runwayTime: { utc: `${TODAY}T16:00Z` } }), // 40 min late at the gate
    ],
    arrivals: [f("arrival", { runwayTime: { utc: `${TODAY}T15:30Z` } })], // touchdown 30 min late
  });
  assertEquals([h.n[10], h.d[10]], [3, 2]);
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
  // A day's grace: 7 pm in Miami on Dec 28 is already Dec 29 in UTC, and that day's departure still counts.
  assert(inWindow(["2026-12-28"], new Date("2026-12-29T00:30:00Z")));
  assert(!inWindow(["2026-12-26"], now));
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
  const sig = trafficSignal(MIA, ev(tally(board(20, 83, 154))))!;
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

Deno.test("wording: a place the headline already names isn't repeated", () => {
  assert(alreadyNamed("FAA Cuban airspace ban: mass cancellations & delays at MIA", "Miami International Airport (MIA)"));
  assert(alreadyNamed("Anti-war demonstration, Torch of Friendship / Biscayne Blvd", "301 Biscayne Blvd (Torch of Friendship), downtown Miami"));
  assert(!alreadyNamed("Taxi strike", "Miami International Airport (MIA)"));
  // A whole word, not part of one ("MIAMI" doesn't name "MIA").
  assert(!alreadyNamed("Miami marathon road closures", "Terminal D (MIA)"));
  const it = { ...signalItem(trafficSignal(MIA, ev(tally(board(20, 83, 154))))!), event: "FAA Cuban airspace ban at MIA", where: "Miami International Airport (MIA)" };
  const out = { role: "departure", city: "Miami Beach", start: "2026-12-28", end: "2026-12-28" } as LiveStop;
  assertEquals(toGroundItem(it as never, out).headline, "On your way out: FAA Cuban airspace ban at MIA");
});

Deno.test("away from the destination, only items on the traveler's days there", () => {
  const home = { role: "home", city: "Miami Beach", start: "2026-12-31", end: "2026-12-31" } as LiveStop;
  assert(!onStopDays({ start_date: "2026-12-28", end_date: "2026-12-28" }, home));
  assert(onStopDays({ start_date: "2026-12-28", end_date: "2027-01-02" }, home));
  assert(onStopDays({ start_date: "2026-12-01", end_date: "2099-12-31" }, home));
});
