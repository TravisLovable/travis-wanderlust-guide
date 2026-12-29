// Golden events: real disruptions replayed through Ground's pipeline
// (places → airport checks → news → Ground items), with every source as it
// was recorded at the time and the network off. golden_test.ts runs each
// events/*.json; scripts/deploy-ground.sh refuses to deploy if one fails.
//
// Adding a miss: record what each source returned (aviation_feeds rows,
// ground_live_checks items), the trip, the time, and what Ground should have
// shown (regexes on the item headlines), as events/<what>-<date>.json.

import { setClock } from "../clock.ts";
import { buildTripStops, type HomeInfo, tripLive, type TripLive } from "../groundTrip.ts";
import type { LiveStop } from "../groundLive.ts";
import { FakeDb, offline } from "../testing/fakeDb.ts";

export type GoldenEvent = {
  name: string;
  reported: string;
  at: string;
  note?: string;
  /** A results-page trip (its places come from buildTripStops), or the stops as recorded. */
  trip?: { place: { name: string; formatted_address: string; country_code: string; lat: number; lng: number }; start: string; end: string; destAirports: string[]; home: HomeInfo | null };
  stops?: LiveStop[];
  /** aviation_feeds rows by key. */
  feeds: Record<string, unknown>;
  /** ground_live_checks rows (ok) as recorded. */
  live_checks: { place_key: string; start_date: string; end_date: string; checked_at?: string; items: unknown[] }[];
  expect: {
    ground: { match: string; why: string }[];
    not?: string[];
    /** Card date-line notes that mustn't carry a match, e.g. { when: "back home", match: "protest" }. */
    not_on?: { when: string; match: string }[];
    /** What the cancellation floor must see per airport, e.g. { MIA: "reported:cancelled_count" }. */
    floors?: Record<string, string>;
  };
};

export async function replay(ev: GoldenEvent): Promise<{ live: TripLive; headlines: string[]; stops: LiveStop[]; db: FakeDb }> {
  setClock(ev.at);
  const restore = offline();
  try {
    const db = new FakeDb({
      aviation_feeds: Object.entries(ev.feeds).map(([key, data]) => ({ key, ok: true, data, fetched_at: ev.at })),
      ground_live_checks: ev.live_checks.map((c) => ({ ...c, ok: true, checked_at: c.checked_at ?? ev.at })),
    });
    const stops = ev.stops ?? buildTripStops(ev.trip!);
    const live = await tripLive(db, stops, 10_000);
    return { live, headlines: live.items.map((i) => i.headline), stops, db };
  } finally {
    restore();
    setClock(null);
  }
}
