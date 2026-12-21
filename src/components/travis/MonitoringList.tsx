import * as React from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useMonitoredTrips, type MonitoredTrip } from "@/hooks/useMonitoredTrips";
import { useTexting } from "@/hooks/useTexting";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ChevronDownIcon } from "./IconSet";
import { MonitorToggle } from "./MonitorToggle";

type MonitoringListProps = {
  /** Opens the results page for this trip's destination and dates. */
  onPick: (trip: MonitoredTrip) => void;
};

type StatusKind = "cleared" | "note" | "blocker" | "idle";

const STATUS_COLOR: Record<StatusKind, string> = {
  cleared: "var(--signal-ok)",
  note: "var(--signal-warn)",
  blocker: "var(--signal-stop)",
  idle: "var(--ink-3)",
};

/** A single monitored destination as the row renders it. */
type RowVM = {
  key: string;
  flag: string;
  title: string;
  /** Mono secondary line — the trip's dates. */
  meta: string;
  statusKind: StatusKind;
  statusLabel: string;
  onPick?: () => void;
};

/**
 * Logged-out preview rows. These are illustrative, not real monitoring — the
 * sign-in CTA below them is the conversion path. Day counts match each range.
 */
const MOCK_ROWS: RowVM[] = [
  {
    key: "lisbon",
    flag: "🇵🇹",
    title: "Lisbon, Portugal",
    meta: "May 7 → May 21",
    statusKind: "cleared",
    statusLabel: "Clear to enter · 14 days",
  },
  {
    key: "tokyo",
    flag: "🇯🇵",
    title: "Tokyo, Japan",
    meta: "Jun 15 → Jun 24",
    statusKind: "cleared",
    statusLabel: "Visa-free · 9 days",
  },
  {
    key: "mexico-city",
    flag: "🇲🇽",
    title: "Mexico City, Mexico",
    meta: "Aug 3 → Aug 10",
    statusKind: "note",
    statusLabel: "Tourist card · 7 days",
  },
  {
    key: "reykjavik",
    flag: "🇮🇸",
    title: "Reykjavik, Iceland",
    meta: "Sep 12 → Sep 19",
    statusKind: "note",
    statusLabel: "ETIAS required · 7 days",
  },
];

