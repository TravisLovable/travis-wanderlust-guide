import { supabase } from "@/integrations/supabase/client";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import type { LocationPermission } from "@/lib/locationAsk";

/** Where the traveler is right now (header chip). Not their home city (profile). */
export type LocationSource = "device" | "manual" | "ip";
export interface CurrentLocation {
  /** "Barranquilla, Colombia" */
  label: string;
  city?: string;
  country?: string;
  /** ISO alpha-2 */
  code?: string;
  lat?: number;
  lng?: number;
  source: LocationSource;
}

export type DeviceResult = { ok: true; location: CurrentLocation } | { ok: false; reason: "denied" | "unavailable" };

const MANUAL_KEY = "travis_current_location";

export function readManualLocation(): CurrentLocation | null {
  try {
    const v = JSON.parse(localStorage.getItem(MANUAL_KEY) ?? "null");
    return v && typeof v.label === "string" ? { ...v, source: "manual" } : null;
  } catch {
    return null;
  }
}
export function saveManualLocation(l: CurrentLocation | null) {
  try {
    if (l) localStorage.setItem(MANUAL_KEY, JSON.stringify(l));
    else localStorage.removeItem(MANUAL_KEY);
  } catch {
    // private mode: keep it for this session only
  }
}

/** Location permission as it stands, without asking. */
export async function locationPermission(): Promise<LocationPermission> {
  try {
    if (Capacitor.isNativePlatform()) {
      const p = (await Geolocation.checkPermissions()).location;
      return p === "granted" || p === "denied" ? p : "prompt";
    }
    if (typeof navigator === "undefined" || !navigator.permissions) return "unknown";
    const s = await navigator.permissions.query({ name: "geolocation" as PermissionName });
    return s.state === "granted" || s.state === "denied" ? s.state : "prompt";
  } catch {
    return "unknown";
  }
}

/** Device geolocation (asks permission the first time: call it only from a tap), then the city it's in. */
export async function deviceLocation(): Promise<DeviceResult> {
  let lat: number, lng: number;
  if (Capacitor.isNativePlatform()) {
    // iOS app: the native plugin asks once (the web view's own prompt would ask a second time).
    try {
      const perm = await Geolocation.checkPermissions();
      if (perm.location === "denied") return { ok: false, reason: "denied" };
      const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 15000, maximumAge: 30 * 60_000 });
      [lat, lng] = [p.coords.latitude, p.coords.longitude];
    } catch (e) {
      return { ok: false, reason: /denied|permission/i.test(String(e)) ? "denied" : "unavailable" };
    }
  } else {
    if (typeof navigator === "undefined" || !navigator.geolocation) return { ok: false, reason: "unavailable" };
    const pos = await new Promise<GeolocationPosition | GeolocationPositionError>((resolve) =>
      navigator.geolocation.getCurrentPosition(resolve, resolve, { enableHighAccuracy: false, timeout: 15000, maximumAge: 30 * 60_000 })
    );
    if (!("coords" in pos)) return { ok: false, reason: pos.code === 1 ? "denied" : "unavailable" };
    [lat, lng] = [pos.coords.latitude, pos.coords.longitude];
  }
  const { data, error } = await supabase.functions.invoke<{
    city: string | null; region: string | null; country: string | null; country_code: string | null;
  }>("reverse-geocode", { body: { lat, lng } });
  if (error || !data?.country_code) return { ok: false, reason: "unavailable" };
  const city = data.city ?? data.region ?? undefined;
  return {
    ok: true,
    location: {
      label: [city, data.country].filter(Boolean).join(", "),
      city, country: data.country ?? undefined, code: data.country_code, lat, lng, source: "device",
    },
  };
}
