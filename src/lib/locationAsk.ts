// When Travis may ask for the device's location. Never at launch: only when
// the traveler taps "Use my location". At launch it reads the location only
// if permission was already given (no prompt).

export type LocationPermission = "granted" | "denied" | "prompt" | "unknown";

export function readOnLaunch(a: { permission: LocationPermission; manualPicked: boolean; sharePage: boolean }): boolean {
  return a.permission === "granted" && !a.manualPicked && !a.sharePage;
}

/** Show "Use my location" in FROM: no device location yet and not blocked in Settings. */
export function offerUseMyLocation(a: { haveDeviceLocation: boolean; permission: LocationPermission }): boolean {
  return !a.haveDeviceLocation && a.permission !== "denied";
}
