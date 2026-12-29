import { assert, assertEquals } from "jsr:@std/assert@1";
import { setClock } from "./clock.ts";
import { checksFor, type LiveStop, passesValidator, placeKey } from "./groundLive.ts";
import { airportRefreshHours, refreshHours, Spend } from "./liveBudget.ts";

const MIAMI_BEACH: LiveStop = {
  role: "home", city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, start: "2027-01-10", end: "2027-01-10",
  airports: ["Miami International Airport (MIA)", "Fort Lauderdale-Hollywood International Airport (FLL)"], leads: ["MIA: 80+ cancellations so far today"],
};

Deno.test("shared checks: one per city and one per airport, the same for every trip", () => {
  setClock("2026-12-29T12:00:00Z");
  const a = checksFor(MIAMI_BEACH), b = checksFor({ ...MIAMI_BEACH, role: "departure", start: "2027-02-01", end: "2027-02-01", leads: undefined });
  assertEquals(a.map(placeKey), ["US:miami beach:fl", "airport:MIA", "airport:FLL"]);
  assertEquals(b.map(placeKey), a.map(placeKey));
  // Window: today + 60 days, whatever the trip; the trip's dates ride along for freshness.
  assertEquals([a[0].start, a[0].end], ["2026-12-29", "2027-02-27"]);
  assertEquals(a[0].trip, { start: "2027-01-10", end: "2027-01-10" });
  // The flight-data lead goes to the airport it's about, not the city.
  assertEquals([a[0].leads, a[1].leads, a[2].leads], [undefined, ["MIA: 80+ cancellations so far today"], undefined]);
  // A trip starting past the window: its own dates.
  const far = checksFor({ ...MIAMI_BEACH, start: "2027-04-01", end: "2027-04-05" });
  assertEquals([far[0].start, far[0].end], ["2027-04-01", "2027-04-05"]);
  // No known airports: the city is checked with its airports.
  assertEquals(checksFor({ ...MIAMI_BEACH, airports: [] }).map(placeKey), ["US:miami beach:fl:with-airports"]);
  setClock(null);
});

Deno.test("refresh: daily >7 days out, every 6 h within 7 days, every 3 h within 2 days; airports only near a flight", () => {
  setClock("2026-12-29T12:00:00Z");
  assertEquals(["2027-01-20", "2027-01-05", "2027-01-01", "2026-12-30", "2026-12-27"].map((d) => refreshHours({ start: d })), [24, 6, 6, 3, 3]);
  // Airports: every 6 h within 2 days of the stop's first or last day; otherwise no search (null).
  assertEquals(airportRefreshHours({ start: "2027-01-20", end: "2027-01-20" }), null);
  assertEquals(airportRefreshHours({ start: "2026-12-31", end: "2026-12-31" }), 6);
  // Under way at the destination: the flight home in 5 days, then in 1.
  assertEquals(airportRefreshHours({ start: "2026-12-27", end: "2027-01-03" }), null);
  assertEquals(airportRefreshHours({ start: "2026-12-27", end: "2026-12-30" }), 6);
  setClock(null);
});

Deno.test("model ladder: escalate only when the answer is mostly poor", () => {
  const raws = [{}, {}, {}, {}] as never[];
  assert(passesValidator(raws, []));
  assert(passesValidator(raws, [{ why: "not in the trip dates or the recency window" }, { why: "not in the trip dates or the recency window" }, { why: "not in the trip dates or the recency window" }]));
  assert(passesValidator(raws, [{ why: "sources not in search results" }]));
  assert(!passesValidator(raws, [{ why: "sources not in search results" }, { why: "opinion" }]));
  assert(!passesValidator([{}] as never[], [{ why: "category" }]));
});

Deno.test("spend: priced per model (Haiku 5.5 tiers at 100K prompt tokens)", () => {
  const s = new Spend();
  s.add({ input_tokens: 60_000, output_tokens: 2_000, server_tool_use: { web_search_requests: 4 } }, "claude-haiku-5-5");
  assertEquals(s.usd.toFixed(4), (60_000 * 0.1e-6 + 2_000 * 0.5e-6 + 0.04).toFixed(4));
  const big = new Spend();
  big.add({ input_tokens: 120_000, output_tokens: 0 }, "claude-haiku-5-5");
  assertEquals(big.usd.toFixed(4), (120_000 * 0.5e-6).toFixed(4));
  const son = new Spend();
  son.add({ input_tokens: 48_000, output_tokens: 1_400, server_tool_use: { web_search_requests: 4 } }, "claude-sonnet-5-5");
  assertEquals(son.usd.toFixed(4), (48_000 * 2e-6 + 1_400 * 10e-6 + 0.04).toFixed(4));
});
