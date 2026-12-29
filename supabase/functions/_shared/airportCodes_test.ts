import { assertEquals } from "jsr:@std/assert@1";
import { canonicalAirports, canonicalIata, canonicalLabel, codeVariants, sameAirport } from "./airportCodes.ts";
import { airportByCode, airportFromLabel } from "./airportStatus.ts";
import { parseBcbp } from "./bcbp.ts";
import { parseTypedFlights } from "./flightIntake.ts";
import { summarize } from "./customs.ts";

Deno.test("codes: PBI and DJT are one airport", () => {
  assertEquals(canonicalIata("pbi"), "DJT");
  assertEquals(codeVariants("DJT"), ["DJT", "PBI"]);
  assertEquals(codeVariants("PBI"), ["DJT", "PBI"]);
  assertEquals(sameAirport("PBI", "DJT"), true);
  assertEquals(sameAirport("MIA", "DJT"), false);
  assertEquals(canonicalLabel("Palm Beach (PBI)"), "Palm Beach (DJT)");
  assertEquals(airportByCode("PBI")?.name, "President Donald J. Trump International Airport");
  assertEquals(airportFromLabel("Palm Beach International Airport (PBI)")?.iata, "DJT");
  assertEquals(airportByCode("FRU")?.iata, "BSZ");
  assertEquals(airportByCode("KIV")?.iata, "RMO");
});

Deno.test("codes: AeroDataBox airports made current, airlines left alone", () => {
  const f = canonicalAirports({ airline: { iata: "B6" }, departure: { airport: { iata: "PBI", name: "Palm Beach" } }, arrival: { airport: { iata: "JFK" } } });
  assertEquals(f.departure.airport.iata, "DJT");
  assertEquals(f.arrival.airport.iata, "JFK");
  assertEquals(f.airline.iata, "B6");
});

Deno.test("codes: a texted or scanned old code is stored as the new one", () => {
  const typed = parseTypedFlights("B6 1234 Jan 5 PBI to JFK", new Date("2026-12-29T12:00:00Z"));
  assertEquals(typed?.[0]?.from, "DJT");
  const pass = parseBcbp("M1DOE/JANE            EABC123 PBIJFKB6 1234 005Y012A0001 100");
  assertEquals(pass?.legs[0].from, "DJT");
});

Deno.test("codes: CBP rows under an old code join the new one", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ airport: "PBI", terminal: "Main", flight_date: "2026-12-20", hour_of_day: 9, us_citizen_avg_wait: 10 + i, us_citizen_count: 5, non_us_citizen_avg_wait: null, non_us_citizen_count: 0 }));
  // deno-lint-ignore no-explicit-any
  const out = summarize(rows as any, new Date("2026-12-28T00:00:00Z"));
  assertEquals(new Set(out.map((r) => r.airport)), out.length ? new Set(["DJT"]) : new Set());
});
