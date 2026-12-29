// The Ground canary (ground-canary, hourly): probe trips through major hubs,
// run through the same pipeline as a traveler's trip, checked against the
// raw data. The owner gets an ops text when
//   - a source has been failing for over an hour (and when it recovers);
//   - the raw data shows a disruption (an FAA ground stop, closure or delay
//     program; a cancellation/delay anomaly by the rule in airportStatus.ts)
//     but Ground shows nothing for that airport.
// The decisions are pure functions here (canary_test.ts); the function does
// the reading and sending.

import type { Anomaly } from "./airportStatus.ts";

export const HUBS = ["MIA", "JFK", "LAX", "ORD", "ATL", "LHR", "CDG", "NRT", "MEX", "BOG"] as const;
export const FAILING_ALERT_MIN = 60;

// deno-lint-ignore no-explicit-any
type Json = any;

export type RawSignal = { iata: string; kind: "faa_ground_stop" | "faa_closure" | "faa_ground_delay" | "traffic"; what: string };

/**
 * What the raw data says, read directly (not through Ground's own signal
 * code): FAA programs that always matter, and the anomaly rule's triggers.
 */
export function rawSignals(iata: string, faaEvents: Json[] | null, anomaly: Anomaly | null): RawSignal[] {
  const out: RawSignal[] = [];
  const e = (faaEvents ?? []).find((x: Json) => String(x?.airportId ?? "").toUpperCase() === iata);
  if (e?.groundStop) out.push({ iata, kind: "faa_ground_stop", what: "FAA ground stop" });
  if (e?.airportClosure) out.push({ iata, kind: "faa_closure", what: "FAA airport closure" });
  if (e?.groundDelay) out.push({ iata, kind: "faa_ground_delay", what: "FAA ground delay program" });
  if (anomaly?.triggers.length) {
    const d = anomaly.day;
    out.push({ iata, kind: "traffic", what: `${d.cancelled} cancelled, ${d.delayed} of ${d.flights} delayed (${anomaly.triggers.join(", ")})` });
  }
  return out;
}

/** Raw signals Ground didn't show: no Ground item names that airport (its code in the headline). */
export function misses(raw: RawSignal[], groundHeadlines: string[]): RawSignal[] {
  return raw.filter((r) => !groundHeadlines.some((h) => new RegExp(`\\b${r.iata}\\b`).test(h)));
}

export type Health = { source: string; ok: boolean; failing_since: string | null; last_error: string | null; alerted_at: string | null; last_ok_at: string | null };
export type HealthAction = { source: string; action: "alert" | "recovered"; text: string };

const mins = (from: string, at: Date) => Math.round((at.getTime() - Date.parse(from)) / 60_000);
const hm = (iso: string) => new Date(iso).toISOString().slice(11, 16) + " UTC";

/** Sources failing over an hour (not yet texted), and texted ones that are working again. */
export function healthActions(rows: Health[], at: Date): HealthAction[] {
  const out: HealthAction[] = [];
  for (const r of rows) {
    if (!r.ok && r.failing_since && !r.alerted_at && mins(r.failing_since, at) > FAILING_ALERT_MIN) {
      const m = mins(r.failing_since, at);
      out.push({
        source: r.source, action: "alert",
        text: `Travis ops: Ground source "${r.source}" has been failing since ${hm(r.failing_since)} (${m >= 120 ? `${Math.floor(m / 60)} h` : `${m} min`}). Ground keeps showing the other sources. Last error: ${String(r.last_error ?? "unknown").slice(0, 160)}`,
      });
    } else if (r.ok && r.alerted_at) {
      out.push({ source: r.source, action: "recovered", text: `Travis ops: Ground source "${r.source}" is working again.` });
    }
  }
  return out;
}

export const missText = (m: RawSignal, date: string) =>
  `Travis ops: the canary saw a disruption at ${m.iata} in the raw data (${m.what}) but Ground showed nothing for a trip through ${m.iata} on ${date}. Check the Ground pipeline.`;

/** Dedupe key in ops_alerts_sent: one text per hub, day and kind. */
export const missKind = (m: RawSignal, date: string) => `canary_miss:${m.iata}:${date}:${m.kind}`;
