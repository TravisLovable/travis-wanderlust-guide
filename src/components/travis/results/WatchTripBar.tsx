import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { SelectedPlace } from "@/types/place";
import { useTexting } from "@/hooks/useTexting";
import { updateTrip } from "@/hooks/useMonitoredTrips";
import { MonitorToggle } from "@/components/travis/MonitorToggle";

type Props = {
  placeDetails: SelectedPlace | null;
  dates: { checkin: string; checkout: string };
  /** The AI brief paragraph as shown, stored with the trip. */
  briefText?: string | null;
  /** Traveler is there now: alerts are about the rest of the stay, not "before" it. */
  here?: boolean;
};

type TripStatus = "watching" | "paused";
type State =
  | { kind: "idle" }
  | { kind: "saving" }
  /** tripId is null for a moment after tapping Monitor, until the save answers. */
  | { kind: "trip"; tripId: string | null; status: TripStatus }
  | { kind: "error"; message: string };

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(`${iso}T00:00:00Z`));

function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 +
    Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * "Monitor this trip" — sits directly under the AI brief. One action, one state.
 *
 * - Texts on: saves the trip and shows "Monitoring".
 * - Texts off: opens Messages right away with the first text pre-filled (it
 *   carries a one-time code; sending it links the phone and turns texts on),
 *   and saves the trip in the background. If the user comes back without
 *   sending it, the trip still shows "Monitoring" with one line: "Finish
 *   setup: text Travis to get alerts".
 *
 * Once saved, a toggle switches Monitoring (alerts + background checks) and
 * Paused (nothing runs). Same state as the homepage row toggle and as texting
 * "stop watching Lisbon". Removing a trip lives on the homepage row.
 */
export type TripMonitor = ReturnType<typeof useTripMonitor>;

/**
 * Monitor state for the trip on the results page, shared by the "Monitor this
 * trip" button (under the brief, until saved) and the compact switch in the
 * top bar (once saved).
 */
export function useTripMonitor({ placeDetails, dates, briefText }: Omit<Props, "here">) {
  const { isAuthenticated, openAuthModal } = useAuth();
  const { connected, link, openMessages, finishSetup } = useTexting();
  const [state, setState] = React.useState<State>({ kind: "idle" });

  const lat = placeDetails?.latitude;
  const lng = placeDetails?.longitude;

  // Already on the list for this destination and these dates (from the app or
  // by text, monitoring or paused)? Show that instead. Re-checked when the app
  // comes back to the front, so a pause by text shows here too.
  React.useEffect(() => {
    if (!isAuthenticated || lat == null || lng == null || !dates.checkin) return;
    let cancelled = false;
    const look = () =>
      // `trips` isn't in the generated Database types yet; RLS limits rows to this user.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabase as any)
        .from("trips")
        .select("id, latitude, longitude, status")
        .in("status", ["watching", "paused"])
        .lte("start_date", dates.checkout)
        .gte("end_date", dates.checkin)
        .then(({ data }: { data: { id: string; latitude: number; longitude: number; status: TripStatus }[] | null }) => {
          if (cancelled || !data) return;
          const hit = data.find((t) => km(t.latitude, t.longitude, lat, lng) < 25);
          if (hit) setState({ kind: "trip", tripId: hit.id, status: hit.status });
        });
    look();
    const onBack = () => document.visibilityState === "visible" && look();
    document.addEventListener("visibilitychange", onBack);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onBack);
    };
  }, [isAuthenticated, lat, lng, dates.checkin, dates.checkout]);

  const ready = !!placeDetails && !!dates.checkin && !!dates.checkout;
  const city = placeDetails ? placeDetails.name || placeDetails.formatted_address.split(",")[0] : "";

  const save = (linkCode?: string) =>
    supabase.functions.invoke("watch-trip", {
      body: {
        destination: {
          name: city,
          formatted_address: placeDetails!.formatted_address,
          place_id: placeDetails!.place_id,
          country_code: placeDetails!.country_code,
          latitude: placeDetails!.latitude,
          longitude: placeDetails!.longitude,
        },
        start_date: dates.checkin,
        end_date: dates.checkout,
        brief_text: briefText || null,
        link_code: linkCode,
      },
    });

  const watch = async () => {
    if (!isAuthenticated) {
      openAuthModal();
      return;
    }
    // Texts off and a link text is ready: open Messages in this same tap.
    const prepared = !connected ? link : null;
    if (prepared) openMessages(prepared);
    // Show "Monitoring" right away; the save finishes behind it. If it fails,
    // the Monitor button comes back with the error.
    setState({ kind: "trip", tripId: null, status: "watching" });
    const { data, error } = await save(prepared?.code);
    if (error || !data?.trip) {
      setState({ kind: "error", message: "Couldn't save this trip. Try again." });
      return;
    }
    setState((s) => ({ kind: "trip", tripId: data.trip.id, status: s.kind === "trip" ? s.status : "watching" }));
    if (!prepared && !data.linked && data.text?.number && data.text?.body) openMessages(data.text);
  };

  const toggle = async (on: boolean) => {
    if (state.kind !== "trip" || !state.tripId) return;
    const prev = state.status;
    const next: TripStatus = on ? "watching" : "paused";
    if (on && !connected && link) openMessages(link); // same as Monitor this trip
    setState({ ...state, status: next });
    if (!(await updateTrip(state.tripId, next))) {
      setState({ ...state, status: prev });
      return;
    }
    if (on && !connected && !link) finishSetup();
  };

  const saved = state.kind === "trip";
  const on = saved && state.status === "watching";

  return { ready, city, state, saved, on, connected, isAuthenticated, watch, toggle, finishSetup };
}

