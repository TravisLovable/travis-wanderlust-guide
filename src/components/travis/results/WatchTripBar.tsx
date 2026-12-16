import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import type { SelectedPlace } from "@/types/place";
import { useTexting } from "@/hooks/useTexting";
import { TRAVIS_NUMBER, type LinkText } from "@/lib/texting";
import { TextsOptIn } from "@/components/travis/TextsOptIn";

type Props = {
  placeDetails: SelectedPlace | null;
  dates: { checkin: string; checkout: string };
  /** The AI brief paragraph as shown, stored with the trip. */
  briefText?: string | null;
  /** Traveler is there now: alerts are about the rest of the stay, not "before" it. */
  here?: boolean;
};

type State =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "watching"; tripId: string | null }
  | { kind: "error"; message: string };

/**
 * Dev-only: `?preview=not-linked` makes "Monitor this trip" act as if this
 * account had no linked phone / texting opt-in, so the opt-in screen can be
 * reviewed. Nothing is saved: no trip, no link code, no account change. The
 * check is compiled out of production builds (import.meta.env.DEV).
 */
const PREVIEW_NOT_LINKED =
  import.meta.env.DEV &&
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("preview") === "not-linked";

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(`${iso}T00:00:00Z`));


function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 +
    Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * "Monitor this trip" — sits directly under the AI brief.
 *
 * Saves the destination + the search's dates via the watch-trip function
 * (which also snapshots entry/weather/events as the alert baseline). If
 * Travis has never received a text from the user's phone, a short screen
 * offers "Text Travis", which opens Messages with a pre-filled first text
 * carrying a one-time code that links the phone to this account.
 *
 * Texts off: the trip is only saved, so the bar says "Saved · Turn on texts so
 * Travis can alert you" (never a green "Monitoring" that nothing backs up).
 */
