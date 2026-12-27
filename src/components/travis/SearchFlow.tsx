import * as React from "react";
import { AnimatePresence, motion, useDragControls, type PanInfo } from "framer-motion";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useGooglePlaces, type SelectedPlace } from "@/hooks/useGooglePlaces";
import { addRecentSearch, readRecentSearches } from "@/lib/recentSearches";
import { addRecentDeparture, readRecentDepartures } from "@/lib/recentDepartures";
import { useTravelContext } from "@/contexts/TravelContext";
import { useDeparture } from "@/hooks/useDeparture";
import { departureFromPlace, fromLocation, km, useHomePoint, type Departure } from "@/lib/departure";
import { homeCountryCode } from "@/lib/home";
import {
  MonthGrid,
  MONTHS_SHORT,
  WEEKDAYS,
  dateCmp,
  toISO,
  type CalDate,
} from "./CalendarSheet";
import { CalendarIcon, ChevronLeftIcon, PinIcon, SearchIcon } from "./IconSet";

/**
 * Full-screen search: FROM + destination → dates → results, in one view.
 *
 * - The first step is one card: FROM over DESTINATION. The active row is an
 *   inline text field; suggestions for it list directly below the card.
 *   Picking a FROM city (or "Next" on the keyboard) moves to DESTINATION.
 * - Opens over the homepage (fade + slide up). Input pinned at top, results
 *   below; the frame never changes height while results load.
 * - Picking a destination slides horizontally to the date step; the back arrow
 *   slides back. Picking the return date goes straight to the results page.
 *   Tapping the depart date again (or "Same day") makes a one-day trip.
 * - Close with the X (top-left), Escape, or a swipe down on the top bar; the
 *   homepage is left exactly as it was.
 * - Sized to the visual viewport so the list ends above the iOS keyboard.
 */

type Props = {
  open: boolean;
  onClose: () => void;
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
  /** Start on the date step with this destination (e.g. from the Monitoring list). */
  initialPlace?: SelectedPlace | null;
  /** Which row of the card has focus when the search opens. */
  initialField?: Field;
};

type Field = "from" | "to";

type WatchedTrip = {
  id: string;
  place: SelectedPlace;
  start: string;
  end: string;
};

const ROW_H = 60;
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

