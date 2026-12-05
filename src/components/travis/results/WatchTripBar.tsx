import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import type { SelectedPlace } from "@/types/place";

type Props = {
  placeDetails: SelectedPlace | null;
  dates: { checkin: string; checkout: string };
  /** The AI brief paragraph as shown, stored with the trip. */
  briefText?: string | null;
};

type State =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "watching" }
  | { kind: "error"; message: string };

type LinkPrompt = { number: string; body: string } | null;

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(`${iso}T00:00:00Z`));

/** iOS/macOS Messages use "&body=", Android uses "?body=". */
function smsHref(number: string, body: string): string {
  const apple = /iPhone|iPad|iPod|Macintosh/i.test(navigator.userAgent);
  return `sms:${number}${apple ? "&" : "?"}body=${encodeURIComponent(body)}`;
}

function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 +
    Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * "Watch this trip" — sits directly under the AI brief.
 *
 * Saves the destination + the search's dates via the watch-trip function
 * (which also snapshots entry/weather/events as the alert baseline). If
 * Travis has never received a text from the user's phone, a short screen
 * offers "Text Travis", which opens Messages with a pre-filled first text
 * carrying a one-time code that links the phone to this account.
 */
export function WatchTripBar({ placeDetails, dates, briefText }: Props) {
  const { isAuthenticated, openAuthModal } = useAuth();
  const [state, setState] = React.useState<State>({ kind: "idle" });
  const [prompt, setPrompt] = React.useState<LinkPrompt>(null);

  const lat = placeDetails?.latitude;
  const lng = placeDetails?.longitude;

  // Already watching this destination for these dates? Show that instead.
  React.useEffect(() => {
    if (!isAuthenticated || lat == null || lng == null || !dates.checkin) return;
    let cancelled = false;
    // `trips` isn't in the generated Database types yet; RLS limits rows to this user.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from("trips")
      .select("latitude, longitude")
      .eq("status", "watching")
      .eq("start_date", dates.checkin)
      .eq("end_date", dates.checkout)
      .then(({ data }: { data: { latitude: number; longitude: number }[] | null }) => {
        if (cancelled || !data) return;
        if (data.some((t) => km(t.latitude, t.longitude, lat, lng) < 25)) setState({ kind: "watching" });
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, lat, lng, dates.checkin, dates.checkout]);

  if (!placeDetails || !dates.checkin || !dates.checkout) return null;

  const city = placeDetails.name || placeDetails.formatted_address.split(",")[0];
  const startLabel = fmt(dates.checkin, { month: "short", day: "numeric" });

  const watch = async () => {
    if (!isAuthenticated) {
      openAuthModal();
      return;
    }
    setState({ kind: "saving" });
    const { data, error } = await supabase.functions.invoke("watch-trip", {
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
    if (error || !data?.trip) {
      setState({ kind: "error", message: "Couldn't save this trip. Try again." });
      return;
    }
    setState({ kind: "watching" });
    if (!data.linked && data.text?.number && data.text?.body) setPrompt(data.text);
  };

  const watching = state.kind === "watching";

  return (
    <section className="px-5 md:px-8 -mt-2 md:-mt-6 pb-8" style={{ background: "var(--bg)" }}>
      <div className="max-w-[1180px] mx-auto w-full md:pl-[268px]">
        {watching ? (
          <div
            role="status"
            className="font-travis flex items-center gap-2.5"
            style={{
              border: "1px solid var(--hair-strong)",
              borderRadius: 8,
              padding: "14px 18px",
              fontSize: 14,
              color: "var(--ink-2)",
            }}
          >
            <span
              aria-hidden
              style={{ width: 8, height: 8, borderRadius: 999, background: "var(--signal-ok)", flex: "none" }}
            />
            Watching. Travis will text you if anything changes.
          </div>
        ) : (
          <button
            type="button"
            onClick={watch}
            disabled={state.kind === "saving"}
            className="w-full md:w-auto cursor-pointer border-0 font-travis inline-flex items-center justify-center gap-2.5"
            style={{
              background: "var(--ink)",
              color: "var(--bg)",
              padding: "14px 22px",
              fontSize: 15,
              borderRadius: 8,
              opacity: state.kind === "saving" ? 0.6 : 1,
            }}
          >
            {state.kind === "saving" ? "Saving…" : "Watch this trip"}
          </button>
        )}
        {state.kind === "error" && (
          <p className="font-travis mt-2" style={{ fontSize: 13, color: "var(--signal-stop)" }}>
            {state.message}
          </p>
        )}
        {!watching && state.kind !== "error" && (
          <p className="font-travis mt-2" style={{ fontSize: 12, color: "var(--ink-4)" }}>
            Travis texts you if entry rules, weather or events change before {startLabel}.
          </p>
        )}
      </div>

      <Dialog open={!!prompt} onOpenChange={(o) => !o && setPrompt(null)}>
        <DialogContent className="max-w-[380px]" style={{ background: "var(--bg)", color: "var(--ink)" }}>
          <DialogTitle className="font-travis" style={{ fontSize: 20, letterSpacing: "-0.01em" }}>
            Watching {city}, {fmt(dates.checkin, { month: "short", day: "numeric" })}–
            {dates.checkin.slice(0, 7) === dates.checkout.slice(0, 7)
              ? fmt(dates.checkout, { day: "numeric" })
              : fmt(dates.checkout, { month: "short", day: "numeric" })}
          </DialogTitle>
          <DialogDescription className="font-travis" style={{ fontSize: 15, color: "var(--ink-2)", lineHeight: 1.5 }}>
            Travis will text you if entry rules, weather or events change before {startLabel}. Send one text to
            connect your phone.
          </DialogDescription>
          {prompt && (
            <a
              href={smsHref(prompt.number, prompt.body)}
              onClick={() => setTimeout(() => setPrompt(null), 500)}
              className="w-full font-travis flex items-center justify-center no-underline"
              style={{
                background: "var(--ink)",
                color: "var(--bg)",
                padding: "16px 22px",
                fontSize: 16,
                borderRadius: 8,
                marginTop: 4,
              }}
            >
              Text Travis
            </a>
          )}
          <button
            type="button"
            onClick={() => setPrompt(null)}
            className="w-full cursor-pointer bg-transparent border-0 font-travis"
            style={{ fontSize: 14, color: "var(--ink-3)", padding: "6px 0" }}
          >
            Not now
          </button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
