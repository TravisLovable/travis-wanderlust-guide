import { assert, assertEquals } from "jsr:@std/assert@1";
import { buildBreaking, linked, sayable } from "./breaking.ts";
import { cleanEffect } from "./groundHeadline.ts";
import { type LiveItem, type LiveStop, validate } from "./groundLive.ts";
import { type Entry, mergeAirports } from "./groundTrip.ts";

const BAQ = { role: "destination", city: "Barranquilla", region: "Atlantico", country_code: "CO", lat: 10.97, lng: -74.78, start: "2026-12-28", end: "2026-12-31", airports: ["Ernesto Cortissoz Airport (BAQ)"] } as LiveStop;
const MIA = { role: "departure", city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, start: "2026-12-28", end: "2026-12-28", airports: ["Miami International Airport (MIA)"] } as LiveStop;
const item = (x: Partial<LiveItem>): LiveItem => ({
  key: `k-${x.event}`, category: "protest", event: "", effect: "", scope: "area", area: null, start_date: "2026-12-28", end_date: "2026-12-28",
  official: false, major: true, source_name: "Miami Herald", sources: [{ url: "https://www.miamiherald.com/x", title: null }], line: "", ...x,
});
const headlineOf = (e: Entry) => e.it.event;

Deno.test("Breaking: none on a quiet trip (no airport floor, no FAA stop, no state action at the destination)", () => {
  const entries: Entry[] = [{ it: item({ event: "Taxi strike", category: "strike" }), stop: BAQ }];
  assertEquals(buildBreaking({ entries, merged: [], stops: [BAQ, MIA], today: "2026-12-28", advisory: null, headlineOf }), null);
});

Deno.test("Breaking: a state action at the destination; 'no changes so far' is a line; the brief is at most three sentences", () => {
  const curfew = item({ event: "Curfew in Barranquilla", category: "state_action", official: true, source_name: "Alcaldía de Barranquilla", sources: [{ url: "https://www.barranquilla.gov.co/curfew", title: null }] });
  const protest = item({ event: "Protest in El Prado", category: "protest" });
  const b = buildBreaking({
    entries: [{ it: curfew, stop: BAQ }, { it: protest, stop: BAQ }], merged: [], stops: [BAQ], today: "2026-12-28", headlineOf,
    advisory: { country: "Colombia", checked: ["US advisory", "embassy alert"], changes: [], sources: [{ name: "US State Dept", url: "https://travel.state.gov/x" }] },
  })!;
  assertEquals(b.story.text, "Curfew in Barranquilla on Dec 28");
  assertEquals(b.places[0].text, "No US advisory or embassy alert changes for Colombia so far");
  assertEquals(b.outlook, []); // nothing official said when it ends: left out, not guessed
  assert(b.brief.split(/\.\s+(?=[A-Z])/).length <= 3, b.brief);
  assert(b.folded.includes("Curfew in Barranquilla") && b.folded.includes("Protest in El Prado"));
  // Advisories not checked: nothing said about them.
  const n = buildBreaking({ entries: [{ it: curfew, stop: BAQ }], merged: [], stops: [BAQ], today: "2026-12-28", headlineOf, advisory: null })!;
  assert(!n.places.some((p) => /advisory/.test(p.text)));
});

Deno.test("Breaking: an official outlook is told, a guess never", () => {
  const curfew = item({ event: "Curfew in Barranquilla", category: "state_action", outlook: { text: "curfew lifted at 6 AM Dec 29", source_name: "Alcaldía de Barranquilla", url: "https://www.barranquilla.gov.co/x" } });
  const b = buildBreaking({ entries: [{ it: curfew, stop: BAQ }], merged: [], stops: [BAQ], today: "2026-12-28", headlineOf, advisory: null })!;
  assertEquals(b.outlook.map((o) => o.text), ["Curfew lifted at 6 AM Dec 29"]);
  assertEquals(b.brief, "Curfew in Barranquilla was reported on Dec 28. Alcaldía de Barranquilla says the curfew lifted at 6 AM Dec 29.");
  assert(!sayable("airspace expected to reopen tonight"));
  assert(!sayable("rebooking waits at the counters"));
});

