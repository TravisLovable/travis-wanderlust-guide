import * as React from "react";
import { Moon, Sun, Sunrise, Sunset } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

type Astro = {
  sunrise: string; // "06:41 AM"
  sunset: string;
  sunriseHour: number; // 6.68
  sunsetHour: number;
  moonPhase?: string | null;
  moonIllumination?: number | null;
  timezone?: string | null;
};

/** Current hour (decimal) in an IANA time zone. */
function hourIn(tz: string | null | undefined): number {
  const now = new Date();
  if (!tz) return now.getHours() + now.getMinutes() / 60;
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const v = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return v("hour") + v("minute") / 60;
}

const clean = (t: string) => t.replace(/^0/, "");

function untilLabel(hours: number, what: string): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return h === 0 ? `${m}m until ${what}` : `${h}h ${m}m until ${what}`;
}

/**
 * Day/night bar for the destination, adapted from the original Local Time
 * widget (TimeZonePresenter): the sun (day) or moon (night) moves across the
 * bar from sunrise to sunset (or sunset to sunrise), with both times labeled.
 * Source: WeatherAPI astronomy (get-astronomy).
 */
export function SunBar({ lat, lng }: { lat?: number; lng?: number }) {
  const [astro, setAstro] = React.useState<Astro | null>(null);
  const [now, setNow] = React.useState<number | null>(null);
  const [shown, setShown] = React.useState(0); // animates from 0 to the real position

  React.useEffect(() => {
    if (lat == null || lng == null) return;
    let cancelled = false;
    supabase.functions.invoke("get-astronomy", { body: { latitude: lat, longitude: lng } }).then(({ data, error }) => {
      if (cancelled || error || !data?.sunrise) return;
      setAstro(data as Astro);
      setNow(hourIn((data as Astro).timezone));
    });
    return () => {
      cancelled = true;
    };
  }, [lat, lng]);

  // Keep the marker live while the overlay is open.
  React.useEffect(() => {
    if (!astro) return;
    const id = window.setInterval(() => setNow(hourIn(astro.timezone)), 60_000);
    return () => window.clearInterval(id);
  }, [astro]);

  const state = React.useMemo(() => {
    if (!astro || now == null) return null;
    const { sunriseHour: rise, sunsetHour: set } = astro;
    const day = now >= rise && now <= set;
    if (day) return { day, progress: (now - rise) / (set - rise || 1), left: astro.sunrise, right: astro.sunset, until: untilLabel(set - now, "sunset") };
    const nightLen = 24 - set + rise;
    const elapsed = now >= set ? now - set : 24 - set + now;
    const remaining = now >= set ? 24 - now + rise : rise - now;
    return { day, progress: elapsed / nightLen, left: astro.sunset, right: astro.sunrise, until: untilLabel(remaining, "sunrise") };
  }, [astro, now]);

  React.useEffect(() => {
    if (!state) return;
    const id = window.setTimeout(() => setShown(Math.max(0, Math.min(1, state.progress))), 60);
    return () => window.clearTimeout(id);
  }, [state]);

  if (!state || !astro) return null;
  const pct = `${Math.round(shown * 100)}%`;
  const track = state.day
    ? "linear-gradient(90deg, rgba(251,191,36,0.55) 0%, rgba(253,224,71,0.6) 25%, rgba(56,189,248,0.45) 50%, rgba(251,146,60,0.55) 85%, rgba(249,115,22,0.45) 100%)"
    : "linear-gradient(90deg, rgba(67,56,202,0.55) 0%, rgba(109,40,217,0.45) 50%, rgba(139,92,246,0.35) 100%)";
  const Marker = state.day ? Sun : Moon;
  const LeftIcon = state.day ? Sunrise : Sunset;
  const RightIcon = state.day ? Sunset : Sunrise;
  const label = { fontSize: 12, color: "var(--ink-2)" } as const;

  return (
    <div style={{ padding: "10px 16px 12px" }}>
      <div className="flex items-baseline justify-between">
        <span className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-3)" }}>
          {state.day ? "Daylight" : "Night"} there now
        </span>
        <span style={{ fontSize: 12, color: "var(--ink-3)" }}>{state.until}</span>
      </div>

      <div className="relative" style={{ height: 3, marginTop: 18, borderRadius: 999 }}>
        <div className="absolute inset-0" style={{ borderRadius: 999, background: track }} />
        {/* Dim the part of the day/night still to come */}
        <div
          className="absolute inset-y-0 right-0"
          style={{ width: `calc(100% - ${pct})`, borderRadius: 999, background: "rgba(0,0,0,0.45)", transition: "width 1.2s ease-out" }}
        />
        <div
          className="absolute top-1/2"
          style={{ left: pct, transform: "translate(-50%, -50%)", transition: "left 1.2s ease-out" }}
          aria-hidden
        >
          <span
            className="inline-flex items-center justify-center"
            style={{
              width: 22,
              height: 22,
              borderRadius: 999,
              background: "var(--bg)",
              boxShadow: state.day ? "0 0 12px rgba(251,191,36,0.55)" : "0 0 12px rgba(165,180,252,0.45)",
              color: state.day ? "rgb(252,211,77)" : "rgb(199,210,254)",
            }}
          >
            <Marker size={14} strokeWidth={1.75} fill="currentColor" />
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between" style={{ marginTop: 14 }}>
        <span className="inline-flex items-center" style={{ gap: 5, ...label }}>
          <LeftIcon size={14} strokeWidth={1.5} aria-hidden /> {state.day ? "Sunrise" : "Sunset"} {clean(state.left)}
        </span>
        <span className="inline-flex items-center" style={{ gap: 5, ...label }}>
          {state.day ? "Sunset" : "Sunrise"} {clean(state.right)} <RightIcon size={14} strokeWidth={1.5} aria-hidden />
        </span>
      </div>
      {!state.day && (astro.moonPhase || astro.moonIllumination != null) && (
        <p style={{ fontSize: 12, color: "var(--ink-3)", margin: "10px 0 0" }}>
          {[astro.moonPhase, astro.moonIllumination != null ? `${astro.moonIllumination}% lit` : null].filter(Boolean).join(" · ")}
        </p>
      )}
    </div>
  );
}
