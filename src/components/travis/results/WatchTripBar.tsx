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

type Watched = { tripId: string; status: TripStatus } | null;
const watchedCache = new Map<string, { at: number; value?: Watched; p: Promise<Watched> }>();
const wKey = (lat: number, lng: number, checkin: string, checkout: string) =>
  `${lat.toFixed(3)},${lng.toFixed(3)}:${checkin}:${checkout}`;

/**
 * Is this trip on the signed-in traveler's list (monitoring or paused)?
 * Shared and cached for a minute, so TripPrefetcher can ask during the
 * transition and the results page opens with the right bottom row.
 */
export function lookupWatched(lat: number, lng: number, checkin: string, checkout: string, fresh = false): Promise<Watched> {
  const k = wKey(lat, lng, checkin, checkout);
  const hit = watchedCache.get(k);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit.p;
  const e: { at: number; value?: Watched; p: Promise<Watched> } = { at: Date.now(), p: Promise.resolve(null) };
  // `trips` isn't in the generated Database types yet; RLS limits rows to this user.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  e.p = (supabase as any)
    .from("trips")
    .select("id, latitude, longitude, status")
    .in("status", ["watching", "paused"])
    .lte("start_date", checkout)
    .gte("end_date", checkin)
    .then(({ data }: { data: { id: string; latitude: number; longitude: number; status: TripStatus }[] | null }) => {
      const t = (data ?? []).find((x) => km(x.latitude, x.longitude, lat, lng) < 25);
      e.value = t ? { tripId: t.id, status: t.status } : null;
      return e.value;
    }, () => null);
  watchedCache.set(k, e);
  return e.p;
}

const rememberWatched = (lat: number | undefined, lng: number | undefined, checkin: string, checkout: string, v: Watched) => {
  if (lat == null || lng == null) return;
  watchedCache.set(wKey(lat, lng, checkin, checkout), { at: Date.now(), value: v, p: Promise.resolve(v) });
};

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
 * Monitor state for the trip on the results page: the bottom row's button
 * (until saved) and its Monitoring / Paused switch (once saved).
 */
export function useTripMonitor({ placeDetails, dates, briefText }: Omit<Props, "here">) {
  const { isAuthenticated, openAuthModal } = useAuth();
  const { connected, link, openMessages, finishSetup } = useTexting();
  const lat = placeDetails?.latitude;
  const lng = placeDetails?.longitude;
  // Known already (looked up during the transition): start in that state.
  const [state, setState] = React.useState<State>(() => {
    const v = lat != null && lng != null ? watchedCache.get(wKey(lat, lng, dates.checkin, dates.checkout))?.value : undefined;
    return v ? { kind: "trip", ...v } : { kind: "idle" };
  });

  // Already on the list for this destination and these dates (from the app or
  // by text, monitoring or paused)? Show that instead. Re-checked when the app
  // comes back to the front, so a pause by text shows here too.
  React.useEffect(() => {
    if (!isAuthenticated || lat == null || lng == null || !dates.checkin) return;
    let cancelled = false;
    const look = (fresh: boolean) =>
      lookupWatched(lat, lng, dates.checkin, dates.checkout, fresh).then((hit) => {
        if (!cancelled && hit) setState({ kind: "trip", ...hit });
      });
    look(false);
    const onBack = () => document.visibilityState === "visible" && look(true);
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
    // Keep a pause made while the save was in flight (idempotent, so safe if React runs it twice).
    setState((s) => {
      const status: TripStatus = s.kind === "trip" ? s.status : "watching";
      rememberWatched(lat, lng, dates.checkin, dates.checkout, { tripId: data.trip.id, status });
      return { kind: "trip", tripId: data.trip.id, status };
    });
    if (!prepared && !data.linked && data.text?.number && data.text?.body) openMessages(data.text);
  };

  const toggle = async (on: boolean) => {
    if (state.kind !== "trip" || !state.tripId) return;
    const tripId = state.tripId;
    const prev = state.status;
    const next: TripStatus = on ? "watching" : "paused";
    if (on && !connected && link) openMessages(link); // same as Monitor this trip
    setState({ ...state, status: next });
    if (!(await updateTrip(tripId, next))) {
      setState({ ...state, status: prev });
      return;
    }
    rememberWatched(lat, lng, dates.checkin, dates.checkout, { tripId, status: next });
    if (on && !connected && !link) finishSetup();
  };

  const saved = state.kind === "trip";
  const on = saved && state.status === "watching";

  return { ready, city, state, saved, on, connected, isAuthenticated, watch, toggle, finishSetup };
}

/** "Finish setup: text Travis to get alerts": the trip is saved, but texts aren't on yet. */
export function FinishSetupLine({ monitor }: { monitor: TripMonitor }) {
  if (!(monitor.saved && !monitor.connected)) return null;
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
 * The bottom row. Not saved: the "Monitor this trip" button. Saved: the same
 * spot is a "Monitoring" / "Paused" row with the switch, and "Finish setup"
 * under it while texts are off.
 */
export function WatchTripBar({ monitor, dates, here = false }: { monitor: TripMonitor; dates: Props["dates"]; here?: boolean }) {
  const { ready, state, saved, on, connected, isAuthenticated, watch, toggle, city } = monitor;
  if (!ready) return null;
  const startLabel = fmt(dates.checkin, { month: "short", day: "numeric" });
  const caption = (text: React.ReactNode) => (
    <p className="font-travis text-center rs-hide-short" style={{ textWrap: "balance", marginTop: 12, fontSize: 12, color: "var(--ink-3)" }}>
      {text}
    </p>
  );
  const changes = here ? (
    "Travis texts you if anything changes while you're there."
  ) : (
    <>
      Travis texts you if entry rules, weather or events change before{" "}
      <span className="whitespace-nowrap">{startLabel}.</span>
    </>
  );

  if (saved) {
    return (
      <section className="w-full">
        <div
          className="w-full font-travis flex items-center justify-between"
          style={{
            border: "1px solid var(--hair)",
            borderRadius: 8,
            padding: "var(--rs-btn-pad, 15px 22px)",
            paddingRight: 16,
            fontSize: 15,
            // Same box as the button it replaces: 15px text + padding, the switch centred in it.
            minHeight: 0,
          }}
        >
          <span role="status" style={{ color: on ? "var(--ink)" : "var(--ink-3)", lineHeight: "20px" }}>
            {on ? "Monitoring" : "Paused"}
          </span>
          <span style={{ height: 20, display: "inline-flex", alignItems: "center" }}>
            <MonitorToggle on={on} onChange={toggle} label={`Monitor ${city}`} size="sm" />
          </span>
        </div>
        {!connected ? (
          <div className="text-center" style={{ marginTop: 12 }}>
            <FinishSetupLine monitor={monitor} />
          </div>
        ) : (
          caption(on ? changes : "Paused: no alerts or checks for this trip until you turn it back on.")
        )}
      </section>
    );
  }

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
          lineHeight: "20px",
          borderRadius: 8,
          opacity: state.kind === "saving" ? 0.6 : 1,
        }}
      >
        {state.kind === "saving" ? "Saving…" : "Monitor this trip"}
      </button>
      {state.kind === "error" ? (
        <p className="font-travis" style={{ marginTop: 12, fontSize: 13, color: "var(--signal-stop)" }}>
          {state.message}
        </p>
      ) : (
        caption(isAuthenticated && !connected
          ? "Opens Messages with a text to Travis. Sending it turns on alerts. Msg & data rates may apply. Reply STOP anytime."
          : changes)
      )}
    </section>
  );
}
