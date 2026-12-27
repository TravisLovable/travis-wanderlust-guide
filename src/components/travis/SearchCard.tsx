import * as React from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useGooglePlaces, type SelectedPlace } from "@/hooks/useGooglePlaces";
import { readRecentSearches } from "@/lib/recentSearches";
import { addRecentDeparture, readRecentDepartures } from "@/lib/recentDepartures";
import { useTravelContext } from "@/contexts/TravelContext";
import { useDeparture } from "@/hooks/useDeparture";
import { departureFromPlace, fromLocation, km, useHomePoint, type Departure } from "@/lib/departure";
import { homeCountryCode } from "@/lib/home";
import { MONTHS_SHORT } from "./CalendarSheet";
import { CalendarIcon, PinIcon } from "./IconSet";

/**
 * The Home search card: FROM over DESTINATION, one hairline, same row height,
 * type and focus state. The page never scrolls or moves.
 *
 * - Suggestions first, keyboard second: tapping a row opens its suggestions
 *   in place, right under that row, with the keyboard closed. FROM: Home,
 *   Current location (if different), Recent. DESTINATION: watched trips and
 *   recent searches. The last row, "Type a city…", or tapping the active row
 *   again, focuses the input and opens the keyboard.
 * - While typing, matches show as a chip bar pinned to the top of the
 *   keyboard (visualViewport); nothing lists under the card.
 * - One row is active at a time. Picking a FROM city moves to DESTINATION's
 *   suggestions, keyboard closed; picking a destination hands off to dates.
 */

export type Field = "from" | "to";

export type SearchCardHandle = {
  /** Open DESTINATION's suggestions (keyboard closed). */
  openDestination: () => void;
};

type Props = {
  /** A destination was picked: go pick dates. */
  onPicked: (p: SelectedPlace) => void;
  /** A watched trip was picked: straight to its results. */
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
};

const CHIP_BAR_H = 52;