export function WatchTripBar({ placeDetails, dates, briefText, here = false }: Props) {
  const { isAuthenticated, openAuthModal } = useAuth();
  const [state, setState] = React.useState<State>({ kind: "idle" });
  const [prompt, setPrompt] = React.useState<LinkText | null>(null);
  const lastText = React.useRef<LinkText | null>(null);
  const [optInBusy, setOptInBusy] = React.useState(false);
  const { connected, refresh, watchForReturn } = useTexting();
  const [confirmStop, setConfirmStop] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);

  const lat = placeDetails?.latitude;
  const lng = placeDetails?.longitude;

  // Already monitoring this destination on these dates (any monitored trip there,
  // from the app or started by text, that overlaps them)? Show that instead.
  React.useEffect(() => {
    if (PREVIEW_NOT_LINKED || !isAuthenticated || lat == null || lng == null || !dates.checkin) return;
    let cancelled = false;
    // `trips` isn't in the generated Database types yet; RLS limits rows to this user.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("trips")
      .select("id, latitude, longitude")
      .eq("status", "watching")
      .lte("start_date", dates.checkout)
      .gte("end_date", dates.checkin)
      .then(({ data }: { data: { id: string; latitude: number; longitude: number }[] | null }) => {
        if (cancelled || !data) return;
        const hit = data.find((t) => km(t.latitude, t.longitude, lat, lng) < 25);
        if (hit) setState({ kind: "watching", tripId: hit.id });
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, lat, lng, dates.checkin, dates.checkout]);

  if (!placeDetails || !dates.checkin || !dates.checkout) return null;

  const city = placeDetails.name || placeDetails.formatted_address.split(",")[0];
  const startLabel = fmt(dates.checkin, { month: "short", day: "numeric" });
  const rangeLabel = dates.checkin === dates.checkout ? startLabel : `${startLabel}–${
    dates.checkin.slice(0, 7) === dates.checkout.slice(0, 7)
      ? fmt(dates.checkout, { day: "numeric" })
      : fmt(dates.checkout, { month: "short", day: "numeric" })
  }`;

  const watch = async () => {
    if (!isAuthenticated) {
      openAuthModal();
      return;
    }
    if (PREVIEW_NOT_LINKED) {
      setState({ kind: "watching", tripId: null });
      setPrompt({
        number: TRAVIS_NUMBER,
        body: `Hi Travis, watch my ${city} trip ${rangeLabel} (ref PREVIEW)`,
      });
      return;
    }
    setState({ kind: "saving" });
    const { data, error } = await save();
    if (error || !data?.trip) {
      setState({ kind: "error", message: "Couldn't save this trip. Try again." });
      return;
    }
    setState({ kind: "watching", tripId: data.trip.id });
    if (!data.linked && data.text?.number && data.text?.body) {
      lastText.current = data.text;
      setPrompt(data.text);
    } else if (data.linked && !connected) {
      refresh(); // linked on the server; the app's copy of the profile is behind
    }
  };

  // Same call as saving: for a trip that's already saved it returns that trip
  // (nothing is overwritten) plus a fresh link text when the phone isn't linked.
  const save = () =>
    supabase.functions.invoke("watch-trip", {
      body: {
        destination: {
          name: city,
          formatted_address: placeDetails.formatted_address,
          place_id: placeDetails.place_id,
          country_code: placeDetails.country_code,
          latitude: placeDetails.latitude,
          longitude: placeDetails.longitude,
        },
        start_date: dates.checkin,
        end_date: dates.checkout,
        brief_text: briefText || null,
      },
    });

  const turnOnTexts = async () => {
    if (lastText.current) return setPrompt(lastText.current);
    setOptInBusy(true);
    const { data } = await save();
    setOptInBusy(false);
    if (data?.linked) return void refresh();
    if (data?.text?.number && data?.text?.body) {
      lastText.current = data.text;
      setPrompt(data.text);
    }
  };

  const watching = state.kind === "watching";

  // "Stop watching": the trip stays on record as removed (RLS: own rows only).
  const stopWatching = async () => {
    if (state.kind !== "watching") return;
    if (state.tripId) {
      setStopping(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error } = await (supabase as any).from("trips").update({ status: "removed" }).eq("id", state.tripId);
      setStopping(false);
      if (error) {
        setConfirmStop(false);
        setState({ kind: "error", message: "Couldn't stop watching. Try again." });
        return;
      }
    }
    setConfirmStop(false);
    setState({ kind: "idle" });
  };

  return (
    <section>
      <div className="w-full">
        {watching && connected ? (
          <button
            type="button"
            onClick={() => setConfirmStop(true)}
            aria-haspopup="dialog"
            className="w-full text-left cursor-pointer bg-transparent font-travis flex items-center gap-2.5"
            style={{
              border: "1px solid var(--hair-strong)",
              borderRadius: 8,
              padding: "var(--rs-btn-pad, 15px 18px)",
              fontSize: 14,
              color: "var(--ink-2)",
            }}
          >
            <span
              aria-hidden
              style={{ width: 8, height: 8, borderRadius: 999, background: "var(--signal-ok)", flex: "none" }}
            />
            <span role="status">Monitoring</span>
          </button>
        ) : watching ? (
          <div
            className="w-full font-travis flex items-center gap-2.5"
            style={{
              border: "1px solid var(--hair-strong)",
              borderRadius: 8,
              padding: "var(--rs-btn-pad, 15px 18px)",
              fontSize: 14,
              color: "var(--ink-2)",
            }}
          >
            <span
              aria-hidden
              style={{ width: 8, height: 8, borderRadius: 999, border: "1px solid var(--ink-3)", flex: "none" }}
            />
            <button
              type="button"
              onClick={turnOnTexts}
              disabled={optInBusy}
              className="flex-1 text-left cursor-pointer bg-transparent border-0 p-0 font-travis"
              style={{ fontSize: 14, color: "var(--ink-2)" }}
            >
              <span role="status">Saved</span>
              <span style={{ color: "var(--ink-4)" }}> · </span>
              <span style={{ color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 3 }}>
                {optInBusy ? "One moment…" : "Turn on texts"}
              </span>
              {optInBusy ? null : <span> so Travis can alert you</span>}
            </button>
            <button
              type="button"
              onClick={() => setConfirmStop(true)}
              aria-haspopup="dialog"
              className="cursor-pointer bg-transparent border-0 p-0 font-travis-mono uppercase"
              style={{ fontSize: 10, letterSpacing: "0.1em", color: "var(--ink-4)" }}
            >
              Remove
            </button>
          </div>
        ) : (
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
        )}
        {state.kind === "error" && (
          <p className="font-travis mt-2" style={{ fontSize: 13, color: "var(--signal-stop)" }}>
            {state.message}
          </p>
        )}
        {!watching && state.kind !== "error" && (
          <p className="font-travis text-center rs-hide-short" style={{ textWrap: "balance", marginTop: 8, fontSize: 12, color: "var(--ink-4)" }}>
            {here ? "Travis texts you if anything changes while you're there." : (
              <>
                Travis texts you if entry rules, weather or events change before{" "}
                <span className="whitespace-nowrap">{startLabel}.</span>
              </>
            )}
          </p>
        )}
      </div>

      <Dialog open={confirmStop} onOpenChange={(o) => !o && !stopping && setConfirmStop(false)}>
        <DialogContent
          className="max-w-[380px] focus:outline-none"
          style={{ background: "var(--bg)", color: "var(--ink)" }}
          // Focus the dialog itself (screen readers start at the title) instead of
          // ringing the first button on open.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement | null)?.focus();
          }}
        >
          <DialogTitle className="font-travis" style={{ fontSize: 20, letterSpacing: "-0.01em" }}>
            {connected ? "Monitoring" : "Saved:"} {city}, {rangeLabel}
          </DialogTitle>
          <DialogDescription className="font-travis" style={{ fontSize: 15, color: "var(--ink-2)", lineHeight: 1.5 }}>
            {!connected
              ? "Texts are off, so Travis can't alert you about this trip yet."
              : here ? "Travis will text you if anything changes while you're there." : `Travis will text you if entry rules, weather or events change before ${startLabel}.`}
          </DialogDescription>
          <button
            type="button"
            onClick={stopWatching}
            disabled={stopping}
            className="w-full cursor-pointer font-travis"
            style={{
              background: "transparent",
              border: "1px solid var(--hair-strong)",
              color: "var(--ink)",
              padding: "16px 22px",
              fontSize: 16,
              borderRadius: 8,
              marginTop: 4,
              opacity: stopping ? 0.6 : 1,
            }}
          >
            {stopping ? "Removing…" : connected ? "Stop monitoring" : "Remove trip"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmStop(false)}
            className="w-full cursor-pointer bg-transparent border-0 font-travis"
            style={{ fontSize: 14, color: "var(--ink-3)", padding: "6px 0" }}
          >
            {connected ? "Keep monitoring" : "Keep trip"}
          </button>
        </DialogContent>
      </Dialog>

      <TextsOptIn
        text={prompt}
        title={`Saved: ${city}, ${rangeLabel}`}
        description={here
          ? "Turn on texts so Travis can tell you if anything changes while you're there."
          : `Turn on texts so Travis can alert you if entry rules, weather or events change before ${startLabel}.`}
        onClose={() => setPrompt(null)}
        onSent={watchForReturn}
      />
    </section>
  );
}
