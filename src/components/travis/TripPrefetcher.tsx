import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { lookupWatched } from "./results/WatchTripBar";
import { usePrefetchTrip, warmTripData } from "@/lib/tripFetch";
import type { SelectedPlace } from "@/types/place";

/**
 * On /search, starts the trip-facts request from the URL as soon as the
 * route opens, so it runs during the transition screen whatever led there
 * (Check trip, a watched trip on Home, a reload or a link). Joins the
 * request the dates step already started when the args match. Also looks up
 * whether the trip is monitored. Renders nothing.
 */
export function TripPrefetcher() {
  const { pathname, search } = useLocation();
  const q = new URLSearchParams(search);
  const lat = Number(q.get("lat"));
  const lng = Number(q.get("lng"));
  const destination = q.get("destination");
  const checkin = q.get("checkin");
  const checkout = q.get("checkout");
  const ok = pathname === "/search" && !!destination && !!checkin && !!checkout && Number.isFinite(lat) && Number.isFinite(lng);
  // Same shape SearchResults rebuilds from the URL.
  const place: SelectedPlace | null = ok
    ? {
        name: q.get("name") || destination!,
        formatted_address: destination!,
        latitude: lat,
        longitude: lng,
        country_code: q.get("country") || undefined,
        region: q.get("region") || undefined,
        place_id: q.get("placeId") || `place_${destination}`,
      }
    : null;
  usePrefetchTrip(place, ok ? checkin : null, ok ? checkout : null);
  // And whether it's already monitored, so the bottom row is right on the first frame.
  const { isAuthenticated } = useAuth();
  useEffect(() => warmTripData(), []);
  useEffect(() => {
    if (ok && isAuthenticated) lookupWatched(lat, lng, checkin!, checkout!);
  }, [ok, isAuthenticated, lat, lng, checkin, checkout]);
  return null;
}
