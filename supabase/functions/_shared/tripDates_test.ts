import { assertEquals } from "jsr:@std/assert@1";
import { datesFromFlights, type VerifiedLeg } from "./flightIntake.ts";

const leg = (o: Partial<VerifiedLeg>): VerifiedLeg => ({
  flight_number: "AA1", dep_date: "2026-12-14", airline_iata: "AA", airline_name: null, dep_iata: "BAQ", arr_iata: "MIA",
  dep_city: null, arr_city: null, dep_country: "CO", arr_country: "US", sched_dep_utc: null, sched_dep_local: null,
  sched_arr_utc: null, sched_arr_local: null, dep_terminal: null, arr_terminal: null, booking_group: null, ...o,
});

Deno.test("return-only trip moves to the flight home's date", () => {
  const t = datesFromFlights({ start_date: "2026-12-13", end_date: "2026-12-13", open_start: true, country_code: "CO" }, [leg({})], "US");
  assertEquals([t.start_date, t.end_date, t.open_start], ["2026-12-14", "2026-12-14", true]);
});

Deno.test("fixed trip: end moves to a flight out 1 day later, start to an arrival 1 day earlier", () => {
  const t = datesFromFlights({ start_date: "2026-12-08", end_date: "2026-12-13", country_code: "CO" }, [
    leg({ dep_iata: "MIA", arr_iata: "BAQ", dep_country: "US", arr_country: "CO", dep_date: "2026-12-07", sched_arr_local: "2026-12-07 21:00-05:00" }),
    leg({ dep_country: "CO", arr_country: "PA", dep_date: "2026-12-14" }),
  ], "US");
  assertEquals([t.start_date, t.end_date], ["2026-12-07", "2026-12-14"]);
});

Deno.test("flights far outside the trip don't stretch it", () => {
  const t = datesFromFlights({ start_date: "2026-12-08", end_date: "2026-12-13", country_code: "CO" }, [
    leg({ dep_country: "CO", arr_country: "PA", dep_date: "2026-12-20" }),
  ], null);
  assertEquals([t.start_date, t.end_date], ["2026-12-08", "2026-12-13"]);
});
