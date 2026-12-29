// The coverage contract: every check covers every place on the trip (the
// departure airport, the destination city and its airports, the return
// airport, connections when flights are known), trips under way included.
// These tests fail if any place is skipped.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { setClock } from "./clock.ts";
import { buildTripStops, tripLive } from "./groundTrip.ts";
import { stopsFor } from "./comingHome.ts";
import { watchedAirports } from "./tripAlerts.ts";
import { FakeDb, offline } from "./testing/fakeDb.ts";
import { checksFor, type LiveStop, placeKey } from "./groundLive.ts";

const place = (name: string, cc: string, lat: number, lng: number, addr = `${name}, ${cc}`) => ({ name, formatted_address: addr, country_code: cc, lat, lng, is_country: false });
const MIAMI_BEACH = { city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, airports: ["Miami International Airport (MIA)"] };
const BAQ_TRIP = {
  place: { name: "Barranquilla", formatted_address: "Barranquilla, Atlantico, Colombia", country_code: "CO", lat: 10.97, lng: -74.78 },
  start: "2026-12-28", end: "2026-12-31", destAirports: ["Ernesto Cortissoz Airport (BAQ)"], home: MIAMI_BEACH,
};
const roles = (s: LiveStop[]) => s.map((x) => `${x.role}:${x.city}:${(x.airports ?? []).map((a) => a.match(/\(([A-Z]{3})\)/)?.[1]).join("+")}:${x.start}`);

Deno.test("coverage, results page: departure airport, destination + airports, country, return airport", () => {
  setClock("2026-12-20T12:00:00Z");
  assertEquals(roles(buildTripStops(BAQ_TRIP)), [
    "destination:Barranquilla:BAQ:2026-12-28", "country:Colombia::2026-12-20", "departure:Miami Beach:MIA:2026-12-28", "home:Miami Beach:MIA:2026-12-31",
  ]);
  setClock(null);
});

Deno.test("coverage, trip under way: the evening of departure (UTC already tomorrow) and the days after", () => {
  // 7:30 pm in Miami on Dec 28.
  setClock("2026-12-29T00:30:00Z");
  assertEquals(roles(buildTripStops(BAQ_TRIP)).map((r) => r.split(":")[0]), ["destination", "country", "departure", "home"]);
  // Dec 30: the departure is past; everything else is still covered.
  setClock("2026-12-30T15:00:00Z");
  assertEquals(roles(buildTripStops(BAQ_TRIP)).map((r) => r.split(":")[0]), ["destination", "country", "home"]);
  setClock(null);
});

Deno.test("coverage: every place gets its news check (tripLive queries each one)", async () => {
  setClock("2026-12-29T00:30:00Z");
  const restore = offline();
  try {
    const db = new FakeDb();
    const stops = buildTripStops(BAQ_TRIP);
    const live = await tripLive(db, stops, 5_000);
    const keys = new Set(db.reads.filter((r) => r.table === "ground_live_checks" && r.eq.place_key).map((r) => r.eq.place_key));
    // Every stop's city and each of its airports (shared checks: departure and return read the same ones).
    const written = new Set(db.rows("ground_live_checks").map((r) => r.place_key));
    for (const s of stops) {
      for (const c of checksFor(s)) {
        assert(keys.has(placeKey(c)), `${s.role} ${s.city} (${placeKey(c)}) not checked: ${[...keys].join(" | ")}`);
        assert(written.has(placeKey(c)), `${s.role} ${s.city} (${placeKey(c)}): no check recorded`);
      }
    }
    assertEquals([...written].sort(), ["CO:__country__", "CO:barranquilla:atlantico", "US:miami beach:fl", "airport:BAQ", "airport:MIA"]);
    // Offline: every news check failed, and each is named (nothing silently dropped).
    assertEquals(live.complete, false);
    assertEquals(live.failed.length, stops.length);
  } finally {
    restore();
    setClock(null);
  }
});

