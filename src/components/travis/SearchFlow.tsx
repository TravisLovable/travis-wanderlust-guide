import * as React from "react";
import { usePrefetchTrip } from "@/lib/tripFetch";
import { AnimatePresence, motion, useDragControls, type PanInfo } from "framer-motion";
import type { SelectedPlace } from "@/hooks/useGooglePlaces";
import {
  MonthGrid,
  MONTHS_SHORT,
  WEEKDAYS,
  dateCmp,
  toISO,
  type CalDate,
} from "./CalendarSheet";
import { ChevronLeftIcon } from "./IconSet";

/**
 * Full-screen date step: pick the trip dates for a destination, then straight
 * to results. Where and from where are picked on Home (SearchCard).
 *
 * - Opens over the homepage (fade + slide up).
 * - No auto-advance: once both dates are picked, the footer shows the range
 *   ("Jan 7–15 · 8 nights") and one "Check trip" button that starts the
 *   check. Tapping the depart date again (or "Same day") makes a one-day trip.
 * - The back arrow on the destination returns to Home with DESTINATION
 *   focused; close with the X, Escape, or a swipe down on the top bar.
 * - Sized to the visual viewport.
 */

type Props = {
  open: boolean;
  onClose: () => void;
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
  /** The destination to pick dates for. */
  place: SelectedPlace | null;
  /** Back arrow on the destination: return to Home to change it (runs inside the tap). */
  onBack: () => void;
};

const ease = [0.22, 1, 0.36, 1] as const;

/**
 * iOS only opens the keyboard for focus() inside the tap that caused it. The
 * search input mounts a frame later, so the opener calls this synchronously in
 * its tap handler: a hidden input takes focus (keyboard opens) and the real
 * input inherits it when it mounts.
 */
export function primeKeyboard() {
  if (typeof document === "undefined") return;
  const el = document.createElement("input");
  el.setAttribute("aria-hidden", "true");
  el.tabIndex = -1;
  Object.assign(el.style, {
    position: "fixed",
    top: "0",
    left: "0",
    opacity: "0",
    height: "0",
    width: "0",
    fontSize: "16px", // < 16px makes iOS zoom the page
    pointerEvents: "none",
  });
  document.body.appendChild(el);
  el.focus();
  window.setTimeout(() => el.remove(), 1500);
}

/** Height/offset of the part of the screen not covered by the keyboard. */
function useVisualViewport(active: boolean) {
  const [vv, setVv] = React.useState<{ h: number; top: number } | null>(null);
  React.useEffect(() => {
    const v = window.visualViewport;
    if (!active || !v) return;
    const update = () => setVv({ h: Math.round(v.height), top: Math.round(v.offsetTop) });
    update();
    v.addEventListener("resize", update);
    v.addEventListener("scroll", update);
    return () => {
      v.removeEventListener("resize", update);
      v.removeEventListener("scroll", update);
    };
  }, [active]);
  return vv;
}

