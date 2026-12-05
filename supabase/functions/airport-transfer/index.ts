// airport-transfer — real airport → city-centre travel times from Google Maps Platform.
//
// 1. Places Nearby + Text Search find the main passenger airports serving the
//    destination (up to 3). The traveler's arrival airport is unknown, so all
//    major ones are returned, busiest first.
// 2. Routes API (computeRoutes) returns drive (traffic-aware) and public-transit
//    durations for a typical ~1 pm local departure (not "right now", which may
//    be the middle of the night there), transit lines and, where Google has
//    it, the transit fare.
//    Falls back to the legacy Directions API if Routes is not enabled.
//
// No model output. Every field is either from Google or null.
// Body: { latitude: number, longitude: number }

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

type LatLng = { latitude: number; longitude: number };
type Leg = {
  minutes: number;
  km: number | null;
  lines?: { name: string; vehicle: string | null }[];
  fare?: { currency: string; amount: number } | null;
} | null;

const minutesFrom = (d: string | undefined) => (d ? Math.round(parseInt(d, 10) / 60) : null);

type Airport = { name: string; location: LatLng; reviews: number };

const NOT_A_PASSENGER_AIRPORT =
  /heliport|helipad|air ?base|airfield|airstrip|aero ?club|aerodrome|military|flying school|glider|cargo|terminal \d|parking|car ?park|hotel|\binn\b|lounge|drone|circuit/i;

