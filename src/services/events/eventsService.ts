import type { EventProvider, EventQuery, TravisEvent } from "./types";
import { nagerHolidaysProvider } from "./providers/nagerHolidays";
import { calendarificHolidaysProvider } from "./providers/calendarificHolidays";
import { predicthqProvider } from "./providers/predicthq";

// The provider-merge orchestrator.
//
// Registers providers, calls only the ones relevant to the destination,
// normalizes (each provider already returns TravisEvent), dedupes across
// sources, and ranks chronologically. Adding a source = append to this array.

// Product rule: events are ONLY sporting events and festivals (PredictHQ),
// plus public holidays (Nager.Date, Calendarific where Nager has no data).
// Ticketmaster (concerts, theatre, club nights) is intentionally not registered.
const PROVIDERS: EventProvider[] = [
  nagerHolidaysProvider,
  calendarificHolidaysProvider,
  predicthqProvider,
];

/**
 * Hard trip-window filter, applied uniformly to every provider's output.
 *
 * An event qualifies only if its LOCAL start date falls within
 * [checkin, checkout] inclusive. TravisEvent.startDate is already a local
 * YYYY-MM-DD (Nager's `date`, Ticketmaster's venue-local `start.localDate`),
 * so a lexicographic compare is timezone-free by construction — it kills the
 * UTC-boundary bleed (events dated the day before check-in) without any Date
 * parsing. Spanning / open-ended listings whose start precedes the window are
 * dropped even if their range overlaps it (e.g. flex-admission tickets): we
 * key strictly on start date, never on a range.
 */
function withinTripWindow(e: TravisEvent, query: EventQuery): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.startDate)) return false;
  // Multi-day festivals already running when the traveler arrives count
  // (e.g. Winter Wonderland, Nov–Jan). Only for PredictHQ, whose ranges are
  // real festival runs, not flex-admission tickets.
  if (e.source === "PredictHQ" && e.endDate && /^\d{4}-\d{2}-\d{2}$/.test(e.endDate)) {
    return e.startDate <= query.endDate && e.endDate >= query.startDate;
  }
  return e.startDate >= query.startDate && e.startDate <= query.endDate;
}

/** Final chronological list size. Survivors of the relevance filter, capped. */
const RESULT_CAP = 15;

const isHoliday = (e: TravisEvent): boolean => e.category === "holiday";

const titleKey = (e: TravisEvent): string => e.title.trim().toLowerCase();

