import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useGooglePlaces, type SelectedPlace } from "@/hooks/useGooglePlaces";
import { readRecentSearches } from "@/lib/recentSearches";
import { addRecentDeparture, readRecentDepartures } from "@/lib/recentDepartures";
import { useTravelContext } from "@/contexts/TravelContext";
import { useDeparture } from "@/hooks/useDeparture";
import { departureFromPlace, fromLocation, km, useHomePoint, type Departure } from "@/lib/departure";
import { homeCountryCode } from "@/lib/home";
import { textsConnected } from "@/lib/texting";
import { locationPermission } from "@/lib/currentLocation";
import { offerUseMyLocation, type LocationPermission } from "@/lib/locationAsk";
import { MONTHS_SHORT } from "./CalendarSheet";
import { CalendarIcon, PinIcon } from "./IconSet";

/**
 * The Home search card: FROM over DESTINATION, one hairline, same row height,
 * type and focus state. The page never scrolls or moves.
 *
 * - Tapping a row puts a blinking cursor in it and opens the keyboard at once.
 *   The field empties, with the current value as gray placeholder text;
 *   typing replaces it, and leaving without a pick restores it.
 * - Suggestions open ABOVE the tapped row (the keyboard covers what's below),
 *   as tall as the space up to the header allows. Nothing typed: FROM shows
 *   Home, Current location (if different), Recent; DESTINATION shows watched
 *   trips and recent searches. Typing: matching places.
 * - One row is active at a time. The cursor stays until a suggestion is
 *   picked or the user taps outside. Picking a FROM city moves the cursor to
 *   DESTINATION; picking a destination hands off to dates.
 */

export type Field = "from" | "to";

export type SearchCardHandle = {
  /** Put the cursor in DESTINATION (call inside a tap so iOS opens the keyboard). */
  focusDestination: () => void;
};

type Props = {
  /** A destination was picked: go pick dates. */
  onPicked: (p: SelectedPlace) => void;
  /** A watched trip was picked: straight to its results. */
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
};

/** Space kept between the panel's top and the header. */
const HEADER_GAP = 8;

