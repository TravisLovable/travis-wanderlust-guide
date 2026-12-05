import * as React from "react";
import { MustKnowCard } from "./MustKnowCard";
import { useWeatherData } from "@/hooks/useWeatherData";
import type { SelectedPlace } from "@/types/place";
import type { StatusKind } from "../StatusPip";

type WeatherCardProps = {
  placeDetails: SelectedPlace | null;
  /** Trip dates (YYYY-MM-DD). Only forecast days inside the trip are summarised. */
  dates?: { checkin: string; checkout: string };
  isLast?: boolean;
};

const WET = /rain|drizzle|shower|storm|thunder/i;
const SNOW = /snow|sleet|blizzard|ice pellets/i;

type TempUnit = "C" | "F";
const UNIT_KEY = "travis.tempUnit";

function readUnit(): TempUnit {
  if (typeof window === "undefined") return "C";
  return window.localStorage.getItem(UNIT_KEY) === "F" ? "F" : "C";
}

/**
 * Weather cell of the Must Know strip.
 *
 * Temps arrive from useWeatherData in Celsius (WeatherAPI temp_c). A °C/°F
 * toggle in the card header (persisted in localStorage as `travis.tempUnit`)
 * converts at render time. Renders "—" on error/missing data; no fabrication.
 */
export function WeatherCard({ placeDetails, dates, isLast }: WeatherCardProps) {
  const { weatherData, isLoading, error } = useWeatherData(placeDetails ?? undefined);
  const [unit, setUnit] = React.useState<TempUnit>(readUnit);

  const setUnitPersist = (u: TempUnit) => {
    setUnit(u);
    try {
      window.localStorage.setItem(UNIT_KEY, u);
    } catch {
      /* ignore (private mode / unavailable) */
    }
  };

  // On error the hook clears weatherData; guard defensively so no stale/fake
  // numbers ever render under a failure.
  const current = error ? null : (weatherData?.current ?? null);
  const allDays = error ? [] : (weatherData?.forecast ?? []);
  // Summarise the trip, not "the next 7 days". If the trip starts after the
  // forecast window, say so plainly instead of showing unrelated days.
  const forecastDays = dates?.checkin
    ? allDays.filter((d) => d?.date >= dates.checkin && d?.date <= (dates.checkout || dates.checkin))
    : allDays;
  const beyondForecast = !!dates?.checkin && allDays.length > 0 && forecastDays.length === 0;
  const wetDays = forecastDays.filter((d) => WET.test(d?.condition ?? "")).length;
  const snowDays = forecastDays.filter((d) => SNOW.test(d?.condition ?? "")).length;

  const highs = forecastDays
    .map((d) => Number(d?.high))
    .filter((n) => Number.isFinite(n));
  const lows = forecastDays
    .map((d) => Number(d?.low))
    .filter((n) => Number.isFinite(n));

  // Raw Celsius from the API; conv()/deg() convert + label for the chosen unit.
  const maxHighC = highs.length ? Math.round(Math.max(...highs)) : null;
  const minLowC = lows.length ? Math.round(Math.min(...lows)) : null;
  const currentTempC = currentTempFrom(current);
  const condition = currentConditionFrom(current);

  const conv = (c: number | null): number | null =>
    c === null ? null : unit === "F" ? Math.round((c * 9) / 5 + 32) : c;
  const deg = (c: number | null): string | undefined =>
    c === null ? undefined : `${conv(c)}°${unit}`;

  const headline = isLoading
    ? null
    : beyondForecast
      ? "Forecast not out yet"
      : formatRangeHeadline(conv(minLowC), conv(maxHighC), conv(currentTempC), unit);
  // Badge: storms → attention; rain or snow on at least half the trip's
  // forecast days → note; otherwise favorable. One drizzly day stays favorable.
  const baseKind = deriveKind(headline, forecastDays.map((d) => d.condition).join(" ") || condition);
  const kind: StatusKind = beyondForecast
    ? "note"
    : baseKind === "attention"
      ? "attention"
      : forecastDays.length > 0 && (wetDays + snowDays) * 2 >= forecastDays.length
        ? "note"
        : baseKind;

  const n = forecastDays.length;
  const tripLen = dates?.checkin
    ? Math.round((Date.parse(dates.checkout || dates.checkin) - Date.parse(dates.checkin)) / 86_400_000) + 1
    : n;
  const skies = snowDays
    ? snowDays === n ? "Snow likely" : `Snow on ${snowDays} of ${n} days`
    : wetDays
      ? wetDays === n ? "Rain likely" : `Rain on ${wetDays} of ${n} days`
      : "Dry";
  const sub = beyondForecast
    ? "Appears about a week before you go"
    : n === 0
      ? condition || undefined
      : n < tripLen
        ? `${skies} · first ${n} of ${tripLen} days forecast`
        : skies;
  const rightNow =
    currentTempC !== null ? `${deg(currentTempC)}${condition ? ` · ${condition}` : ""}` : undefined;

  const unitToggle = (
    <div
      className="inline-flex font-travis-mono uppercase"
      style={{ fontSize: 9, letterSpacing: "0.1em" }}
    >
      {(["C", "F"] as TempUnit[]).map((u) => (
        <button
          key={u}
          type="button"
          onClick={() => setUnitPersist(u)}
          aria-pressed={unit === u}
          aria-label={`Show temperatures in degrees ${u === "C" ? "Celsius" : "Fahrenheit"}`}
          style={{
            padding: "1px 5px",
            color: unit === u ? "var(--ink)" : "var(--ink-4)",
            background: "transparent",
            border: 0,
            cursor: "pointer",
          }}
        >
          °{u}
        </button>
      ))}
    </div>
  );

  return (
    <MustKnowCard
      kind={kind}
      label="Weather"
      headerAction={unitToggle}
      headline={headline}
      sub={sub}
      details={[{ label: "Right now", value: rightNow }]}
      footnote={allDays.length ? "Source: WeatherAPI" : undefined}
      isLast={isLast}
    />
  );
}

function currentTempFrom(
  current: { temp?: number } | null,
): number | null {
  if (!current) return null;
  const n = Number(current.temp);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function currentConditionFrom(
  current: { condition?: string } | null,
): string | null {
  return current?.condition ?? null;
}

function formatRangeHeadline(
  low: number | null,
  high: number | null,
  currentTemp: number | null,
  unit: TempUnit,
): React.ReactNode {
  const u = `°${unit}`;
  // "−1° to 6°C" reads better than "-1–6°C" when a minus sign is involved.
  if (low !== null && high !== null && low !== high)
    return low < 0 ? `${String(low).replace("-", "−")}° to ${high}${u}` : `${low}–${high}${u}`;
  if (high !== null) return `${high}${u}`;
  if (low !== null) return `${low}${u}`;
  if (currentTemp !== null) return `${currentTemp}${u}`;
  return null;
}

function deriveKind(headline: React.ReactNode, condition: string | null): StatusKind {
  if (!headline) return "note";
  // Conservative default. Without a structured weather-quality signal we
  // call most trips "favorable"; extreme keywords flip to attention.
  if (condition) {
    const c = condition.toLowerCase();
    if (
      c.includes("storm") ||
      c.includes("severe") ||
      c.includes("hurricane") ||
      c.includes("blizzard") ||
      c.includes("extreme")
    ) {
      return "attention";
    }
  }
  return "favorable";
}
