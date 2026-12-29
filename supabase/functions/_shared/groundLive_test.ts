import { assert, assertEquals } from "jsr:@std/assert@1";
import { countryStop, forTrip, type LiveStop, validate } from "./groundLive.ts";
import { isDue } from "./liveBudget.ts";

const TODAY = "2027-01-05";
const stop = { role: "destination", city: "Miami", region: "FL", country_code: "US", lat: 0, lng: 0, start: "2027-01-27", end: "2027-01-30", airports: ["MIA airport"] } as LiveStop;
const urls = (...u: string[]) => new Map(u.map((x) => [x.replace(/^https:\/\/(www\.)?/, "").replace(/\/+$/, ""), null]));
const raw = (o: Record<string, unknown>) => ({
  category: "strike", event: "Airport workers' strike", where: "Miami International Airport", effect: "", scope: "airport",
  start_date: "2027-01-28", end_date: "2027-01-29", reported_date: "2027-01-04", source_urls: ["https://www.miamiherald.com/a"], ...o,
});
const run = (r: Record<string, unknown>, map = urls("https://www.miamiherald.com/a", "https://apnews.com/b", "https://www.miami-airport.com/c", "https://www.reddit.com/r/x")) =>
  validate([raw(r)], map, stop, TODAY);

Deno.test("line: what, where, when, source", () => {
  const r = run({ category: "enforcement", event: "ICE enforcement activity", where: "Miami International Airport, Terminal D", start_date: "2027-01-03", end_date: "2027-01-03", reported_date: "2027-01-03", source_urls: ["https://www.miamiherald.com/a", "https://apnews.com/b"] });
  assertEquals(r.items[0]?.line, "ICE enforcement activity reported at Miami International Airport, Terminal D, Jan 3 (Miami Herald and AP).");
});

Deno.test("scheduled in the trip dates: planned; one outlet is enough for a strike", () => {
  const r = run({});
  assertEquals(r.items[0]?.line, "Airport workers' strike planned at Miami International Airport, Jan 28–29 (Miami Herald).");
});

Deno.test("serious single-outlet reports need a second source or an official one", () => {
  assertEquals(run({ category: "crime", event: "Armed robbery near arrivals", start_date: "2027-01-04", end_date: "2027-01-04" }).rejected[0]?.why,
    "serious report needs an official source or two outlets");
  assertEquals(run({ category: "crime", event: "Armed robbery near arrivals", start_date: "2027-01-04", end_date: "2027-01-04", source_urls: ["https://www.miami-airport.com/c"] }).items.length, 1);
});

Deno.test("only allowed sites count: social media and unknown sites are rejected", () => {
  assertEquals(run({ source_urls: ["https://www.reddit.com/r/x"] }).rejected[0]?.why, "sources not in search results");
  assertEquals(run({ source_urls: ["https://someblog.example/p"] }, urls("https://someblog.example/p")).rejected[0]?.why, "no official source or established outlet");
});

Deno.test("recency: outside the trip and older than 7 days is dropped; election results keep 30 days", () => {
  assertEquals(run({ start_date: "2026-12-20", end_date: "2026-12-20", reported_date: "2026-12-20" }).rejected[0]?.why, "not in the trip dates or the recency window");
  const e = { category: "election", event: "Presidential election: Jane Doe won", where: "", start_date: "2026-12-14", end_date: "2026-12-14", reported_date: "2026-12-15", source_urls: ["https://apnews.com/b"] };
  assertEquals(run(e).items[0]?.line, "Presidential election: Jane Doe won, Dec 14 (AP).");
  assertEquals(run({ ...e, start_date: "2026-11-20", end_date: "2026-11-20", reported_date: "2026-11-21" }).items.length, 0);
});