export const SearchCard = React.forwardRef<SearchCardHandle, Props>(function SearchCard({ onPicked, onSearch }, ref) {
  const [field, setField] = React.useState<Field | null>(null);
  const [toQuery, setToQuery] = React.useState("");
  const [fromQuery, setFromQuery] = React.useState("");
  const [resolving, setResolving] = React.useState<string | null>(null);
  const toInput = React.useRef<HTMLInputElement>(null);
  const fromInput = React.useRef<HTMLInputElement>(null);
  const wrap = React.useRef<HTMLDivElement>(null);
  const fromRow = React.useRef<HTMLDivElement>(null);
  const toRow = React.useRef<HTMLDivElement>(null);
  const { setPickedDeparture } = useTravelContext();
  const departure = useDeparture();
  // A FROM pick shows at once; the place details (coordinates) land a moment later.
  const [pendingFrom, setPendingFrom] = React.useState<string | null>(null);
  const fromLabel = pendingFrom ?? departure?.label ?? "";

  const to = useGooglePlaces(toQuery, field === "to", "destination");
  const from = useGooglePlaces(fromQuery, field === "from", "city");
  const active = field === "from" ? from : to;
  const query = field === "from" ? fromQuery : field === "to" ? toQuery : "";
  const typed = query.trim().length >= 2;
  const stale = typed && active.resultsFor !== query; // showing an older query's list

  // iOS scrolls a tapped field "into view" as the keyboard opens, even when
  // it's already visible. The page must not move: hold every scroll position
  // still from the touch until the keyboard has settled.
  const holdScroll = React.useCallback(() => {
    const scrollers: { el: Element; top: number }[] = [];
    for (let el = wrap.current?.parentElement; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight) scrollers.push({ el, top: el.scrollTop });
    }
    const wy = window.scrollY;
    const keep = () => {
      for (const s of scrollers) if (s.el.scrollTop !== s.top) s.el.scrollTop = s.top;
      if (window.scrollY !== wy) window.scrollTo(0, wy);
    };
    const opts = { capture: true, passive: true } as const;
    document.addEventListener("scroll", keep, opts);
    window.visualViewport?.addEventListener("resize", keep);
    window.visualViewport?.addEventListener("scroll", keep);
    window.setTimeout(() => {
      document.removeEventListener("scroll", keep, opts);
      window.visualViewport?.removeEventListener("resize", keep);
      window.visualViewport?.removeEventListener("scroll", keep);
    }, 900);
  }, []);

  /**
   * A row got focus (tap, or moved there): the field empties and the current
   * value shows as gray placeholder text behind the cursor. Typing replaces
   * it; leaving without a pick puts the old value back (it was never changed).
   */
  const onFocusRow = (f: Field) => () => {
    holdScroll(); // also when focus moves here without a touch (FROM pick, Back from dates)
    if (f === "from" && field !== "from") setFromQuery("");
    if (f === "to" && field !== "to") setToQuery("");
    setField(f);
  };

  const dismiss = () => {
    fromInput.current?.blur();
    toInput.current?.blur();
    setFromQuery("");
    setToQuery("");
    setField(null);
  };

  React.useImperativeHandle(ref, () => ({
    focusDestination: () => toInput.current?.focus({ preventScroll: true }),
  }));

  // Tap outside the card and its suggestions (or Escape): put it away.
  React.useEffect(() => {
    if (!field) return;
    const away = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) dismiss();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [field]);

  // Keyboard hidden some other way (iOS "Done"): the cursor is gone, so is the panel.
  const onBlurRow = () => {
    window.setTimeout(() => {
      const a = document.activeElement;
      if (a !== fromInput.current && a !== toInput.current) dismiss();
    }, 0);
  };

  // Move the cursor to DESTINATION inside the tap, so iOS keeps the keyboard up.
  const goTo = () => toInput.current?.focus({ preventScroll: true });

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
  const finishTo = (p: SelectedPlace) => {
    dismiss();
    onPicked(p);
  };
  const pickTo = async (placeId: string) => {
    if (resolving) return;
    setResolving(placeId);
    const p = await to.getPlaceDetails(placeId);
    setResolving(null);
    if (p) finishTo(p);
  };
  const pickMatch = (s: (typeof active.suggestions)[number]) =>
    field === "from"
      ? pickFromPlace(s.place_id, s.structured_formatting.main_text || s.description)
      : pickTo(s.place_id);

  // The panel grows upward from the tapped row, up to just under the header.
  const [panelMax, setPanelMax] = React.useState(280);
  React.useLayoutEffect(() => {
    if (!field) return;
    const row = (field === "from" ? fromRow : toRow).current;
    const header = document.querySelector("[data-travis-header]") as HTMLElement | null;
    if (!row) return;
    const top = row.getBoundingClientRect().top;
    const floor = header ? header.getBoundingClientRect().bottom : 0;
    setPanelMax(Math.max(150, top - floor - HEADER_GAP - 4));
  }, [field]);

  const panel = field && (
    <div
      id="search-suggestions"
      role="listbox"
      aria-busy={active.isLoading}
      className="absolute z-30 overflow-y-auto overscroll-contain border border-travis-hair-strong flex flex-col-reverse"
      style={{
        // Full card width (past the card's 4px padding + 1px border), above the row.
        left: -5,
        right: -5,
        bottom: "100%",
        marginBottom: 4,
        maxHeight: panelMax,
        borderRadius: 12,
        background: "var(--bg-raised)",
        boxShadow: "0 -16px 40px rgba(0,0,0,0.45)",
      }}
      // Keep the cursor (and keyboard) in the field while tapping a suggestion.
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("button")) e.preventDefault();
      }}
    >
      {/* column-reverse: the list hugs the row and grows up; scrolling starts at the bottom. */}
      <div style={{ padding: "2px 12px" }}>
        {!typed ? (
          field === "from" ? (
            <FromEmptyState current={departure} onPick={chooseFrom} />
          ) : (
            <EmptyState
              onPicked={finishTo}
              onSearch={(p, d) => {
                dismiss();
                onSearch(p, d);
              }}
            />
          )
        ) : active.suggestions.length ? (
          <ul className="m-0 p-0 list-none flex flex-col-reverse" style={{ opacity: stale ? 0.45 : 1, transition: "opacity 120ms ease" }}>
            {/* Reversed: the best match sits right above the field. */}
            {active.suggestions.map((s) => (
              <li key={s.place_id}>
                <Row
                  icon={<PinIcon style={{ color: "var(--ink-3)" }} />}
                  title={s.structured_formatting.main_text || s.description}
                  sub={s.structured_formatting.secondary_text}
                  busy={resolving === s.place_id}
                  disabled={stale}
                  onClick={() => pickMatch(s)}
                />
              </li>
            ))}
            <li
              className="font-travis-mono uppercase text-right"
              style={{ fontSize: 9, letterSpacing: "0.1em", color: "var(--ink-4)", padding: "8px 0" }}
            >
              Powered by Google
            </li>
          </ul>
        ) : active.isLoading || stale ? (
          <SkeletonRows n={3} />
        ) : active.failed ? (
          <div className="flex items-center justify-between" style={{ padding: "10px 0" }}>
            <p className="font-travis m-0" style={{ fontSize: 13, color: "var(--ink-3)" }}>
              Couldn't search right now.
            </p>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={active.retry}
              className="font-travis-mono uppercase"
              style={{ fontSize: 11, letterSpacing: "0.1em", color: "var(--ink)", background: "transparent", border: "1px solid var(--hair-strong)", borderRadius: 8, padding: "8px 12px", minHeight: 36 }}
            >
              Try again
            </button>
          </div>
        ) : (
          <p className="font-travis m-0" style={{ fontSize: 13, color: "var(--ink-3)", padding: "14px 0" }}>
            {field === "from" ? "No matching cities." : "No matching destinations."}
          </p>
        )}
      </div>
    </div>
  );

  return (
    <div ref={wrap} className="relative" onPointerDownCapture={holdScroll}>
      {/* One card, one hairline: FROM over DESTINATION. */}
      <div className="border border-travis-hair" style={{ borderRadius: 12, background: "var(--bg-raised)", padding: 4 }}>
        <div ref={fromRow} className="relative">
          <CardRow
            label="From"
            active={field === "from"}
            inputRef={fromInput}
            value={field === "from" ? fromQuery : fromLabel}
            placeholder={fromLabel || (field === "from" ? "City" : "Your city")}
            onFocus={onFocusRow("from")}
            onBlur={onBlurRow}
            onChange={setFromQuery}
            onClear={() => {
              setFromQuery("");
              fromInput.current?.focus({ preventScroll: true });
            }}
            enterKeyHint="next"
            onEnter={() => {
              if (typed && from.suggestions.length && !stale) pickMatch(from.suggestions[0]);
              else goTo();
            }}
            ariaLabel="From"
          />
          {field === "from" && panel}
        </div>
        <div aria-hidden style={{ height: 1, background: "var(--hair)", margin: "0 12px" }} />
        <div ref={toRow} className="relative">
          <CardRow
            label="Destination"
            active={field === "to"}
            inputRef={toInput}
            value={field === "to" ? toQuery : ""}
            placeholder="City or country"
            onFocus={onFocusRow("to")}
            onBlur={onBlurRow}
            onChange={setToQuery}
            onClear={() => {
              setToQuery("");
              toInput.current?.focus({ preventScroll: true });
            }}
            enterKeyHint="search"
            onEnter={() => {
              if (typed && to.suggestions.length && !stale) pickMatch(to.suggestions[0]);
            }}
            ariaLabel="Destination"
          />
          {field === "to" && panel}
        </div>
      </div>
    </div>
  );
});

