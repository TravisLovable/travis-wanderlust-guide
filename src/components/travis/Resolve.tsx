import * as React from "react";
import { Topbar } from "./Topbar";
import { MobileHeader } from "./MobileHeader";
import { GlobePanel } from "./Globe";
import { CheckIcon } from "./IconSet";
import { useMediaQuery } from "@/hooks/useMediaQuery";

type ResolveProps = {
  /** Destination display name, e.g. "Lisbon" or "Lisbon, Portugal". */
  destination: string;
  /** Destination latitude/longitude for the globe arc. */
  destLatLng: [number, number];
  /** Optional 3-letter destination code shown in the corner readout. */
  destCode?: string;
  /** Optional 3-letter origin code shown in the corner readout. */
  originCode?: string;
  /** Home coordinates for the globe arc; omitted → no origin pin. */
  originLatLng?: [number, number] | null;
  /** ISO checkin / checkout. Rendered as a human-readable range. */
  checkin: string;
  checkout: string;
  /** Passport country (display label). */
  passport?: string;
  /** Fires when the timeline finishes its hold. */
  onDone: () => void;
};

// What the results page actually checks, in display order. Destination-neutral:
// no region-specific schemes (ETIAS etc.) that may not apply to this trip.
const STEPS = [
  "Entry rules",
  "CDC health guidance",
  "Weather forecast",
  "Airport → city",
  "Exchange rate",
  "Public holidays",
  "Local time",
  "Emergency numbers",
];

const TOTAL_MS = 8600;
const HOLD_MS = 1400;