/** Inclusive day count of the trip window (min 1). */
function windowDays(query: EventQuery): number {
  const start = Date.parse(`${query.startDate}T00:00:00Z`);
  const end = Date.parse(`${query.endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 1;
  return Math.round((end - start) / 86_400_000) + 1;
}

/**
 * Relevance filter — keep trip-relevant happenings, drop standing inventory.
 *
 * Travis should surface events worth planning around, not a city's
 * always-available catalogue. A non-holiday title that recurs on many distinct
 * dates across the window (daily Broadway runs, standing museum admission)
 * reads as "always available" and is excluded; titles on a small number of
 * discrete dates are real, time-bound happenings and kept.
 *
 * Holidays are NEVER filtered — they affect travel (closures, crowds) and are
 * few.
 *
 * The threshold scales with window length but is capped at 6 so a dense
 * multi-week city (where Ticketmaster's ~1000-row paging ceiling truncates the
 * tail of the window) still flags daily runs from the dates we did see:
 * standing if distinct in-window dates >= max(3, min(6, ceil(0.6 * days))).
 */
function dropStandingInventory(
  events: TravisEvent[],
  query: EventQuery,
): TravisEvent[] {
  const datesByTitle = new Map<string, Set<string>>();
  for (const e of events) {
    if (isHoliday(e)) continue;
    let set = datesByTitle.get(titleKey(e));
    if (!set) {
      set = new Set<string>();
      datesByTitle.set(titleKey(e), set);
    }
    set.add(e.startDate);
  }

  const threshold = Math.max(3, Math.min(6, Math.ceil(0.6 * windowDays(query))));

  return events.filter((e) => {
    if (isHoliday(e)) return true;
    const distinctDates = datesByTitle.get(titleKey(e))?.size ?? 1;
    return distinctDates < threshold;
  });
}

/** Dedupe key: same day + same title is the same event, regardless of source. */
const dedupeKey = (e: TravisEvent): string =>
  `${e.startDate}|${e.title.trim().toLowerCase()}`;

function dedupe(events: TravisEvent[]): TravisEvent[] {
  const byKey = new Map<string, TravisEvent>();
  for (const e of events) {
    const key = dedupeKey(e);
    const existing = byKey.get(key);
    // Prefer the more actionable record (one with a ticket/info URL) on collision.
    if (!existing || (!existing.url && e.url)) {
      byKey.set(key, e);
    }
  }
  return [...byKey.values()];
}

/** Chronological, with a stable title tiebreak for same-day events. */
function rank(events: TravisEvent[]): TravisEvent[] {
  return [...events].sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title),
  );
}

/**
 * Spread the cap across the trip window instead of taking the first N
 * chronologically, so a dense city doesn't fill the whole list from arrival
 * day. Round-robin by date: take the 1st event from each day (chronologically),
 * then the 2nd from each day, etc., until the budget is spent — coverage comes
 * from across the range before any single day gets seconds.
 *
 * Holidays are added first and ALWAYS kept (never subject to the budget). The
 * returned list is re-sorted chronologically. Input is expected pre-ranked, so
 * each day's events come out in stable title order.
 */
function distributeAcrossWindow(
  events: TravisEvent[],
  cap: number,
): TravisEvent[] {
  const holidays = events.filter(isHoliday);
  const others = events.filter((e) => !isHoliday(e));

  const byDate = new Map<string, TravisEvent[]>();
  for (const e of others) {
    const arr = byDate.get(e.startDate);
    if (arr) arr.push(e);
    else byDate.set(e.startDate, [e]);
  }
  const dates = [...byDate.keys()].sort();

  const budget = Math.max(0, cap - holidays.length);
  const picked: TravisEvent[] = [];
  for (let round = 0; picked.length < budget; round++) {
    let advanced = false;
    for (const d of dates) {
      if (picked.length >= budget) break;
      const arr = byDate.get(d)!;
      if (round < arr.length) {
        picked.push(arr[round]);
        advanced = true;
      }
    }
    if (!advanced) break; // every day exhausted
  }

  return rank([...holidays, ...picked]);
}

/**
 * Query all relevant providers and return a merged, deduped, ranked list.
 * Never throws: a provider that fails contributes [] (providers swallow their
 * own errors, and we guard again here). An all-empty result is a valid,
 * honest "no events" — callers render an empty state, never a fabrication.
 */
// The results page asks twice (icon badge + Events overlay); share one lookup.
const cache = new Map<string, { at: number; p: Promise<TravisEvent[]> }>();
const CACHE_MS = 10 * 60_000;

export function getEvents(query: EventQuery): Promise<TravisEvent[]> {
  const key = JSON.stringify([query.city, query.countryCode, query.latitude, query.longitude, query.startDate, query.endDate]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.p;
  const p = fetchEvents(query);
  cache.set(key, { at: Date.now(), p });
  p.catch(() => cache.delete(key));
  return p;
}

async function fetchEvents(query: EventQuery): Promise<TravisEvent[]> {
  const relevant = PROVIDERS.filter((p) => {
    try {
      return p.covers(query);
    } catch {
      return false;
    }
  });

  const settled = await Promise.all(
    relevant.map((p) => p.fetchEvents(query).catch(() => [] as TravisEvent[])),
  );

  // Merge-layer pipeline, applied uniformly to every source:
  //   window filter → relevance filter (drop standing inventory) → dedupe →
  //   rank → distribute the cap across the window (holidays always kept).
  const inWindow = settled.flat().filter((e) => withinTripWindow(e, query));
  const relevant2 = dropStandingInventory(inWindow, query);
  const ranked = rank(dedupe(relevant2));
  return distributeAcrossWindow(ranked, RESULT_CAP);
}
