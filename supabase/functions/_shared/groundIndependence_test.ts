// Independent signals: each source can put an item in Ground on its own, and
// one that fails doesn't block the others. Fault injection with the network
// off and a fake database.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { setClock } from "./clock.ts";
import { groundForStop } from "./comingHome.ts";
import { tripLive } from "./groundTrip.ts";
import type { LiveStop } from "./groundLive.ts";
import { FakeDb, offline } from "./testing/fakeDb.ts";

const EVENTS = JSON.parse(Deno.readTextFileSync(new URL("./testdata/faa/airport-events.json", import.meta.url)));
const AT = "2026-12-28T20:00:00Z";
const BAQ: LiveStop = { role: "destination", city: "Barranquilla", region: "Atlantico", country_code: "CO", lat: 10.97, lng: -74.78, start: "2026-12-28", end: "2026-12-31", airports: ["Ernesto Cortissoz Airport (BAQ)"] };
const MIA: LiveStop = { role: "departure", city: "Miami Beach", region: "FL", country_code: "US", lat: 25.79, lng: -80.13, start: "2026-12-28", end: "2026-12-28", airports: ["Miami International Airport (MIA)"] };
const sanitize = { sanitizeOps: false, sanitizeResources: false };

async function run<T>(f: () => Promise<T>): Promise<T> {
  setClock(AT);
  const restore = offline();
  try {
    return await f();
  } finally {
    restore();
    setClock(null);
  }
}

Deno.test({ name: "news search down: the FAA status still puts MIA in Ground", ...sanitize, fn: () => run(async () => {
  const db = new FakeDb({ aviation_feeds: [{ key: "faa:events", ok: true, data: EVENTS, fetched_at: AT }, { key: "faa:flow", ok: true, data: [], fetched_at: AT }] });
  const live = await tripLive(db, [BAQ, MIA], 5_000);
  assert(live.items.some((i) => /^FAA delays: departures delayed .* at MIA$/.test(i.headline)), live.items.map((i) => i.headline).join(" | "));
  assertEquals(live.complete, false);
  assertEquals(live.failed, ["Barranquilla", "Miami Beach"]);
  // The failure is on record for the canary.
  assertEquals(db.rows("source_health").find((r) => r.source === "news_search")?.ok, false);
}) });

Deno.test({ name: "FAA and flight data down: the news items still show", ...sanitize, fn: () => run(async () => {
  const items = [{ key: "closure|x|2026-12-28", category: "closure", event: "Vía 40 closed for works", effect: "Vía 40 closed between Calle 72 and the port", scope: "area", area: "Barranquilla", start_date: "2026-12-28", end_date: "2026-12-31", official: true, major: false, source_name: "Alcaldía de Barranquilla", sources: [{ url: "https://example.org/x", title: null }], line: "Vía 40 closed (Alcaldía)." }];
  // Shared checks: the city, and its airport (nothing found there).
  const db = new FakeDb({ ground_live_checks: [
    { place_key: "CO:barranquilla:atlantico", start_date: "2026-12-28", end_date: "2027-02-26", ok: true, items, checked_at: AT },
    { place_key: "airport:BAQ", start_date: "2026-12-28", end_date: "2027-02-26", ok: true, items: [], checked_at: AT },
  ] });
  const live = await tripLive(db, [BAQ], 5_000);
  assertEquals(live.items.map((i) => i.headline), ["Vía 40 closed for works in Barranquilla"]);
  assert(live.aviation_failed!.some((f) => f.startsWith("aerodatabox:BAQ")), live.aviation_failed!.join());
  assertEquals(live.complete, false);
}) });

Deno.test({ name: "news search down: the advisories still reach texts (groundForStop keeps them)", ...sanitize, fn: () => run(async () => {
  const db = new FakeDb({
    travel_advisories: [{ advisory_id: "COL", country_code: "CO", fips_code: "CO", area_name: "Colombia", level: 4, title: "Colombia - Level 4: Do Not Travel", reason: null, summary_html: "<p>Test.</p>", url: "https://travel.state.gov/x", published_at: "2026-10-01", source_updated_at: "2026-10-01", fetched_at: AT }],
  });
  const r = await groundForStop(db, BAQ);
  assertEquals(r.ok, false);
  assert(!r.ok && r.partial?.some((i) => /not to travel to Colombia/.test(i.event)), JSON.stringify(r).slice(0, 300));
}) });
