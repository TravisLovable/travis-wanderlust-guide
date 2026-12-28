import * as React from "react";
import { Droplets } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useTempUnit, type TempUnit } from "@/lib/tempUnit";
import { SunBar } from "./SunBar";
import type { GroundItem } from "@/hooks/useVerifiedTripFacts";
import { FORECAST_HORIZON_DAYS, daysBetween, pastYears, todayLocal, tripDates, utc, type TypicalDay } from "@/lib/climate";

type ForecastDay = { date: string; high: number; low: number; condition: string; icon?: string };
/** `rain`: whole-percent chance of rain that day (forecast probability, or the share of past years with rain). */
type Tile =
  | { kind: "forecast"; date: string; high: number; low: number; condition: string; icon?: string; rain: number | null; trip: boolean }
  | { kind: "typical"; date: string; high: number; low: number; rain: number; trip: true };

const WET = /rain|drizzle|shower|storm|thunder/i;
const LIGHT = /patchy|light|drizzle|nearby|possible/i;
const STORM = /thunder|storm/i;
const SNOW = /snow|sleet|blizzard|ice pellets/i;

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DOW_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const md = (d: string) => `${MON[utc(d).getUTCMonth()]} ${utc(d).getUTCDate()}`;
const range = (a: string, b: string) =>
  a === b ? md(a) : utc(a).getUTCMonth() === utc(b).getUTCMonth() ? `${md(a)}–${utc(b).getUTCDate()}` : `${md(a)}–${md(b)}`;
const toUnit = (c: number, u: TempUnit) => Math.round(u === "F" ? (c * 9) / 5 + 32 : c);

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

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

/** "Highs around 90°, lows near 77°." */
function temps(days: { high: number; low: number }[], u: TempUnit): string {
  return `Highs around ${toUnit(avg(days.map((d) => d.high)), u)}°, lows near ${toUnit(avg(days.map((d) => d.low)), u)}°.`;
}

/** "Rain on about 2 of 25 days." (expected rainy days from the per-day chances) */
function rainDays(days: TypicalDay[]): string {
  const wet = Math.round(days.reduce((n, d) => n + (d.years ? d.wetYears / d.years : 0), 0));
  return wet === 0 ? "Usually dry." : `Rain on about ${wet} of ${days.length} day${days.length === 1 ? "" : "s"}.`;
}

/**
 * One confident line when the last 10 years show a strong pattern for these
 * dates (in at least 8 of them): rain on most days, a heavy downpour, extreme
 * heat or a hard freeze. Null otherwise. Never per-day numbers.
 */
function seasonPattern(days: TypicalDay[], u: TempUnit): string | null {
  const byYear = new Map<number, { hi: number[]; lo: number[]; p: number[] }>();
  for (const d of days) {
    for (const r of d.byYear ?? []) {
      const y = byYear.get(r.y) ?? { hi: [], lo: [], p: [] };
      y.hi.push(r.hi);
      y.lo.push(r.lo);
      y.p.push(r.p);
      byYear.set(r.y, y);
    }
  }
  const total = byYear.size;
  if (total < 8) return null;
  const years = [...byYear.values()];
  const count = (f: (y: { hi: number[]; lo: number[]; p: number[] }) => boolean) => years.filter(f).length;
  const strong = (n: number) => n >= 8 && n / total >= 0.8;
  const of = (n: number) => `in ${n} of the last ${total} years`;
  const rainy = count((y) => y.p.filter((p) => p >= 1).length >= y.p.length / 2);
  const downpour = count((y) => y.p.some((p) => p >= 30));
  const heat = count((y) => y.hi.some((t) => t >= 35));
  const freeze = count((y) => y.lo.some((t) => t <= -10));
  const lines: [number, string][] = [
    [rainy, `It's the rainy season here: rain fell on most of these days ${of(rainy)}.`],
    [downpour, `Expect heavy downpours: at least one day brought over ${u === "F" ? "an inch" : "30 mm"} of rain ${of(downpour)}.`],
    [heat, `Expect extreme heat: highs reached ${u === "F" ? "95°F" : "35°C"} or more ${of(heat)}.`],
    [freeze, `Expect hard freezes: lows dropped below ${u === "F" ? "14°F" : "-10°C"} ${of(freeze)}.`],
  ];
  const hit = lines.filter(([n]) => strong(n)).sort((a, b) => b[0] - a[0])[0];
  return hit ? hit[1] : null;
}

/**
 * Rain wording from the same chances the tiles show, so they can't disagree:
 * "Rain likely Friday, possible Thursday and Saturday." (likely: 50%+,
 * possible: 30-49%). Null when no chances came back.
 */