// Watched trips: flights known. MIA → BOG (2 h connection) → BAQ, back BAQ → MIA.
const CO = place("Barranquilla", "CO", 10.97, -74.78, "Barranquilla, Atlantico, Colombia");
const leg = (n: string, dep: string, arr: string, depUtc: string, arrUtc: string, dp: unknown, ap: unknown, dc: string, ac: string) => ({
  flight_number: n, dep_date: depUtc.slice(0, 10), dep_iata: dep, arr_iata: arr, dep_city: null, arr_city: null, dep_country: dc, arr_country: ac,
  sched_dep_utc: depUtc, sched_arr_utc: arrUtc, sched_arr_local: arrUtc.slice(0, 16), arr_terminal: null, dep_place: dp, arr_place: ap,
});
const trip = { destination_name: "Barranquilla", formatted_address: "Barranquilla, Atlantico, Colombia", country_code: "CO", latitude: 10.97, longitude: -74.78, start_date: "2027-01-10", end_date: "2027-01-15" } as never;

Deno.test("coverage, watched trip: departure, every connection (short ones too), destination airports, return", () => {
  setClock("2027-01-01T12:00:00Z");
  // The connection city couldn't be looked up (null place): the airport's own location is used, not dropped.
  const legs = [
    leg("AV1", "MIA", "BOG", "2027-01-10T14:00:00Z", "2027-01-10T17:30:00Z", place("Miami", "US", 25.77, -80.19), null, "US", "CO"),
    leg("AV2", "BOG", "BAQ", "2027-01-10T19:30:00Z", "2027-01-10T21:00:00Z", null, CO, "CO", "CO"),
    leg("AV3", "BAQ", "MIA", "2027-01-15T15:00:00Z", "2027-01-15T18:00:00Z", CO, place("Miami", "US", 25.77, -80.19), "CO", "US"),
  ] as never[];
  const stops = stopsFor(trip, legs, null, "US");
  const codes = new Set(stops.flatMap((s) => (s.airports ?? []).map((a) => a.match(/\(([A-Z]{3})\)/)?.[1])));
  for (const c of ["MIA", "BOG", "BAQ"]) assert(codes.has(c), `${c} not covered: ${roles(stops).join(" | ")}`);
  assert(stops.some((s) => s.role === "connection" && s.airports?.[0].includes("(BOG)")), "BOG connection missing");
  assert(stops.some((s) => s.role === "port_of_entry" && s.airports?.[0].includes("(MIA)")), "return airport missing");
  // The airport checks see every airport of every flight, and both directions.
  const w = watchedAirports(trip, legs as never, null);
  assertEquals(w.trip.airports.map((a) => a.ref.iata).sort(), ["BAQ", "BOG", "MIA"]);
  assertEquals(w.trip.routes.map((r) => `${r.from.iata}-${r.to.iata}`), ["MIA-BOG", "BOG-BAQ", "BAQ-MIA"]);
  setClock(null);
});

Deno.test("coverage, watched trip without a known home country: the last flight's airport is the return airport", () => {
  setClock("2027-01-01T12:00:00Z");
  const legs = [
    leg("AA1", "ORD", "BAQ", "2027-01-10T14:00:00Z", "2027-01-10T21:00:00Z", place("Chicago", "US", 41.88, -87.63), CO, "US", "CO"),
    leg("AA2", "BAQ", "ORD", "2027-01-15T15:00:00Z", "2027-01-15T22:00:00Z", CO, place("Chicago", "US", 41.88, -87.63), "CO", "US"),
  ] as never[];
  const stops = stopsFor(trip, legs, null, null);
  assert(stops.some((s) => s.role === "departure" && s.airports?.[0].includes("(ORD)")), roles(stops).join(" | "));
  assert(stops.some((s) => s.role === "home" && s.airports?.[0].includes("(ORD)") && s.start === "2027-01-15"), roles(stops).join(" | "));
  setClock(null);
});
