import * as React from "react";
import type { SelectedPlace } from "@/hooks/useGooglePlaces";
import { useTravelContext } from "@/contexts/TravelContext";
import { originChip, passportLabel } from "@/lib/origins";

import { Topbar } from "./Topbar";
import { MobileHeader } from "./MobileHeader";
import { SearchFlow, primeKeyboard } from "./SearchFlow";
import { MonitoringList } from "./MonitoringList";
import { PinIcon } from "./IconSet";
import { ContextPicker } from "./ContextPicker";
import { cn } from "@/lib/utils";

export type HomeProps = {
  onSearch: (place: SelectedPlace, dates: { checkin: string; checkout: string }) => void;
};

export function Home({ onSearch }: HomeProps) {
  // Search happens in a full-screen view (SearchFlow): destination → dates →
  // straight to results. `flowPlace` starts it on the date step (Monitoring).
  const [flowOpen, setFlowOpen] = React.useState(false);
  const [flowPlace, setFlowPlace] = React.useState<SelectedPlace | null>(null);
  const [contextOpen, setContextOpen] = React.useState(false);

  // Always open at the top (headline + destination box in view). The one
  // exception is the LIVE chip's link to the monitored list (/#monitoring).
  const mainRef = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    if (window.location.hash !== "#monitoring" && mainRef.current) mainRef.current.scrollTop = 0;
  }, []);

  // Passport + home come from the shared TravelContext (profile passport,
  // detected or picked home city) so Home, loading and results always agree.
  const { passport, setPassport, origin, setOrigin, location } = useTravelContext();
  const originShort = originChip(origin, location?.source) ?? "—";
  const passportShort = passportLabel(passport);

  const systemContext = { clockLocal: localClock(), passport: passportShort, home: originShort };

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
        <Topbar context={systemContext} onContextClick={() => setContextOpen(true)} />

        {/* Mobile header — desktop uses the sticky Topbar above (hidden under md). */}
        <MobileHeader
          passport={passport}
          origin={originShort}
          onContextClick={() => setContextOpen(true)}
        />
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
          <div
            className="font-travis-mono uppercase"
            style={{
              fontSize: 11,
              letterSpacing: "0.16em",
              color: "rgba(255,255,255,0.34)",
              marginBottom: 12,
            }}
          >
            Enter a destination — get what matters.
          </div>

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

          {/* Search bar: opens the full-screen search view. */}
          <div
            className="border border-travis-hair overflow-visible relative"
            style={{
              background: "var(--bg-raised)",
              borderRadius: 12,
              padding: 6,
            }}
          >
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
              marginTop: 20,
              fontSize: 12.5,
              color: "rgba(255,255,255,0.42)",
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

      <ContextPicker
        open={contextOpen}
        onOpenChange={setContextOpen}
        passport={passport}
        setPassport={setPassport}
        origin={origin}
        setOrigin={setOrigin}
      />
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

function localClock(): string {
  const now = new Date();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone.split("/").pop() ?? "";
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return tz ? `${hh}:${mm} ${tz}` : `${hh}:${mm}`;
}