function useMediaDesktop() {
  const [d, setD] = React.useState(() => window.matchMedia("(min-width: 768px)").matches);
  React.useEffect(() => {
    const m = window.matchMedia("(min-width: 768px)");
    const on = () => setD(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return d;
}

const calLabel = (d: CalDate) => `${MONTHS_SHORT[d.m]} ${d.d}`;

/** "Jan 7–15 · 8 nights", "Jan 28 – Feb 3 · 6 nights", "Jan 7 · Same day". */
function rangeSummary(a: CalDate, b: CalDate): string {
  const nights = Math.round((Date.UTC(b.y, b.m, b.d) - Date.UTC(a.y, a.m, a.d)) / 86_400_000);
  if (nights === 0) return `${calLabel(a)} · Same day`;
  const range = a.y === b.y && a.m === b.m ? `${calLabel(a)}–${b.d}` : `${calLabel(a)} – ${calLabel(b)}`;
  return `${range} · ${nights} ${nights === 1 ? "night" : "nights"}`;
}

export function SearchFlow({ open, onClose, onSearch, place, onBack }: Props) {
  const desktop = useMediaDesktop();
  const vv = useVisualViewport(open && !desktop);
  const drag = useDragControls();

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const onDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 600) onClose();
  };

  return (
    <AnimatePresence>
      {open && place && (
        <motion.div
          key="search-flow"
          className="fixed inset-0 z-[60] md:grid md:place-items-center"
          style={{ background: desktop ? "oklch(0 0 0 / 0.55)" : "transparent" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={desktop ? onClose : undefined}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Pick dates"
            className="font-travis flex flex-col overflow-hidden md:rounded-xl md:border md:border-travis-hair-strong"
            style={{
              background: "var(--bg)",
              color: "var(--ink)",
              position: desktop ? "relative" : "absolute",
              left: 0,
              right: 0,
              top: desktop ? undefined : (vv?.top ?? 0),
              height: desktop ? "min(720px, 86vh)" : vv ? vv.h : "100dvh",
              width: desktop ? "min(560px, 92vw)" : "100%",
              boxShadow: desktop ? "0 24px 60px oklch(0 0 0 / 0.55)" : undefined,
            }}
            initial={{ y: 28, opacity: 0.6 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 28, opacity: 0 }}
            transition={{ duration: 0.24, ease }}
            drag={desktop ? false : "y"}
            dragListener={false}
            dragControls={drag}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.7 }}
            onDragEnd={onDragEnd}
            onClick={(e) => e.stopPropagation()}
          >
            <FlowBody
              onClose={onClose}
              onSearch={onSearch}
              place={place}
              onBack={onBack}
              startDrag={(e) => !desktop && drag.start(e)}
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

type BodyProps = {
  onClose: () => void;
  onSearch: Props["onSearch"];
  place: SelectedPlace;
  onBack: () => void;
  startDrag: (e: React.PointerEvent) => void;
};

function FlowBody({ onClose, onSearch, place, onBack, startDrag }: BodyProps) {
  return (
    <>
      {/* Top bar: close (X) on the left; the whole bar is the swipe-down handle. */}
      <div
        className="shrink-0 flex items-center relative"
        style={{ paddingTop: "var(--sat)", height: "calc(var(--sat) + 52px)", touchAction: "none" }}
        onPointerDown={startDrag}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close search"
          className="grid place-items-center bg-transparent border-0 cursor-pointer"
          style={{ width: 52, height: 52, color: "var(--ink-2)" }}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
        <span
          aria-hidden
          className="absolute left-1/2 -translate-x-1/2 md:hidden"
          style={{ bottom: 8, width: 36, height: 4, borderRadius: 999, background: "var(--hair-strong)" }}
        />
        <span
          className="font-travis-mono uppercase"
          style={{ fontSize: 10, letterSpacing: "0.16em", color: "var(--ink-4)" }}
        >
          When?
        </span>
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden flex flex-col" style={{ background: "var(--bg)" }}>
        <DatesStep place={place} onBack={onBack} onSearch={onSearch} />
      </div>
    </>
  );
}

/* ------------------------------ Destination ------------------------------ */

/* --------------------------------- Dates --------------------------------- */

function DatesStep({
  place,
  onBack,
  onSearch,
}: {
  place: SelectedPlace;
  onBack: () => void;
  onSearch: Props["onSearch"];
}) {
  const [depart, setDepart] = React.useState<CalDate | null>(null);
  const [ret, setRet] = React.useState<CalDate | null>(null);
  const [hoverDay, setHoverDay] = React.useState<CalDate | null>(null);
  const [checking, setChecking] = React.useState(false);
  // Dates picked: start the whole request (brief included) before "Check trip".
  usePrefetchTrip(place, depart && ret ? toISO(depart) : null, depart && ret ? toISO(ret) : null);

  const months = React.useMemo(() => {
    const now = new Date();
    return Array.from({ length: 13 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  }, []);

  // No auto-advance: both dates picked → summary + "Check trip".
  // A third tap starts a new range; same date twice = a same-day trip.
  const pick = (d: CalDate) => {
    if (checking) return;
    if (!depart || ret || dateCmp(d, depart) < 0) {
      setDepart(d);
      setRet(null);
      return;
    }
    setRet(d);
  };
  const check = () => {
    if (!depart || !ret || checking) return;
    setChecking(true);
    onSearch(place, { checkin: toISO(depart), checkout: toISO(ret) });
  };

  const sub = place.formatted_address && place.formatted_address !== place.name ? place.formatted_address : "";

  return (
    <>
      {/* Destination, with a back arrow to change it. */}
      <button
        type="button"
        onClick={onBack}
        aria-label={`Change destination (${place.name})`}
        className="shrink-0 mx-4 flex items-center gap-2.5 text-left cursor-pointer border border-travis-hair-strong px-2"
        style={{ height: 50, borderRadius: 10, background: "var(--bg-raised)", color: "var(--ink)" }}
      >
        <span className="grid place-items-center shrink-0" style={{ width: 32, height: 32, color: "var(--ink-2)" }}>
          <ChevronLeftIcon width={14} height={14} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate" style={{ fontSize: 16, fontWeight: 500, lineHeight: 1.2 }}>
            {place.name}
          </span>
          {sub && (
            <span className="block truncate" style={{ fontSize: 12, color: "var(--ink-3)", lineHeight: 1.3 }}>
              {sub}
            </span>
          )}
        </span>
      </button>

      {/* Readout + weekday header: fixed height, pinned above the months. */}
      <div className="shrink-0 px-4" style={{ paddingTop: 14 }}>
        <div className="flex items-baseline justify-between" style={{ height: 22 }}>
          <span style={{ fontSize: 15, fontWeight: 500 }}>
            {depart ? (ret ? `${calLabel(depart)} → ${calLabel(ret)}` : `${calLabel(depart)} → …`) : "Depart → Return"}
          </span>
          <span className="font-travis-mono uppercase" style={{ fontSize: 9.5, letterSpacing: "0.1em", color: "var(--ink-4)" }}>
            {!depart ? "Pick depart" : ret ? "" : "Pick return"}
          </span>
        </div>
        <div className="grid grid-cols-7" style={{ marginTop: 10, borderBottom: "1px solid var(--hair)" }}>
          {WEEKDAYS.map((w, i) => (
            <div
              key={i}
              className="font-travis-mono text-center uppercase"
              style={{ fontSize: 9.5, letterSpacing: "0.08em", color: "var(--ink-4)", padding: "6px 0" }}
            >
              {w}
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4" style={{ paddingTop: 12 }}>
        <div className="grid" style={{ gap: 24, paddingBottom: 16 }}>
          {months.map((v) => (
            <MonthGrid
              key={`${v.y}-${v.m}`}
              view={v}
              depart={depart}
              ret={ret}
              hoverDay={hoverDay}
              setHoverDay={setHoverDay}
              pickingReturn={!!depart && !ret}
              onPick={pick}
              cellHeight={44}
              hideWeekdays
            />
          ))}
        </div>
      </div>

      {/* Footer: "Same day" once a depart date is picked; both picked → summary + Check trip. */}
      <div
        className="shrink-0 px-4 flex items-center gap-3"
        style={{ minHeight: 68, paddingTop: 12, paddingBottom: "calc(12px + var(--sab))", borderTop: "1px solid var(--hair)" }}
      >
        {depart && ret ? (
          <>
            <span className="flex-1 min-w-0 truncate" style={{ fontSize: 15, fontWeight: 500, color: "var(--ink)" }}>
              {rangeSummary(depart, ret)}
            </span>
            <button
              type="button"
              onClick={check}
              disabled={checking}
              className="shrink-0 cursor-pointer font-travis border-0"
              style={{ height: 44, padding: "0 20px", borderRadius: 8, fontSize: 15, fontWeight: 600, background: "var(--ink)", color: "var(--bg)" }}
            >
              {checking ? "Checking…" : "Check trip"}
            </button>
          </>
        ) : depart ? (
          <button
            type="button"
            onClick={() => setRet(depart)}
            className="w-full cursor-pointer font-travis border border-travis-hair-strong bg-transparent"
            style={{ height: 44, borderRadius: 8, fontSize: 15, color: "var(--ink)" }}
          >
            Same day ({calLabel(depart)})
          </button>
        ) : (
          <span className="w-full text-center" style={{ fontSize: 12.5, color: "var(--ink-4)" }}>
            Tap a date twice for a same-day trip.
          </span>
        )}
      </div>
    </>
  );
}
