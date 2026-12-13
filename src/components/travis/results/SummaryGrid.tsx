import type { VerifiedTripFacts } from "@/hooks/useVerifiedTripFacts";
import { entryVerdict } from "@/lib/entryVerdict";
import { useTempUnit, type TempUnit } from "@/lib/tempUnit";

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
export function SummaryGrid({ facts }: { facts: VerifiedTripFacts | null }) {
  const unit = useTempUnit();
  const cells: Cell[] = !facts
    ? ["Entry", "Weather", "Currency", "Time"].map((k) => ({ k, a: "", d: "", tone: "plain" }))
    : fillGrid(facts, unit);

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
          {!facts ? (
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
            </>
          )}
        </div>
      ))}
    </div>
  );
}

type Tone = "ok" | "warn" | "plain";
type Cell = { k: string; a: string; d: string; tone: Tone };
const TONE: Record<Tone, string> = {
  ok: "var(--signal-ok)",
  warn: "var(--signal-warn)",
  plain: "var(--ink)",
};

const shortDate = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * Always 4 tiles when the data allows: the decision-relevant cells first, then
 * the next most relevant ones in place of any that have nothing to show
 * (e.g. Time with no difference, Weather with no forecast days left).
 */
export function fillGrid(f: VerifiedTripFacts, unit: TempUnit): Cell[] {
  const out = factCells(f, unit);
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
function factCells(f: VerifiedTripFacts, unit: TempUnit): Cell[] {
  const out: Cell[] = [];

  const v = entryVerdict(f.entry);
  out.push({ k: "Entry", a: v.headline, d: v.sub, tone: v.actionNeeded ? "warn" : "ok" });

  if (f.weather) {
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
        d: snow ? `Snow on ${snow} of ${days.length} days` : wet ? `Rain on ${wet} of ${days.length} days` : "Dry",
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
    const r = f.currency.perUSD;
    const amount = r >= 100 ? Math.round(r).toLocaleString("en-US") : r >= 10 ? r.toFixed(1) : r.toFixed(2);
    // "$1 = COP 3,506": the ISO code when the local symbol is also "$" (pesos, CAD, AUD…).
    const a = sym && sym.includes("$") && f.currency.code !== "USD"
      ? `$1 = ${f.currency.code} ${amount}`
      : sym && sym !== f.currency.code ? `$1 = ${sym}${amount}` : `$1 = ${amount} ${f.currency.code}`;
    out.push({ k: "Currency", a, d: f.currency.name, tone: "plain" });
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