/** Compact Monitoring/Paused switch for the results top bar (once the trip is saved). */
export function MonitorSwitch({ monitor }: { monitor: TripMonitor }) {
  if (!monitor.saved) return null;
  return (
    <span className="inline-flex items-center gap-1.5 font-travis" style={{ fontSize: 12.5, color: monitor.on ? "var(--ink-2)" : "var(--ink-3)" }}>
      <span role="status">{monitor.on ? "Monitoring" : "Paused"}</span>
      <MonitorToggle on={monitor.on} onChange={monitor.toggle} label={`Monitor ${monitor.city}`} size="sm" />
    </span>
  );
}

/** "Finish setup: text Travis to get alerts": monitoring, but texts aren't on yet. */
export function FinishSetupLine({ monitor }: { monitor: TripMonitor }) {
  if (!(monitor.on && !monitor.connected)) return null;
  return (
    <button
      type="button"
      onClick={monitor.finishSetup}
      className="font-travis bg-transparent border-0 p-0 cursor-pointer text-left"
      style={{ fontSize: 12.5, color: "var(--ink-3)" }}
    >
      Finish setup: <span style={{ color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 3 }}>text Travis</span> to get alerts
    </button>
  );
}

/**
 * "Monitor this trip" button under the brief. Once the trip is saved it
 * steps aside: the switch lives in the top bar.
 */
export function WatchTripBar({ monitor, dates, here = false }: { monitor: TripMonitor; dates: Props["dates"]; here?: boolean }) {
  const { ready, state, saved, connected, isAuthenticated, watch } = monitor;
  if (!ready || saved) return null;
  const startLabel = fmt(dates.checkin, { month: "short", day: "numeric" });

  return (
    <section className="w-full">
      <button
        type="button"
        onClick={watch}
        disabled={state.kind === "saving"}
        className="w-full cursor-pointer border-0 font-travis inline-flex items-center justify-center gap-2.5"
        style={{
          background: "var(--ink)",
          color: "var(--bg)",
          padding: "var(--rs-btn-pad, 15px 22px)",
          fontSize: 15,
          borderRadius: 8,
          opacity: state.kind === "saving" ? 0.6 : 1,
        }}
      >
        {state.kind === "saving" ? "Saving…" : "Monitor this trip"}
      </button>
      {state.kind === "error" ? (
        <p className="font-travis mt-2" style={{ fontSize: 13, color: "var(--signal-stop)" }}>
          {state.message}
        </p>
      ) : (
        <p className="font-travis text-center rs-hide-short" style={{ textWrap: "balance", marginTop: 8, fontSize: 12, color: "var(--ink-3)" }}>
          {isAuthenticated && !connected ? (
            "Opens Messages with a text to Travis. Sending it turns on alerts. Msg & data rates may apply. Reply STOP anytime."
          ) : here ? (
            "Travis texts you if anything changes while you're there."
          ) : (
            <>
              Travis texts you if entry rules, weather or events change before{" "}
              <span className="whitespace-nowrap">{startLabel}.</span>
            </>
          )}
        </p>
      )}
    </section>
  );
}