function km(a: LatLng, b: LatLng) {
  const R = 6371, d = Math.PI / 180;
  const x = Math.sin(((b.latitude - a.latitude) * d) / 2) ** 2 +
    Math.cos(a.latitude * d) * Math.cos(b.latitude * d) * Math.sin(((b.longitude - a.longitude) * d) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

async function placesJson(url: string) {
  const j = await (await fetch(url)).json();
  if (j.status !== "OK" && j.status !== "ZERO_RESULTS") {
    throw new Error(`places:${j.status}${j.error_message ? ` ${j.error_message}` : ""}`);
  }
  return (j.results ?? []) as Array<{
    place_id: string; name?: string; types?: string[]; user_ratings_total?: number;
    geometry: { location: { lat: number; lng: number } };
  }>;
}

/**
 * The main passenger airports serving a destination (max 3, busiest first).
 * We don't know which one the traveler flies into, so every major one is shown.
 *
 * Two searches, because nearby-search ranking misses some (e.g. Narita for
 * Tokyo). Google tags some hotels / car parks as "airport", so keep only places
 * whose PRIMARY type is airport, drop non-passenger names, and keep airports
 * with real traffic: ≥5,000 reviews and ≥8% of the busiest one's (a proxy for
 * passenger volume — keeps Heathrow/Gatwick/London City, drops Biggin Hill).
 */
async function findAirports(key: string, at: LatLng): Promise<Airport[]> {
  const loc = `location=${at.latitude},${at.longitude}`;
  const [near, text] = await Promise.all([
    placesJson(`https://maps.googleapis.com/maps/api/place/nearbysearch/json?${loc}&radius=80000&type=airport&key=${key}`),
    placesJson(`https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent("international airport")}&${loc}&radius=80000&type=airport&key=${key}`)
      .catch(() => []),
  ]);
  const seen = new Map<string, Airport>();
  for (const p of [...near, ...text]) {
    if (seen.has(p.place_id)) continue;
    if (p.types?.[0] !== "airport") continue;
    if (NOT_A_PASSENGER_AIRPORT.test(p.name ?? "")) continue;
    const location = { latitude: p.geometry.location.lat, longitude: p.geometry.location.lng };
    if (km(at, location) > 90) continue;
    seen.set(p.place_id, { name: p.name ?? "Airport", location, reviews: p.user_ratings_total ?? 0 });
  }
  const all = [...seen.values()].sort((a, b) => b.reviews - a.reviews);
  const top = all[0]?.reviews ?? 0;
  return all.filter((a) => a.reviews >= 5000 && a.reviews >= top * 0.08).slice(0, 3);
}

/**
 * A representative departure time: the next ~1 pm local time at the airport
 * (at least 2 h ahead). Local time is approximated from longitude (solar
 * time, within ~1–2 h of the civil clock), which is plenty to avoid quoting
 * 3 a.m. empty-road / night-bus times to someone landing mid-afternoon.
 */
function middayDeparture(at: LatLng, now = new Date()): string {
  const offsetH = Math.round(at.longitude / 15);
  const d = new Date(now);
  d.setUTCHours(13 - offsetH, 0, 0, 0);
  while (d.getTime() < now.getTime() + 2 * 3600_000) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString();
}

async function routesApi(key: string, from: LatLng, to: LatLng, mode: "DRIVE" | "TRANSIT"): Promise<Leg> {
  const fieldMask =
    mode === "DRIVE"
      ? "routes.duration,routes.distanceMeters"
      : "routes.duration,routes.distanceMeters,routes.travelAdvisory.transitFare,routes.legs.steps.transitDetails.transitLine.name,routes.legs.steps.transitDetails.transitLine.nameShort,routes.legs.steps.transitDetails.transitLine.vehicle.type";
  const body: Record<string, unknown> = {
    origin: { location: { latLng: from } },
    destination: { location: { latLng: to } },
    travelMode: mode,
    departureTime: middayDeparture(from),
  };
  if (mode === "DRIVE") body.routingPreference = "TRAFFIC_AWARE";
  const r = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": fieldMask },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`routes:${j?.error?.status ?? r.status}`);
  const route = j.routes?.[0];
  if (!route) return null;
  const minutes = minutesFrom(route.duration);
  if (minutes == null) return null;
  const leg: Leg = { minutes, km: route.distanceMeters ? Math.round(route.distanceMeters / 100) / 10 : null };
  if (mode === "TRANSIT") {
    const steps = (route.legs ?? []).flatMap((l: { steps?: unknown[] }) => l.steps ?? []);
    const lines = steps
      .map((s: { transitDetails?: { transitLine?: { name?: string; nameShort?: string; vehicle?: { type?: string } } } }) => s.transitDetails?.transitLine)
      .filter(Boolean)
      .map((l: { name?: string; nameShort?: string; vehicle?: { type?: string } }) => ({
        name: l.name || l.nameShort || "Transit",
        vehicle: l.vehicle?.type ?? null,
      }));
    leg!.lines = lines;
    const fare = route.travelAdvisory?.transitFare;
    leg!.fare = fare?.currencyCode
      ? { currency: fare.currencyCode, amount: Number(fare.units ?? 0) + (fare.nanos ?? 0) / 1e9 }
      : null;
  }
  return leg;
}

async function directionsApi(key: string, from: LatLng, to: LatLng, mode: "driving" | "transit"): Promise<Leg> {
  const url =
    `https://maps.googleapis.com/maps/api/directions/json?origin=${from.latitude},${from.longitude}` +
    `&destination=${to.latitude},${to.longitude}&mode=${mode}` +
    `&departure_time=${Math.floor(Date.parse(middayDeparture(from)) / 1000)}&key=${key}`;
  const j = await (await fetch(url)).json();
  if (j.status !== "OK") {
    if (j.status === "ZERO_RESULTS") return null;
    throw new Error(`directions:${j.status}`);
  }
  const leg = j.routes[0].legs[0];
  const secs = (leg.duration_in_traffic ?? leg.duration)?.value;
  const out: Leg = { minutes: Math.round(secs / 60), km: leg.distance ? Math.round(leg.distance.value / 100) / 10 : null };
  if (mode === "transit") {
    out!.lines = (leg.steps ?? [])
      .filter((s: { travel_mode?: string }) => s.travel_mode === "TRANSIT")
      .map((s: { transit_details?: { line?: { name?: string; short_name?: string; vehicle?: { type?: string } } } }) => ({
        name: s.transit_details?.line?.name || s.transit_details?.line?.short_name || "Transit",
        vehicle: s.transit_details?.line?.vehicle?.type ?? null,
      }));
    const f = j.routes[0].fare;
    out!.fare = f ? { currency: f.currency, amount: f.value } : null;
  }
  return out;
}

async function leg(key: string, from: LatLng, to: LatLng, mode: "DRIVE" | "TRANSIT", errors: string[]): Promise<Leg> {
  try {
    return await routesApi(key, from, to, mode);
  } catch (e) {
    errors.push(String((e as Error).message));
    try {
      return await directionsApi(key, from, to, mode === "DRIVE" ? "driving" : "transit");
    } catch (e2) {
      errors.push(String((e2 as Error).message));
      return null;
    }
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const lat = Number(body?.latitude);
    const lng = Number(body?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return json({ error: "latitude and longitude are required" }, 400);
    }
    const key = Deno.env.get("GOOGLE_PLACES_KEY");
    if (!key) return json({ error: "Google key not configured" }, 500);
    // Routes may be enabled in a different Google Cloud project than the
    // Places key's; a dedicated GOOGLE_ROUTES_KEY is used for routing if set.
    const routesKey = Deno.env.get("GOOGLE_ROUTES_KEY") || key;

    const city: LatLng = { latitude: lat, longitude: lng };
    const found = await findAirports(key, city);
    const errors: string[] = [];
    const airports = await Promise.all(
      found.map(async (ap) => {
        const [drive, transit] = await Promise.all([
          leg(routesKey, ap.location, city, "DRIVE", errors),
          leg(routesKey, ap.location, city, "TRANSIT", errors),
        ]);
        return {
          name: ap.name,
          distanceKm: Math.round(km(ap.location, city)),
          drive,
          transit: transit && transit.lines && transit.lines.length > 0 ? transit : null,
        };
      }),
    );

    return json({
      airports,
      source: "Google Maps Platform",
      ...(errors.length ? { errors: [...new Set(errors)] } : {}),
    });
  } catch (error) {
    return json({ error: (error as Error).message }, 500);
  }
});
