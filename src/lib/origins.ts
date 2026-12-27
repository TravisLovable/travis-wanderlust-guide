import { toCountryCode } from "@/lib/countryCodes";

/** Home cities offered in the context picker, with their metro/airport codes. */
export const ORIGINS: Array<{ name: string; code: string; lat: number; lng: number }> = [
  { name: "New York",     code: "NYC", lat: 40.64, lng: -73.78 },
  { name: "Los Angeles",  code: "LAX", lat: 33.94, lng: -118.41 },
  { name: "Chicago",      code: "ORD", lat: 41.98, lng: -87.9 },
  { name: "San Francisco", code: "SFO", lat: 37.62, lng: -122.38 },
  { name: "Miami",        code: "MIA", lat: 25.79, lng: -80.29 },
  { name: "Boston",       code: "BOS", lat: 42.36, lng: -71.01 },
  { name: "Seattle",      code: "SEA", lat: 47.45, lng: -122.31 },
  { name: "Austin",       code: "AUS", lat: 30.19, lng: -97.67 },
  { name: "Denver",       code: "DEN", lat: 39.86, lng: -104.67 },
  { name: "Atlanta",      code: "ATL", lat: 33.64, lng: -84.43 },
  { name: "London",       code: "LON", lat: 51.47, lng: -0.45 },
  { name: "Paris",        code: "PAR", lat: 49.01, lng: 2.55 },
  { name: "Tokyo",        code: "TYO", lat: 35.55, lng: 139.78 },
  { name: "Singapore",    code: "SIN", lat: 1.36, lng: 103.99 },
  { name: "Dubai",        code: "DXB", lat: 25.25, lng: 55.36 },
];

/**
 * One display label for the traveler's home, used on every screen.
 * Known picker cities → their code ("New York" → "NYC"); any other city → the
 * city name ("Tampa, United States" → "Tampa"); a bare country → its ISO code.
 * Never truncates a name into a fake code (the old "TAM" bug).
 */
export function originLabel(origin: string | null | undefined): string | null {
  const t = origin?.trim();
  if (!t) return null;
  const hit = ORIGINS.find((o) => o.name.toLowerCase() === t.toLowerCase() || o.code === t.toUpperCase());
  if (hit) return hit.code;
  const city = t.split(",")[0].trim();
  const hit2 = ORIGINS.find((o) => o.name.toLowerCase() === city.toLowerCase());
  if (hit2) return hit2.code;
  if (!t.includes(",")) {
    const cc = toCountryCode(t);
    if (cc) return cc;
  }
  return city.length > 16 ? city.slice(0, 15) + "…" : city;
}

/** Header chip label; "≈ Atlanta" when it's only an IP guess. */
export function originChip(origin: string | null | undefined, source?: string | null): string | null {
  const l = originLabel(origin);
  return l && source === "ip" ? `≈ ${l}` : l;
}

/** Passport country → short label ("United States" → "US", "United Kingdom" → "UK"); null when unknown. */
export function passportLabel(passport: string | null | undefined): string | null {
  if (!passport) return null;
  const c = toCountryCode(passport);
  return c === "GB" ? "UK" : c ?? passport;
}

/**
 * Map position for the traveler's home: a picker city's airport, or the
 * IP-detected city's coordinates. Null when unknown (the globe then draws
 * no origin rather than a made-up one).
 */
export function originLatLng(
  origin: string | null | undefined,
  ip: { city?: string; lat?: number; lng?: number } | null | undefined,
): [number, number] | null {
  const t = origin?.trim().toLowerCase();
  if (!t) return null;
  const city = t.split(",")[0].trim();
  const hit = ORIGINS.find((o) => o.name.toLowerCase() === city || o.code.toLowerCase() === t);
  if (hit) return [hit.lat, hit.lng];
  if (ip?.city && ip.city.toLowerCase() === city && ip.lat != null && ip.lng != null) return [ip.lat, ip.lng];
  return null;
}
