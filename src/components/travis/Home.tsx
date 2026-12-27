import * as React from "react";
import type { SelectedPlace } from "@/hooks/useGooglePlaces";
import { addRecentSearch } from "@/lib/recentSearches";

import { Topbar } from "./Topbar";
import { MobileHeader } from "./MobileHeader";
import { SearchFlow } from "./SearchFlow";
import { SearchCard, type SearchCardHandle } from "./SearchCard";
import { MonitoringList } from "./MonitoringList";

export type HomeProps = {
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
};

export function Home({ onSearch }: HomeProps) {
  // FROM and DESTINATION are picked right here (SearchCard, suggestions in
  // place); a destination then opens the date step (SearchFlow) → results.
  const [flowOpen, setFlowOpen] = React.useState(false);
  const [flowPlace, setFlowPlace] = React.useState<SelectedPlace | null>(null);
  const card = React.useRef<SearchCardHandle>(null);
  const cardWrap = React.useRef<HTMLDivElement>(null);

  // Always open at the top (headline + destination box in view). The one
  // exception is the LIVE chip's link to the monitored list (/#monitoring).
  const mainRef = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (window.location.hash !== "#monitoring" && mainRef.current) mainRef.current.scrollTop = 0;
  }, []);

  // A row got focus: glide the card up near the top so its suggestions show
  // below it (again once the keyboard has resized the view). Put away: back to top.
  const onActiveChange = React.useCallback((field: "from" | "to" | null) => {
    const main = mainRef.current;
    const el = cardWrap.current;
    if (!main || !el) return;
    const go = () => {
      const top = field
        ? main.scrollTop + el.getBoundingClientRect().top - main.getBoundingClientRect().top - 12
        : 0;
      main.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    };
    requestAnimationFrame(go);
    if (field) window.setTimeout(go, 350);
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

          {/* Search card: FROM over DESTINATION; suggestions open in place, under it. */}
          <div ref={cardWrap} className="scroll-mt-3">
            <SearchCard ref={card} onPicked={pickDestination} onSearch={onSearch} onActiveChange={onActiveChange} />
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
            Travis watches your trip and texts you the moment something changes.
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
          // Back to Home to change the destination: focus it inside this tap.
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