type WatchedTrip = {
  id: string;
  place: SelectedPlace;
  start: string;
  end: string;
};


const ROW_H = 48; // one line per suggestion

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

/** One row of the search card: a mono label over a plain text field. Tapping anywhere on it focuses the field. */
function CardRow({
  label,
  active,
  inputRef,
  value,
  placeholder,
  onFocus,
  onBlur,
  onChange,
  onClear,
  onEnter,
  enterKeyHint,
  ariaLabel,
}: {
  label: string;
  active: boolean;
  inputRef: React.RefObject<HTMLInputElement>;
  value: string;
  placeholder: string;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (v: string) => void;
  onClear: () => void;
  onEnter: () => void;
  enterKeyHint: "next" | "search";
  ariaLabel: string;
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
          onBlur={onBlur}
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
          aria-controls={active ? "search-suggestions" : undefined}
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
          onMouseDown={(e) => e.preventDefault()}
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
  const { location, locateDevice } = useTravelContext();
  const [permission, setPermission] = React.useState<LocationPermission>("unknown");
  const [locating, setLocating] = React.useState(false);
  React.useEffect(() => void locationPermission().then(setPermission), []);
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

  const offer = offerUseMyLocation({ haveDeviceLocation: !!here, permission });
  // The prompt comes from this tap (never at launch); the found city is then offered above.
  const locateMe = async () => {
    setLocating(true);
    const r = await locateDevice();
    setLocating(false);
    if (r.ok === false) {
      if (r.reason === "denied") setPermission("denied");
      return;
    }
    onPick({ ...fromLocation(r.location), source: "picked" });
  };

  if (!home && !hereDiffers && !recents.length && !offer) return null;
  return (
    <div style={{ paddingBottom: 4 }}>
      {offer && (
        <Row
          icon={<PinIcon style={{ color: "var(--ink-3)" }} />}
          title={locating ? "Finding you…" : "Use my location"}
          busy={locating}
          onClick={() => void locateMe()}
        />
      )}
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
  const { isAuthenticated, userProfile } = useAuth();
  // Monitored trips only: before the account has opted in, saved trips are
  // pending and aren't listed (same rule as the homepage Monitoring list).
  const optedIn = textsConnected(userProfile);
  const [recent] = React.useState(readRecentSearches);
  const [trips, setTrips] = React.useState<WatchedTrip[] | null>(isAuthenticated && optedIn ? null : []);

  React.useEffect(() => {
    if (!isAuthenticated || !optedIn) {
      setTrips([]);
      return;
    }
    let cancelled = false;
    const today = new Date().toISOString().slice(0, 10);
    // `trips` isn't in the generated types yet; RLS returns only this user's rows.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("trips")
      .select("id, destination_name, formatted_address, place_id, country_code, latitude, longitude, start_date, end_date")
      .in("status", ["watching", "pending", "paused"])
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
  }, [isAuthenticated, optedIn]);

  const loading = trips === null;
  if (!loading && !trips.length && !recent.length) return null;

  return (
    <div style={{ paddingBottom: 4 }}>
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
              sub={p.formatted_address !== p.name ? p.formatted_address.split(",").slice(-1)[0].trim() : ""}
              onClick={() => onPicked(p)}
            />
          ))}
        </>
      )}
    </div>
  );
}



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
      {/* One line: the place, then a small right-aligned label (Home, Current location, country, dates). */}
      <span
        className="flex-1 min-w-0 flex items-center gap-3"
        style={{ borderBottom: "1px solid var(--hair)", height: ROW_H }}
      >
        <span className="flex-1 min-w-0 truncate" style={{ fontSize: 15, lineHeight: 1.2 }}>
          {title}
        </span>
        {sub && (
          <span className="shrink truncate text-right" style={{ fontSize: 12, color: "var(--ink-3)", maxWidth: "45%" }}>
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