Deno.test("wording: alarming, opinion and evasion advice are rejected", () => {
  assertEquals(run({ event: "Chaos at airport as workers strike" }).rejected[0]?.why, "alarming or political wording");
  assertEquals(run({ effect: "travelers should leave early" }).rejected[0]?.why, "opinion");
  assertEquals(run({ category: "enforcement", effect: "how to avoid checkpoints", source_urls: ["https://www.miami-airport.com/c"] }).rejected[0]?.why, "advice about avoiding authorities");
});

Deno.test("country check: shared window, each trip keeps its own dates or recent items", () => {
  const c = countryStop("JP", "Japan", "2027-01-27", "2027-01-30", TODAY);
  assertEquals([c.start, c.end], ["2027-01-05", "2027-04-05"]);
  const base = { key: "k", effect: "", scope: "national", area: null, official: false, major: true, source_name: "AP", sources: [], line: "" };
  const items = [
    { ...base, category: "strike" as const, event: "National rail strike", start_date: "2027-03-01", end_date: "2027-03-02", reported_date: "2027-01-02" },
    { ...base, category: "strike" as const, event: "Taxi strike", start_date: "2027-01-28", end_date: "2027-01-28", reported_date: "2026-12-01" },
  ];
  assertEquals(forTrip(items, "2027-01-27", "2027-01-30", TODAY).map((i) => i.event), ["National rail strike", "Taxi strike"]);
  assertEquals(forTrip(items, "2027-01-27", "2027-01-30", "2027-01-20").map((i) => i.event), ["Taxi strike"]);
});

Deno.test("timing: every place on the trip is due until its dates are past", () => {
  const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  assert(isDue({ role: "destination", start: d(40), end: d(44) }));
  assert(isDue({ role: "country", start: d(0), end: d(90) }));
  // Every place on the trip, airports included, until its dates are past.
  assert(isDue({ role: "departure", start: d(10), end: d(10) }));
  assert(isDue({ role: "departure", start: d(2), end: d(2) }));
  assert(!isDue({ role: "home", start: d(-2), end: d(-2) }));
  // A day's grace: local dates vs UTC today (7 pm in Miami is tomorrow in UTC).
  assert(isDue({ role: "departure", start: d(-1), end: d(-1) }));
});

Deno.test("recency: a future event outside the trip dates is not recent", () => {
  assertEquals(run({ start_date: "2027-03-01", end_date: "2027-03-02", reported_date: "2026-12-01" }).rejected[0]?.why, "not in the trip dates or the recency window");
});

Deno.test("rules in force: no length limit, open end allowed, official source required", () => {
  const rule = { category: "rule", event: "New customs declaration at the border", where: "Japan", scope: "national", start_date: "2026-10-01", end_date: "", reported_date: "2026-09-20", source_urls: ["https://www.customs.go.jp/a"] };
  const map = urls("https://www.customs.go.jp/a", "https://apnews.com/b");
  const r = run(rule, map);
  assertEquals(r.items[0]?.line, "New customs declaration at the border in Japan, in force from Oct 1 (customs.go.jp).");
  assertEquals(r.items[0]?.open_ended, true);
  assertEquals(run({ ...rule, end_date: "2027-12-31" }, map).items.length, 1);
  assertEquals(run({ ...rule, source_urls: ["https://apnews.com/b"] }, map).rejected[0]?.why, "a rule needs an official source");
  assertEquals(run({ ...rule, start_date: "2027-02-01" }, map).rejected[0]?.why, "not in force during the trip");
  assertEquals(run({ ...rule, start_date: "2026-01-01", end_date: "2026-06-30" }, map).rejected[0]?.why, "not in force during the trip");
});

import { parseItems } from "./groundLive.ts";
Deno.test("parseItems: JSON in prose or a fence; prose alone is not 'nothing found'", () => {
  assertEquals(parseItems('{"items": []}'), []);
  assertEquals(parseItems('Here is what I found:\n```json\n{"items":[{"category":"strike","event":"A {b}"}]}\n```\nDone {ok}.')?.length, 1);
  assertEquals(parseItems("I found nothing that qualifies."), null);
  assertEquals(parseItems('{"items":[{"category":"strike"'), null);
});