function rainFromChances(days: ForecastDay[], chances: Map<string, number> | null, o: { started: boolean }): string | null {
  const known = days.filter((d) => chances?.has(d.date));
  if (!chances || !known.length) return null;
  const names = (xs: ForecastDay[]) => {
    const n = xs.map((d) => DOW_LONG[utc(d.date).getUTCDay()]);
    return n.length <= 2 ? n.join(" and ") : `on ${n.length} days`;
  };
  const likely = known.filter((d) => chances.get(d.date)! >= 50);
  const possible = known.filter((d) => chances.get(d.date)! >= 30 && chances.get(d.date)! < 50);
  if (!likely.length && !possible.length) return o.started ? "Dry for the rest of your trip." : "Dry for your whole trip.";
  if (likely.length && possible.length) return `Rain likely ${names(likely)}, possible ${names(possible)}.`;
  return likely.length ? `Rain likely ${names(likely)}.` : `Rain possible ${names(possible)}.`;
}

/** Forecast rain chances (whole %) by date, from Open-Meteo's daily precipitation probability. */
async function rainChances(lat: number, lng: number): Promise<Map<string, number>> {
  try {
    const r = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&daily=precipitation_probability_max&timezone=auto&forecast_days=16`,
      { signal: AbortSignal.timeout(8000) },
    );
    const d = (await r.json())?.daily;
    const out = new Map<string, number>();
    (d?.time ?? []).forEach((t: string, i: number) => {
      const v = d.precipitation_probability_max?.[i];
      if (typeof v === "number") out.set(t, Math.round(v));
    });
    return out;
  } catch {
    return new Map();
  }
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
  seasons = [],
}: {
  lat?: number;
  lng?: number;
  dates: { checkin: string; checkout: string };
  /** Curated weather seasons for these dates (monsoon, hurricane season), approved like every seasonal rule. */
  seasons?: GroundItem[];
}) {
  const homeUnit = useTempUnit();
  const [picked, setPicked] = React.useState<TempUnit | null>(null);
  const u = picked ?? homeUnit;
  const start = dates.checkin;
  const end = dates.checkout || dates.checkin;
  const trip = React.useMemo(() => tripDates(start, end), [start, end]);
  const near = daysBetween(todayLocal(), start) <= FORECAST_HORIZON_DAYS;

  const [forecast, setForecast] = React.useState<ForecastDay[] | null>(null);
  const [chances, setChances] = React.useState<Map<string, number> | null>(null);
  const [typical, setTypical] = React.useState<TypicalDay[] | null | "none">(null);

  React.useEffect(() => {
    if (!near || lat == null || lng == null) return;
    let cancelled = false;
    supabase.functions.invoke("get-weather-low-tier", { body: { days: 10, latitude: lat, longitude: lng } }).then(({ data, error }) => {
      if (!cancelled) setForecast(!error && Array.isArray(data?.forecast) ? (data.forecast as ForecastDay[]) : []);
    });
    rainChances(lat, lng).then((m) => !cancelled && setChances(m));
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
    for (const d of forecast) tiles.push({ kind: "forecast", ...d, rain: chances?.get(d.date) ?? null, trip: d.date >= start && d.date <= end });
  }
  // Days past the forecast feed the headline only: never per-day typical numbers.

  const tripForecast = (forecast ?? []).filter((d) => d.date >= start && d.date <= end);
  const loading = (near && (!forecast || !chances)) || (uncovered.length > 0 && typical === null);

  // Headline: "Highs around 90°, lows near 77°. Rain on about 2 of 25 days."
  // Subline: what it's based on, "Typical for Jan 5–29." / "Forecast for …".
  let summary: string | null = null;
  let subline: string | null = null;
  let pattern: string | null = null;
  if (!loading) {
    if (near && tripForecast.length) {
      // Trip days before the forecast's first day are already over at the destination.
      const started = !!forecast?.length && start < forecast[0].date;
      const all = [...tripForecast, ...(Array.isArray(typical) ? typical : [])];
      const rain = rainFromChances(tripForecast, chances, { started }) ?? forecastSummary(tripForecast, { started, more: uncovered.length > 0 });
      summary = `${temps(all, u)} ${rain}`;
      const f = `Forecast for ${range(tripForecast[0].date, tripForecast[tripForecast.length - 1].date)}`;
      subline = uncovered.length && Array.isArray(typical)
        ? `${f}, then typical for ${range(uncovered[0], uncovered[uncovered.length - 1])}.`
        : `${f}.`;
    } else if (Array.isArray(typical)) {
      summary = `${temps(typical, u)} ${rainDays(typical)}`;
      subline = `Typical for ${range(uncovered[0], uncovered[uncovered.length - 1])}.`;
      pattern = seasonPattern(typical, u);
    } else summary = "Weather isn't available for these dates right now.";
  }

  const scroller = React.useRef<HTMLDivElement>(null);
  // Start the strip at the first trip day.
  React.useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>("[data-trip='1']");
    if (el && scroller.current) scroller.current.scrollLeft = Math.max(0, el.offsetLeft - 4);
  }, [tiles.length]);

  return (
    <div>
      <div className="flex items-start justify-between" style={{ gap: 12 }}>
        <p style={{ margin: 0, fontSize: 16, lineHeight: 1.4, color: "var(--ink)", minHeight: 22 }}>
          {summary ?? <span style={{ color: "var(--ink-3)" }}>Checking the weather…</span>}
        </p>
        <UnitToggle u={u} onPick={setPicked} />
      </div>
      {subline && (
        <div className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 6 }}>
          {subline}
        </div>
      )}
      {seasons.map((x, i) => (
        <div key={`season-${i}`} className="font-travis" style={{ margin: "12px 0 0" }}>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.4, color: "var(--ink)" }}>{x.body}</p>
          {x.ages_out && (
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--ink-3)" }}>
              {x.when} ·{" "}
              <a href={x.source_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline" }}>
                {x.source_name} ↗
              </a>
            </p>
          )}
        </div>
      ))}
      {pattern && !seasons.some((x) => !x.ages_out) && (
        <p className="font-travis" style={{ margin: "12px 0 0", fontSize: 14, lineHeight: 1.4, color: "var(--ink)" }}>
          {pattern}
        </p>
      )}
      {!near && (
        <p className="font-travis" style={{ margin: "12px 0 0", fontSize: 12, color: "var(--ink-3)" }}>
          Daily forecast appears about 2 weeks before your trip.
        </p>
      )}

      {near && (
      <div
        ref={scroller}
        className="flex overflow-x-auto -mx-1"
        style={{ padding: "14px 0 4px", scrollSnapType: "x proximity", scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}
      >
        {loading && !tiles.length
          ? Array.from({ length: 6 }).map((_, i) => (
              <div key={i} style={{ flex: "1 0 52px", height: 96, margin: "0 4px", borderRadius: 6, background: "rgba(255,255,255,0.04)" }} />
            ))
          : tiles.map((t) => <DayTile key={`${t.kind}-${t.date}`} t={t} u={u} />)}
      </div>
      )}

      <SunBar lat={lat} lng={lng} />

      <p style={{ fontSize: 10.5, color: "var(--ink-4)", margin: "14px 0 0" }}>Source: Open-Meteo, WeatherAPI</p>
    </div>
  );
}

/** °C / °F as one compact segmented control. */
function UnitToggle({ u, onPick }: { u: TempUnit; onPick: (u: TempUnit) => void }) {
  return (
    <div
      role="group"
      aria-label="Temperature unit"
      className="inline-flex font-travis"
      style={{ flex: "none", padding: 2, borderRadius: 999, border: "1px solid var(--hair-strong)", fontSize: 11 }}
    >
      {(["C", "F"] as TempUnit[]).map((x) => (
        <button
          key={x}
          type="button"
          onClick={() => onPick(x)}
          aria-pressed={u === x}
          aria-label={`Degrees ${x === "C" ? "Celsius" : "Fahrenheit"}`}
          style={{
            padding: "2px 8px",
            borderRadius: 999,
            border: 0,
            cursor: "pointer",
            color: u === x ? "var(--bg)" : "var(--ink-3)",
            background: u === x ? "var(--ink)" : "transparent",
          }}
        >
          °{x}
        </button>
      ))}
    </div>
  );
}

function DayTile({ t, u }: { t: Tile; u: TempUnit }) {
  const d = utc(t.date);
  return (
    <div
      data-trip={t.trip ? "1" : undefined}
      className="flex flex-col items-center"
      style={{ flex: "1 0 52px", padding: "4px 0", margin: "0 4px", scrollSnapAlign: "start", opacity: t.trip ? 1 : 0.45 }}
    >
      <span style={{ fontSize: 12, color: "var(--ink)" }}>{DOW[d.getUTCDay()]}</span>
      <span style={{ fontSize: 11, color: "var(--ink-3)" }}>{d.getUTCDate()}</span>
      <span className="flex items-center justify-center" style={{ height: 28, marginTop: 2 }}>
        {t.kind === "forecast" && t.icon ? (
          <img src={t.icon.startsWith("//") ? `https:${t.icon}` : t.icon} alt={t.condition} width={26} height={26} />
        ) : (
          <Droplets size={14} strokeWidth={1.5} aria-hidden style={{ color: t.rain ? "rgb(125,211,252)" : "var(--ink-4)" }} />
        )}
      </span>
      <span style={{ fontSize: 14, color: "var(--ink)" }}>{toUnit(t.high, u)}°</span>
      <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{toUnit(t.low, u)}°</span>
      <span
        style={{ fontSize: 11, marginTop: 2, color: t.rain ? "rgb(125,211,252)" : "var(--ink-4)" }}
        aria-label={t.rain == null ? undefined : `${t.rain}% chance of rain`}
      >
        {t.rain == null ? "–" : `${t.rain}%`}
      </span>
    </div>
  );
}
