import * as React from "react";
import type { SelectedPlace } from "@/hooks/useGooglePlaces";
import { useDeparture } from "@/hooks/useDeparture";

import { Topbar } from "./Topbar";
import { MobileHeader } from "./MobileHeader";
import { SearchFlow, primeKeyboard } from "./SearchFlow";
import { MonitoringList } from "./MonitoringList";
import { PinIcon } from "./IconSet";
import { DepartureSheet } from "./DepartureSheet";
import { cn } from "@/lib/utils";

export type HomeProps = {
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
};

export function Home({ onSearch }: HomeProps) {
  // Search happens in a full-screen view (SearchFlow): destination → dates →
  // straight to results. `flowPlace` starts it on the date step (Monitoring).
  const [flowOpen, setFlowOpen] = React.useState(false);
  const [flowPlace, setFlowPlace] = React.useState<SelectedPlace | null>(null);
  const [departureOpen, setDepartureOpen] = React.useState(false);

  // Always open at the top (headline + destination box in view). The one
  // exception is the LIVE chip's link to the monitored list (/#monitoring).
  const mainRef = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (window.location.hash !== "#monitoring" && mainRef.current) mainRef.current.scrollTop = 0;
  }, []);

  // Departure before dates are picked: a picked city, else the current city
  // when far from home, else the home city. Results re-check with the trip date.
  const departure = useDeparture();

  const openSearch = (startAt: SelectedPlace | null = null) => {
    // Destination step: open the iOS keyboard inside this tap (see primeKeyboard).
    if (!startAt) primeKeyboard();
    setFlowPlace(startAt);
    setFlowOpen(true);
  };


  return (
    <div
      className="w-full font-travis flex flex-col overflow-hidden"
      // Fixed viewport-height shell: the header stays pinned and the content
      // beneath it scrolls, so nothing (e.g. MONITORING) clips at the bottom.
      // 100dvh + viewport-fit=cover spans the full screen incl. safe areas.
      style={{ height: "100dvh", background: "var(--bg)", color: "var(--ink)" }}
    >
      {/* Fixed header — never scrolls. Safe-area top inset lives inside the header. */}
      <div className="shrink-0">
        <Topbar />

        {/* Mobile header — desktop uses the sticky Topbar above (hidden under md). */}
        <MobileHeader />
      </div>

      {/* Scrollable content region beneath the fixed header. min-h-0 lets the
          flex child shrink so overflow-y-auto actually scrolls. overflow-x-hidden
          + touch-action:pan-y + overscroll-behavior-x:none keep it strictly
          vertical — no horizontal drag, pan, or rubber-band. */}
      <main
        ref={mainRef}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 md:px-8 pt-[clamp(16px,4dvh,40px)] md:pt-16"
        style={{ touchAction: "pan-y", overscrollBehaviorX: "none" }}
      >
        <div className="travis-rise max-w-[1180px] mx-auto w-full">
          <h1
            className="font-travis-display uppercase"
            style={{
              fontWeight: 500,
              // Scales with width and height, so the headline and the
              // destination box both fit above the fold (iPhone SE to Pro Max).
              fontSize: "clamp(48px, min(19.5vw, 10.5dvh), 88px)",
              lineHeight: 0.95,
              letterSpacing: "-0.035em",
              margin: "0 0 clamp(24px, min(14vw, 5.5dvh), 72px) 0",
              color: "rgba(255,255,255,0.92)",
            }}
          >
            The world
            <br />
            awaits.
          </h1>

          {/* Search card: FROM (departure city) over DESTINATION, one hairline between. */}
          <div
            className="border border-travis-hair overflow-visible relative"
            style={{
              background: "var(--bg-raised)",
              borderRadius: 12,
              padding: 6,
            }}
          >
            <button
              type="button"
              onClick={() => setDepartureOpen(true)}
              aria-label={`From ${departure?.label ?? "not set"}. Change departure city`}
              className="w-full text-left cursor-pointer bg-transparent border-0 transition-colors hover:bg-white/[0.02] rounded-lg"
              // A little tighter than DESTINATION so the first Monitoring row stays above the fold.
              style={{ padding: "11px 22px" }}
            >
              <div
                className="font-travis-mono uppercase"
                style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-4)", marginBottom: 4 }}
              >
                From
              </div>
              <div
                className="font-travis truncate"
                style={{
                  fontSize: 14,
                  fontWeight: 500,
                  lineHeight: 1.15,
                  color: departure ? "rgba(255,255,255,0.98)" : "var(--ink-3)",
                  letterSpacing: "-0.005em",
                }}
              >
                {departure?.label ?? "Your city"}
              </div>
            </button>
            <div aria-hidden style={{ height: 1, background: "var(--hair)", margin: "0 16px" }} />
            <FieldButton
              label="Destination"
              icon={<PinIcon style={{ color: "var(--ink-3)" }} />}
              value="City or country"
              muted
              onClick={() => openSearch()}
            />
          </div>

          <p
            className="font-travis"
            style={{
              marginTop: 12,
              fontSize: 12.5,
              color: "var(--ink-3)",
              letterSpacing: "-0.005em",
              lineHeight: 1.5,
            }}
          >
            Entry rules, airport friction, weather, currency — resolved before you go.
          </p>
        </div>

        <div className="max-w-[1180px] mx-auto w-full">
          <MonitoringList
            onPick={(trip) => {
              // Straight to the normal results page for this trip's destination and dates.
              const place: SelectedPlace = {
                name: trip.destination_name,
                formatted_address: trip.formatted_address ?? trip.destination_name,
                country_code: trip.country_code ?? undefined,
                latitude: Number(trip.latitude),
                longitude: Number(trip.longitude),
                place_id: trip.place_id ?? trip.id,
              };
              onSearch(place, { checkin: trip.start_date, checkout: trip.end_date });
            }}
          />
        </div>

        <div className="pb-[calc(3rem+var(--sab))] md:pb-20" />
      </main>

      <SearchFlow
        open={flowOpen}
        onClose={() => setFlowOpen(false)}
        initialPlace={flowPlace}
        onSearch={(p, dates) => {
          setFlowOpen(false);
          onSearch(p, dates);
        }}
      />

      <DepartureSheet open={departureOpen} onOpenChange={setDepartureOpen} />
    </div>
  );
}

type FieldButtonProps = {
  label: string;
  icon: React.ReactNode;
  value: string;
  muted?: boolean;
  divider?: boolean;
  onClick: () => void;
};

function FieldButton({
  label,
  icon,
  value,
  muted = false,
  divider = false,
  onClick,
}: FieldButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full text-left cursor-pointer bg-transparent border-0 transition-colors",
        "hover:bg-white/[0.02] rounded-lg",
        divider && "md:border-r md:border-travis-hair",
      )}
      style={{ padding: "14px 22px" }}
    >
      <div
        className="font-travis-mono uppercase flex items-center gap-2"
        style={{
          fontSize: 10,
          letterSpacing: "0.12em",
          color: "var(--ink-4)",
          marginBottom: 4,
        }}
      >
        {icon}
        {label}
      </div>
      <div
        className="font-travis truncate"
        style={{
          fontSize: 14.5,
          fontWeight: 500,
          lineHeight: 1.15,
          color: muted ? "var(--ink-3)" : "rgba(255,255,255,0.98)",
          letterSpacing: "-0.005em",
        }}
      >
        {value}
      </div>
    </button>
  );
}
