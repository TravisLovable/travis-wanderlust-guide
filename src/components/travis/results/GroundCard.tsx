import type { GroundItem, OnTheGround } from "@/hooks/useVerifiedTripFacts";

/**
 * "On the ground" overlay. Every word comes from the on-the-ground Edge
 * Function (curated civic rules, US State Department); nothing is generated.
 */
export function GroundCard({ ground }: { ground: OnTheGround | null }) {
  if (!ground) {
    return <Note text="We couldn't check local conditions for this trip right now." />;
  }
  if (ground.items.length === 0) {
    return <Note text="Nothing unusual on the ground for your dates." />;
  }
  return (
    <div className="grid gap-3">
      {ground.items.map((i, n) => (
        <Item key={`${i.kind}-${n}`} item={i} />
      ))}
    </div>
  );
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
        className="font-travis-mono uppercase flex items-center"
        style={{ gap: 8, fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-3)" }}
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

function Note({ text }: { text: string }) {
  return <p style={{ fontSize: 15, lineHeight: 1.5, color: "var(--ink-2)", margin: "4px 6px 8px" }}>{text}</p>;
}
