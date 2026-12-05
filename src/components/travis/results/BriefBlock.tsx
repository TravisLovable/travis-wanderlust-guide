import * as React from "react";
import type { TravisInsights } from "@/types/insights";
import type { VerifiedTripFacts } from "@/hooks/useVerifiedTripFacts";
import { entryVerdict } from "@/lib/entryVerdict";

type BriefBlockProps = {
  insights: TravisInsights | null;
  loading: boolean;
  /** Verified facts the brief was grounded on (null while still collecting). */
  facts?: VerifiedTripFacts | null;
};

const SKELETON_LINE = (
  <span
    aria-hidden
    className="travis-sweep"
    style={{
      display: "inline-block",
      width: "100%",
      height: 14,
      background: "var(--bg-inset)",
      borderRadius: 3,
    }}
  />
);

/**
 * AI Brief — single-paragraph memo plus a 4-cell micro-brief grid.
 *
 * Wired to useTravisInsights via the `insights` prop (passed in from
 * ResultsPage so we don't double-fetch). The paragraph uses
 * `insights.greeting` (the synthesizing one-liner). The 4-cell grid
 * exposes the four topic insights that map cleanly to the design's
 * "Entry / Weather / Health / Logistics" headers.
 *
 * No mock data — if a topic insight is missing, the cell renders a
 * skeleton or "—" rather than the design's example strings.
 */
export function BriefBlock({ insights, loading, facts }: BriefBlockProps) {
  const greeting = insights?.greeting?.trim() ?? "";
  const summary = insights?.summary?.trim() ?? "";
  const busy = loading || !facts;

  // Cells are built straight from the verified facts — no AI wording — as a
  // one-glance answer plus a few words of detail. Entry always comes first.
  const all = facts ? factCells(facts) : [];
  const cells: Cell[] = busy
    ? ["Entry", "Weather", "Currency", "Time"].map((k) => ({ k, a: "", d: "", tone: "plain" }))
    : all.slice(0, 4);

  return (
    <section
      className="px-5 md:px-8 py-8 md:py-12"
      style={{ background: "var(--bg)", color: "var(--ink)" }}
    >
      <div className="max-w-[1180px] mx-auto w-full grid grid-cols-1 md:grid-cols-[220px_1fr] gap-6 md:gap-12">
        <div>
          <div
            className="font-travis-mono uppercase"
            style={{
              fontSize: 10,
              letterSpacing: "0.16em",
              color: "var(--signal-ok)",
              marginBottom: 8,
            }}
          >
            AI brief
          </div>
          <p
            className="font-travis"
            style={{
              fontSize: 12,
              color: "var(--ink-3)",
              lineHeight: 1.55,
              maxWidth: 220,
            }}
          >
            What Travis would tell a colleague in one paragraph.
          </p>
        </div>

        <div>
          <p
            className="font-travis"
            style={{
              fontSize: "clamp(17px, 2.6vw, 22px)",
              lineHeight: 1.45,
              letterSpacing: "-0.005em",
              margin: "0 0 22px 0",
              color: "rgba(255,255,255,0.75)",
              fontWeight: 400,
              textWrap: "pretty",
            }}
          >
            {busy && !greeting ? (
              <span className="inline-block w-full">{SKELETON_LINE}</span>
            ) : greeting ? (
              <>
                {greeting}
                {summary && <> {summary}</>}
              </>
            ) : (
              <span style={{ color: "var(--ink-4)" }}>
                Brief unavailable. Travis will retry on next page load.
              </span>
            )}
          </p>

          <div
            className="grid grid-cols-2 md:grid-cols-4"
            style={{
              border: "1px solid var(--hair)",
              borderRadius: 4,
              background: "var(--bg-inset)",
            }}
          >
            {cells.map((c, i) => (
              <div
                key={c.k}
                style={{
                  padding: "14px 18px",
                  borderRight:
                    i < cells.length - 1 ? "1px solid var(--hair)" : 0,
                  borderBottom:
                    cells.length > 2 && i < 2 ? "1px solid var(--hair)" : 0,
                }}
                className="md:border-b-0"
              >
                <div
                  className="font-travis-mono uppercase"
                  style={{
                    fontSize: 9,
                    letterSpacing: "0.16em",
                    color: "var(--ink-3)",
                    marginBottom: 6,
                  }}
                >
                  {c.k}
                </div>
                {busy ? (
                  SKELETON_LINE
                ) : (
                  <>
                    <div
                      className="font-travis"
                      style={{
                        fontSize: 17,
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
        </div>
      </div>
    </section>
  );
}

type Tone = "ok" | "warn" | "plain";
type Cell = { k: string; a: string; d: string; tone: Tone };
const TONE: Record<Tone, string> = {
  ok: "var(--signal-ok)",
  warn: "var(--signal-warn)",
  plain: "var(--ink)",
};

function readUnit(): "C" | "F" {
  try {
    return window.localStorage.getItem("travis.tempUnit") === "F" ? "F" : "C";
  } catch {
    return "C";
  }
}

const shortDate = (iso: string) =>
  new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** Verified facts → at most ~7 one-glance cells, most decision-relevant first. */
function factCells(f: VerifiedTripFacts): Cell[] {
  const out: Cell[] = [];

  const v = entryVerdict(f.entry);
  out.push({ k: "Entry", a: v.headline, d: v.sub, tone: v.actionNeeded ? "warn" : "ok" });

  if (f.weather) {
    const days = f.weather.tripDaysInForecast;
    if (days.length) {
      const F = readUnit() === "F";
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
    const a = sym && sym !== f.currency.code ? `$1 = ${sym}${amount}` : `$1 = ${amount} ${f.currency.code}`;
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
