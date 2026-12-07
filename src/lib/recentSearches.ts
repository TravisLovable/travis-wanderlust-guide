import type { SelectedPlace } from "@/types/place";

// Recent destination picks, newest first, kept on this device only.
const KEY = "travis.recentSearches";
const MAX = 6;

export function readRecentSearches(): SelectedPlace[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw)
      ? raw.filter((p) => p && typeof p.name === "string" && Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
      : [];
  } catch {
    return [];
  }
}

export function addRecentSearch(place: SelectedPlace): void {
  try {
    const rest = readRecentSearches().filter(
      (p) => p.place_id !== place.place_id && p.formatted_address !== place.formatted_address,
    );
    localStorage.setItem(KEY, JSON.stringify([place, ...rest].slice(0, MAX)));
  } catch {
    /* storage unavailable (private mode) */
  }
}
