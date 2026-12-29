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
  /** Other tables as recorded (travel_advisories, travel_advisory_history, embassy_alerts). */
  tables?: Record<string, Record<string, unknown>[]>;
  /** ground_live_checks rows (ok) as recorded. */
  live_checks: { place_key: string; start_date: string; end_date: string; checked_at?: string; items: unknown[] }[];
  expect: {
    ground: { match: string; why: string }[];
    not?: string[];
    /** Card date-line notes that mustn't carry a match, e.g. { when: "back home", match: "protest" }. */
    not_on?: { when: string; match: string }[];
    /** The Breaking story: lines its brief must have and mustn't, per part. */
    breaking?: { brief: string[]; brief_not?: string[]; story?: string; places?: string[]; flights?: string[]; outlook?: string[] } | null;
    /** What the cancellation floor must see per airport, e.g. { MIA: "reported:cancelled_count" }. */
    floors?: Record<string, string>;
  };
};

/**
 * Recorded checks used the old keys (a city with its airports, one row per
 * trip window). Now checks are shared, one per city and one per airport:
 * each recorded row's items go to its city and to each of its airports, and
 * rows landing on the same key are merged into one shared check (everything
 * the recorded searches found).
 */
export function sharedChecks(rows: GoldenEvent["live_checks"], at: string) {
  const day = at.slice(0, 10);
  const out = new Map<string, { place_key: string; start_date: string; end_date: string; checked_at: string; items: { key?: string }[] }>();
  for (const r of rows) {
    const parts = r.place_key.split(":");
    const keys = parts[1] === "__country__" || r.place_key.startsWith("airport:") || r.place_key.endsWith(":with-airports")
      ? [r.place_key]
      : parts.length <= 3
      ? [`${r.place_key}:with-airports`]
      : [parts.slice(0, 3).join(":"), ...[...parts.slice(3).join(":").matchAll(/\(([a-z]{3})\)/g)].map((m) => `airport:${m[1].toUpperCase()}`)];
    for (const k of keys) {
      const prev = out.get(k);
      const items = [...(prev?.items ?? []), ...(r.items as { key?: string }[]).filter((i) => !prev?.items.some((p) => p.key === i.key))];
      const checked = [prev?.checked_at, r.checked_at ?? at].filter((x): x is string => !!x).sort().pop()!;
      out.set(k, { place_key: k, start_date: day, end_date: day, checked_at: checked, items });
    }
  }
  return [...out.values()];
}

/** opts.today: the traveler's own date (the app sends it); the trip's stage follows from it. */
export async function replay(ev: GoldenEvent, opts: { today?: string } = {}): Promise<{ live: TripLive; headlines: string[]; stops: LiveStop[]; db: FakeDb }> {
  setClock(ev.at);
  const restore = offline();
  try {
    const db = new FakeDb({
      ...(ev.tables ?? {}),
      aviation_feeds: Object.entries(ev.feeds).map(([key, data]) => ({ key, ok: true, data, fetched_at: ev.at })),
      ground_live_checks: sharedChecks(ev.live_checks, ev.at).map((c) => ({ ...c, ok: true })),
    });
    const stops = ev.stops ?? buildTripStops({ ...ev.trip!, today: opts.today });
    const live = await tripLive(db, stops, 10_000, { today: opts.today });
    // What Ground shows: the items, and the Breaking story's lines.
    const b = live.breaking;
    const told = b ? [b.headline, ...[b.story, ...b.flights, ...b.places, ...b.outlook].map((p) => p.text)] : [];
    return { live, headlines: [...live.items.map((i) => i.headline), ...told], stops, db };
  } finally {
    restore();
    setClock(null);
  }
}
