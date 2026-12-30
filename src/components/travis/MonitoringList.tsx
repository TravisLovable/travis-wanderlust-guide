import * as React from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useMonitoredTrips, type MonitoredTrip } from "@/hooks/useMonitoredTrips";
import { useSubscribeGate } from "@/components/travis/SubscribeGate";
import { useTexting } from "@/hooks/useTexting";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MonitorToggle } from "./MonitorToggle";
import { TEXTS_OFF_LABEL, tripDisplay, WAITING_LABEL, waitingAction, type TripDisplay } from "@/lib/tripState";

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
    meta: "May 7–21",
    statusKind: "cleared",
    statusLabel: "Clear to enter · 14 days",
  },
  {
    key: "tokyo",
    flag: "🇯🇵",
    title: "Tokyo, Japan",
    meta: "Jun 15–24",
    statusKind: "cleared",
    statusLabel: "Visa-free · 9 days",
  },
  {
    key: "mexico-city",
    flag: "🇲🇽",
    title: "Mexico City, Mexico",
    meta: "Aug 3–10",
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
  const { isAuthenticated, loading: authLoading, openAuthModal, userProfile } = useAuth();
  const { rows, loading, error, setStatus, remove } = useMonitoredTrips();
  const { connected, optedOut, link, openMessages } = useTexting();
  const sectionRef = React.useRef<HTMLElement>(null);

  // The LIVE chip links here (/#monitoring): open the list and bring it into view.
  React.useEffect(() => {
    const go = () => {
      if (window.location.hash !== "#monitoring") return;
      sectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);

  const gate = useSubscribeGate();
  // Turning a trip back on needs access: the paywall for that trip if not (the server checks too).
  const toggle = async (trip: MonitoredTrip, on: boolean) => {
    const g = { city: trip.destination_name, start: trip.start_date, end: trip.end_date };
    if (on && !gate.access.access && !(await gate.access.refresh())) return gate.block(g, () => void toggle(trip, true));
    const r = await setStatus(trip.id, on ? "watching" : "paused");
    if (r === "subscription") gate.block(g, () => void toggle(trip, true));
  };

  // Monitoring and the texting opt-in are one thing: a trip is monitored only
  // once the account has opted in (the opt-in text arrived). Trips saved
  // before that are listed as "Waiting for your first text", with a button
  // that opens Messages to send it.
  const realRows = rows;
  const display = (t: MonitoredTrip) => tripDisplay({ status: t.status, connected, optedOut });
  const finishOptIn = () => {
    if (link) openMessages(link);
  };

  const busy = authLoading || loading || (isAuthenticated && !userProfile);
  const count = busy ? 0 : !isAuthenticated ? MOCK_ROWS.length : realRows.length;

  return (
    <section
      id="monitoring"
      ref={sectionRef}
      className="mt-7 md:mt-24 pt-5 md:pt-7 border-t border-travis-hair scroll-mt-20"
      style={{ borderColor: "var(--hair)" }}
    >
      <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-2 md:gap-12">
        <div>
          <h2
            className="font-travis-mono uppercase m-0 flex items-center gap-1.5"
            style={{ fontSize: 10, letterSpacing: "0.16em", fontWeight: 400, color: "var(--ink-3)" }}
          >
            Monitoring{count > 0 && <span>· {count}</span>}
          </h2>
          {/* Explains the list until the first trip is monitored. */}
          {!busy && (!isAuthenticated || realRows.length === 0) && (
            <p
              className="font-travis mt-2"
              style={{ fontSize: 12.5, color: "var(--ink-3)", lineHeight: 1.5, maxWidth: 260 }}
            >
              Travis will flag changes before they affect your trip.
            </p>
          )}
        </div>

        <div>
            {busy ? (
              <StateRow label="Loading…" />
            ) : !isAuthenticated ? (
              <>
                <RowList rows={MOCK_ROWS} />
                <EmptyState
                  label="Sign in to track destinations"
                  cta={{ label: "Get started", onClick: () => openAuthModal() }}
                />
              </>
            ) : error ? (
              <StateRow label={`Error · ${error}`} tone="warn" />
            ) : realRows.length === 0 ? (
              <StateRow label="No trips monitored yet. Search a destination and tap Monitor this trip." />
            ) : (
              <div>
                {realRows.map((trip) => (
                  <TripRow
                    key={trip.id}
                    trip={trip}
                    display={display(trip)}
                    onFinishOptIn={link ? finishOptIn : undefined}
                    onPick={() => onPick(trip)}
                    onToggle={(on) => toggle(trip, on)}
                    onRemove={() => remove(trip)}
                  />
                ))}
              </div>
            )}
        </div>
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
          className="font-travis shrink-0"
          style={{ fontSize: 12.5, color: "var(--ink-3)" }}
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
          className="cursor-pointer border border-travis-hair-strong bg-transparent font-travis"
          style={{
            padding: "7px 14px",
            fontSize: 13.5,
            color: "var(--ink)",
            borderRadius: 4,
          }}
        >
          {cta.label}
        </button>
      )}
      {note && <span style={{ fontSize: 11.5, color: "var(--ink-3)", lineHeight: 1.45, maxWidth: 360 }}>{note}</span>}
    </div>
  );
}

