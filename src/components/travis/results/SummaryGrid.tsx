import type { VerifiedTripFacts } from "@/hooks/useVerifiedTripFacts";
import { entryVerdict } from "@/lib/entryVerdict";
import { useTempUnit, type TempUnit } from "@/lib/tempUnit";
import { startsBeyondForecast, useTypicalWeather, type TypicalDay } from "@/lib/climate";
import { LockedEntry, PassportChangeLine } from "../EntryPassport";

/** Where and when, for the past-year averages on trips beyond the forecast. */
export type GridTrip = { lat?: number; lng?: number; checkin: string; checkout: string };
type Typical = { days: TypicalDay[] | "none" | null; label: string } | null;

const SKELETON_LINE = (
  <span
    aria-hidden
    className="travis-sweep"
    style={{ display: "block", width: "100%", height: 14, background: "var(--bg-inset)", borderRadius: 3 }}
  />
);

/**
 * The 2x2 summary under the AI brief (Entry, Weather, Currency, Time). Built
 * straight from verified facts, no AI wording. Temperatures use the
 * traveler's home unit (°F for US homes).
 */
export function SummaryGrid({ facts, trip }: { facts: VerifiedTripFacts | null; trip?: GridTrip }) {
  const unit = useTempUnit();
  const days = useTypicalWeather(trip?.lat, trip?.lng, trip?.checkin ?? "", trip?.checkout ?? "");
  const typical: Typical =
    trip?.checkin && startsBeyondForecast(trip.checkin)
      ? { days, label: `Typical for ${shortRange(trip.checkin, trip.checkout || trip.checkin)}` }
      : null;
  const cells: Cell[] = !facts
    ? ["Entry", "Weather", "Currency", "Time"].map((k) => ({ k, a: "", d: "", tone: "plain" }))
    : fillGrid(facts, unit, typical, trip);

  return (
    <div
      className="grid grid-cols-2"
      style={{ border: "1px solid var(--hair)", borderRadius: 4, background: "var(--bg-inset)" }}
    >
      {cells.map((c, i) => (
        <div
          key={c.k}
          style={{
            padding: "var(--rs-cell-pad, 12px 14px)",
            // Never an empty square: an odd last tile spans the row.
            gridColumn: i === cells.length - 1 && cells.length % 2 === 1 ? "span 2" : undefined,
            borderRight: i % 2 === 0 && !(i === cells.length - 1 && cells.length % 2 === 1) ? "1px solid var(--hair)" : 0,
            borderBottom: i < 2 && cells.length > 2 ? "1px solid var(--hair)" : 0,
            minWidth: 0,
          }}
        >
          <div
            className="font-travis-mono uppercase"
            style={{ fontSize: 9, letterSpacing: "0.16em", color: "var(--ink-3)", marginBottom: 5 }}
          >
            {c.k}
          </div>
          {c.locked ? (
            <LockedEntry />
          ) : !facts || !c.a ? (
            SKELETON_LINE
          ) : (
            <>
              <div
                className="font-travis"
                style={{
                  fontSize: "var(--rs-cell-size, 17px)",
                  fontWeight: 500,
                  lineHeight: 1.2,
                  letterSpacing: "-0.01em",
                  color: TONE[c.tone],
                }}
              >
                {c.a}
              </div>
              {c.d && (
                <div
                  className="font-travis"
                  style={{ fontSize: 11.5, lineHeight: 1.35, color: "var(--ink-3)", marginTop: 3 }}
                >
                  {c.d}
                </div>
              )}
              {c.k === "Entry" && <PassportChangeLine style={{ marginTop: 3 }} />}
            </>
          )}
        </div>
      ))}
    </div>
  );
}

type Tone = "ok" | "warn" | "plain";
type Cell = { k: string; a: string; d: string; tone: Tone; /** Entry with no passport: sign in to check. */ locked?: boolean };
const TONE: Record<Tone, string> = {
  ok: "var(--signal-ok)",
  warn: "var(--signal-warn)",
  plain: "var(--ink)",
};

/**
 * "Rain on 4 of 4 days" read as the whole trip on a 14-night stay. When the
 * forecast covers only part of the trip, say so: "of the next 4 forecast days".
 */
