import type { Departure } from "@/lib/departure";

// Departure cities picked from search, newest first, on this device only.
const KEY = "travis.recentDepartures";
const MAX = 4;

export function readRecentDepartures(): Departure[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((d) => d && typeof d.label === "string" && typeof d.city === "string") : [];
  } catch {
    return [];
  }
}

export function addRecentDeparture(d: Departure): void {
  try {
    const rest = readRecentDepartures().filter((x) => x.label !== d.label);
    localStorage.setItem(KEY, JSON.stringify([{ ...d, source: "picked" }, ...rest].slice(0, MAX)));
  } catch {
    /* storage unavailable */
  }
}
