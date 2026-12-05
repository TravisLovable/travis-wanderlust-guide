import type { VerifiedTripFacts } from "@/hooks/useVerifiedTripFacts";
import { toUnit, type TempUnit } from "@/lib/tempUnit";

/**
 * "Before you go": up to 3 short, actionable lines derived only from verified
 * facts (Travel Buddy entry rules, CDC, WeatherAPI forecast, holiday sources,
 * plug data). Every line restates data; nothing is inferred beyond it.
 * Ordered by how much it matters: entry, health, holidays, weather, power.
 */
export type BeforeYouGoItem = { key: string; text: string };

const WET = /rain|drizzle|shower|storm|thunder/i;
const SNOW = /snow|sleet|blizzard|ice pellets/i;
const HAZE = /haze|smoke|dust|sand/i;

const shortDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "6 months" → "6+ months'". Null when the rule isn't a month count. */
function validity(v: string | null | undefined): string | null {
  const m = v?.match(/(\d+)\s*month/i);
  return m ? `${m[1]}+ months'` : null;
}

export function beforeYouGo(
  f: VerifiedTripFacts | null,
  opts: { unit: TempUnit; yellowFeverRequired?: boolean },
): BeforeYouGoItem[] {
  if (!f) return [];
  const out: BeforeYouGoItem[] = [];

  // Entry — Travel Buddy colour: green = no visa needed.
  const e = f.entry;
  if (e) {
    const months = validity(e.passportValidity);
    const passport = months ? `passport valid ${months.replace("'", "")}` : null;
    const label = e.statusLabel ?? "";
    if (e.status && e.status !== "green" && label) {
      const lead = /on arrival/i.test(label)
        ? "Visa on arrival"
        : /e-?visa|eta|electronic/i.test(label)
          ? `Get your ${label} before you fly`
          : `${label}: arrange it before you fly`;
      out.push({ key: "entry", text: passport ? `${lead}. ${passport[0].toUpperCase()}${passport.slice(1)}.` : `${lead}.` });
    } else if (passport) {
      out.push({ key: "entry", text: `${passport[0].toUpperCase()}${passport.slice(1)}.` });
    }
    if (e.arrivalFormality) out.push({ key: "form", text: `Required on arrival: ${e.arrivalFormality}.` });
  }

  if (opts.yellowFeverRequired) {
    out.push({ key: "health", text: "Yellow fever vaccine required to enter (CDC)." });
  }

  const hol = f.holidaysDuringTrip ?? [];
  if (hol.length === 1) {
    out.push({ key: "holiday", text: `${shortDate(hol[0].date)} is ${hol[0].name}; offices and banks may close.` });
  } else if (hol.length > 1) {
    out.push({
      key: "holiday",
      text: `${hol.length} public holidays (${hol.map((h) => shortDate(h.date)).join(", ")}); offices and banks may close.`,
    });
  }

  const days = f.weather?.tripDaysInForecast ?? [];
  if (days.length) {
    const n = days.length;
    const wet = days.filter((d) => WET.test(d.condition)).length;
    const snow = days.filter((d) => SNOW.test(d.condition)).length;
    const haze = days.filter((d) => HAZE.test(d.condition)).length;
    const hi = Math.max(...days.map((d) => d.highC));
    const lo = Math.min(...days.map((d) => d.lowC));
    const u = `°${opts.unit}`;
    if (snow) out.push({ key: "weather", text: `Pack for snow (${snow} of ${n} days).` });
    else if (wet && haze) out.push({ key: "weather", text: `Pack for rain (${wet} of ${n} days) and haze.` });
    else if (wet) out.push({ key: "weather", text: `Pack for rain (${wet} of ${n} days).` });
    else if (haze) out.push({ key: "weather", text: `Haze or smoke on ${haze} of ${n} days.` });
    else if (hi >= 32) out.push({ key: "weather", text: `Hot: highs up to ${toUnit(hi, opts.unit)}${u}.` });
    else if (lo <= 0) out.push({ key: "weather", text: `Below freezing: lows of ${toUnit(lo, opts.unit)}${u}.` });
  }

  const p = f.power;
  if (p?.homePlugTypes?.length && p.plugTypes.length && !p.plugTypes.some((t) => p.homePlugTypes!.includes(t))) {
    const volts = p.homeVoltage && p.voltage && p.homeVoltage !== p.voltage ? ` (${p.voltage}V)` : "";
    out.push({ key: "power", text: `Bring a plug adapter: type ${p.plugTypes.join(", ")}${volts}.` });
  }

  return out.slice(0, 3);
}
