import * as React from "react";
import { Droplets } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTempUnit, type TempUnit } from "@/lib/tempUnit";
import { SunBar } from "./SunBar";

/** Trips starting within this many days get the live forecast; later ones get past-year averages. */
const FORECAST_HORIZON_DAYS = 7;
const YEARS = 3;

type ForecastDay = { date: string; high: number; low: number; condition: string; icon?: string };
type TypicalDay = { date: string; high: number; low: number; wetYears: number; years: number };
type Tile =
  | { kind: "forecast"; date: string; high: number; low: number; condition: string; icon?: string; trip: boolean }
  | { kind: "typical"; date: string; high: number; low: number; wetYears: number; years: number; trip: true };

const WET = /rain|drizzle|shower|storm|thunder/i;
const LIGHT = /patchy|light|drizzle|nearby|possible/i;
const STORM = /thunder|storm/i;
const SNOW = /snow|sleet|blizzard|ice pellets/i;

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => {
  const x = utc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
const md = (d: string) => `${MON[utc(d).getUTCMonth()]} ${utc(d).getUTCDate()}`;
const range = (a: string, b: string) =>
  a === b ? md(a) : utc(a).getUTCMonth() === utc(b).getUTCMonth() ? `${md(a)}–${utc(b).getUTCDate()}` : `${md(a)}–${md(b)}`;
const toUnit = (c: number, u: TempUnit) => Math.round(u === "F" ? (c * 9) / 5 + 32 : c);
const todayLocal = () => new Date().toLocaleDateString("en-CA");

function tripDates(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 60; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Per-date averages for the trip dates over the last few complete years (Open-Meteo archive). */
async function pastYears(lat: number, lng: number, dates: string[]): Promise<TypicalDay[] | null> {
  if (!dates.length) return [];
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

/** "Dry for your first 4 days, light rain possible Sunday." */
function forecastSummary(days: ForecastDay[], o: { started: boolean; more: boolean }): string {
  const kind = (c: string) =>
    SNOW.test(c) ? "snow" : STORM.test(c) ? "storms" : WET.test(c) ? (LIGHT.test(c) ? "light rain" : "rain") : null;
  const wet = days.map((d) => ({ d, k: kind(d.condition) }));
  const firstWet = wet.findIndex((w) => w.k);
  const n = days.length;
  if (firstWet < 0) {
    if (o.more) return n === 1 ? "Dry on the first day." : `Dry for the first ${n} days.`;
    return o.started ? "Dry for the rest of your trip." : "Dry for your whole trip.";
  }
  const wetOnes = wet.filter((w) => w.k);
  if (wetOnes.length === days.length) {
    const k = wetOnes.some((w) => w.k === "snow") ? "Snow" : wetOnes.some((w) => w.k === "storms") ? "Storms" : "Rain";
    return `${k} possible every day${o.more ? ` for the first ${n}` : ""}.`;
  }
  const heaviest = wetOnes.some((w) => w.k === "snow")
    ? "snow"
    : wetOnes.some((w) => w.k === "storms")
      ? "storms"
      : wetOnes.some((w) => w.k === "rain")
        ? "rain"
        : "light rain";
  const names = wetOnes.map((w) => DOW_LONG[utc(w.d.date).getUTCDay()]);
  const when = names.length <= 2 ? names.join(" and ") : `on ${names.length} days`;
  if (firstWet > 0) {
    const your = o.started ? "the next" : "your first";
    const lead = firstWet === 1 ? (o.started ? "Dry today" : "Dry on your first day") : `Dry for ${your} ${firstWet} days`;
    return `${lead}, ${heaviest} possible ${when}.`;
  }
  const cap = heaviest[0].toUpperCase() + heaviest.slice(1);
  return `${cap} possible ${when}, dry otherwise.`;
}

/** "Usually highs around 61°, lows 45°, with rain on 2 of 7 days." */
function typicalSummary(days: TypicalDay[], u: TempUnit): string {
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
  const hi = toUnit(avg(days.map((d) => d.high)), u);
  const lo = toUnit(avg(days.map((d) => d.low)), u);
  const wetDays = Math.round(avg(days.map((d) => (d.years ? d.wetYears / d.years : 0))) * days.length);
  const rain = wetDays === 0 ? "and usually dry" : `with rain on about ${wetDays} of ${days.length} days`;
  return `Usually highs around ${hi}°, lows ${lo}°, ${rain}.`;
}

/**
 * Weather overlay: plain summary, a swipeable strip of day tiles (live forecast
 * for near trips, past-year averages for later ones or uncovered days), then the
 * day/night bar. One source line at the bottom.
 */
export function WeatherPanel({
  lat,
  lng,
  dates,
}: {
  lat?: number;
  lng?: number;
  dates: { checkin: string; checkout: string };
}) {
  const homeUnit = useTempUnit();
  const [picked, setPicked] = React.useState<TempUnit | null>(null);
  const u = picked ?? homeUnit;
  const start = dates.checkin;
  const end = dates.checkout || dates.checkin;
  const trip = React.useMemo(() => tripDates(start, end), [start, end]);
  const near = daysBetween(todayLocal(), start) <= FORECAST_HORIZON_DAYS;

  const [forecast, setForecast] = React.useState<ForecastDay[] | null>(null);
  const [typical, setTypical] = React.useState<TypicalDay[] | null | "none">(null);

  React.useEffect(() => {
    if (!near || lat == null || lng == null) return;
    let cancelled = false;
    supabase.functions.invoke("get-weather-low-tier", { body: { days: 10, latitude: lat, longitude: lng } }).then(({ data, error }) => {
      if (!cancelled) setForecast(!error && Array.isArray(data?.forecast) ? (data.forecast as ForecastDay[]) : []);
    });
    return () => {
      cancelled = true;
    };
  }, [near, lat, lng]);

  const lastForecast = forecast?.length ? forecast[forecast.length - 1].date : null;
  // Trip days the forecast doesn't reach (all of them for far trips).
  const uncovered = React.useMemo(
    () => (near ? (forecast ? trip.filter((d) => !lastForecast || d > lastForecast) : []) : trip),
    [near, forecast, trip, lastForecast],
  );

  React.useEffect(() => {
    if (lat == null || lng == null || !uncovered.length) return;
    let cancelled = false;
    pastYears(lat, lng, uncovered).then((r) => {
      if (!cancelled) setTypical(r && r.length ? r : "none");
    });
    return () => {
      cancelled = true;
    };
  }, [lat, lng, uncovered]);

  const tiles: Tile[] = [];
  if (near && forecast) {
    for (const d of forecast) tiles.push({ kind: "forecast", ...d, trip: d.date >= start && d.date <= end });
  }
  if (Array.isArray(typical)) for (const d of typical) tiles.push({ kind: "typical", ...d, trip: true });

  const tripForecast = (forecast ?? []).filter((d) => d.date >= start && d.date <= end);
  const loading = (near && !forecast) || (uncovered.length > 0 && typical === null);

  let summary: string | null = null;
  if (!loading) {
    if (near && tripForecast.length) {
      // Trip days before the forecast's first day are already over at the destination.
      const started = !!forecast?.length && start < forecast[0].date;
      summary = forecastSummary(tripForecast, { started, more: uncovered.length > 0 });
      if (uncovered.length && Array.isArray(typical)) summary += ` After that, ${typicalSummary(typical, u)[0].toLowerCase()}${typicalSummary(typical, u).slice(1)}`;
    } else if (Array.isArray(typical)) summary = typicalSummary(typical, u);
    else summary = "Weather isn't available for these dates right now.";
  }

  const typicalLabel = uncovered.length
    ? `Typical for ${range(uncovered[0], uncovered[uncovered.length - 1])}, based on past years`
    : null;

  const sources = [
    near && forecast?.length ? "WeatherAPI forecast" : null,
    Array.isArray(typical) ? "Open-Meteo past years" : null,
    "WeatherAPI astronomy",
  ].filter(Boolean);

  const scroller = React.useRef<HTMLDivElement>(null);
  // Start the strip at the first trip day.
  React.useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>("[data-trip='1']");
    if (el && scroller.current) scroller.current.scrollLeft = Math.max(0, el.offsetLeft - 4);
  }, [tiles.length]);

  return (
    <div
      style={{ border: "1px solid var(--hair-strong)", borderRadius: 6, background: "var(--bg-raised)", overflow: "hidden" }}
    >
      <div className="flex items-start justify-between" style={{ gap: 12, padding: "14px 16px 0" }}>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.4, color: "var(--ink)", minHeight: 22 }}>
          {summary ?? <span style={{ color: "var(--ink-3)" }}>Checking the weather…</span>}
        </p>
        <div className="inline-flex font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: "0.1em", flex: "none" }}>
          {(["C", "F"] as TempUnit[]).map((x) => (
            <button
              key={x}
              type="button"
              onClick={() => setPicked(x)}
              aria-pressed={u === x}
              aria-label={`Show temperatures in degrees ${x === "C" ? "Celsius" : "Fahrenheit"}`}
              style={{ padding: "2px 5px", color: u === x ? "var(--ink)" : "var(--ink-4)", background: "transparent", border: 0, cursor: "pointer" }}
            >
              °{x}
            </button>
          ))}
        </div>
      </div>

      {typicalLabel && Array.isArray(typical) && (
        <div className="font-travis-mono uppercase" style={{ fontSize: 9, letterSpacing: "0.1em", color: "var(--ink-3)", padding: "10px 16px 0" }}>
          {near && tripForecast.length ? `Forecast, then ${typicalLabel[0].toLowerCase()}${typicalLabel.slice(1)}` : typicalLabel}
        </div>
      )}

      <div
        ref={scroller}
        className="flex overflow-x-auto"
        style={{ gap: 6, padding: "12px 16px 4px", scrollSnapType: "x proximity", scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}
      >
        {loading && !tiles.length
          ? Array.from({ length: 5 }).map((_, i) => (
              <div key={i} style={{ flex: "none", width: 58, height: 104, borderRadius: 8, background: "rgba(255,255,255,0.04)" }} />
            ))
          : tiles.map((t) => <DayTile key={`${t.kind}-${t.date}`} t={t} u={u} />)}
      </div>

      <SunBar lat={lat} lng={lng} />

      <p style={{ fontSize: 11, color: "var(--ink-3)", margin: 0, padding: "0 16px 12px" }}>Source: {sources.join(" · ")}</p>
    </div>
  );
}

