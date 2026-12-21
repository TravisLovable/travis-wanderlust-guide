import { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toCountryCode } from "@/lib/countryCodes";
import { US_STATES } from "@/lib/tempUnit";

/**
 * The traveler's home, from the profile's home city ("Tampa, FL" or
 * "Lyon, France"). Comparisons on the results page (time difference, plugs,
 * currency) are against home; where the phone is right now only counts in
 * "I'm here now" mode.
 */

/** "Tampa, FL" → "US", "Lyon, France" → "FR"; null if it can't tell. */
export function homeCountryCode(homeCity: string | null | undefined): string | null {
  const tail = homeCity?.split(",").pop()?.trim() ?? "";
  if (!tail || !homeCity?.includes(",")) return null;
  if (US_STATES.has(tail.toUpperCase()) || /^(united states|usa|us)$/i.test(tail)) return "US";
  return toCountryCode(tail);
}

const TZ_KEY = "travis.homeTz";
const inFlight = new Map<string, Promise<string | null>>();

function lookupTz(city: string): Promise<string | null> {
  let p = inFlight.get(city);
  if (!p) {
    p = supabase.functions.invoke("get-astronomy", { body: { location: city } }).then(({ data, error }) => {
      const z = !error && typeof data?.timezone === "string" ? (data.timezone as string) : null;
      if (z) {
        try {
          localStorage.setItem(TZ_KEY, JSON.stringify({ city, tz: z }));
        } catch { /* ignore */ }
      }
      return z;
    }).finally(() => inFlight.delete(city));
    inFlight.set(city, p);
  }
  return p;
}

/**
 * Home time zone (IANA, e.g. "America/New_York") from the weather service
 * Travis already uses (WeatherAPI via get-astronomy), looked up by city name
 * and remembered per city. null while loading or if unknown.
 */
export function useHomeTimeZone(homeCity: string | null | undefined): { tz: string | null; settled: boolean } {
  const city = homeCity?.trim() || null;
  // `for` = the city this answer belongs to; undefined = still asking.
  const [answer, setAnswer] = useState<{ for: string; tz: string | null } | undefined>(() => {
    const hit = cachedTz(city);
    return city && hit ? { for: city, tz: hit } : undefined;
  });
  useEffect(() => {
    if (!city) return;
    const hit = cachedTz(city);
    if (hit) return setAnswer({ for: city, tz: hit });
    let cancelled = false;
    lookupTz(city).then((z) => {
      if (!cancelled) setAnswer({ for: city, tz: z });
    });
    return () => {
      cancelled = true;
    };
  }, [city]);
  if (!city) return { tz: null, settled: true };
  return answer?.for === city ? { tz: answer.tz, settled: true } : { tz: null, settled: false };
}

function cachedTz(city: string | null): string | null {
  if (!city) return null;
  try {
    const c = JSON.parse(localStorage.getItem(TZ_KEY) ?? "null");
    return c?.city === city ? c.tz : null;
  } catch {
    return null;
  }
}

/**
 * Home for the results page's comparisons. Both null = unknown or "I'm here
 * now": the overlays fall back to where the phone is.
 */
export type Home = { cc: string | null; tz: string | null };
export const HomeContext = createContext<Home>({ cc: null, tz: null });
export const useHome = () => useContext(HomeContext);
