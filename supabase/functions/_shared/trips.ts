// Watched trips: save (with a snapshot baseline), list, phone-link codes.
// Used by watch-trip (results page button) and sendblue-inbound (texting).

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.54.0";
import { parsePhoneNumberFromString } from "npm:libphonenumber-js@1.13.18";
import { type Place, type ToolContext, tripSnapshot } from "./tripTools.ts";
import { hasAccessFresh, subscribeLine, SUBSCRIPTION_REQUIRED } from "./billing.ts";

export type TripRow = {
  id: string;
  user_id: string;
  destination_name: string;
  formatted_address: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
  start_date: string;
  end_date: string;
  status: string;
  source: string;
  open_start: boolean;
  open_end: boolean;
};

const TRIP_COLS =
  "id, user_id, destination_name, formatted_address, country_code, latitude, longitude, start_date, end_date, status, source, open_start, open_end";
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/**
 * The earliest date that is still "today" somewhere (UTC−12): a trip ending on
 * or after it hasn't ended for the traveler yet. Using UTC "today" rejected a
 * Colombian traveler's same-day trip after 7 pm local time.
 */
export function earliestToday(now = new Date()): string {
  return new Date(now.getTime() - 12 * 3600_000).toISOString().slice(0, 10);
}

/** Great-circle distance in km. */
function km(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(bLat - aLat) / 2) ** 2 +
    Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** "Dec 7–11", "Dec 28–Jan 3", "Mar 3, 2028–Mar 9, 2028" when not this/next year. */
export function dateRangeLabel(start: string, end: string): string {
  const f = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...opts }).format(new Date(iso + "T00:00:00Z"));
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  if (start === end) return f(start, { month: "short", day: "numeric" });
  return sameMonth
    ? `${f(start, { month: "short", day: "numeric" })}–${f(end, { day: "numeric" })}`
    : `${f(start, { month: "short", day: "numeric" })}–${f(end, { month: "short", day: "numeric" })}`;
}

/** Upcoming or in-progress trips the user is watching, soonest first. */
export async function listWatchedTrips(db: SupabaseClient, userId: string): Promise<TripRow[]> {
  const { data } = await db.from("trips").select(TRIP_COLS)
    .eq("user_id", userId).eq("status", "watching").gte("end_date", earliestToday())
    .order("start_date").limit(20);
  return (data ?? []) as TripRow[];
}

/**
 * Save a watched trip. Idempotent: the same destination (within 25 km) and
 * dates returns the existing trip (a paused one is turned back on). The snapshot is taken in the background;
 * callers must keep `snapshot` alive (EdgeRuntime.waitUntil) or await it.
 */
