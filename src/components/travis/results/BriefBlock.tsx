import * as React from "react";
import type { TravisInsights } from "@/types/insights";
import type { BeforeYouGoItem } from "@/lib/beforeYouGo";
import { useAuth } from "@/contexts/AuthContext";

type BriefBlockProps = {
  insights: TravisInsights | null;
  loading: boolean;
  /** True once the verified facts behind the brief and the list are in. */
  factsReady: boolean;
  /** "Before you go" lines, derived from verified facts (see lib/beforeYouGo). */
  items: BeforeYouGoItem[];
  /** When the verified facts were fetched. */
  checkedAt: number | null;
};

const SKELETON_LINE = (
  <span
    aria-hidden
    className="travis-sweep"
    style={{
      display: "block",
      width: "100%",
      height: 14,
      background: "var(--bg-inset)",
      borderRadius: 3,
    }}
  />
);

function agoLabel(at: number, now: number): string {
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return "Checked just now";
  if (m < 60) return `Checked ${m} min ago`;
  const h = Math.floor(m / 60);
  return `Checked ${h} hr${h === 1 ? "" : "s"} ago`;
}

/**
 * AI brief + "Before you go".
 *
 * The paragraph is the only AI-written text on the page (travis-insights,
 * grounded on verified facts). The list below it is NOT AI: each line is
 * derived from the same verified facts by lib/beforeYouGo.
 */
export function BriefBlock({ insights, loading, factsReady, items, checkedAt }: BriefBlockProps) {
  const { isAuthenticated, loading: authLoading, openAuthModal } = useAuth();
  const text = [insights?.greeting?.trim(), insights?.summary?.trim()].filter(Boolean).join(" ");
  const busy = loading || !factsReady || authLoading;

  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const kicker = (label: string, color = "var(--ink-3)") => (
    <div className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: "0.16em", color }}>
      {label}
    </div>
  );

  return (
    <>
      <section className="flex flex-col" style={{ gap: 8, color: "var(--ink)" }}>
        <div className="flex items-baseline justify-between" style={{ gap: 16 }}>
          {kicker("AI brief", "var(--signal-ok)")}
          {checkedAt && (
            <span className="font-travis-mono" style={{ fontSize: 10, letterSpacing: "0.06em", color: "var(--ink-4)" }}>
              {agoLabel(checkedAt, now)}
            </span>
          )}
        </div>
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
          <div className="grid" style={{ gap: 8 }}>
            {SKELETON_LINE}
            <span style={{ width: "70%" }}>{SKELETON_LINE}</span>
          </div>
        ) : (
          <p
            className="font-travis"
            style={{
              fontSize: "var(--rs-brief-size, 17px)",
              lineHeight: 1.42,
              letterSpacing: "-0.005em",
              margin: 0,
              color: text ? "rgba(255,255,255,0.78)" : "var(--ink-4)",
              textWrap: "pretty",
            }}
          >
            {text || "Brief unavailable right now. The checks below are live."}
          </p>
        )}
      </section>

      <section aria-label="Before you go" className="flex flex-col" style={{ gap: 8 }}>
        {kicker("Before you go")}
        {!factsReady ? (
          <div className="grid" style={{ gap: 16, paddingTop: 8 }}>
            {SKELETON_LINE}
            {SKELETON_LINE}
          </div>
        ) : items.length ? (
          <ul className="m-0 p-0 list-none" style={{ borderTop: "1px solid var(--hair)" }}>
            {items.map((it) => (
              <li
                key={it.key}
                className="font-travis flex"
                style={{
                  gap: 16,
                  padding: "var(--rs-row-pad, 16px) 0",
                  borderBottom: "1px solid var(--hair)",
                  fontSize: "var(--rs-list-size, 15px)",
                  lineHeight: 1.4,
                  color: "var(--ink)",
                }}
              >
                <span
                  aria-hidden
                  style={{
                    flex: "none",
                    width: 6,
                    height: 6,
                    marginTop: "0.6em",
                    borderRadius: 999,
                    background: "var(--signal-ok)",
                  }}
                />
                <span>{it.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="font-travis" style={{ fontSize: 15, color: "var(--ink-2)", margin: 0 }}>
            Nothing to sort out for these dates.
          </p>
        )}
      </section>
    </>
  );
}
