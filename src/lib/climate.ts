import * as React from "react";

/**
 * Weather rule shared by the results tile and the Weather overlay: trips
 * starting within FORECAST_HORIZON_DAYS get the live forecast (WeatherAPI);
 * later ones get per-date averages over the last 10 complete years
 * (Open-Meteo historical archive). Never a guess.
 */
/**
 * Trips starting within this many days get the daily forecast. WeatherAPI's
 * forecast is 14 days counting today, so day 13 is the last whole first day.
 */
export const FORECAST_HORIZON_DAYS = 13;
/** Years of history per date: 10, so a rain chance like "20%" means 2 of 10 years. */
const YEARS = 10;

export type TypicalDay = {
  date: string;
  high: number;
  low: number;
  wetYears: number;
  years: number;
  /** Each past year's high, low (°C) and rain (mm) on this date. */
  byYear?: { y: number; hi: number; lo: number; p: number }[];
};

export const utc = (d: string) => new Date(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => {
  const x = utc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
export const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
export const todayLocal = () => new Date().toLocaleDateString("en-CA");

/** True when the trip starts beyond the live forecast: show past-year averages instead. */
export const startsBeyondForecast = (checkin: string) => daysBetween(todayLocal(), checkin) > FORECAST_HORIZON_DAYS;

export function tripDates(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 60; d = addDays(d, 1)) out.push(d);
  return out;
}

const cache = new Map<string, Promise<TypicalDay[] | null>>();

const keyFor = (lat: number, lng: number, dates: string[]) =>
  `${lat.toFixed(3)},${lng.toFixed(3)}:${dates[0]}:${dates[dates.length - 1]}`;

/** Seed the cache with averages the server already fetched (trip-facts). */
const primed = new Map<string, TypicalDay[]>();
export function primeTypical(lat: number, lng: number, dates: string[], days: TypicalDay[] | null) {
  if (!days?.length || !dates.length) return;
  const k = keyFor(lat, lng, dates);
  primed.set(k, days);
  cache.set(k, Promise.resolve(days));
}

/** Averages already in hand (primed), so the first render needs no placeholder. */
function primedFor(lat: number | undefined, lng: number | undefined, checkin: string, checkout: string): TypicalDay[] | null {
  if (lat == null || lng == null || !checkin) return null;
  const d = primed.get(keyFor(lat, lng, tripDates(checkin, checkout || checkin)));
  return d && d.some((x) => x.years > 0) ? d : null;
}

/** Per-date averages for the given dates over the last few complete years. Cached per place + dates. */
export function pastYears(lat: number, lng: number, dates: string[]): Promise<TypicalDay[] | null> {
  if (!dates.length) return Promise.resolve([]);
  const key = keyFor(lat, lng, dates);
  let p = cache.get(key);
  if (!p) {
    p = fetchPastYears(lat, lng, dates).then((r) => {
      if (!r) cache.delete(key); // retry next time
      return r;
    });
    cache.set(key, p);
  }
  return p;
}

async function fetchPastYears(lat: number, lng: number, dates: string[]): Promise<TypicalDay[] | null> {
  const start = dates[0];
  const end = dates[dates.length - 1];
  const span = Number(end.slice(0, 4)) - Number(start.slice(0, 4));
  const cutoff = addDays(todayLocal(), -6); // the archive lags ~5 days
  // The last YEARS complete years for these dates, fetched as one range.
  const years: number[] = [];
  for (let y = Number(start.slice(0, 4)) - 1; years.length < YEARS && y > Number(start.slice(0, 4)) - YEARS - 5; y--) {
    if (`${y + span}${end.slice(4)}` <= cutoff) years.push(y);
  }
  if (!years.length) return null;
  const from = `${years[years.length - 1]}${start.slice(4)}`;
  const to = `${years[0] + span}${end.slice(4)}`;
  type Daily = { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[] };
  let d: Daily | null = null;
  try {
    const r = await fetch(
      `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&start_date=${from}&end_date=${to}`,
      { signal: AbortSignal.timeout(12000) },
    );
    d = (await r.json())?.daily ?? null;
  } catch {
    return null;
  }
  if (!d?.time?.length) return null;
  const at = new Map<string, number>(d.time.map((t: string, i: number) => [t, i]));
  return dates.map((date) => {
    const off = Number(date.slice(0, 4)) - Number(start.slice(0, 4));
    const rows = years
      .map((y) => ({ y, i: at.get(`${y + off}${date.slice(4)}`) }))
      .map(({ y, i }) => (i == null ? null : { y, hi: d.temperature_2m_max[i], lo: d.temperature_2m_min[i], p: d.precipitation_sum[i] }))
      .filter((x): x is { y: number; hi: number; lo: number; p: number } => !!x && x.hi != null && x.lo != null);
    const avg = (xs: number[]) => xs.reduce((a, c) => a + c, 0) / (xs.length || 1);
    return {
      date,
      high: avg(rows.map((r) => r.hi)),
      low: avg(rows.map((r) => r.lo)),
      wetYears: rows.filter((r) => (r.p ?? 0) >= 1).length,
      years: rows.length,
      // Each year's values for this date, for season patterns (rainy most days, extreme heat).
      byYear: rows.map((r) => ({ y: r.y, hi: r.hi, lo: r.lo, p: r.p ?? 0 })),
    };
  });
}

/**
 * Past-year averages for a trip that starts beyond the forecast; null while
 * loading or not needed, "none" if the archive has nothing.
 */
export function useTypicalWeather(lat: number | undefined, lng: number | undefined, checkin: string, checkout: string) {
  const [typical, setTypical] = React.useState<TypicalDay[] | "none" | null>(() => primedFor(lat, lng, checkin, checkout));
  const needed = !!checkin && startsBeyondForecast(checkin) && lat != null && lng != null;
  React.useEffect(() => {
    setTypical(primedFor(lat, lng, checkin, checkout));
    if (!needed) return;
    let cancelled = false;
    pastYears(lat!, lng!, tripDates(checkin, checkout || checkin)).then((r) => {
      if (!cancelled) setTypical(r && r.length && r.some((d) => d.years > 0) ? r : "none");
    });
    return () => {
      cancelled = true;
    };
  }, [needed, lat, lng, checkin, checkout]);
  return needed ? typical : null;
}
