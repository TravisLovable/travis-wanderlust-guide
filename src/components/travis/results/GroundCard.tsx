import type * as React from "react";
import type { Breaking, BreakingPart, GroundItem, OnTheGround } from "@/hooks/useVerifiedTripFacts";

/**
 * "On the ground" overlay: political, city and government matters only
 * (elections, protests, strikes, government actions, advisories, curfews,
 * civic rules such as ley seca, city or airport closures), for this city and
 * these dates. Festival seasons are in Events and weather seasons in Weather.
 * Scheduled items come from the on-the-ground Edge Function (curated civic
 * rules, US and UK advisories); live items from the news and official-sites
 * check (groundLive.ts), worded by code: what, where, when, source.
 */
export function GroundCard({ ground }: { ground: OnTheGround | null }) {
  if (!ground) {
    return <Note text="We couldn't check local conditions for this trip right now." />;
  }
  const items = ground.items.filter((i) => (i.section ?? "ground") === "ground");
  const breaking = ground.breaking ?? null;
  if (items.length === 0 && !breaking && ground.live_pending) {
    return (
      <div style={{ margin: "4px 6px 8px" }}>
        <p style={{ fontSize: 17, lineHeight: 1.4, color: "var(--ink-2)", margin: 0 }}>Checking news and official sites…</p>
        <CheckedLine ground={ground} style={{ margin: "6px 0 0" }} />
      </div>
    );
  }
  if (items.length === 0 && !breaking && ground.live_failed) {
    return (
      <div style={{ margin: "4px 6px 8px" }}>
        <p style={{ fontSize: 17, lineHeight: 1.4, color: "var(--ink)", margin: 0 }}>
          {/* Airports checked (the checked line names them): only the news failed. */}
          {(ground.checked_sources ?? []).some((x) => /^flight data|^FAA/.test(x)) ? "Couldn't check the news just now." : "Couldn't check the news and airports just now."}
        </p>
        <p style={{ fontSize: 15, lineHeight: 1.45, color: "var(--ink-2)", margin: "6px 0 0" }}>
          Nothing in official advisories for your trip. We'll check again; look up your flight with the airline before you go.
        </p>
        <CheckedLine ground={ground} style={{ margin: "6px 0 0" }} />
      </div>
    );
  }
  if (items.length === 0 && !breaking) {
    return (
      <div style={{ margin: "4px 6px 8px" }}>
        <p style={{ fontSize: 17, lineHeight: 1.4, color: "var(--ink)", margin: 0 }}>Nothing affecting your trip.</p>
        <CheckedLine ground={ground} style={{ margin: "6px 0 0" }} />
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      {breaking && <BreakingSection b={breaking} />}
      {items.map((i, n) => (
        <Item key={`${i.kind}-${n}`} item={i} />
      ))}
      {ground.live_failed && (
        <p className="font-travis" style={{ fontSize: 12, lineHeight: 1.45, color: "var(--ink-2)", margin: "0 2px" }}>
          Couldn't check the news{ground.live_failed_places?.length ? ` for ${ground.live_failed_places.join(", ")}` : ""} just now; there may be more.
        </p>
      )}
      <CheckedLine ground={ground} style={{ margin: "0 2px" }} />
    </div>
  );
}

/** "Checked US State Dept, UK government, local rules and elections · 3 hr ago". */
function CheckedLine({ ground, style }: { ground: OnTheGround; style: React.CSSProperties }) {
  const text = checkedLine(ground.checked_sources ?? [], ground.checked_at ?? null);
  if (!text) return null;
  return <p className="font-travis" style={{ fontSize: 12, lineHeight: 1.45, color: "var(--ink-3)", ...style }}>{text}</p>;
}

function checkedLine(sources: string[], iso: string | null, now = Date.now()): string | null {
  const when = iso ? ago(iso, now) : null;
  if (!sources.length) return when ? `Checked ${when}` : null;
  return `Checked ${sources.join(", ")}${when ? ` · ${when}` : ""}`;
}

/** "just now" / "12 min ago" / "3 hr ago". */
function ago(iso: string, now: number): string | null {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  if (!Number.isFinite(m)) return null;
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return `${h} hr${h === 1 ? "" : "s"} ago`;
}
function Item({ item }: { item: GroundItem }) {
  const p = { fontSize: 15, lineHeight: 1.5, margin: "8px 0 0", color: "var(--ink-2)" } as const;
  return (
    <article
      style={{
        border: "1px solid var(--hair-strong)",
        borderRadius: 6,
        background: "var(--bg-raised)",
        padding: "14px 16px",
      }}
    >
      <div
        className="font-travis flex items-center"
        style={{ gap: 8, fontSize: 12.5, color: "var(--ink-3)" }}
      >
        {item.dot && (
          <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: "var(--signal-ok)", flex: "none" }} />
        )}
        {item.when}
      </div>
      <h3 style={{ fontSize: 18, lineHeight: 1.3, fontWeight: 500, margin: "8px 0 0", color: "var(--ink)" }}>
        {item.headline}
      </h3>
      <p style={p}>{item.body}</p>
      {item.why && <p style={p}>{item.why}</p>}
      {item.what_to_do && <p style={{ ...p, color: "var(--ink)" }}>{item.what_to_do}</p>}
      <a
        href={item.source_url}
        target="_blank"
        rel="noopener noreferrer"
        style={{ display: "inline-block", fontSize: 13, marginTop: 10, color: "var(--ink-3)", textDecoration: "underline" }}
      >
        Source: {item.source_name}
      </a>
    </article>
  );
}

/**
 * Breaking: the disruption story, complete, from reported sources only.
 * What happened, the outlook (official statements), the traveler's places
 * (advisories, conditions at trip airports and cities), flights. Each line
 * links its sources: the news for the story, the FAA for flights, the State
 * Dept and embassy for advisories.
 */
function BreakingSection({ b }: { b: Breaking }) {
  const rows: [string, BreakingPart[]][] = [
    ["What happened", [b.story]],
    ["Outlook", b.outlook],
    ["Your places", b.places],
    ["Flights", b.flights],
  ];
  return (
    <article
      aria-label="Breaking"
      style={{ border: "1px solid var(--hair-strong)", borderRadius: 6, background: "var(--bg-raised)", padding: "14px 16px" }}
    >
      <div className="font-travis flex items-center" style={{ gap: 8, fontSize: 12.5, color: "var(--ink-3)" }}>
        <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: "var(--signal-ok)", flex: "none" }} />
        Breaking · {b.when}
      </div>
      <h3 style={{ fontSize: 18, lineHeight: 1.3, fontWeight: 500, margin: "8px 0 0", color: "var(--ink)" }}>{b.headline}</h3>
      {rows.filter(([, parts]) => parts.length).map(([label, parts]) => (
        <section key={label} style={{ marginTop: 12 }}>
          <div className="font-travis" style={{ fontSize: 12, letterSpacing: 0.2, color: "var(--ink-3)", textTransform: "uppercase" }}>{label}</div>
          <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0" }}>
            {parts.map((p, n) => (
              <li key={n} style={{ fontSize: 15, lineHeight: 1.45, color: "var(--ink-2)", marginTop: n ? 6 : 0 }}>
                {p.text}.{" "}
                {p.sources.map((src, k) => (
                  <a
                    key={k}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ fontSize: 13, color: "var(--ink-3)", textDecoration: "underline", marginRight: 6 }}
                  >
                    {src.name}
                  </a>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}

function Note({ text }: { text: string }) {
  return <p style={{ fontSize: 15, lineHeight: 1.5, color: "var(--ink-2)", margin: "4px 6px 8px" }}>{text}</p>;
}
