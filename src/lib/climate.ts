import * as React from "react";

/**
 * Weather rule shared by the results tile and the Weather overlay: trips
 * starting within FORECAST_HORIZON_DAYS get the live forecast (WeatherAPI);
 * later ones get per-date averages over the last few complete years
 * (Open-Meteo historical archive). Never a guess.
 */
export const FORECAST_HORIZON_DAYS = 7;
const YEARS = 3;

export type TypicalDay = { date: string; high: number; low: number; wetYears: number; years: number };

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
  const years: number[] = [];
  for (let y = Number(start.slice(0, 4)) - 1; years.length < YEARS && y > Number(start.slice(0, 4)) - 8; y--) {
    if (`${y + span}${end.slice(4)}` <= cutoff) years.push(y);
  }
  const runs = await Promise.all(
    years.map(async (y) => {
      try {
        const r = await fetch(
          `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}` +
            `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto` +
            `&start_date=${y}${start.slice(4)}&end_date=${y + span}${end.slice(4)}`,
          { signal: AbortSignal.timeout(10000) },
        );
        const d = (await r.json())?.daily;
        return d?.time?.length ? (d as { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[] }) : null;
      } catch {
        return null;
      }
    }),
  );
  const ok = runs.filter((r): r is NonNullable<typeof r> => !!r);
  if (!ok.length) return null;
  return dates.map((date) => {
    const mmdd = date.slice(5);
    const rows = ok
      .map((r) => r.time.indexOf(r.time.find((t) => t.slice(5) === mmdd) ?? ""))
      .map((i, k) => (i >= 0 ? { hi: ok[k].temperature_2m_max[i], lo: ok[k].temperature_2m_min[i], p: ok[k].precipitation_sum[i] } : null))
      .filter((x): x is { hi: number; lo: number; p: number } => !!x && x.hi != null && x.lo != null);
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
    return {
      date,
      high: avg(rows.map((r) => r.hi)),
      low: avg(rows.map((r) => r.lo)),
      wetYears: rows.filter((r) => (r.p ?? 0) >= 1).length,
      years: rows.length,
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
