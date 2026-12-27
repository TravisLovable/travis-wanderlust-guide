import * as React from "react";
import type { SelectedPlace } from "@/hooks/useGooglePlaces";
import { addRecentSearch } from "@/lib/recentSearches";

import { Topbar } from "./Topbar";
import { MobileHeader } from "./MobileHeader";
import { SearchFlow } from "./SearchFlow";
import { usePrefetchTrip } from "@/lib/tripFetch";
import { SearchCard, type SearchCardHandle } from "./SearchCard";
import { MonitoringList } from "./MonitoringList";

export type HomeProps = {
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
};

export function Home({ onSearch }: HomeProps) {
  // FROM and DESTINATION are picked right here (SearchCard, suggestions
  // under the tapped row; the page never scrolls); a destination then opens the date step (SearchFlow) → results.
  const [flowOpen, setFlowOpen] = React.useState(false);
  const [flowPlace, setFlowPlace] = React.useState<SelectedPlace | null>(null);
  // Destination picked: warm every source that doesn't need dates.
  usePrefetchTrip(flowPlace, null, null);
  const card = React.useRef<SearchCardHandle>(null);

  // 1% of the screen height without the keyboard: re-measured on resize only
  // while no field has focus (rotation, window resize), so opening the
  // keyboard never changes the layout.
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      const a = document.activeElement;
      if (a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement) return;
      root.style.setProperty("--home-vh", `${window.innerHeight / 100}px`);
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
    };
  }, []);

  // Always open at the top (headline + destination box in view). The one
  // exception is the LIVE chip's link to the monitored list (/#monitoring).
  const mainRef = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (window.location.hash !== "#monitoring" && mainRef.current) mainRef.current.scrollTop = 0;
  }, []);

  const pickDestination = (p: SelectedPlace) => {
    addRecentSearch(p);
    setFlowPlace(p);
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
      <div className="shrink-0" data-travis-header>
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
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 md:px-8 pt-[clamp(16px,calc(var(--home-vh,1dvh)*4),40px)] md:pt-16"
        style={{ touchAction: "pan-y", overscrollBehaviorX: "none" }}
      >
        <div className="travis-rise relative z-20 max-w-[1180px] mx-auto w-full">
          <h1
            className="font-travis-display uppercase"
            style={{
              fontWeight: 500,
              // Scales with width and height, so the headline and the
              // destination box both fit above the fold (iPhone SE to Pro Max).
              // --home-vh, not dvh: the keyboard shrinks dvh, which would shrink
              // the headline and move the search card while typing.
              fontSize: "clamp(48px, min(19.5vw, calc(var(--home-vh, 1dvh) * 10.5)), 88px)",
              lineHeight: 0.95,
              letterSpacing: "-0.035em",
              margin: "0 0 clamp(24px, min(14vw, calc(var(--home-vh, 1dvh) * 5.5)), 72px) 0",
              color: "rgba(255,255,255,0.92)",
            }}
          >
            The world
            <br />
            awaits.
          </h1>

          {/* Search card: FROM over DESTINATION; suggestions open in place, under it. */}
          <SearchCard ref={card} onPicked={pickDestination} onSearch={onSearch} />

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
            Travis watches everything that matters to your trip and texts you the moment something changes.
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
        place={flowPlace}
        onBack={() => {
          // Back to Home to change the destination: cursor in it, inside this tap.
          setFlowOpen(false);
          card.current?.focusDestination();
        }}
        onSearch={(p, dates) => {
          setFlowOpen(false);
          onSearch(p, dates);
        }}
      />


    </div>
  );
}