export const SearchCard = React.forwardRef<SearchCardHandle, Props>(function SearchCard({ onPicked, onSearch }, ref) {
  const [field, setField] = React.useState<Field | null>(null);
  const [typing, setTyping] = React.useState(false);
  const [toQuery, setToQuery] = React.useState("");
  const [fromQuery, setFromQuery] = React.useState("");
  const [resolving, setResolving] = React.useState<string | null>(null);
  const toInput = React.useRef<HTMLInputElement>(null);
  const fromInput = React.useRef<HTMLInputElement>(null);
  const wrap = React.useRef<HTMLDivElement>(null);
  const bar = React.useRef<HTMLDivElement>(null);
  const fromRow = React.useRef<HTMLDivElement>(null);
  const toRow = React.useRef<HTMLDivElement>(null);
  const { setPickedDeparture } = useTravelContext();
  const departure = useDeparture();
  // A FROM pick shows at once; the place details (coordinates) land a moment later.
  const [pendingFrom, setPendingFrom] = React.useState<string | null>(null);

  const to = useGooglePlaces(toQuery, field === "to" && typing, "destination");
  const from = useGooglePlaces(fromQuery, field === "from" && typing, "city");
  const active = field === "from" ? from : to;
  const query = field === "from" ? fromQuery : field === "to" ? toQuery : "";
  const inputOf = (f: Field) => (f === "from" ? fromInput : toInput);

  const closeKeyboard = () => {
    fromInput.current?.blur();
    toInput.current?.blur();
    setTyping(false);
  };
  /** Show a row's suggestions, keyboard closed. */
  const open = (f: Field) => {
    closeKeyboard();
    setFromQuery("");
    setToQuery("");
    setField(f);
  };
  /** Focus a row's input: opens the keyboard (call inside the tap). */
  const type = (f: Field) => {
    setField(f);
    setTyping(true);
    inputOf(f).current?.focus({ preventScroll: true });
  };
  const dismiss = () => {
    closeKeyboard();
    setFromQuery("");
    setToQuery("");
    setField(null);
  };

  React.useImperativeHandle(ref, () => ({ openDestination: () => open("to") }));

  // Tap outside the card, its suggestions and the chip bar (or Escape): put it away.
  React.useEffect(() => {
    if (!field) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (wrap.current?.contains(t) || bar.current?.contains(t)) return;
      dismiss();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field]);

  const typed = query.trim().length >= 2;
  const stale = typed && active.resultsFor !== query; // showing an older query's list

  const chooseFrom = (d: Departure) => {
    setPickedDeparture(d);
    setPendingFrom(null);
    open("to");
  };
  const pickFromPlace = async (placeId: string, label: string) => {
    if (resolving) return;
    setPendingFrom(label);
    open("to");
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

  // Suggestions sit right under the tapped row, as tall as the screen allows.
  const [dropMax, setDropMax] = React.useState(320);
  React.useLayoutEffect(() => {
    if (!field || typing) return;
    const row = (field === "from" ? fromRow : toRow).current;
    if (!row) return;
    const bottom = row.getBoundingClientRect().bottom;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    setDropMax(Math.max(160, vh - bottom - 24));
  }, [field, typing]);

  const fromLabel = pendingFrom ?? departure?.label ?? "";
  const rowTap = (f: Field) => (e: React.MouseEvent) => {
    e.preventDefault();
    if (field === f) type(f); // tapping the active row again opens the keyboard
    else open(f);
  };

  const dropdown = field && !typing && (
    <div
      id="search-suggestions"
      role="listbox"
      className="absolute z-30 overflow-y-auto overscroll-contain border border-travis-hair-strong"
      style={{
        // Full card width (past the card's 4px padding + 1px border).
        left: -5,
        right: -5,
        top: "100%",
        marginTop: 4,
        maxHeight: dropMax,
        borderRadius: 12,
        background: "var(--bg-raised)",
        boxShadow: "0 16px 40px rgba(0,0,0,0.45)",
        padding: "2px 12px",
      }}
    >
      {field === "from" ? (
        <FromEmptyState current={departure} onPick={chooseFrom} />
      ) : (
        <EmptyState onPicked={finishTo} onSearch={(p, d) => { dismiss(); onSearch(p, d); }} />
      )}
      <Row
        icon={<SearchGlyph />}
        title={field === "from" ? "Type a city…" : "Type a city or country…"}
        onClick={() => type(field)}
      />
    </div>
  );

  return (
    <div ref={wrap} className="relative">
      {/* One card, one hairline: FROM over DESTINATION. */}
      <div className="border border-travis-hair" style={{ borderRadius: 12, background: "var(--bg-raised)", padding: 4 }}>
        <div ref={fromRow} className="relative">
          <CardRow
            label="From"
            active={field === "from"}
            typing={field === "from" && typing}
            inputRef={fromInput}
            value={field === "from" && typing ? fromQuery : fromLabel}
            placeholder={field === "from" && typing ? fromLabel || "City" : "Your city"}
            onTap={rowTap("from")}
            onChange={setFromQuery}
            onBlur={() => setTyping(false)}
            onClear={() => {
              setFromQuery("");
              fromInput.current?.focus({ preventScroll: true });
            }}
            enterKeyHint="next"
            onEnter={() => {
              if (typed && from.suggestions.length && !stale) pickMatch(from.suggestions[0]);
              else open("to");
            }}
            ariaLabel="From"
          />
          {field === "from" && dropdown}
        </div>
        <div aria-hidden style={{ height: 1, background: "var(--hair)", margin: "0 12px" }} />
        <div ref={toRow} className="relative">
          <CardRow
            label="Destination"
            active={field === "to"}
            typing={field === "to" && typing}
            inputRef={toInput}
            value={field === "to" && typing ? toQuery : ""}
            placeholder="City or country"
            onTap={rowTap("to")}
            onChange={setToQuery}
            onBlur={() => setTyping(false)}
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
          {field === "to" && dropdown}
        </div>
      </div>

      {field && typing && (
        <ChipBar barRef={bar}>
          {!typed ? (
            <ChipHint>{field === "from" ? "Type a city" : "Type a city or country"}</ChipHint>
          ) : active.suggestions.length ? (
            active.suggestions.map((s) => (
              <Chip
                key={s.place_id}
                title={s.structured_formatting.main_text || s.description}
                sub={s.structured_formatting.secondary_text}
                busy={resolving === s.place_id}
                dim={stale}
                onPick={() => !stale && pickMatch(s)}
              />
            ))
          ) : active.isLoading || stale ? (
            <ChipHint>Searching…</ChipHint>
          ) : (
            <ChipHint>{field === "from" ? "No matching cities" : "No matching destinations"}</ChipHint>
          )}
        </ChipBar>
      )}
    </div>
  );
});

/** Matches while typing: a horizontal bar pinned to the top of the keyboard. */
function ChipBar({ barRef, children }: { barRef: React.RefObject<HTMLDivElement>; children: React.ReactNode }) {
  const [top, setTop] = React.useState<number | null>(null);
  React.useEffect(() => {
    const vv = window.visualViewport;
    const place = () => {
      const h = vv ? vv.height + vv.offsetTop : window.innerHeight;
      setTop(h - CHIP_BAR_H);
    };
    place();
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    // iOS animates the keyboard in; settle after it.
    const t = window.setTimeout(place, 400);
    return () => {
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
      window.clearTimeout(t);
    };
  }, []);
  if (top == null) return null;
  // Portal: a fixed bar inside the page's scroller would scroll with it.
  return createPortal(
    <div
      ref={barRef}
      role="listbox"
      aria-label="Matches"
      className="fixed left-0 right-0 z-50 flex items-center gap-2 overflow-x-auto no-scrollbar"
      style={{
        top,
        height: CHIP_BAR_H,
        padding: "0 12px",
        background: "var(--bg-raised)",
        borderTop: "1px solid var(--hair-strong)",
        scrollbarWidth: "none",
      }}
      // Keep the keyboard up while tapping a chip.
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}

function Chip({ title, sub, busy, dim, onPick }: { title: string; sub?: string; busy?: boolean; dim?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={false}
      onClick={onPick}
      className="shrink-0 inline-flex items-baseline gap-1.5 cursor-pointer font-travis border border-travis-hair-strong"
      style={{
        height: 36,
        padding: "0 14px",
        alignItems: "center",
        borderRadius: 999,
        background: "var(--bg-inset)",
        color: "var(--ink)",
        opacity: dim || busy ? 0.5 : 1,
        transition: "opacity 120ms ease",
        maxWidth: 260,
      }}
    >
      <span className="truncate" style={{ fontSize: 14, fontWeight: 500 }}>{title}</span>
      {sub && <span className="truncate" style={{ fontSize: 12, color: "var(--ink-3)" }}>{sub.split(",").slice(-1)[0].trim()}</span>}
    </button>
  );
}

function ChipHint({ children }: { children: React.ReactNode }) {
  return <span className="font-travis" style={{ fontSize: 13, color: "var(--ink-4)", padding: "0 4px" }}>{children}</span>;
}

function SearchGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden style={{ color: "var(--ink-3)" }}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M20 20l-4.2-4.2" strokeLinecap="round" />
    </svg>
  );
}