const fmtShort = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS_SHORT[m - 1]} ${d}${y !== new Date().getFullYear() ? `, ${y}` : ""}`;
};
const fmtRangeIso = (a: string, b: string) => {
  if (a === b) return fmtShort(a);
  const [, am] = a.split("-");
  const [, bm] = b.split("-");
  return am === bm ? `${fmtShort(a)}–${Number(b.slice(8))}` : `${fmtShort(a)} – ${fmtShort(b)}`;
};
const calLabel = (d: CalDate) => `${MONTHS_SHORT[d.m]} ${d.d}`;

export function SearchFlow({ open, onClose, onSearch, initialPlace = null, initialField = "to" }: Props) {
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
      {open && (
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
            aria-label="Search destinations"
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
              initialPlace={initialPlace}
              initialField={initialField}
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
  initialPlace: SelectedPlace | null;
  initialField: Field;
  startDrag: (e: React.PointerEvent) => void;
};

function FlowBody({ onClose, onSearch, initialPlace, initialField, startDrag }: BodyProps) {
  const [field, setField] = React.useState<Field>(initialField);
  const [place, setPlace] = React.useState<SelectedPlace | null>(initialPlace);
  const [step, setStep] = React.useState<"place" | "dates">(initialPlace ? "dates" : "place");
  // +1 = forward (slide in from the right), -1 = back.
  const [dir, setDir] = React.useState(1);

  const goDates = (p: SelectedPlace) => {
    addRecentSearch(p);
    setPlace(p);
    setDir(1);
    setStep("dates");
  };
  const goBack = () => {
    setDir(-1);
    setStep("place");
  };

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
          {step === "dates" ? "When?" : field === "from" ? "Where from?" : "Where to?"}
        </span>
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        <AnimatePresence initial={false} custom={dir}>
          <motion.div
            key={step}
            custom={dir}
            className="absolute inset-0 flex flex-col"
            variants={{
              enter: (d: number) => ({ x: d > 0 ? "100%" : "-30%", opacity: d > 0 ? 1 : 0 }),
              center: { x: 0, opacity: 1 },
              exit: (d: number) => ({ x: d > 0 ? "-30%" : "100%", opacity: d > 0 ? 0 : 1 }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: 0.28, ease }}
            style={{ background: "var(--bg)" }}
          >
            {step === "place" || !place ? (
              <PlaceStep onPicked={goDates} onSearch={onSearch} field={field} setField={setField} />
            ) : (
              <DatesStep place={place} onBack={goBack} onSearch={onSearch} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </>
  );
}

/* ------------------------------ Destination ------------------------------ */

function PlaceStep({
  onPicked,
  onSearch,
  field,
  setField,
}: {
  onPicked: (p: SelectedPlace) => void;
  onSearch: Props["onSearch"];
  field: Field;
  setField: (f: Field) => void;
}) {
  const [toQuery, setToQuery] = React.useState("");
  const [fromQuery, setFromQuery] = React.useState("");
  const [resolving, setResolving] = React.useState<string | null>(null);
  const toInput = React.useRef<HTMLInputElement>(null);
  const fromInput = React.useRef<HTMLInputElement>(null);
  const { setPickedDeparture } = useTravelContext();
  const departure = useDeparture();
  // A FROM pick shows at once; the place details (coordinates) land a moment later.
  const [pendingFrom, setPendingFrom] = React.useState<string | null>(null);

  const to = useGooglePlaces(toQuery, field === "to", "destination");
  const from = useGooglePlaces(fromQuery, field === "from", "city");
  const active = field === "from" ? from : to;
  const query = field === "from" ? fromQuery : toQuery;

  // Focus immediately (inherits the keyboard opened by primeKeyboard()).
  React.useLayoutEffect(() => {
    (field === "from" ? fromInput : toInput).current?.focus({ preventScroll: true });
    // Only on open; later moves focus the input directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const typed = query.trim().length >= 2;
  const stale = typed && active.resultsFor !== query; // showing an older query's list
  const showRows = typed && active.suggestions.length > 0;

  // Move to DESTINATION inside the tap, so iOS keeps the keyboard up.
  const goTo = () => {
    setField("to");
    setFromQuery("");
    toInput.current?.focus({ preventScroll: true });
  };
  const chooseFrom = (d: Departure) => {
    setPickedDeparture(d);
    setPendingFrom(null);
    goTo();
  };
  const pickFromPlace = async (placeId: string, label: string) => {
    if (resolving) return;
    setPendingFrom(label);
    goTo();
    setResolving(placeId);
    const p = await from.getPlaceDetails(placeId);
    setResolving(null);
    setPendingFrom(null);
    if (p) {
      const d = departureFromPlace(p);
      setPickedDeparture(d);
      addRecentDeparture(d);
    }
  };

  const pickTo = async (placeId: string) => {
    if (resolving) return;
    setResolving(placeId);
    const p = await to.getPlaceDetails(placeId);
    setResolving(null);
    if (p) {
      toInput.current?.blur();
      onPicked(p);
    }
  };

  const fromLabel = pendingFrom ?? departure?.label ?? "";

  return (
    <>
      <div className="shrink-0 px-4">
        {/* One card, one hairline: FROM over DESTINATION. Same height, type and focus state. */}
        <div
          className="border border-travis-hair-strong"
          style={{ borderRadius: 12, background: "var(--bg-raised)", padding: 4 }}
        >
          <CardRow
            label="From"
            active={field === "from"}
            inputRef={fromInput}
            value={field === "from" ? fromQuery : fromLabel}
            placeholder={field === "from" ? fromLabel || "City" : "City"}
            onFocus={() => {
              if (field !== "from") {
                setField("from");
                setFromQuery("");
              }
            }}
            onChange={setFromQuery}
            onClear={() => {
              setFromQuery("");
              fromInput.current?.focus();
            }}
            enterKeyHint="next"
            onEnter={() => {
              if (typed && showRows && !stale) {
                const s0 = from.suggestions[0];
                pickFromPlace(s0.place_id, s0.structured_formatting.main_text || s0.description);
              } else goTo();
            }}
            ariaLabel="From"
            listId="search-results"
          />
          <div aria-hidden style={{ height: 1, background: "var(--hair)", margin: "0 12px" }} />
          <CardRow
            label="Destination"
            active={field === "to"}
            inputRef={toInput}
            value={toQuery}
            placeholder="City or country"
            onFocus={() => setField("to")}
            onChange={setToQuery}
            onClear={() => {
              setToQuery("");
              toInput.current?.focus();
            }}
            enterKeyHint="search"
            onEnter={() => {
              if (showRows && !stale) pickTo(to.suggestions[0].place_id);
            }}
            ariaLabel="Destination"
            listId="search-results"
          />
        </div>
        {/* Loading: a thin sweep under the card; nothing else moves. */}
        <div aria-hidden className="relative overflow-hidden" style={{ height: 2, marginTop: 6 }}>
          {typed && active.isLoading && <span className="travis-search-sweep" />}
        </div>
      </div>

      <div
        id="search-results"
        role="listbox"
        aria-busy={active.isLoading}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2"
        style={{ WebkitOverflowScrolling: "touch" }}
        // Keep the keyboard up while tapping a suggestion.
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) e.preventDefault();
        }}
      >
        {!typed ? (
          field === "from" ? <FromEmptyState current={departure} onPick={chooseFrom} /> : <EmptyState onPicked={onPicked} onSearch={onSearch} />
        ) : showRows ? (
          <ul
            className="m-0 p-0 list-none"
            style={{ opacity: stale ? 0.45 : 1, transition: "opacity 120ms ease" }}
          >
            {active.suggestions.map((s) => (
              <li key={s.place_id}>
                <Row
                  icon={<PinIcon style={{ color: "var(--ink-3)" }} />}
                  title={s.structured_formatting.main_text || s.description}
                  sub={s.structured_formatting.secondary_text}
                  busy={resolving === s.place_id}
                  disabled={stale}
                  onClick={() =>
                    field === "from"
                      ? pickFromPlace(s.place_id, s.structured_formatting.main_text || s.description)
                      : pickTo(s.place_id)
                  }
                />
              </li>
            ))}
            <li
              className="font-travis-mono uppercase text-right"
              style={{ fontSize: 9, letterSpacing: "0.1em", color: "var(--ink-4)", padding: "10px 12px" }}
            >
              Powered by Google
            </li>
          </ul>
        ) : !active.isLoading && !stale ? (
          <Hint>{field === "from" ? "No matching cities." : "No matching destinations."}</Hint>
        ) : (
          <SkeletonRows />
        )}
      </div>
    </>
  );
}

/** One row of the search card: mono label over an inline text field. */
function CardRow({
  label,
  active,
  inputRef,
  value,
  placeholder,
  onFocus,
  onChange,
  onClear,
  onEnter,
  enterKeyHint,
  ariaLabel,
  listId,
}: {
  label: string;
  active: boolean;
  inputRef: React.RefObject<HTMLInputElement>;
  value: string;
  placeholder: string;
  onFocus: () => void;
  onChange: (v: string) => void;
  onClear: () => void;
  onEnter: () => void;
  enterKeyHint: "next" | "search";
  ariaLabel: string;
  listId: string;
}) {
  return (
    <label
      className="flex items-center gap-2 cursor-text transition-colors"
      style={{
        height: 58,
        padding: "0 12px",
        borderRadius: 9,
        background: active ? "var(--bg-inset)" : "transparent",
        boxShadow: active ? "inset 0 0 0 1px var(--hair-strong)" : undefined,
      }}
    >
      <span className="flex-1 min-w-0 flex flex-col justify-center" style={{ gap: 3 }}>
        <span
          className="font-travis-mono uppercase"
          style={{ fontSize: 10, letterSpacing: "0.12em", color: active ? "var(--ink-2)" : "var(--ink-4)" }}
        >
          {label}
        </span>
        <input
          ref={inputRef}
          value={value}
          onFocus={onFocus}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-autocomplete="list"
          aria-controls={listId}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="words"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          className="bg-transparent border-0 outline-none w-full min-w-0 font-travis p-0"
          // 16px: smaller makes iOS zoom the page on focus.
          style={{ color: "var(--ink)", fontSize: 16, fontWeight: 500, lineHeight: 1.2, letterSpacing: "-0.005em" }}
        />
      </span>
      {active && value && (
        <button
          type="button"
          aria-label={`Clear ${ariaLabel}`}
          onPointerDown={(e) => e.preventDefault()}
          onClick={onClear}
          className="grid place-items-center border-0 cursor-pointer shrink-0"
          style={{ width: 22, height: 22, borderRadius: 999, background: "var(--hair-strong)", color: "var(--bg)" }}
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </label>
  );
}

/** FROM with nothing typed: home city, where you are (if different), recent departures. */
function FromEmptyState({ current, onPick }: { current: Departure | null; onPick: (d: Departure) => void }) {
  const { userProfile } = useAuth();
  const { location } = useTravelContext();
  const homeCity = (userProfile?.home_city as string | null | undefined)?.trim() || null;
  const homePoint = useHomePoint(homeCity);
  const [recent] = React.useState(readRecentDepartures);

  const home: Departure | null = homeCity
    ? { label: homeCity, city: homeCity.split(",")[0].trim(), cc: homeCountryCode(homeCity), lat: homePoint?.lat, lng: homePoint?.lng, source: "picked" }
    : null;
  const here = location?.source === "device" ? fromLocation(location) : null;
  // "Current location" only when it isn't home (same city, or within ~30 km).
  const hereDiffers =
    !!here &&
    (!home ||
      (here.label !== home.label &&
        !(homePoint && here.lat != null && here.lng != null && km(homePoint.lat, homePoint.lng, here.lat, here.lng) < 30)));
  const shown = new Set([home?.label, hereDiffers ? here?.label : null]);
  const recents = recent.filter((d) => !shown.has(d.label));
  const tick = (d: Departure | null) => (d && current?.label === d.label ? <Check /> : null);

  if (!home && !hereDiffers && !recents.length) return null;
  return (
    <div className="pb-4">
      {home && (
        <Row icon={<PinIcon style={{ color: "var(--ink-3)" }} />} title={home.label} sub="Home" trailing={tick(home)} onClick={() => onPick(home)} />
      )}
      {hereDiffers && here && (
        <Row
          icon={<PinIcon style={{ color: "var(--ink-3)" }} />}
          title={here.label}
          sub="Current location"
          trailing={tick(here)}
          onClick={() => onPick({ ...here, source: "picked" })}
        />
      )}
      {recents.length > 0 && (
        <>
          <SectionLabel>Recent</SectionLabel>
          {recents.map((d) => (
            <Row key={d.label} icon={<PinIcon style={{ color: "var(--ink-3)" }} />} title={d.label} trailing={tick(d)} onClick={() => onPick(d)} />
          ))}
        </>
      )}
    </div>
  );
}

function Check() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--signal-ok)" strokeWidth="2.2" aria-hidden>
      <path d="M5 12.5l4.5 4.5L19 7.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function EmptyState({
  onPicked,
  onSearch,
}: {
  onPicked: (p: SelectedPlace) => void;
  onSearch: Props["onSearch"];
}) {
  const { isAuthenticated } = useAuth();
  const [recent] = React.useState(readRecentSearches);
  const [trips, setTrips] = React.useState<WatchedTrip[] | null>(isAuthenticated ? null : []);

  React.useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    const today = new Date().toISOString().slice(0, 10);
    // `trips` isn't in the generated types yet; RLS returns only this user's rows.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("trips")
      .select("id, destination_name, formatted_address, place_id, country_code, latitude, longitude, start_date, end_date")
      .in("status", ["watching", "paused"])
      .gte("end_date", today)
      .order("start_date")
      .limit(5)
      .then(({ data }: { data: Record<string, unknown>[] | null }) => {
        if (cancelled) return;
        setTrips(
          (data ?? []).map((t) => ({
            id: String(t.id),
            start: String(t.start_date),
            end: String(t.end_date),
            place: {
              name: String(t.destination_name),
              formatted_address: String(t.formatted_address ?? t.destination_name),
              country_code: t.country_code ? String(t.country_code).toLowerCase() : undefined,
              latitude: Number(t.latitude),
              longitude: Number(t.longitude),
              place_id: String(t.place_id ?? t.id),
            },
          })),
        );
      }, () => !cancelled && setTrips([]));
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  const loading = trips === null;
  if (!loading && !trips.length && !recent.length) return null;

  return (
    <div className="pb-4">
      {(loading || trips.length > 0) && (
        <>
          <SectionLabel>Watching</SectionLabel>
          {loading ? (
            <SkeletonRows n={1} />
          ) : (
            trips.map((t) => (
              <Row
                key={t.id}
                icon={<CalendarIcon style={{ color: "var(--signal-ok)" }} />}
                title={t.place.name}
                sub={fmtRangeIso(t.start, t.end)}
                onClick={() => onSearch(t.place, { checkin: t.start, checkout: t.end })}
              />
            ))
          )}
        </>
      )}
      {recent.length > 0 && (
        <>
          <SectionLabel>Recent</SectionLabel>
          {recent.map((p) => (
            <Row
              key={p.place_id ?? p.formatted_address}
              icon={<PinIcon style={{ color: "var(--ink-3)" }} />}
              title={p.name}
              sub={p.formatted_address !== p.name ? p.formatted_address : ""}
              onClick={() => onPicked(p)}
            />
          ))}
        </>
      )}
    </div>
  );
}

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
  const done = React.useRef(false);

  const months = React.useMemo(() => {
    const now = new Date();
    return Array.from({ length: 13 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  }, []);

  const finish = (a: CalDate, b: CalDate) => {
    if (done.current) return;
    done.current = true;
    setRet(b);
    // A beat to show the selected range, then straight to results.
    window.setTimeout(() => onSearch(place, { checkin: toISO(a), checkout: toISO(b) }), 220);
  };

  const pick = (d: CalDate) => {
    if (done.current) return;
    if (!depart || dateCmp(d, depart) < 0) {
      setDepart(d);
      setRet(null);
      return;
    }
    finish(depart, d); // same date twice = same-day trip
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

      {/* Fixed-height footer: "Same day" once a depart date is picked. */}
      <div
        className="shrink-0 px-4 flex items-center"
        style={{ height: 68, paddingBottom: "var(--sab)", borderTop: "1px solid var(--hair)" }}
      >
        {depart && !ret ? (
          <button
            type="button"
            onClick={() => finish(depart, depart)}
            className="w-full cursor-pointer font-travis border border-travis-hair-strong bg-transparent"
            style={{ height: 44, borderRadius: 8, fontSize: 15, color: "var(--ink)" }}
          >
            Same day ({calLabel(depart)})
          </button>
        ) : (
          <span className="w-full text-center" style={{ fontSize: 12.5, color: "var(--ink-4)" }}>
            {ret ? "Loading your trip…" : "Tap a date twice for a same-day trip."}
          </span>
        )}
      </div>
    </>
  );
}

/* --------------------------------- Bits ---------------------------------- */

function Row({
  icon,
  title,
  sub,
  busy,
  disabled,
  trailing,
  onClick,
}: {
  icon: React.ReactNode;
  title: string;
  sub?: string;
  /** Right edge, e.g. a check on the current choice. */
  trailing?: React.ReactNode;
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={false}
      disabled={disabled}
      onClick={onClick}
      className="w-full flex items-center gap-3 cursor-pointer border-0 bg-transparent text-left rounded-lg active:bg-white/[0.04]"
      style={{ height: ROW_H, padding: "0 12px", color: "var(--ink)" }}
    >
      <span className="shrink-0 grid place-items-center" style={{ width: 20 }}>
        {icon}
      </span>
      <span className="flex-1 min-w-0" style={{ borderBottom: "1px solid var(--hair)", height: ROW_H, display: "flex", flexDirection: "column", justifyContent: "center" }}>
        <span className="block truncate" style={{ fontSize: 16, lineHeight: 1.25 }}>
          {title}
        </span>
        {sub && (
          <span className="block truncate" style={{ fontSize: 12.5, color: "var(--ink-3)", lineHeight: 1.35 }}>
            {sub}
          </span>
        )}
      </span>
      <span className="shrink-0" style={{ width: 16, color: "var(--ink-4)" }} aria-hidden>
        {busy ? <span className="travis-search-spinner" /> : trailing ?? null}
      </span>
    </button>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="font-travis-mono uppercase"
      style={{ fontSize: 10, letterSpacing: "0.14em", color: "var(--ink-4)", padding: "14px 12px 4px" }}
    >
      {children}
    </div>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-center" style={{ padding: "28px 16px", fontSize: 14, color: "var(--ink-4)" }}>
      {children}
    </div>
  );
}

function SkeletonRows({ n = 4 }: { n?: number }) {
  return (
    <div aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex items-center gap-3" style={{ height: ROW_H, padding: "0 12px" }}>
          <span style={{ width: 20 }} />
          <span className="flex-1 grid" style={{ gap: 6 }}>
            <span className="travis-sweep" style={{ height: 12, width: `${60 - i * 8}%`, background: "var(--bg-inset)", borderRadius: 3 }} />
            <span className="travis-sweep" style={{ height: 9, width: `${40 - i * 5}%`, background: "var(--bg-inset)", borderRadius: 3 }} />
          </span>
        </div>
      ))}
    </div>
  );
}