export function forecastLine(n: number, wet: number, snow: number, checkin?: string, checkout?: string): string {
  const tripDays = checkin && checkout ? Math.round((Date.parse(checkout) - Date.parse(checkin)) / 86_400_000) + 1 : n;
  const of = n < tripDays ? `of the next ${n} forecast day${n === 1 ? "" : "s"}` : `of ${n} day${n === 1 ? "" : "s"}`;
  if (snow) return `Snow on ${snow} ${of}`;
  if (wet) return `Rain on ${wet} ${of}`;
  return n < tripDays ? `Dry for the next ${n} forecast day${n === 1 ? "" : "s"}` : "Dry";
}

const shortDate = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * Always 4 tiles when the data allows: the decision-relevant cells first, then
 * the next most relevant ones in place of any that have nothing to show
 * (e.g. Time with no difference, Weather with no forecast days left).
 */
export function fillGrid(f: VerifiedTripFacts, unit: TempUnit, typical: Typical = null, trip?: GridTrip): Cell[] {
  const out = factCells(f, unit, typical, trip);
  for (const c of fillerCells(f, unit)) {
    if (out.length >= 4) break;
    if (!out.some((x) => x.k === c.k)) out.push(c);
  }
  return out.slice(0, 4);
}

/** Next most relevant tiles, in order. Only used to fill the grid. */
function fillerCells(f: VerifiedTripFacts, unit: TempUnit): Cell[] {
  const out: Cell[] = [];
  const F = unit === "F";
  // Weather now (trip under way, no forecast days left in range).
  if (f.weather?.currentTempC != null) {
    const t = Math.round(F ? (f.weather.currentTempC * 9) / 5 + 32 : f.weather.currentTempC);
    out.push({ k: "Weather", a: `Now ${t}°${F ? "F" : "C"}`.replace("-", "−"), d: f.weather.currentCondition ?? "", tone: "plain" });
  }
  if (f.time) {
    const local = new Date().toLocaleTimeString("en-US", { timeZone: f.time.destinationTimeZone, hour: "numeric", minute: "2-digit" });
    out.push({ k: "Time", a: "Same time", d: `It's ${local} there`, tone: "plain" });
    if (f.time.sunset) out.push({ k: "Sun", a: `Sunset ${f.time.sunset.replace(/^0/, "")}`, d: f.time.sunrise ? `Sunrise ${f.time.sunrise.replace(/^0/, "")}` : "", tone: "plain" });
  }
  if (f.power) {
    const plugs = `Type ${f.power.plugTypes.join("/")} · ${f.power.voltage}V`;
    // "No adapter" only when we know their home plugs (else just the plug type).
    out.push(f.power.homePlugTypes ? { k: "Power", a: "No adapter needed", d: plugs, tone: "plain" } : { k: "Power", a: plugs, d: "", tone: "plain" });
  }
  if (f.water) out.push({ k: "Water", a: "Tap water", d: `${f.water.safelyManagedPct}% safely managed (WHO)`, tone: "plain" });
  return out;
}