export function Resolve({
  destination,
  destLatLng,
  destCode = "DEST",
  originCode = "—",
  originLatLng,
  checkin,
  checkout,
  passport = "US",
  onDone,
}: ResolveProps) {
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const [t, setT] = React.useState(0);
  // Real wall-clock time on this screen (keeps counting through the hold).
  const [elapsedMs, setElapsedMs] = React.useState(0);
  React.useEffect(() => {
    const start = performance.now();
    const id = window.setInterval(() => setElapsedMs(performance.now() - start), 100);
    return () => window.clearInterval(id);
  }, []);

  React.useEffect(() => {
    let raf: number;
    const start = performance.now();
    const ease = (x: number) => 1 - Math.pow(1 - x, 2.2);
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / TOTAL_MS);
      setT(ease(p));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  React.useEffect(() => {
    if (t < 1) return;
    const id = window.setTimeout(onDone, HOLD_MS);
    return () => window.clearTimeout(id);
  }, [t, onDone]);

  const doneCount = React.useMemo(() => {
    let count = 0;
    for (let i = 0; i < STEPS.length; i++) {
      if (t >= (i + 1) / STEPS.length - 0.004) count++;
    }
    return count;
  }, [t]);
  const currentIdx = Math.min(STEPS.length - 1, Math.floor(t * STEPS.length));
  const progress = t;
  const elapsed = (elapsedMs / 1000).toFixed(1);

  const [city, country] = destination.split(",").map((s) => s.trim());
  const dateRange = formatDateRange(checkin, checkout);

  return (
    <div
      className="min-h-screen w-full font-travis"
      style={{ background: "var(--bg)", color: "var(--ink)" }}
    >
      <Topbar
        context={{ clockLocal: localClock(), passport, home: originCode }}
      />

      {/* Mobile header — same persistent row as the homepage. */}
      <MobileHeader passport={passport} origin={originCode} />

      <div
        className="max-w-[1180px] mx-auto w-full grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-20 px-5 md:px-6 pt-4 md:pt-[60px] pb-4 md:pb-[60px]"
      >
        {/* Left: state + progress + globe */}
        <div>
          <div
            className="font-travis-mono uppercase"
            style={{
              fontSize: 10,
              letterSpacing: "0.16em",
              color: "var(--ink-4)",
              marginBottom: 14,
            }}
          >
            Resolving
          </div>

          <div
            className="font-travis-display uppercase"
            style={{
              fontWeight: 500,
              fontSize: "clamp(40px, 8vw, 70px)",
              letterSpacing: "-0.035em",
              lineHeight: 0.95,
              marginBottom: 6,
              color: "rgba(255,255,255,0.92)",
            }}
          >
            {city.toUpperCase()}
            {country && (
              <>
                <span style={{ color: "var(--ink-4)" }}>,</span>{" "}
                <span style={{ fontWeight: 500, fontSize: "0.74em" }}>
                  {country.toUpperCase()}
                </span>
              </>
            )}
          </div>

          <div
            className="font-travis"
            style={{
              color: "rgba(255,255,255,0.5)",
              fontSize: 13,
              marginBottom: 12,
            }}
          >
            {dateRange} · {passport} passport
          </div>

          <div style={{ marginBottom: 12 }}>
            <div
              className="grid font-travis-mono"
              style={{
                gridTemplateColumns: "auto 1fr auto",
                gap: 14,
                alignItems: "center",
                fontSize: 11,
                letterSpacing: "0.12em",
                color: "var(--ink-2)",
                marginBottom: 8,
              }}
            >
              <span style={{ color: "var(--ink)" }}>{originCode}</span>
              <span
                style={{
                  textAlign: "center",
                  fontSize: 10,
                  color: "var(--ink-3)",
                }}
              >
                {doneCount}/{STEPS.length} CHECKED · {elapsed}S
              </span>
              <span style={{ color: "var(--ink)" }}>{destCode}</span>
            </div>
            <div
              style={{
                position: "relative",
                height: 2,
                background: "var(--hair)",
              }}
            >
              <div
                style={{
                  width: `${progress * 100}%`,
                  height: "100%",
                  background: "var(--signal-ok)",
                  transition: "width 60ms linear",
                }}
              />
              <div
                style={{
                  position: "absolute",
                  top: "50%",
                  left: `${progress * 100}%`,
                  transform: "translate(-50%, -50%)",
                  width: 8,
                  height: 8,
                  borderRadius: 99,
                  background: "var(--signal-ok)",
                  boxShadow: "0 0 0 4px color-mix(in oklch, var(--signal-ok) 18%, transparent)",
                }}
              />
            </div>
          </div>

          <GlobePanel
            dest={destLatLng}
            origin={originLatLng ?? undefined}
            originLabel={originCode.toUpperCase()}
            destLabel={`${destCode} · ${city.toUpperCase()}`}
            size={isDesktop ? 380 : 330}
          />

          {/* Callout — sits directly under the globe; ledger flows beneath as the tail. */}
          <div
            style={{
              marginTop: 14,
              padding: "12px 14px",
              background: "var(--bg-inset)",
              border: "1px solid var(--hair)",
              borderRadius: 4,
              display: "flex",
              alignItems: "flex-start",
              gap: 12,
            }}
          >
            <span
              className="travis-pulse"
              style={{
                width: 6,
                height: 6,
                borderRadius: 99,
                background: "var(--signal-ok)",
                marginTop: 6,
                flexShrink: 0,
              }}
            />
            <div
              className="font-travis"
              style={{ fontSize: 12, color: "var(--ink-2)", lineHeight: 1.55 }}
            >
              Checking entry rules for your {passport} passport, CDC health guidance and the
              forecast for {city} from{" "}
              <span className="font-travis-mono" style={{ color: "var(--ink)" }}>
                {formatShortDate(checkin)}
              </span>
              . You'll see answers, not a dashboard.
            </div>
          </div>
        </div>

        {/* Right: ledger — desktop only; mobile is globe + callout (no ledger). */}
        <div className="hidden md:block">
          <div
            className="font-travis-mono uppercase"
            style={{
              fontSize: 9,
              letterSpacing: "0.14em",
              color: "rgba(255,255,255,0.3)",
              marginBottom: 12,
            }}
          >
            Resolver ledger
          </div>

          <div className="font-travis-mono" style={{ fontSize: 12, color: "var(--ink-2)" }}>
            {STEPS.map((s, i) => {
              const isDone = i < doneCount;
              const isCurrent = !isDone && i === currentIdx;
              const isPending = !isDone && !isCurrent;
              return (
                <div
                  key={s}
                  className={isCurrent ? "travis-fade" : ""}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "22px 1fr auto",
                    gap: 12,
                    alignItems: "center",
                    padding: "5px 0",
                    borderBottom: "1px solid var(--hair)",
                    opacity: isPending ? 0.3 : 1,
                    transition: "opacity 0.3s",
                  }}
                >
                  <span style={{ color: "var(--ink-4)", fontSize: 10 }}>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <span
                    className="truncate"
                    style={{
                      color: isDone
                        ? "var(--ink-2)"
                        : isCurrent
                          ? "var(--ink)"
                          : "var(--ink-3)",
                      fontSize: 12.5,
                    }}
                  >
                    {s}
                  </span>
                  <span
                    style={{
                      fontSize: 10,
                      letterSpacing: "0.1em",
                      color: isDone
                        ? "var(--signal-ok)"
                        : isCurrent
                          ? "var(--signal-warn)"
                          : "var(--ink-4)",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    {isDone && (
                      <>
                        <CheckIcon width={11} height={11} />
                        DONE
                      </>
                    )}
                    {isCurrent && (
                      <>
                        <span
                          className="travis-pulse"
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 99,
                            background: "var(--signal-warn)",
                          }}
                        />
                        CHECKING
                      </>
                    )}
                    {isPending && "QUEUED"}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function formatDateRange(checkin: string, checkout: string): string {
  if (!checkin || !checkout) return "";
  if (checkin === checkout) return formatShortDate(checkin);
  return `${formatShortDate(checkin)} → ${formatShortDate(checkout)}`;
}

function formatShortDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function localClock(): string {
  const now = new Date();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone.split("/").pop() ?? "";
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return tz ? `${hh}:${mm} ${tz}` : `${hh}:${mm}`;
}
