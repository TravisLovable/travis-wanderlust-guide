import * as React from "react";
import type { TravisInsights } from "@/types/insights";
import type { VerifiedTripFacts } from "@/hooks/useVerifiedTripFacts";
import { entryVerdict } from "@/lib/entryVerdict";
import { useAuth } from "@/contexts/AuthContext";
import { SectionOverlay } from "./TripSections";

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
  const { isAuthenticated, loading: authLoading, openAuthModal } = useAuth();
  const greeting = insights?.greeting?.trim() ?? "";
  const summary = insights?.summary?.trim() ?? "";
  const text = [greeting, summary].filter(Boolean).join(" ");
  const busy = loading || !facts || authLoading;
  const [expanded, setExpanded] = React.useState(false);
  // Fade + "tap to read" only when the paragraph doesn't fit its space.
  const box = React.useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);

  // Cells are built straight from the verified facts — no AI wording — as a
  // one-glance answer plus a few words of detail. Entry always comes first.
  const all = facts ? factCells(facts) : [];
  const cells: Cell[] = !facts
    ? ["Entry", "Weather", "Currency", "Time"].map((k) => ({ k, a: "", d: "", tone: "plain" }))
    : all.slice(0, 4);

  const paragraph = (
    <p
      className="font-travis"
      style={{
        fontSize: "var(--rs-brief-size, 17px)",
        lineHeight: 1.42,
        letterSpacing: "-0.005em",
        margin: 0,
        color: "rgba(255,255,255,0.75)",
        fontWeight: 400,
        textWrap: "pretty",
      }}
    >
      {text}
    </p>
  );

  return (
    <section className="flex flex-col min-h-0" style={{ color: "var(--ink)", flex: "0 1 auto" }}>
      <div
        className="font-travis-mono uppercase"
        style={{ fontSize: 10, letterSpacing: "0.16em", color: "var(--signal-ok)", marginBottom: 8 }}
      >
        AI brief
      </div>

      {/* The paragraph takes whatever height is left; if it doesn't fit, it
          fades out and a tap opens the full text. */}
      <div ref={box} className="relative min-h-0 overflow-hidden" style={{ flex: "0 1 auto", marginBottom: "var(--rs-gap, 16px)" }}>
        {!isAuthenticated && !authLoading ? (
          <p className="font-travis" style={{ fontSize: 15, lineHeight: 1.45, color: "var(--ink-3)", margin: 0 }}>
            <button
              type="button"
              onClick={openAuthModal}
              className="bg-transparent border-0 p-0 cursor-pointer font-travis underline underline-offset-4"
              style={{ fontSize: 15, color: "var(--ink)" }}
            >
              Sign in
            </button>{" "}
            and Travis writes a brief for this trip, using your passport and home city.
          </p>
        ) : busy && !text ? (
          <div className="grid gap-2">
            {SKELETON_LINE}
            {SKELETON_LINE}
            <span style={{ width: "60%" }}>{SKELETON_LINE}</span>
          </div>
        ) : text ? (
          <div
            role="button"
            tabIndex={0}
            onClick={() => setExpanded(true)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setExpanded(true)}
            className="block w-full h-full text-left cursor-pointer"
            aria-label="Read the full brief"
            style={
              clipped
                ? {
                    maskImage: "linear-gradient(to bottom, black calc(100% - 28px), transparent)",
                    WebkitMaskImage: "linear-gradient(to bottom, black calc(100% - 28px), transparent)",
                  }
                : undefined
            }
          >
            {paragraph}
          </div>
        ) : (
          <p className="font-travis" style={{ fontSize: 15, color: "var(--ink-4)", margin: 0 }}>
            Brief unavailable right now. The facts below are live.
          </p>
        )}
      </div>

      <div
        className="grid grid-cols-2"
        style={{ border: "1px solid var(--hair)", borderRadius: 4, background: "var(--bg-inset)" }}
      >
        {cells.map((c, i) => (
          <div
            key={c.k}
            style={{
              padding: "var(--rs-cell-pad, 12px 14px)",
              borderRight: i % 2 === 0 ? "1px solid var(--hair)" : 0,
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
                  className="font-travis truncate"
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
                    className="font-travis truncate"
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

      <SectionOverlay open={expanded} onClose={() => setExpanded(false)} title="AI brief">
        <div style={{ padding: "4px 6px 6px" }}>{paragraph}</div>
      </SectionOverlay>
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
