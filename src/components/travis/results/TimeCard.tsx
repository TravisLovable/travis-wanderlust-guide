import * as React from "react";
import { useHome } from "@/lib/home";
import { supabase } from "@/integrations/supabase/client";
import { MustKnowCard } from "./MustKnowCard";
import type { SelectedPlace } from "@/types/place";
import { tzOffsetMinutes } from "@/hooks/useVerifiedTripFacts";

type TimeCardProps = {
  placeDetails: SelectedPlace | null;
  isLast?: boolean;
};

interface AstronomyData {
  sunrise?: string;
  sunset?: string;
  moonrise?: string;
  moonset?: string;
  moonPhase?: string;
  moonIllumination?: number;
  timezone?: string | null;
}


/**
 * Time cell of the Must Know strip.
 *
 * `get-astronomy` provides the destination's IANA timezone plus sun/moon data;
 * local time and the difference are then computed on-device from tz data.
 *
 * If the fetch fails, the partial fields render and missing rows fall
 * back to "—". We never mock.
 */
export function TimeCard({ placeDetails, isLast }: TimeCardProps) {
  const [astro, setAstro] = React.useState<AstronomyData | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!placeDetails) {
      setAstro(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);

    (async () => {
      try {
        const { data: astroResp, error: astroErr } =
          await supabase.functions.invoke<AstronomyData>("get-astronomy", {
            body: {
              latitude: placeDetails.latitude,
              longitude: placeDetails.longitude,
            },
          });
        if (cancelled) return;
        setAstro(astroErr ? null : astroResp ?? null);
      } catch {
        if (!cancelled) setAstro(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [placeDetails]);

  // Difference and local time are computed on-device from IANA tz data
  // (handles :30/:45 zones and DST); the clock re-renders every 30s.
  const tz = astro?.timezone ?? null;
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  const destOff = tz ? tzOffsetMinutes(tz, now) : null;
  // vs the home city's clock when known; else (or "here now") the phone's.
  const { tz: homeTz } = useHome();
  const homeOff = (homeTz ? tzOffsetMinutes(homeTz, now) : null) ?? -now.getTimezoneOffset();
  const diff = destOff == null ? null : formatDiff(destOff - homeOff);
  const localNow = tz ? formatLocal(now, tz) : null;
  const utcOffset = astro?.timezone ? deriveUTCOffset(astro.timezone) : null;

  const headline = loading
    ? null
    : diff
      ? diff
      : null;

  const sub = localNow ? `It's ${localNow} there` : undefined;
  const daylight =
    astro?.sunrise && astro?.sunset ? `${astro.sunrise} – ${astro.sunset}` : undefined;

  return (
    <MustKnowCard
      kind={diff === "Same time" ? "cleared" : "note"}
      label="Time"
      headline={headline}
      sub={sub}
      details={[{ label: "Daylight", value: daylight }]}
      footnote={tz ? `${tz.replace(/_/g, " ")}${utcOffset ? ` · ${utcOffset}` : ""}` : undefined}
      isLast={isLast}
    />
  );
}

/** Minutes the destination is ahead (+) or behind (−) the traveler's device clock. */
function formatDiff(minutes: number): string {
  if (minutes === 0) return "Same time";
  const abs = Math.abs(minutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  const span = m ? (h ? `${h}h ${m}m` : `${m}m`) : `${h}h`;
  return `${span} ${minutes > 0 ? "ahead" : "behind"}`;
}

function formatLocal(at: Date, timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(at);
  } catch {
    return null;
  }
}

function deriveUTCOffset(tz: string): string | null {
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "shortOffset",
    });
    const parts = fmt.formatToParts(new Date());
    const off = parts.find((p) => p.type === "timeZoneName");
    return off?.value ?? null;
  } catch {
    return null;
  }
}
