import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { SelectedPlace } from "@/types/place";
import type { CurrentLocation } from "@/lib/currentLocation";
import { homeCountryCode } from "@/lib/home";
import { localToday } from "@/lib/hereNow";

/**
 * Where the trip starts from. Comparisons on the results page (time
 * difference, currency, plugs) and the flight context (globe arc, origin
 * code, the brief's origin) all use it.
 *
 * Precedence: a city the traveler picked ("Change") → where they are now, if
 * that's over 100 miles from home and the trip starts within about a week →
 * the home city from onboarding → where they are now. Before dates are
 * picked (Home), being far from home is enough: most searches made away from
 * home are for the next few days, and results re-check with the real date.
 */
export type DepartureSource = "picked" | "current" | "home";
export type Departure = {
  /** "Tampa, FL" (US) or "Lyon, France", the same shape as users.home_city. */
  label: string;
  city: string;
  /** ISO alpha-2, upper case. */
  cc: string | null;
  lat?: number;
  lng?: number;
  source: DepartureSource;
};

const AWAY_KM = 160.9; // 100 miles
const SOON_DAYS = 7;

/** "Tampa, FL" for US cities (state code), "Lyon, France" elsewhere. */
export function placeLabel(p: Pick<SelectedPlace, "name" | "formatted_address" | "country_code" | "region_code" | "country">): string {
  const city = (p.name ?? "").trim();
  if (!city) return (p.formatted_address ?? "").trim();
  const tail = p.country_code?.toLowerCase() === "us" ? p.region_code : p.country;
  return tail ? `${city}, ${tail}` : city;
}

export function departureFromPlace(p: SelectedPlace, source: DepartureSource = "picked"): Departure {
  return {
    label: placeLabel(p),
    city: p.name,
    cc: p.country_code?.toUpperCase() ?? null,
    lat: p.latitude,
    lng: p.longitude,
    source,
  };
}

export function fromLocation(l: CurrentLocation): Departure | null {
  const city = (l.city || l.label.split(",")[0] || "").trim();
  if (!city) return null;
  const tail = l.code === "US" ? l.label.split(",")[1]?.trim() : l.country;
  return { label: tail ? `${city}, ${tail}` : l.label, city, cc: l.code ?? null, lat: l.lat, lng: l.lng, source: "current" };
}

export function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function chooseDeparture({
  picked,
  homeCity,
  homePoint,
  location,
  checkin,
}: {
  picked: Departure | null;
  /** users.home_city ("Tampa, FL"). */
  homeCity: string | null;
  /** The home city's coordinates, once looked up. */
  homePoint: { lat: number; lng: number } | null;
  /** Where the phone is. Only a device fix (GPS) counts for "away from home". */
  location: CurrentLocation | null;
  /** Trip start (YYYY-MM-DD); omitted before dates are picked (then only distance counts). */
  checkin?: string | null;
}): Departure | null {
  if (picked) return picked;
  const here = location?.source === "device" ? fromLocation(location) : null;
  const home: Departure | null = homeCity?.trim()
    ? {
        label: homeCity.trim(),
        city: homeCity.split(",")[0].trim(),
        cc: homeCountryCode(homeCity),
        lat: homePoint?.lat,
        lng: homePoint?.lng,
        source: "home",
      }
    : null;
  if (home && here && homePoint && here.lat != null && here.lng != null) {
    const soon = !checkin || checkin <= addDays(localToday(), SOON_DAYS);
    const away = km(homePoint.lat, homePoint.lng, here.lat, here.lng) > AWAY_KM;
    if (soon && away) return here;
  }
  if (home) return home;
  // No home city yet: where the phone is (a network guess is better than nothing here).
  return location ? fromLocation(location) : null;
}

// ── Home city → coordinates (Places, via the edge functions; remembered per city) ──

const POINT_KEY = "travis.homePoint";
const inFlight = new Map<string, Promise<{ lat: number; lng: number } | null>>();

function cachedPoint(city: string): { lat: number; lng: number } | null {
  try {
    const c = JSON.parse(localStorage.getItem(POINT_KEY) ?? "null");
    return c?.city === city && Number.isFinite(c.lat) && Number.isFinite(c.lng) ? { lat: c.lat, lng: c.lng } : null;
  } catch {
    return null;
  }
}

async function geocodeCity(city: string): Promise<{ lat: number; lng: number } | null> {
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  const { data: auth } = await supabase.auth.getSession();
  const session = crypto.randomUUID();
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/google-places-autocomplete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anon,
      Authorization: `Bearer ${auth.session?.access_token ?? anon}`,
    },
    body: JSON.stringify({ input: city, mode: "city", sessiontoken: session }),
  });
  const ac = (await res.json().catch(() => null)) as { predictions?: Array<{ place_id: string }> } | null;
  const id = ac?.predictions?.[0]?.place_id;
  if (!id) return null;
  const { data } = await supabase.functions.invoke<{ result?: { geometry?: { location?: { lat: number; lng: number } } } }>(
    `google-place-details?place_id=${encodeURIComponent(id)}&sessiontoken=${encodeURIComponent(session)}`,
  );
  const loc = data?.result?.geometry?.location;
  if (!loc) return null;
  try {
    localStorage.setItem(POINT_KEY, JSON.stringify({ city, lat: loc.lat, lng: loc.lng }));
  } catch { /* ignore */ }
  return { lat: loc.lat, lng: loc.lng };
}

/** The home city's coordinates; null while looking up or unknown. */
export function useHomePoint(homeCity: string | null | undefined): { lat: number; lng: number } | null {
  const city = homeCity?.trim() || null;
  const [point, setPoint] = useState<{ for: string; p: { lat: number; lng: number } | null } | null>(() =>
    city ? { for: city, p: cachedPoint(city) } : null,
  );
  useEffect(() => {
    if (!city) return;
    const hit = cachedPoint(city);
    if (hit) return setPoint({ for: city, p: hit });
    let cancelled = false;
    let p = inFlight.get(city);
    if (!p) {
      p = geocodeCity(city).catch(() => null).finally(() => inFlight.delete(city));
      inFlight.set(city, p);
    }
    p.then((v) => !cancelled && setPoint({ for: city, p: v }));
    return () => {
      cancelled = true;
    };
  }, [city]);
  return city && point?.for === city ? point.p : null;
}
