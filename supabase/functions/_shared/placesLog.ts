// Google Places requests: one log row per call (public.places_calls), and the
// error category for each. Search text, place ids and users are never stored.

import { adminClient } from "./sendblue.ts";

export type PlacesCategory =
  | "ok" | "zero_results" | "bad_place_id" | "invalid_session" | "quota" | "key_restriction" | "timeout" | "network" | "other";

/** Our category for a Google status (and its error_message). */
export function classify(fn: "autocomplete" | "details", status: string, message = ""): PlacesCategory {
  if (status === "OK") return "ok";
  if (status === "ZERO_RESULTS") return "zero_results";
  if (status === "TIMEOUT") return "timeout";
  if (status === "NETWORK") return "network";
  if (status === "BAD_PLACE_ID" || status === "NOT_FOUND") return "bad_place_id";
  if (/OVER_QUERY_LIMIT|OVER_DAILY_LIMIT|RESOURCE_EXHAUSTED/.test(status) || /quota|billing/i.test(message)) return "quota";
  if (status === "REQUEST_DENIED") return /quota|billing/i.test(message) ? "quota" : "key_restriction";
  if (status === "INVALID_REQUEST") {
    if (/session/i.test(message)) return "invalid_session";
    if (fn === "details" || /place.?id/i.test(message)) return "bad_place_id";
  }
  return "other";
}

/** Statuses the app shows as "couldn't search" (with a retry), not as "no matches". */
export const isFailure = (c: PlacesCategory) => c !== "ok" && c !== "zero_results";

export const PLACE_ID = /^[A-Za-z0-9_-]{10,400}$/;
export const SESSION = /^[\w-]{8,64}$/;

/**
 * Google with a time limit; client hang-ups cancel it too. A timeout or
 * network error comes back as a status, never a throw.
 */
export async function placesFetch(url: string, signal?: AbortSignal, ms = 8000): Promise<{ http: number | null; data: Record<string, unknown>; ms: number }> {
  const t0 = Date.now();
  const s = signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);
  try {
    const r = await fetch(url, { signal: s });
    const data = await r.json().catch(() => ({ status: "NETWORK", error_message: `HTTP ${r.status}, not JSON` }));
    return { http: r.status, data, ms: Date.now() - t0 };
  } catch (e) {
    const name = (e as Error)?.name;
    const status = name === "TimeoutError" ? "TIMEOUT" : "NETWORK";
    return { http: null, data: { status, error_message: String((e as Error)?.message ?? e).slice(0, 200) }, ms: Date.now() - t0 };
  }
}

export async function logCall(row: { fn: "autocomplete" | "details"; mode?: string | null; status: string; http: number | null; ms: number; had_session: boolean; error?: string | null }) {
  const category = classify(row.fn, row.status, row.error ?? "");
  console.log(`[places] ${row.fn}${row.mode ? `:${row.mode}` : ""} ${row.status} ${category} ${row.ms}ms`);
  try {
    await adminClient().from("places_calls").insert({ ...row, category, error: row.error ? String(row.error).slice(0, 300) : null });
  } catch (e) {
    console.error("[places] log failed", String(e).slice(0, 120));
  }
  return category;
}