/** Verified facts → at most ~7 one-glance cells, most decision-relevant first. */
function factCells(f: VerifiedTripFacts, unit: TempUnit, typical: Typical, trip?: GridTrip): Cell[] {
  const out: Cell[] = [];

  if (f.entryLocked) {
    out.push({ k: "Entry", a: "locked", d: "", tone: "plain", locked: true });
  } else {
    const v = entryVerdict(f.entry);
    out.push({ k: "Entry", a: v.headline, d: v.sub, tone: v.actionNeeded ? "warn" : "ok" });
  }

  if (typical) {
    // Beyond the forecast: past-year averages for the trip dates (skeleton while loading).
    if (Array.isArray(typical.days)) {
      const t = (c: number) => Math.round(unit === "F" ? (c * 9) / 5 + 32 : c);
      const real = typical.days.filter((d) => d.years > 0);
      const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const hi = t(avg(real.map((d) => d.high)));
      const lo = t(avg(real.map((d) => d.low)));
      out.push({ k: "Weather", a: `Avg ${hi}° / ${lo}°`.replace(/-/g, "−"), d: typical.label, tone: "plain" });
    } else if (typical.days === null) {
      out.push({ k: "Weather", a: "", d: "", tone: "plain" });
    }
  } else if (f.weather) {
    const days = f.weather.tripDaysInForecast;
    if (days.length) {
      const F = unit === "F";
      const t = (c: number) => Math.round(F ? (c * 9) / 5 + 32 : c);
      const lo = t(Math.min(...days.map((d) => d.lowC)));
      const hi = t(Math.max(...days.map((d) => d.highC)));
      const wet = days.filter((d) => /rain|drizzle|shower|storm|thunder/i.test(d.condition)).length;
      const snow = days.filter((d) => /snow|sleet|blizzard/i.test(d.condition)).length;
      const range = lo === hi ? `${hi}°${F ? "F" : "C"}` : `${lo}–${hi}°${F ? "F" : "C"}`;
      out.push({
        k: "Weather",
        a: range.replace(/^-/, "−"),
        d: forecastLine(days.length, wet, snow, trip?.checkin, trip?.checkout),
        tone: "plain",
      });
    } else if (f.weather.tripStartsBeyondForecast) {
      out.push({ k: "Weather", a: "Not out yet", d: "Forecast comes ~1 week before", tone: "plain" });
    }
  }

  if (f.currency) {
    const sym = (() => {
      try {
        return new Intl.NumberFormat("en-US", { style: "currency", currency: f.currency.code, currencyDisplay: "narrowSymbol" })
          .formatToParts(1)
          .find((p) => p.type === "currency")?.value;
      } catch {
        return undefined;
      }
    })();
    const r = f.currency.perBase;
    const amount = r >= 100 ? Math.round(r).toLocaleString("en-US") : r >= 10 ? r.toFixed(1) : r.toFixed(2);
    // One unit of the traveler's home currency: "$1", "€1", "£1" (else "CHF 1").
    const one = (() => {
      try {
        const p = new Intl.NumberFormat("en-US", { style: "currency", currency: f.currency.base, currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 }).format(1);
        return p.replace(/\u00a0/g, " ");
      } catch {
        return `${f.currency.base} 1`;
      }
    })();
    // "$1 = COP 3,506": the ISO code when the local symbol is also "$" (pesos, CAD, AUD…).
    const a = sym && sym.includes("$") && one.includes("$")
      ? `${one} = ${f.currency.code} ${amount}`
      : sym && sym !== f.currency.code ? `${one} = ${sym}${amount}` : `${one} = ${amount} ${f.currency.code}`;
    out.push({ k: "Currency", a, d: "", tone: "plain" });
  }

  if (f.time) {
    const m = Math.round(f.time.hoursVsTravelerNow * 60);
    if (m !== 0) {
      const h = Math.floor(Math.abs(m) / 60);
      const r = Math.abs(m) % 60;
      const local = new Date().toLocaleTimeString("en-US", {
        timeZone: f.time.destinationTimeZone,
        hour: "numeric",
        minute: "2-digit",
      });
      out.push({ k: "Time", a: `${h}h${r ? ` ${r}m` : ""} ${m > 0 ? "ahead" : "behind"}`, d: `It's ${local} there`, tone: "plain" });
    }
  }

  if (f.holidaysDuringTrip?.length) {
    const h = f.holidaysDuringTrip;
    out.push({
      k: "Holiday",
      a: h.length === 1 ? shortDate(h[0].date) : `${h.length} holidays`,
      d: h.length === 1 ? h[0].name : h.map((x) => shortDate(x.date)).join(", "),
      tone: "warn",
    });
  }

  if (f.power?.homePlugTypes && !f.power.plugTypes.some((p) => f.power!.homePlugTypes!.includes(p))) {
    out.push({ k: "Power", a: "Adapter needed", d: `Type ${f.power.plugTypes.join("/")} · ${f.power.voltage}V`, tone: "warn" });
  }

  if (f.water && f.water.safelyManagedPct < 90) {
    out.push({ k: "Water", a: "Tap water risk", d: `Only ${f.water.safelyManagedPct}% safely managed (WHO)`, tone: "warn" });
  }

  return out;
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Jan 7–15", "Jan 30–Feb 4". */
function shortRange(a: string, b: string): string {
  const [, am, ad] = a.split("-").map(Number);
  const [, bm, bd] = b.split("-").map(Number);
  if (a === b) return `${MON[am - 1]} ${ad}`;
  return am === bm ? `${MON[am - 1]} ${ad}–${bd}` : `${MON[am - 1]} ${ad}–${MON[bm - 1]} ${bd}`;
}
