import type { GroundItem, OnTheGround } from "@/hooks/useVerifiedTripFacts";

/**
 * "On the ground" overlay: civic items for the trip, each with its official
 * source. Every word here comes from the on-the-ground Edge Function
 * (State Dept, curated civic_rules, elections, Nager.Date); nothing is generated.
 */
export function GroundCard({ ground }: { ground: OnTheGround | null }) {
  if (!ground) {
    return <Empty text="Civic information isn't available for this destination right now." />;
  }
  const items = ground.items.filter((i) => i.overlaps_trip);
  const material = items.filter((i) => i.material);
  const rest = items.filter((i) => !i.material);
  const info = ground.country_info;

  return (
    <div className="grid gap-3">
      {material.length === 0 && (
        <Empty text="Nothing on record that changes your plans for these dates." />
      )}
      {[...material, ...rest].map((i, n) => (
        <Item key={`${i.kind}-${n}`} item={i} />
      ))}

      {info && (info.local_laws.length > 0 || info.safety.length > 0) && (
        <div style={{ padding: "4px 6px 0" }}>
          <Kicker>Also on the State Dept country page</Kicker>
          <p style={{ fontSize: 13, lineHeight: 1.5, color: "var(--ink-2)", margin: "6px 0 0" }}>
            {[...info.local_laws, ...info.safety]
              .map((s) => s.heading)
              .slice(0, 12)
              .join(" · ")}
          </p>
          <Source name={`US Department of State${info.last_updated ? ` · ${info.last_updated}` : ""}`} url={info.source_url} />
        </div>
      )}
    </div>
  );
}

function Item({ item }: { item: GroundItem }) {
  return (
    <div
      style={{
        border: "1px solid var(--hair-strong)",
        borderRadius: 6,
        background: "var(--bg-raised)",
        padding: "12px 14px",
      }}
    >
      <div className="flex items-center" style={{ gap: 8 }}>
        {item.material && (
          <span aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: "var(--signal-ok)", flex: "none" }} />
        )}
        <Kicker>{item.when}</Kicker>
      </div>
      <p style={{ fontSize: 16, lineHeight: 1.35, margin: "6px 0 0", color: "var(--ink)" }}>{item.what}</p>
      <p style={{ fontSize: 14, lineHeight: 1.45, margin: "6px 0 0", color: "var(--ink-2)" }}>{item.impact}</p>
      {item.what_to_do && (
        <p style={{ fontSize: 14, lineHeight: 1.45, margin: "6px 0 0", color: "var(--ink-2)" }}>{item.what_to_do}</p>
      )}
      {item.official_reason && (
        <p style={{ fontSize: 13, lineHeight: 1.45, margin: "8px 0 0", color: "var(--ink-3)" }}>
          Official reason: {item.official_reason}
        </p>
      )}
      <Source name={item.source_name} url={item.source_url} />
    </div>
  );
}

function Source({ name, url }: { name: string; url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="font-travis-mono uppercase inline-block"
      style={{ fontSize: 9, letterSpacing: "0.1em", color: "var(--ink-3)", marginTop: 10, textDecoration: "underline" }}
    >
      Source: {name}
    </a>
  );
}

function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="font-travis-mono uppercase"
      style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-3)" }}
    >
      {children}
    </span>
  );
}

function Empty({ text }: { text: string }) {
  return <p style={{ fontSize: 14, lineHeight: 1.45, color: "var(--ink-2)", margin: "4px 6px" }}>{text}</p>;
}