function DayTile({ t, u }: { t: Tile; u: TempUnit }) {
  const d = utc(t.date);
  const typical = t.kind === "typical";
  return (
    <div
      data-trip={t.trip ? "1" : undefined}
      className="flex flex-col items-center"
      style={{
        flex: "none",
        width: 58,
        padding: "8px 0 9px",
        borderRadius: 8,
        scrollSnapAlign: "start",
        background: t.trip ? "rgba(255,255,255,0.07)" : "transparent",
        border: typical ? "1px dashed var(--hair-strong)" : "1px solid transparent",
        opacity: t.trip ? 1 : 0.5,
      }}
    >
      <span style={{ fontSize: 12, color: "var(--ink)" }}>{DOW[d.getUTCDay()]}</span>
      <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{d.getUTCDate()}</span>
      <span className="flex items-center justify-center" style={{ height: 30, marginTop: 2 }}>
        {t.kind === "forecast" && t.icon ? (
          <img src={t.icon.startsWith("//") ? `https:${t.icon}` : t.icon} alt={t.condition} width={28} height={28} />
        ) : typical ? (
          <span
            className="inline-flex items-center"
            style={{ gap: 2, fontSize: 10, color: t.wetYears ? "rgb(125,211,252)" : "var(--ink-4)" }}
            aria-label={`Rain on this date in ${t.wetYears} of ${t.years} past years`}
          >
            <Droplets size={12} strokeWidth={1.5} aria-hidden />
            {t.wetYears}/{t.years}
          </span>
        ) : null}
      </span>
      <span style={{ fontSize: 14, color: "var(--ink)" }}>{toUnit(t.high, u)}°</span>
      <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{toUnit(t.low, u)}°</span>
    </div>
  );
}
