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
import { MONTHS_SHORT } from "./CalendarSheet";
import { CalendarIcon, PinIcon } from "./IconSet";

/**
 * The Home search card: FROM over DESTINATION, one hairline, same row height,
 * type and focus state. Tapping a row makes it an inline text field and lists
 * suggestions directly under the card, in place (the page scrolls the card
 * near the top). Picking a FROM city, or "Next" on the keyboard, focuses
 * DESTINATION; picking a destination hands off to the date step.
 */

export type Field = "from" | "to";

export type SearchCardHandle = {
  /** Focus DESTINATION (call inside a tap so iOS opens the keyboard). */
  focusDestination: () => void;
};

type Props = {
  /** A destination was picked: go pick dates. */
  onPicked: (p: SelectedPlace) => void;
  /** A watched trip was picked: straight to its results. */
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
  /** A row gained focus (field) or the card was dismissed (null). */
  onActiveChange?: (field: Field | null) => void;
};

export const SearchCard = React.forwardRef<SearchCardHandle, Props>(function SearchCard(
  { onPicked, onSearch, onActiveChange },
  ref,
) {
  const [field, setFieldRaw] = React.useState<Field | null>(null);
  const [toQuery, setToQuery] = React.useState("");
  const [fromQuery, setFromQuery] = React.useState("");
  const [resolving, setResolving] = React.useState<string | null>(null);
  const toInput = React.useRef<HTMLInputElement>(null);
  const fromInput = React.useRef<HTMLInputElement>(null);
  const wrap = React.useRef<HTMLDivElement>(null);
  const { setPickedDeparture } = useTravelContext();
  const departure = useDeparture();
  // A FROM pick shows at once; the place details (coordinates) land a moment later.
  const [pendingFrom, setPendingFrom] = React.useState<string | null>(null);

  const setField = React.useCallback((f: Field | null) => {
    setFieldRaw((prev) => {
      if (prev !== f) onActiveChange?.(f);
      return f;
    });
  }, [onActiveChange]);

  React.useImperativeHandle(ref, () => ({
    focusDestination: () => toInput.current?.focus({ preventScroll: true }),
  }));

  const to = useGooglePlaces(toQuery, field === "to", "destination");
  const from = useGooglePlaces(fromQuery, field === "from", "city");
  const active = field === "from" ? from : to;
  const query = field === "from" ? fromQuery : field === "to" ? toQuery : "";

  // Tap outside the card and its suggestions (or Escape): put the card away.
  React.useEffect(() => {
    if (!field) return;
    const away = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) dismiss();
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

  const dismiss = () => {
    fromInput.current?.blur();
    toInput.current?.blur();
    setFromQuery("");
    setField(null);
  };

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
      setToQuery("");
      setField(null);
      onPicked(p);
    }
  };
  const pickToPlace = (p: SelectedPlace) => {
    toInput.current?.blur();
    setToQuery("");
    setField(null);
    onPicked(p);
  };

  const fromLabel = pendingFrom ?? departure?.label ?? "";

  return (
    <div ref={wrap}>
      {/* One card, one hairline: FROM over DESTINATION. */}
      <div
        className="border border-travis-hair"
        style={{ borderRadius: 12, background: "var(--bg-raised)", padding: 4 }}
      >
        <CardRow
          label="From"
          active={field === "from"}
          inputRef={fromInput}
          value={field === "from" ? fromQuery : fromLabel}
          placeholder={field === "from" ? fromLabel || "City" : "Your city"}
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

      {field && (
        <>
          {/* Loading: a thin sweep under the card; nothing else moves. */}
          <div aria-hidden className="relative overflow-hidden" style={{ height: 2, marginTop: 6 }}>
            {typed && active.isLoading && <span className="travis-search-sweep" />}
          </div>
          <div
            id="search-results"
            role="listbox"
            aria-busy={active.isLoading}
            // Room under the list so the card can sit near the top while it's short.
            style={{ minHeight: "70dvh" }}
            // Keep the keyboard up while tapping a suggestion.
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("button")) e.preventDefault();
            }}
          >
            {!typed ? (
              field === "from" ? (
                <FromEmptyState current={departure} onPick={chooseFrom} />
              ) : (
                <EmptyState onPicked={pickToPlace} onSearch={onSearch} />
              )
            ) : showRows ? (
              <ul className="m-0 p-0 list-none" style={{ opacity: stale ? 0.45 : 1, transition: "opacity 120ms ease" }}>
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
      )}
    </div>
  );
});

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