/**
 * One trip on the list: tap the name to open it; the toggle switches
 * monitoring (alerts + background checks) on and off. Off rows dim and read
 * "Paused"; on rows carry no status text, the switch says it. The ⋯ menu
 * removes it. The toggle never deletes.
 */
function TripRow({
  trip,
  display,
  onFinishOptIn,
  onPick,
  onToggle,
  onRemove,
}: {
  trip: MonitoredTrip;
  display: TripDisplay;
  /** Waiting for the opt-in text: open Messages with it (absent until the link text is ready). */
  onFinishOptIn?: () => void;
  onPick: () => void;
  onToggle: (on: boolean) => void;
  onRemove: () => void;
}) {
  const waiting = display === "waiting_text" || display === "texts_off";
  const on = display === "monitoring";
  const action = waitingAction(display);
  const [menu, setMenu] = React.useState(false);
  return (
    <div style={{ padding: "14px 0", borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onPick}
          className="flex-1 min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer"
          style={{ opacity: on || waiting ? 1 : 0.45, transition: "opacity 0.15s ease" }}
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
            <span className="font-travis shrink-0" style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
              {tripDates(trip)}
            </span>
            {display === "paused" && (
              <>
                <span style={{ color: "var(--ink-3)", fontSize: 12.5 }}>·</span>
                <span className="font-travis" style={{ fontSize: 12.5, color: "var(--ink-3)" }}>
                  Paused
                </span>
              </>
            )}
          </div>
          {waiting && (
            <div className="flex items-center gap-1.5 mt-1.5" style={{ paddingLeft: 28 }}>
              <span aria-hidden style={{ width: 6, height: 6, borderRadius: 99, background: "var(--signal-warn)", display: "inline-block" }} />
              <span role="status" className="font-travis" style={{ fontSize: 12.5, color: "var(--ink-2)" }}>
                {display === "texts_off" ? TEXTS_OFF_LABEL : WAITING_LABEL}
              </span>
            </div>
          )}
        </button>
        {waiting ? (
          action && onFinishOptIn && (
            <button
              type="button"
              onClick={onFinishOptIn}
              className="font-travis cursor-pointer bg-transparent shrink-0"
              style={{ border: "1px solid var(--hair-strong, var(--hair))", borderRadius: 6, padding: "6px 10px", fontSize: 12.5, color: "var(--ink)" }}
            >
              {action.label}
            </button>
          )
        ) : (
          <MonitorToggle on={on} onChange={onToggle} label={`Monitor ${trip.destination_name}`} />
        )}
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
  // "Jan 7–15"; across months "Jan 30–Feb 4".
  const a = fmtDay(t.start_date), b = fmtDay(t.end_date);
  return a.split(" ")[0] === b.split(" ")[0] ? `${a}–${b.split(" ")[1]}` : `${a}–${b}`;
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
