/** The current location (device, manual or IP); only a device fix counts as "at the destination". */
type Loc = { source?: string; lat?: number; lng?: number } | null | undefined;

/** Today in the device's time zone, YYYY-MM-DD. */
export const localToday = () => new Intl.DateTimeFormat("en-CA").format(new Date());

function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/**
 * "I'm here now": past the trip's first day and not past its last, or the
 * device is at the destination (within 50 km) and the trip hasn't ended.
 * The first day itself is the departure day: the traveler is still leaving
 * (the brief leads with the departure airport), unless the phone is there.
 */
export function isHereNow(
  checkin: string,
  checkout: string,
  location: Loc,
  dest: { latitude?: number; longitude?: number } | null | undefined,
): boolean {
  const today = localToday();
  if (!checkin || !checkout) return false;
  if (checkin < today && today <= checkout) return true;
  const atDest = location?.source === "device" && location.lat != null && location.lng != null &&
    dest?.latitude != null && dest?.longitude != null && km(location.lat, location.lng, dest.latitude, dest.longitude) < 50;
  return !!atDest && checkout >= today;
}