export async function saveTrip(
  db: SupabaseClient,
  a: {
    userId: string;
    place: Place;
    start: string;
    end: string;
    source: "web" | "sms";
    briefText?: string | null;
    ctx: ToolContext;
    /** Runs before the snapshot (in the background), e.g. filling ctx.homeTimeZone. */
    beforeSnapshot?: () => Promise<unknown>;
    /** Texted flights: only the flight home (open_start) or only the outbound (open_end) is known. */
    open?: "start" | "end" | null;
    /** "pending": saved from the app before the opt-in text arrived; nothing runs until it does. */
    status?: "watching" | "pending";
  },
): Promise<{ trip: TripRow; existing: boolean; snapshot: Promise<void> } | { error: string }> {
  // The one place saving is enforced (watch-trip, a texted destination, texted flights).
  if (!(await hasAccessFresh(db, a.userId).catch((e) => (console.error("[trips] access check", String(e)), false)))) {
    return { error: SUBSCRIPTION_REQUIRED };
  }
  const status = a.status ?? "watching";
  if (!isDate(a.start) || !isDate(a.end) || a.end < a.start) return { error: "invalid dates" };
  if (a.end < earliestToday()) return { error: "trip is in the past" };
  if (a.place.is_country) return { error: "needs a city, not a whole country" };

  const { data: same } = await db.from("trips").select(TRIP_COLS)
    .eq("user_id", a.userId).in("status", ["watching", "pending", "paused"])
    .eq("start_date", a.start).eq("end_date", a.end);
  const dup = ((same ?? []) as TripRow[]).find((t) =>
    km(t.latitude, t.longitude, a.place.lat, a.place.lng) < 25
  );
  if (dup) {
    // Saving again turns it on: paused → watching; pending → watching once the phone is linked.
    const next = dup.status === "paused" || (dup.status === "pending" && status === "watching") ? status : null;
    if (next && next !== dup.status) {
      const { error } = await db.from("trips").update({ status: next, updated_at: new Date().toISOString() }).eq("id", dup.id);
      if (error) return { error: /subscription required/i.test(error.message) ? SUBSCRIPTION_REQUIRED : error.message };
      dup.status = next as TripRow["status"];
    }
    return { trip: dup, existing: true, snapshot: Promise.resolve() };
  }

  const { data, error } = await db.from("trips").insert({
    user_id: a.userId,
    destination_name: a.place.name,
    formatted_address: a.place.formatted_address,
    place_id: a.place.place_id ?? null,
    country_code: a.place.country_code,
    latitude: a.place.lat,
    longitude: a.place.lng,
    start_date: a.start,
    end_date: a.end,
    source: a.source,
    open_start: a.open === "start",
    open_end: a.open === "end",
    brief_text: a.briefText ? a.briefText.slice(0, 4000) : null,
    status,
  }).select(TRIP_COLS).single();
  if (error || !data) return { error: error && /subscription required/i.test(error.message) ? SUBSCRIPTION_REQUIRED : error?.message ?? "insert failed" };
  const trip = data as TripRow;

  const snapshot = (a.beforeSnapshot ? a.beforeSnapshot().catch(() => {}) : Promise.resolve())
    .then(() => tripSnapshot(a.ctx, a.place, a.start, a.end))
    .then(async (snap) => {
      const { error: e } = await db.from("trips")
        .update({ snapshot: snap, snapshot_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("id", trip.id);
      if (e) console.error("[trips] snapshot save failed", trip.id, e.message);
    })
    .catch((e) => console.error("[trips] snapshot failed", trip.id, String(e)));
  return { trip, existing: false, snapshot };
}

// ---------------------------------------------------------------- pause by text

export const PAUSE_RE =
  /^\s*(?:please\s+)?(stop|pause)\s+(?:watching|monitoring|tracking|alerts\s+for)\s+(?:my\s+|the\s+)?(.+?)(?:\s+trip)?\s*[.!]*\s*$/i;
export const RESUME_RE =
  /^\s*(?:please\s+)?(?:resume|restart|unpause|start)\s+(?:watching|monitoring|tracking)\s+(?:my\s+|the\s+)?(.+?)(?:\s+(?:trip|again))*\s*[.!]*\s*$/i;

/**
 * "stop watching Lisbon" pauses the user's Lisbon trip(s); "resume watching
 * Lisbon" turns them back on. Same state as the app's row toggle. Returns the
 * reply, or null when the text isn't one of these.
 */
export async function pauseByText(db: SupabaseClient, userId: string, text: string): Promise<string | null> {
  const pause = text.match(PAUSE_RE);
  const resume = pause ? null : text.match(RESUME_RE);
  const place = (pause?.[2] ?? resume?.[1] ?? "").trim().toLowerCase();
  if (!place) return null;
  const { data } = await db.from("trips").select(TRIP_COLS)
    .eq("user_id", userId).in("status", ["watching", "pending", "paused"]).gte("end_date", earliestToday())
    .order("start_date");
  const hits = ((data ?? []) as TripRow[]).filter((t) =>
    t.destination_name.toLowerCase().includes(place) || (t.formatted_address ?? "").toLowerCase().includes(place)
  );
  const label = (t: TripRow) => `${t.destination_name} trip (${dateRangeLabel(t.start_date, t.end_date)})`;
  if (!hits.length) return `I don't have a trip to ${place.replace(/\b\w/g, (c) => c.toUpperCase())} on your list.`;
  const next = pause ? "paused" : "watching";
  const ids = hits.filter((t) => t.status !== next).map((t) => t.id);
  // Turning monitoring back on needs access (pausing never does).
  if (!pause && ids.length && !(await hasAccessFresh(db, userId).catch(() => false))) return subscribeLine();
  if (ids.length) await db.from("trips").update({ status: next, updated_at: new Date().toISOString() }).in("id", ids);
  const names = hits.map(label).join(", ");
  return pause
    ? `Paused your ${names}. No alerts for it until you turn it back on in the app or text "resume watching ${hits[0].destination_name}".`
    : `Monitoring your ${names} again. I'll text you if anything changes.`;
}

// ---------------------------------------------------------------- phone linking

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L
export const LINK_CODE_RE = /\bref[:\s#-]*([A-HJ-NP-Z2-9]{6})\b/i;

export async function createLinkCode(db: SupabaseClient, userId: string, tripId: string | null): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
    const { error } = await db.from("phone_link_codes").insert({ code, user_id: userId, trip_id: tripId });
    if (!error) return code;
  }
  throw new Error("could not create link code");
}

/**
 * Point an unused link code at a trip, so the confirmation text names it.
 * The app fetches a code ahead of time (so "Monitor this trip" can open
 * Messages right away) and attaches the trip once it's saved.
 */
export async function attachLinkCode(db: SupabaseClient, userId: string, code: string, tripId: string): Promise<boolean> {
  const { data } = await db.from("phone_link_codes").update({ trip_id: tripId })
    .eq("code", code.toUpperCase()).eq("user_id", userId).is("used_at", null).gt("expires_at", new Date().toISOString())
    .select("code").maybeSingle();
  return !!data;
}

/**
 * Attach `phone` to the account that issued `code`, opt it in to texts, and
 * return that account's id and the trip the code was made for. Null if the
 * code is unknown, used, or expired. The phone is removed from any other
 * account so inbound texts resolve to exactly one user.
 */
export async function redeemLinkCode(
  db: SupabaseClient,
  code: string,
  phone: string,
): Promise<{ userId: string; trip: TripRow | null } | null> {
  const now = new Date().toISOString();
  const { data: row } = await db.from("phone_link_codes")
    .update({ used_at: now, used_by_phone: phone })
    .eq("code", code.toUpperCase()).is("used_at", null).gt("expires_at", now)
    .select("user_id, trip_id").maybeSingle();
  if (!row) return null;

  const parsed = parsePhoneNumberFromString(phone);
  if (!parsed) return null;
  const cc = `+${parsed.countryCallingCode}`;
  const national = String(parsed.nationalNumber);

  await db.from("users").update({ phone: null }).eq("phone_e164", phone).neq("id", row.user_id);
  const { error } = await db.from("users").update({
    phone: national,
    phone_country_code: cc,
    phone_verified_at: now,
    sms_opt_in: true,
    sms_opt_in_at: now,
    sms_opt_in_source: "link_code",
    sms_opted_out_at: null,
  }).eq("id", row.user_id);
  if (error) {
    console.error("[trips] link failed", error.message);
    return null;
  }

  // The opt-in text arrived: trips saved while waiting for it start being monitored.
  const { error: pe } = await db.from("trips").update({ status: "watching", updated_at: now })
    .eq("user_id", row.user_id).eq("status", "pending").gte("end_date", earliestToday());
  if (pe) console.error("[trips] pending → watching", pe.message);

  let trip: TripRow | null = null;
  if (row.trip_id) {
    const { data } = await db.from("trips").select(TRIP_COLS).eq("id", row.trip_id).maybeSingle();
    trip = (data as TripRow | null) ?? null;
  }
  return { userId: row.user_id as string, trip };
}