Deno.test("news check: the outlook needs an official page from the search and no guessing", () => {
  const urls = new Map<string, string | null>([["faa.gov/news", null], ["miamiherald.com/x", null], ["nbcmiami.com/y", null]]);
  const raw = (outlook: string, url: string) => ({
    category: "airport_disruption", event: "Cuban airspace closure", effect: "flights to Cuba cancelled", scope: "airport", where: "Miami International Airport",
    airport: "MIA", start_date: "2026-12-28", end_date: "2026-12-28", reported_date: "2026-12-28", source_urls: ["https://www.faa.gov/news"],
    outlook, outlook_source_url: url,
  });
  const at = (o: string, u: string) => validate([raw(o, u)], urls, MIA, "2026-12-28").items[0]?.outlook ?? null;
  assertEquals(at("Cuban airspace closed until 9 PM ET Dec 28", "https://www.faa.gov/news")?.text, "Cuban airspace closed until 9 PM ET Dec 28");
  assertEquals(at("Cuban airspace closed until 9 PM ET Dec 28", "https://www.miamiherald.com/x"), null); // a news outlet isn't an official statement
  assertEquals(at("airspace expected to reopen tonight", "https://www.faa.gov/news"), null); // a guess
  assertEquals(at("closed until 9 PM", "https://www.faa.gov/elsewhere"), null); // not a page the search returned
});

Deno.test("airline content is never a line: rebooking, waivers, baggage", () => {
  assertEquals(cleanEffect("150+ cancellations, 300+ delays; baggage delays; long rebooking waits"), "150+ cancellations, 300+ delays");
  assertEquals(cleanEffect("Airlines issued travel waivers; Caribbean flights rerouted"), "Caribbean flights rerouted");
});

Deno.test("Breaking: the story is tied to the disruption by what it's about, not by shared airport words", () => {
  assert(linked("U.S. military airstrikes on Cuba", "FAA Cuban airspace ban: mass cancellations at MIA"));
  assert(!linked("Taxi strike: flights delayed at airport", "FAA Cuban airspace ban: flights delayed at airport"));
});

Deno.test("merge: the airport's local date, not UTC (10 pm in Miami is tomorrow in UTC)", () => {
  const ban = item({ category: "airport_disruption", event: "FAA Cuba airspace closure", effect: "150+ cancellations", airport: "MIA", cancelled: 150, delayed: null, end_date: "2026-12-28" });
  const traffic = { MIA: { date: "2026-12-28", day: { cancelled: 23, delayed: 500, flights: 1200 } } } as never;
  const m = mergeAirports([{ it: ban, stop: MIA }], traffic, "2026-12-29");
  assertEquals(m.counts.MIA.floor, "reported:cancelled_count");
  assertEquals(m.merged.map((x) => x.card.headline), ["FAA Cuba airspace closure: 150+ cancellations and 500+ delays at MIA today"]);
});

Deno.test("merge: a count reported yesterday isn't today's, though the cause still runs", () => {
  const ban = item({ category: "airport_disruption", event: "FAA Cuba airspace closure", effect: "150+ cancellations", airport: "MIA", cancelled: 150, delayed: null, start_date: "2026-12-28", end_date: "2026-12-30", reported_date: "2026-12-28" });
  const traffic = { MIA: { date: "2026-12-29", day: { cancelled: 4, delayed: 30, flights: 900 } } } as never;
  const m = mergeAirports([{ it: ban, stop: MIA }], traffic, "2026-12-29");
  assertEquals(m.merged, [], "no floor from yesterday's report");
  // Reported today: it counts.
  const again = mergeAirports([{ it: { ...ban, reported_date: "2026-12-29" }, stop: MIA }], traffic, "2026-12-29");
  assertEquals(again.counts.MIA.floor, "reported:cancelled_count");
});
