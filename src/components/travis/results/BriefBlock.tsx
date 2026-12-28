import * as React from "react";
import type { TravisInsights } from "@/types/insights";
import { useAuth } from "@/contexts/AuthContext";

type BriefBlockProps = {
  insights: TravisInsights | null;
  loading: boolean;
  /** True once the verified facts behind the brief are in. */
  factsReady: boolean;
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
 * AI brief + the 2x2 summary grid.
 *
 * The paragraph is the only AI-written text on the page (travis-insights,
 * grounded on verified facts). The tiles under it (SummaryGrid) are NOT AI.
 */
export function BriefBlock({ insights, loading, factsReady, checkedAt }: BriefBlockProps) {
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
      <section className="flex flex-col" style={{ gap: 8, color: "var(--ink)" }}>
        <div className="flex items-baseline justify-between" style={{ gap: 16 }}>
          {kicker("Brief", "var(--signal-ok)")}
          {checkedAt && (
            <span className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)" }}>
              {agoLabel(checkedAt, now)}
            </span>
          )}
        </div>
        {!isAuthenticated && !authLoading ? (
          <p className="font-travis" style={{ fontSize: 15, lineHeight: 1.45, color: "var(--ink-3)", margin: 0 }}>
            <button
              type="button"
              onClick={() => openAuthModal()}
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
            {text ? <Linked text={text} links={insights?.summaryLinks ?? []} /> : "Brief unavailable right now. The facts below are live."}
          </p>
        )}
      </section>
  );
}

/**
 * The brief with form names linked ("Visit Japan Web" → its official site).
 * The server already kept only approved forms' URLs; this renders the first
 * mention of each, and only https links.
 */
function Linked({ text, links }: { text: string; links: { text: string; url: string }[] }) {
  const ok = links.filter((l) => l.text && /^https:\/\//.test(l.url) && text.includes(l.text));
  if (!ok.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let rest = text;
  let key = 0;
  // Earliest mention first, each form once.
  for (const l of [...ok].sort((a, b) => text.indexOf(a.text) - text.indexOf(b.text))) {
    const i = rest.indexOf(l.text);
    if (i < 0) continue;
    out.push(rest.slice(0, i));
    out.push(
      <a key={key++} href={l.url} target="_blank" rel="noopener noreferrer" style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 3 }}>
        {l.text}
      </a>,
    );
    rest = rest.slice(i + l.text.length);
  }
  out.push(rest);
  return <>{out}</>;
}
