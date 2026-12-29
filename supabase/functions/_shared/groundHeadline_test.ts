import { assert, assertEquals } from "jsr:@std/assert@1";
import { airportCounts, cleanWhat, composeHeadline, composeShort, countsPhrase, headlineProblems, joinCauses, safeFacts, shortPlace, statedCounts } from "./groundHeadline.ts";
import { liveFacts, withAirport } from "./groundTrip.ts";
import type { LiveItem, LiveStop } from "./groundLive.ts";

const MIA = [{ iata: "MIA", name: "Miami International Airport" }];
const out = { role: "departure", city: "Miami Beach", region: "FL", country_code: "US", start: "2026-12-28", end: "2026-12-28", airports: ["Miami International Airport (MIA)"] } as LiveStop;
const item = (x: Partial<LiveItem>): LiveItem => ({
  key: "k", category: "airport_disruption", event: "", effect: "", scope: "area", area: null, start_date: "2026-12-28", end_date: "2026-12-28",
  official: false, major: true, source_name: "Miami Herald", sources: [{ url: "https://www.miamiherald.com/x", title: null }], line: "", ...x,
});

Deno.test("headline: the user's example, from structured facts", () => {
  const f = { what: "US strikes on Cuba", effect: "Caribbean flights rerouted, delays", place: "MIA", when: "Dec 28", source: "Miami Herald" };
  assertEquals(composeShort(f), "US strikes on Cuba: Caribbean flights rerouted, delays at MIA (Dec 28, Miami Herald)");
  assertEquals(headlineProblems(composeShort(f), ["MIA", "Miami Beach"]), []);
});

Deno.test("headline: one short place, never an address, a list or a comment", () => {
  assertEquals(shortPlace("Miami International Airport (MIA), Runway 27", MIA), "MIA");
  assertEquals(shortPlace("SW 8th St (Calle Ocho), Little Havana, Miami", MIA), "Little Havana");
  assertEquals(shortPlace("301 Biscayne Blvd (Torch of Friendship), downtown Miami", MIA), "downtown Miami");
  assertEquals(shortPlace("Miami metro area / South Florida (broader context)", MIA), null);
  assertEquals(shortPlace("Miami metro area", MIA), "Miami");
});

Deno.test("headline: the event itself, without its place or a second clause", () => {
  assertEquals(cleanWhat("Anti-war demonstration, Torch of Friendship / Biscayne Blvd").what, "Anti-war demonstration");
  assertEquals(cleanWhat("FAA ground stop: security event, Runway 27 closed"), { what: "FAA ground stop", rest: "security event, Runway 27 closed" });
  assertEquals(cleanWhat("Presidential election: Jane Doe won", "election").what, "Presidential election: Jane Doe won");
  assertEquals(cleanWhat("MIA Temporary Flight Restrictions and road access im").what, "MIA Temporary Flight Restrictions and road access");
});

Deno.test("headline: Dec 28's raw news wording comes out in Travis's format", () => {
  const strikes = liveFacts(item({ category: "military", event: "U.S. military airstrikes on Cuba", where: "Miami metro area / South Florida (broader context)", effect: "Triggered FAA airspace closure; widespread Caribbean flight disruptions", source_name: "nbcmiami.com and abc7ny.com" }), out);
  assertEquals(composeShort(strikes), "U.S. military airstrikes on Cuba: triggered FAA airspace closure, widespread Caribbean flight disruptions (Dec 28, NBC Miami and ABC7 New York)");
  const stop = liveFacts(item({ category: "security_event", event: "FAA ground stop: security event, Runway 27 closed", where: "Miami International Airport (MIA), Runway 27", effect: "73-min ground stop for arrivals; avg 41-min delays; 2 taxiways closed" }), out);
  // "ground stop" twice is refused; the event's own detail is used instead.
  assertEquals(composeHeadline(stop), "FAA ground stop: security event, Runway 27 closed at MIA");
  const demo = liveFacts(item({ category: "protest", event: "Anti-war demonstration, Torch of Friendship / Biscayne Blvd", where: "301 Biscayne Blvd (Torch of Friendship), downtown Miami" }), out);
  assertEquals(composeHeadline(demo), "Anti-war demonstration in downtown Miami");
  // The model's new fields: an event elsewhere, the airport it affects.
  const cuba = liveFacts(item({ category: "military", event: "US strikes on Cuba", where: "", airport: "MIA", effect: "Caribbean flights rerouted; delays" }), out);
  assertEquals(composeHeadline(cuba), "US strikes on Cuba: Caribbean flights rerouted, delays at MIA");
});

Deno.test("headline: the checks", () => {
  assert(headlineProblems("Ban at MIA at Miami International Airport (MIA)", ["MIA"]).length > 0);
  assert(headlineProblems("Strikes in Miami metro area / South Florida (broader context)").length > 0);
  assert(headlineProblems("FAA ground stop: 73-min ground stop for arrivals").includes("event repeated in effect"));
  assertEquals(headlineProblems("FAA ground stop at MIA (Dec 28, FAA)", ["MIA"]), []);
  // On a problem, the effect goes first, then the place.
  assertEquals(composeHeadline(safeFacts({ what: "Taxi strike", effect: "taxis (all) off", place: "MIA", when: "Dec 28", source: "AP" }, ["MIA"])), "Taxi strike at MIA");
});

Deno.test("counts: stated in the wording, and the floor on the news when the flight data misses them", () => {
  assertEquals(statedCounts("150+ cancellations, 300+ delays; baggage delays"), { cancelled: 150, delayed: 300 });
  assertEquals(statedCounts("more than 1,200 flights cancelled"), { cancelled: 1200, delayed: null });
  assertEquals(statedCounts("long rebooking waits"), { cancelled: null, delayed: null });
  // MIA, Dec 28, 2026, by 7 pm: flight data 23 cancelled, the airport reported 150+.
  const x = airportCounts("MIA", { cancelled: 23, delayed: 512, flights: 1187 }, [{ cancelled: 150, delayed: 300, source: "Miami International Airport" }]);
  assertEquals(x.floor, "reported:cancelled_count");
  assertEquals(countsPhrase(x), "150+ cancellations and 510+ delays at MIA today");
  assertEquals(airportCounts("MIA", { cancelled: 45, delayed: 100, flights: 900 }, []).floor, "day:cancelled_count");
  assertEquals(airportCounts("MIA", { cancelled: 23, delayed: 512, flights: 1187 }, []).floor, null);
  // A cached item from before the fields: the airport and counts come from its wording.
  const old = withAirport(item({ event: "FAA Cuban airspace ban: mass cancellations & delays at MIA", where: "Miami International Airport (MIA)", effect: "150+ cancellations, 300+ delays" }), out);
  assertEquals([old.airport, old.cancelled, old.delayed], ["MIA", 150, 300]);
});

Deno.test("counts: causes joined without lowercasing a name", () => {
  assertEquals(joinCauses("FAA delays", "FAA Cuban airspace ban"), "FAA delays and Cuban airspace ban");
  assertEquals(joinCauses("FAA ground stop", "Airspace closure"), "FAA ground stop and airspace closure");
});