export function MonitoringList({ onPick }: MonitoringListProps) {
  const { isAuthenticated, loading: authLoading, openAuthModal } = useAuth();
  const { rows, loading, error, setStatus, remove } = useMonitoredTrips();
  const [collapsed, setCollapsed] = React.useState(false);
  const { connected, link, openMessages, finishSetup } = useTexting();
  const sectionRef = React.useRef<HTMLElement>(null);

  // The LIVE chip links here (/#monitoring): open the list and bring it into view.
  React.useEffect(() => {
    const go = () => {
      if (window.location.hash !== "#monitoring") return;
      setCollapsed(false);
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);

  // Turning a trip on while texts are off opens Messages, same as Monitor this trip.
  const toggle = (trip: MonitoredTrip, on: boolean) => {
    if (on && !connected) {
      if (link) openMessages(link);
      else finishSetup();
    }
    setStatus(trip.id, on ? "watching" : "paused");
  };

  const realRows = rows;

  const busy = authLoading || loading;
  const count = busy ? 0 : !isAuthenticated ? MOCK_ROWS.length : realRows.length;

  return (
    <section
      id="monitoring"
      ref={sectionRef}
      className="mt-16 md:mt-24 pt-7 border-t border-travis-hair scroll-mt-20"
      style={{ borderColor: "var(--hair)" }}
    >
      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-8 md:gap-12">
        <div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="flex items-center gap-1.5 bg-transparent border-0 cursor-pointer font-travis-mono uppercase p-0"
            style={{ fontSize: 9, letterSpacing: "0.16em" }}
          >
            <span style={{ color: "rgba(255,255,255,0.32)" }}>Monitoring</span>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span style={{ color: "var(--ink-3)" }}>{count}</span>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span style={{ color: "var(--ink-3)" }}>{collapsed ? "Show" : "Hide"}</span>
            <ChevronDownIcon
              width={9}
              height={9}
              style={{
                color: "var(--ink-3)",
                transform: collapsed ? "none" : "rotate(180deg)",
              }}
            />
          </button>
          <p
            className="font-travis mt-3"
            style={{
              fontSize: 12,
              color: "var(--ink-3)",
              lineHeight: 1.5,
              maxWidth: 200,
            }}
          >
            Travis will flag changes before they affect your trip.
          </p>
        </div>

        {!collapsed && (
          <div>
            {busy ? (
              <StateRow label="Loading…" />
            ) : !isAuthenticated ? (
              <>
                <RowList rows={MOCK_ROWS} />
                <EmptyState
                  label="Sign in to track destinations"
                  cta={{ label: "Get started", onClick: openAuthModal }}
                />
              </>
            ) : error ? (
              <StateRow label={`Error · ${error}`} tone="warn" />
            ) : realRows.length === 0 && connected ? (
              <StateRow label="No trips monitored yet. Search a destination, or text Travis your flight." />
            ) : realRows.length === 0 ? (
              <EmptyState
                label="Turn on texts so Travis can watch your trips"
                note="Opens Messages with a text to Travis. Sending it turns on alerts. Msg & data rates may apply. Reply STOP anytime."
                cta={{ label: "Turn on texts", onClick: finishSetup }}
              />
            ) : (
              <div>
                {realRows.map((trip) => (
                  <TripRow
                    key={trip.id}
                    trip={trip}
                    connected={connected}
                    onPick={() => onPick(trip)}
                    onToggle={(on) => toggle(trip, on)}
                    onRemove={() => remove(trip)}
                    onFinishSetup={finishSetup}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function RowList({ rows }: { rows: RowVM[] }) {
  return (
    <div>
      {rows.map((row) => (
        <Row key={row.key} row={row} />
      ))}
    </div>
  );
}

function Row({ row }: { row: RowVM }) {
  const interactive = !!row.onPick;
  const Tag = interactive ? "button" : "div";
  return (
    <Tag
      {...(interactive ? { type: "button" as const, onClick: row.onPick } : {})}
      className={[
        "w-full text-left bg-transparent border-0 transition-colors",
        interactive ? "cursor-pointer hover:bg-white/[0.02]" : "",
      ].join(" ")}
      style={{
        display: "block",
        padding: "16px 0",
        borderBottom: "1px solid rgba(255,255,255,0.06)",
      }}
    >
      <div className="flex items-center gap-2.5">
        <span style={{ fontSize: 18, opacity: 0.9, lineHeight: 1 }}>{row.flag}</span>
        <span
          className="font-travis flex-1 truncate"
          style={{ fontSize: 15, fontWeight: 500, color: "var(--ink)" }}
        >
          {row.title}
        </span>
      </div>
      <div
        className="flex items-center justify-between gap-3 mt-1.5"
        style={{ paddingLeft: 28 }}
      >
        <span
          className="font-travis-mono shrink-0"
          style={{ fontSize: 11, letterSpacing: "0.04em", color: "var(--ink-3)" }}
        >
          {row.meta}
        </span>
        <span
          className="font-travis inline-flex items-center gap-1.5 min-w-0"
          style={{ fontSize: 11, color: "var(--ink-2)" }}
        >
          <span
            aria-hidden
            className="shrink-0"
            style={{
              width: 6,
              height: 6,
              borderRadius: 99,
              background: STATUS_COLOR[row.statusKind],
              display: "inline-block",
            }}
          />
          <span className="truncate">{row.statusLabel}</span>
        </span>
      </div>
    </Tag>
  );
}

function EmptyState({
  label,
  note,
  cta,
}: {
  label: string;
  /** Small print under the button (e.g. texting consent). */
  note?: string;
  cta?: { label: string; onClick: () => void };
}) {
  return (
    <div
      className="font-travis flex flex-col gap-4 items-start"
      style={{
        padding: "40px 0 0",
        color: "var(--ink-3)",
        fontSize: 13,
      }}
    >
      <span>{label}</span>
      {cta && (
        <button
          type="button"
          onClick={cta.onClick}
          className="cursor-pointer border border-travis-hair-strong bg-transparent font-travis-mono uppercase"
          style={{
            padding: "6px 12px",
            fontSize: 10.5,
            letterSpacing: "0.1em",
            color: "var(--ink-2)",
            borderRadius: 4,
          }}
        >
          {cta.label}
        </button>
      )}
      {note && <span style={{ fontSize: 11.5, color: "var(--ink-4)", lineHeight: 1.45, maxWidth: 360 }}>{note}</span>}
    </div>
  );
}

/**
 * One trip on the list: tap the name to open it; the toggle switches
 * Monitoring (alerts + background checks) and Paused (dimmed, nothing runs);
 * the ⋯ menu removes it. The toggle never deletes.
 */
function TripRow({
  trip,
  connected,
  onPick,
  onToggle,
  onRemove,
  onFinishSetup,
}: {
  trip: MonitoredTrip;
  connected: boolean;
  onPick: () => void;
  onToggle: (on: boolean) => void;
  onRemove: () => void;
  onFinishSetup: () => void;
}) {
  const on = trip.status === "watching";
  const [menu, setMenu] = React.useState(false);
  return (
    <div style={{ padding: "14px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onPick}
          className="flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
          style={{ opacity: on ? 1 : 0.45, transition: "opacity 0.15s ease" }}
        >
          <div className="flex items-center gap-2.5">
            <span style={{ fontSize: 18, opacity: 0.9, lineHeight: 1 }}>
              {trip.country_code ? countryCodeToFlag(trip.country_code) : "📍"}
            </span>
            <span className="font-travis truncate" style={{ fontSize: 15, fontWeight: 500, color: "var(--ink)" }}>
              {placeTitle(trip)}
            </span>
          </div>
          <div className="flex items-center gap-2 mt-1.5" style={{ paddingLeft: 28 }}>
            <span className="font-travis-mono shrink-0" style={{ fontSize: 11, letterSpacing: "0.04em", color: "var(--ink-3)" }}>
              {tripDates(trip)}
            </span>
            <span style={{ color: "var(--ink-4)", fontSize: 11 }}>·</span>
            <span className="font-travis" style={{ fontSize: 11, color: on ? "var(--ink-2)" : "var(--ink-3)" }}>
              {on ? "Monitoring" : "Paused"}
            </span>
          </div>
        </button>
        <MonitorToggle on={on} onChange={onToggle} label={`Monitor ${trip.destination_name}`} />
        <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`More for ${trip.destination_name}`}
              className="bg-transparent border-0 cursor-pointer font-travis"
              style={{ color: "var(--ink-3)", fontSize: 18, lineHeight: 1, padding: "4px 2px" }}
            >
              ⋯
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" align="end" sideOffset={4} avoidCollisions={false} className="w-auto p-1 bg-travis-bg-raised border-travis-hair-strong">
            <button
              type="button"
              onClick={() => {
                setMenu(false);
                onRemove();
              }}
              className="font-travis bg-transparent border-0 cursor-pointer"
              style={{ fontSize: 14, color: "var(--signal-stop)", padding: "8px 12px" }}
            >
              Remove trip
            </button>
          </PopoverContent>
        </Popover>
      </div>
      {on && !connected && (
        <button
          type="button"
          onClick={onFinishSetup}
          className="font-travis bg-transparent border-0 p-0 mt-2 cursor-pointer text-left"
          style={{ fontSize: 12, color: "var(--ink-3)", paddingLeft: 28 }}
        >
          Finish setup: <span style={{ color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 3 }}>text Travis</span> to get alerts
        </button>
      )}
    </div>
  );
}

function StateRow({
  label,
  tone = "default",
}: {
  label: string;
  tone?: "default" | "warn";
}) {
  return (
    <div
      className="font-travis"
      style={{
        padding: "16px 0",
        color: tone === "warn" ? "var(--signal-warn)" : "var(--ink-3)",
        fontSize: 13,
      }}
    >
      {label}
    </div>
  );
}

const fmtDay = (iso: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${iso}T00:00:00Z`));

/** "Dec 16 → Dec 23", "Return · Dec 13" (only the flight home known), "From Dec 20" (only the outbound). */
function tripDates(t: MonitoredTrip): string {
  if (t.open_start) return `Return · ${fmtDay(t.end_date)}`;
  if (t.open_end) return `From ${fmtDay(t.start_date)}`;
  if (t.start_date === t.end_date) return fmtDay(t.start_date);
  return `${fmtDay(t.start_date)} → ${fmtDay(t.end_date)}`;
}

/** "Lisbon, Portugal": the city plus the country from the address. */
function placeTitle(t: MonitoredTrip): string {
  const country = t.formatted_address?.split(",").pop()?.trim();
  return country && country !== t.destination_name ? `${t.destination_name}, ${country}` : t.destination_name;
}

function countryCodeToFlag(code: string): string {
  const c = code.trim().toUpperCase();
  if (c.length !== 2) return "";
  const A = 0x1f1e6;
  const base = "A".charCodeAt(0);
  return String.fromCodePoint(A + c.charCodeAt(0) - base, A + c.charCodeAt(1) - base);
}
