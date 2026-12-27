import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Banknote, CalendarDays, Clock, CloudSun, Landmark, MapPin, Pill, PlaneLanding, Stamp, Syringe, X, type LucideIcon } from "lucide-react";
import { SHOW_CARD } from "@/config/cardSources";
import { toCountryCode } from "@/lib/countryCodes";
import { useEvents } from "@/hooks/useEvents";
import type { OnTheGround, VerifiedTripFacts } from "@/hooks/useVerifiedTripFacts";
import type { TravisEvent } from "@/services/events";
import type { SelectedPlace } from "@/types/place";
import { SectionErrorBoundary } from "./SectionErrorBoundary";
import { StatusPip, type StatusKind } from "../StatusPip";
import { EntryCard } from "./EntryCard";
import { HealthCard } from "./HealthCard";
import { TimeCard } from "./TimeCard";
import { TransitCard } from "./TransitCard";
import { CurrencyCard } from "./CurrencyCard";
import { EventsCard } from "./EventsCard";
import { GroundCard } from "./GroundCard";
import { WeatherPanel } from "./WeatherPanel";
import WaterSafetyWidget from "@/components/WaterSafetyWidget";
import PharmacyIntelCard from "@/components/PharmacyIntelCard";
import PowerAdaptorWidget from "@/components/PowerAdaptorWidget";
import EmergencyContactsCard from "@/components/EmergencyContactsCard";

export type SectionKey = "entry" | "health" | "weather" | "events" | "ground" | "transfer" | "money" | "time" | "pharmacy" | "local";

type Props = {
  placeDetails: SelectedPlace | null;
  dates: { checkin: string; checkout: string };
  destination: string;
  passport: string | null;
  facts: VerifiedTripFacts | null;
  /** On the ground: plain-language civic items (null while loading or unavailable). */
  ground?: OnTheGround | null;
  /** CDC: yellow fever vaccine required for entry from the US. */
  yellowFeverRequired?: boolean;
  /** Number of badged icons, reported whenever it changes (null while loading). */
  onBadgeCount?: (n: number | null) => void;
};

// Fixed order. `show: false` renders the icon disabled (no data source yet).
const SECTIONS: { key: SectionKey; label: string; title: string; Icon: LucideIcon; show: boolean }[] = [
  { key: "entry", label: "Entry", title: "Entry", Icon: Stamp, show: true },
  { key: "health", label: "Health", title: "Health", Icon: Syringe, show: SHOW_CARD.health },
  { key: "weather", label: "Weather", title: "Weather", Icon: CloudSun, show: true },
  { key: "events", label: "Events", title: "Holidays & events", Icon: CalendarDays, show: true },
  { key: "ground", label: "Ground", title: "On the ground", Icon: Landmark, show: true },
  { key: "transfer", label: "Transfer", title: "Airport transfer", Icon: PlaneLanding, show: SHOW_CARD.transit },
  { key: "money", label: "Money", title: "Money", Icon: Banknote, show: true },
  { key: "time", label: "Time", title: "Time", Icon: Clock, show: true },
  { key: "pharmacy", label: "Pharmacy", title: "Pharmacy", Icon: Pill, show: SHOW_CARD.pharmacy },
  { key: "local", label: "Local", title: "Water, power & help", Icon: MapPin, show: true },
];

/** Attendance at which an event visibly affects a visitor (same as the texting assistant). */
const BIG_EVENT = 20_000;
const WET = /rain|drizzle|shower|storm|thunder|snow|sleet|blizzard/i;

/**
 * Which sections have something the traveler should act on. Data-driven and
 * deliberately simple; every rule reads verified facts or listed events.
 */
export function sectionBadges(
  f: VerifiedTripFacts | null,
  events: TravisEvent[],
  yellowFeverRequired = false,
  ground: OnTheGround | null = null,
): Partial<Record<SectionKey, string>> {
  const out: Partial<Record<SectionKey, string>> = {};
  if (f?.entry) {
    // Travel Buddy colour "green" = no visa needed. Anything else (visa on
    // arrival, eVisa, visa required) or an arrival form needs action.
    if ((f.entry.status && f.entry.status !== "green") || f.entry.arrivalFormality) {
      // Visa action first; otherwise the form(s) to file (entry or exit).
      out.entry = (f.entry.status && f.entry.status !== "green" ? f.entry.statusLabel : null)
        ?? (f.entry.arrivalFormality ? (/form|card/i.test(f.entry.arrivalFormality) ? f.entry.arrivalFormality : `${f.entry.arrivalFormality} form`) : null)
        ?? "Entry needs action";
    }
  }
  if (yellowFeverRequired) out.health = "Vaccine required to enter";
  const wet = f?.weather?.tripDaysInForecast.filter((d) => WET.test(d.condition)).length ?? 0;
  if (wet) out.weather = `Rain or snow on ${wet} day${wet === 1 ? "" : "s"}`;
  const holidays = (f?.holidaysDuringTrip?.length ?? 0) + events.filter((e) => e.category === "holiday").length;
  const big = events.filter((e) => (e.attendance ?? 0) >= BIG_EVENT).length;
  if (holidays || big) out.events = holidays ? "Public holiday during your trip" : "Major event during your trip";
  const civic = ground?.items.find((i) => i.dot);
  if (civic) out.ground = civic.headline;
  return out;
}

