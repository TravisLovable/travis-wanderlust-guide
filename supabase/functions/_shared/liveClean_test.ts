import { assertEquals } from "jsr:@std/assert@1";
import { clean } from "./groundLive.ts";

Deno.test("clean cuts at a word boundary, never mid-word", () => {
  assertEquals(clean("G20 Leaders' Summit – National Special Security Event", 50), "G20 Leaders' Summit – National Special Security");
  assertEquals(clean("motorcade-driven road closures, checkpoints, security perimeters across Miami-Dade County", 80),
    "motorcade-driven road closures, checkpoints, security perimeters");
  assertEquals(clean("G20 summit in Doral", 40), "G20 summit in Doral");
});

import { validate } from "./groundLive.ts";
Deno.test("weather: watches and advisories are not warnings", () => {
  const stop = { role: "home", city: "Tampa", region: "FL", country_code: "US", lat: 0, lng: 0, start: "2026-12-14", end: "2026-12-16" } as never;
  const raw = (event: string) => ({ category: "weather_warning", event, effect: "flooding", scope: "regional", start_date: "2026-12-14", end_date: "2026-12-15", source_urls: ["https://www.weather.gov/tbw/"] });
  const r = validate([raw("NWS Flood Watch & Coastal Flood Advisory"), raw("Flash Flood Warning")], new Map([["weather.gov/tbw", null]]), stop);
  assertEquals(r.rejected.map((x) => x.why), ["not a warning"]);
});