type WatchedTrip = {
  id: string;
  place: SelectedPlace;
  start: string;
  end: string;
};


const ROW_H = 60;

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

/**
 * One row of the search card. The input is always mounted (so a tap can focus
 * it and open the keyboard), but only takes taps while typing; otherwise the
 * row is a button that opens its suggestions.
 */
function CardRow({
  label,
  active,
  typing,
  inputRef,
  value,
  placeholder,
  onTap,
  onChange,
  onBlur,
  onClear,
  onEnter,
  enterKeyHint,
  ariaLabel,
}: {
  label: string;
  active: boolean;
  typing: boolean;
  inputRef: React.RefObject<HTMLInputElement>;
  value: string;
  placeholder: string;
  onTap: (e: React.MouseEvent) => void;
  onChange: (v: string) => void;
  onBlur: () => void;
  onClear: () => void;
  onEnter: () => void;
  enterKeyHint: "next" | "search";
  ariaLabel: string;
}) {
  return (
    <div
      role={typing ? undefined : "button"}
      tabIndex={typing ? undefined : 0}
      aria-expanded={active}
      aria-label={typing ? undefined : `${ariaLabel}${value ? `: ${value}` : ""}`}
      onClick={typing ? undefined : onTap}
      onMouseDown={typing ? undefined : (e) => e.preventDefault()}
      onKeyDown={typing ? undefined : (e) => (e.key === "Enter" || e.key === " ") && onTap(e as unknown as React.MouseEvent)}
      className="flex items-center gap-2 cursor-pointer transition-colors select-none"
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
          readOnly={!typing}
          tabIndex={typing ? 0 : -1}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="words"
          spellCheck={false}
          enterKeyHint={enterKeyHint}
          className="bg-transparent border-0 outline-none w-full min-w-0 font-travis p-0"
          // 16px: smaller makes iOS zoom the page on focus.
          style={{
            color: "var(--ink)",
            fontSize: 16,
            fontWeight: 500,
            lineHeight: 1.2,
            letterSpacing: "-0.005em",
            pointerEvents: typing ? "auto" : "none",
            caretColor: typing ? undefined : "transparent",
          }}
        />
      </span>
      {typing && value && (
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
    </div>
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