export function TripSections({ placeDetails, dates, destination, passport, facts, ground = null, yellowFeverRequired, onBadgeCount }: Props) {
  const [open, setOpen] = React.useState<SectionKey | null>(null);
  // Entry's status, shown as the overlay title's badge.
  const [entryKind, setEntryKind] = React.useState<StatusKind | null>(null);

  const city = placeDetails?.name ?? destination.split(",")[0];
  const countryCode = placeDetails?.country_code?.toUpperCase();
  const { events } = useEvents(
    dates.checkin && dates.checkout && (countryCode || city)
      ? {
          city,
          countryCode,
          latitude: placeDetails?.latitude,
          longitude: placeDetails?.longitude,
          startDate: dates.checkin,
          endDate: dates.checkout,
        }
      : null,
  );
  const badges = sectionBadges(facts, events, yellowFeverRequired, ground);
  const badgeCount = facts ? Object.keys(badges).length : null;
  React.useEffect(() => {
    onBadgeCount?.(badgeCount);
  }, [badgeCount, onBadgeCount]);
  const current = SECTIONS.find((s) => s.show && s.key === open) ?? null;

  // Fade the edge(s) that have more icons beyond them, so the overflow reads
  // as "scroll for more" rather than a clipped row.
  const rowRef = React.useRef<HTMLElement>(null);
  const [edges, setEdges] = React.useState({ left: false, right: true });
  const measure = React.useCallback(() => {
    const el = rowRef.current;
    if (!el) return;
    const left = el.scrollLeft > 2;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  React.useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [measure]);
  const fade = `linear-gradient(to right, ${edges.left ? "transparent 0, #000 32px" : "#000 0"}, ${edges.right ? "#000 calc(100% - 48px), transparent 100%" : "#000 100%"})`;

  return (
    <>
      {/* Bleeds to the right edge so the last visible icon peeks as a scroll hint. */}
      <nav
        ref={rowRef}
        onScroll={measure}
        aria-label="Trip details"
        className="trip-icons -mr-5 md:mr-0"
        style={{ WebkitMaskImage: fade, maskImage: fade }}
      >
        {SECTIONS.map(({ key, label, Icon, show }) => (
          <button
            key={key}
            type="button"
            disabled={!show}
            onClick={() => setOpen(key)}
            aria-label={badges[key] ? `${label}: ${badges[key]}` : show ? label : `${label} (not available yet)`}
            className="trip-icon flex flex-col items-center bg-transparent border-0 p-0 cursor-pointer disabled:cursor-default"
            style={{ gap: 8, opacity: show ? 1 : 0.3 }}
          >
            <span className="relative inline-flex" style={{ color: "var(--ink-2)" }}>
              <Icon size={24} strokeWidth={1.25} aria-hidden />
              {badges[key] && (
                <span
                  aria-hidden
                  style={{
                    position: "absolute",
                    top: -2,
                    right: -5,
                    width: 7,
                    height: 7,
                    borderRadius: 999,
                    background: "var(--signal-ok)",
                  }}
                />
              )}
            </span>
            <span
              className="font-travis whitespace-nowrap"
              style={{ fontSize: 11.5, color: "var(--ink-3)" }}
            >
              {label}
            </span>
          </button>
        ))}
      </nav>

      <SectionOverlay
        open={!!current}
        onClose={() => setOpen(null)}
        title={current?.title ?? ""}
        badge={current?.key === "entry" && entryKind ? <StatusPip kind={entryKind} /> : null}
      >
        {current && (
          <SectionErrorBoundary label={current.title}>
            <SectionBody
              k={current.key}
              placeDetails={placeDetails}
              dates={dates}
              destination={destination}
              passport={passport}
              ground={ground}
              onEntryKind={setEntryKind}
            />
          </SectionErrorBoundary>
        )}
      </SectionOverlay>
    </>
  );
}

function SectionBody({
  k,
  placeDetails,
  dates,
  destination,
  passport,
  ground,
  onEntryKind,
}: { k: SectionKey; onEntryKind?: (k: StatusKind | null) => void } & Omit<Props, "facts">) {
  const domestic =
    !!placeDetails?.country_code &&
    !!passport && toCountryCode(passport) === placeDetails.country_code.toUpperCase();
  const framed = (children: React.ReactNode) => (
    <div
      className="overflow-hidden"
      style={{ border: "1px solid var(--hair-strong)", borderRadius: 6, background: "var(--bg-raised)" }}
    >
      {children}
    </div>
  );
  switch (k) {
    case "entry":
      return (
        // No inner frame or second "Entry" title: the overlay's title + badge head it.
        <EntryCard placeDetails={placeDetails} passport={passport} dates={dates} onKind={onEntryKind} />
      );
    case "health":
      return framed(<HealthCard placeDetails={placeDetails} domestic={domestic} isLast />);
    case "pharmacy":
      return <PharmacyIntelCard placeDetails={placeDetails} />;
    case "weather":
      return <WeatherPanel lat={placeDetails?.latitude} lng={placeDetails?.longitude} dates={dates} />;
    case "events":
      return <EventsCard placeDetails={placeDetails} dates={dates} destination={destination} />;
    case "ground":
      return <GroundCard ground={ground ?? null} />;
    case "transfer":
      return <TransitCard placeDetails={placeDetails} />;
    case "money":
      return <CurrencyCard placeDetails={placeDetails} />;
    case "time":
      return framed(<TimeCard placeDetails={placeDetails} isLast />);
    case "local":
      return (
        <div className="grid gap-3">
          <WaterSafetyWidget placeDetails={placeDetails} />
          <PowerAdaptorWidget placeDetails={placeDetails} />
          {SHOW_CARD.emergency && <EmergencyContactsCard placeDetails={placeDetails} />}
        </div>
      );
  }
}

/**
 * Centered card over a frosted, dimmed page. Closes on outside tap, Escape,
 * the close button, or a downward swipe that starts at the top of the card.
 */
export function SectionOverlay({
  open,
  onClose,
  title,
  badge,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Optional status badge beside the title (Entry). */
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [dragY, setDragY] = React.useState(0);
  const start = React.useRef<number | null>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) setDragY(0);
  }, [open]);

  const onTouchStart = (e: React.TouchEvent) => {
    start.current = (scroller.current?.scrollTop ?? 0) <= 0 ? e.touches[0].clientY : null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (start.current == null) return;
    const dy = e.touches[0].clientY - start.current;
    setDragY(dy > 0 ? dy : 0);
  };
  const onTouchEnd = () => {
    if (start.current != null && dragY > 90) onClose();
    else setDragY(0);
    start.current = null;
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          className="fixed inset-0 z-50 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
          style={{
            background: "rgba(0,0,0,0.45)",
            backdropFilter: "blur(14px) saturate(120%)",
            WebkitBackdropFilter: "blur(14px) saturate(120%)",
          }}
        />
        <DialogPrimitive.Content
          className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-24px)] max-w-[520px] -translate-x-1/2 -translate-y-1/2 duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 focus:outline-none"
          ref={panel}
          tabIndex={-1}
          // Focus the card itself (not the close button) so no focus ring flashes on open.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            panel.current?.focus();
          }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          style={{
            marginTop: dragY,
            opacity: dragY ? Math.max(0.4, 1 - dragY / 400) : undefined,
            transition: start.current == null ? "margin-top 160ms ease, opacity 160ms ease" : "none",
          }}
        >
          <div
            style={{
              background: "var(--bg)",
              border: "1px solid var(--hair-strong)",
              borderRadius: 14,
              boxShadow: "0 24px 80px rgba(0,0,0,0.55)",
              color: "var(--ink)",
            }}
          >
            <div className="flex items-center justify-between" style={{ padding: "12px 12px 8px 18px" }}>
              <DialogPrimitive.Title
                className="font-travis-mono uppercase"
                style={{ fontSize: 10, letterSpacing: "0.16em", color: "var(--ink-3)", margin: 0 }}
              >
                {title}
              </DialogPrimitive.Title>
              <div className="flex items-center" style={{ gap: 12 }}>
              {badge}
              <DialogPrimitive.Close
                aria-label="Close"
                className="inline-flex items-center justify-center cursor-pointer bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 999,
                  border: "1px solid var(--hair-strong)",
                  color: "var(--ink-2)",
                }}
              >
                <X size={15} strokeWidth={1.75} aria-hidden />
              </DialogPrimitive.Close>
              </div>
            </div>
            <DialogPrimitive.Description className="sr-only">
              Details for this part of your trip. Swipe down or tap outside to close.
            </DialogPrimitive.Description>
            <div
              ref={scroller}
              className="overflow-y-auto overscroll-contain"
              style={{ maxHeight: "calc(100dvh - 140px)", padding: "4px 12px 14px" }}
            >
              {children}
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
