import { assert, assertEquals } from "jsr:@std/assert@1";
import { airportRelevant } from "./breaking.ts";
import { briefGround, buildTripStops } from "./groundTrip.ts";
import type { LiveStop } from "./groundLive.ts";
import { replay } from "./golden/replay.ts";
import { setClock } from "./clock.ts";
import type { GoldenEvent } from "./golden/replay.ts";

const MIA = "Miami International Airport (MIA)";
const stops = [
  { role: "destination", city: "Tokyo", airports: ["Haneda Airport (HND)"], start: "2026-12-28", end: "2026-12-31" },
  { role: "departure", city: "Miami Beach", airports: [MIA], start: "2026-12-28", end: "2026-12-28" },
  { role: "home", city: "Miami Beach", airports: [MIA], start: "2026-12-31", end: "2026-12-31" },
] as LiveStop[];
const at = (today: string, start = "2026-12-28", end = "2026-12-31") => airportRelevant("MIA", stops, { today, start, end });

Deno.test("stage: the departure airport matters within 3 days of leaving, the departure day included", () => {
  assert(at("2026-12-28"), "departure day");
  assert(at("2026-12-26"), "2 days before");
  assert(!at("2026-12-20"), "8 days before");
});

Deno.test("stage: under way, the departure airport no longer matters; the return airport does on the return day", () => {
  assert(!at("2026-12-29"), "in Tokyo, returning Dec 31");
  assert(at("2026-12-31"), "return day");
  assert(airportRelevant("HND", stops, { today: "2026-12-29", start: "2026-12-28", end: "2026-12-31" }), "destination airport");
});

Deno.test("stage: past the first day there is no departure stop", () => {
  const trip = {
    place: { name: "Tokyo", formatted_address: "Tokyo, Japan", country_code: "JP", lat: 35.68, lng: 139.69 },
    start: "2026-12-28", end: "2026-12-31", destAirports: ["Haneda Airport (HND)"],
    home: { city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, airports: [MIA] },
  };
  // Stops past their dates drop out by the real clock: pin it to the trip.
  setClock("2026-12-28T15:00:00Z");
  const roles = (today?: string) => buildTripStops({ ...trip, today }).map((s) => s.role);
  assert(roles("2026-12-28").includes("departure"));
  assert(!roles("2026-12-29").includes("departure"));
  assert(roles("2026-12-29").includes("home"));
  // The first day with the phone already in Tokyo: left.
  assert(!buildTripStops({ ...trip, today: "2026-12-28", departed: true }).some((s) => s.role === "departure"));
  assert(!airportRelevant("MIA", stops, { today: "2026-12-28", start: "2026-12-28", end: "2026-12-31", departed: true }));
  setClock(null);
});

const ev = JSON.parse(await Deno.readTextFile(new URL("./golden/events/mia-2026-12-28.json", import.meta.url))) as GoldenEvent;

Deno.test("golden MIA, departing today: the brief leads with the impact at MIA, the cause after it", async () => {
  const { live } = await replay(ev, { today: "2026-12-28" });
  const b = live.breaking!;
  assert(b, "Breaking");
  assertEquals(b.brief_parts[0].kind, "scale");
  assert(/^MIA has 150\+ cancellations and \d+\+ delays today after U\.S\. military airstrikes on Cuba\./.test(b.brief), b.brief);
});

Deno.test("golden MIA, the same disruption once the traveler has left (back Dec 31): not in the brief", async () => {
  const { live, stops } = await replay(ev, { today: "2026-12-29" });
  assert(!stops.some((s) => s.role === "departure"), "no departure stop");
  assertEquals(live.breaking, null);
});

Deno.test("stage: home-city items stay out of the brief until the return day", () => {
  const items = [{ role: "destination", h: "Tokyo" }, { role: "home", h: "Ocean Drive road closures Dec 31" }];
  assertEquals(briefGround(items, "2026-12-29", "2026-12-31").map((i) => i.h), ["Tokyo"]);
  assertEquals(briefGround(items, "2026-12-31", "2026-12-31").length, 2);
});
