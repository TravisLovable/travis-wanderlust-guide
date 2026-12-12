// Flight-status watching: when to check next, and what changed.
// Pure functions (tested without the network).

import type { AdbFlight } from "./aerodatabox.ts";

export type StoredFlight = {
  id: string;
  flight_number: string;
  dep_date: string;
  dep_iata: string;
  arr_iata: string;
  sched_dep_utc: string | null;
  sched_arr_utc: string | null;
  dep_terminal: string | null;
  last_status: AdbFlight | null;
  misses: number;
};

export type FlightEvent = { kind: string; material: boolean; key: string; detail: Record<string, unknown> };

const H = 3600_000;
const ms = (s?: string | null) => (s ? Date.parse(s.replace(" ", "T")) : NaN);
const iso = (s?: string | null) => (s ? new Date(ms(s)).toISOString() : null);

export const DELAY_RECORD_MIN = 45; // record delays from 45 min, again every +30 min
export const DELAY_MATERIAL_MIN = 60;
export const RETIME_MATERIAL_MIN = 30;

/** Best current estimate of a movement time (UTC ms). */
function best(m: AdbFlight["departure"]): number {
  return ms(m.revisedTime?.utc) || ms(m.predictedTime?.utc) || ms(m.scheduledTime?.utc);
}

/**
 * Next check time, or null when watching is over (landed, cancelled).
 * Intake → 3 days out: daily. 3 days → 24 h: every 3 h. Final 24 h through
 * landing: every 30 min, or every 2 h as a safety net when a webhook is active.
 */
export function nextCheck(f: StoredFlight, now: number, hasWebhook: boolean): Date | null {
  const st = f.last_status?.status ?? "";
  if (st === "Arrived" || st === "Canceled") return null;
  const dep = f.last_status ? best(f.last_status.departure) : ms(f.sched_dep_utc);
  const arr = f.last_status ? best(f.last_status.arrival) : ms(f.sched_arr_utc);
  if (Number.isFinite(arr) && now > arr + 2 * H) return null;
  const h = (dep - now) / H;
  if (!Number.isFinite(h)) return new Date(now + 24 * H);
  if (h > 72) return new Date(Math.min(now + 24 * H, dep - 72 * H));
  if (h > 24) return new Date(Math.min(now + 3 * H, dep - 24 * H));
  return new Date(now + (hasWebhook ? 2 : 0.5) * H);
}

/** Pick the leg we're watching from a status response. */
export function pickLeg(legs: AdbFlight[], f: StoredFlight): AdbFlight | null {
  return legs.find((l) => l.departure.airport?.iata === f.dep_iata) ?? (legs.length === 1 ? legs[0] : null);
}

/** What changed between what we stored and the fresh status. */
export function diffFlight(f: StoredFlight, fresh: AdbFlight | null): { events: FlightEvent[]; misses: number } {
  const ev: FlightEvent[] = [];
  if (!fresh) {
    const misses = f.misses + 1;
    if (misses === 2) ev.push({ kind: "not_found", material: true, key: "not_found", detail: {} });
    return { events: ev, misses };
  }
  const st = fresh.status;
  if (st === "Canceled") ev.push({ kind: "cancelled", material: true, key: "cancelled", detail: {} });
  if (st === "CanceledUncertain") ev.push({ kind: "cancelled_uncertain", material: true, key: "cancelled_uncertain", detail: {} });
  if (st === "Diverted") {
    ev.push({ kind: "diverted", material: true, key: `diverted:${fresh.arrival.airport?.iata ?? ""}`, detail: { to: fresh.arrival.airport?.iata ?? null } });
  }

  // Airline schedule change (the published time itself moved).
  const newDep = iso(fresh.departure.scheduledTime?.utc), newArr = iso(fresh.arrival.scheduledTime?.utc);
  const dDep = newDep && f.sched_dep_utc ? (ms(newDep) - ms(f.sched_dep_utc)) / 60000 : 0;
  const dArr = newArr && f.sched_arr_utc ? (ms(newArr) - ms(f.sched_arr_utc)) / 60000 : 0;
  if (Math.abs(dDep) >= 5 || Math.abs(dArr) >= 5) {
    ev.push({
      kind: "retimed",
      material: Math.max(Math.abs(dDep), Math.abs(dArr)) >= RETIME_MATERIAL_MIN,
      key: `retimed:${newDep}:${newArr}`,
      detail: { dep_from: f.sched_dep_utc, dep_to: newDep, arr_from: f.sched_arr_utc, arr_to: newArr, dep_shift_min: Math.round(dDep), arr_shift_min: Math.round(dArr) },
    });
  }

  // Operational delay vs the (current) schedule.
  if (st !== "Canceled" && st !== "Arrived") {
    const depDelay = (best(fresh.departure) - ms(fresh.departure.scheduledTime?.utc)) / 60000;
    const arrDelay = (best(fresh.arrival) - ms(fresh.arrival.scheduledTime?.utc)) / 60000;
    const delay = Math.max(depDelay || 0, arrDelay || 0);
    if (delay >= DELAY_RECORD_MIN) {
      const bucket = DELAY_RECORD_MIN + Math.floor((delay - DELAY_RECORD_MIN) / 30) * 30;
      ev.push({
        kind: "delayed",
        material: delay >= DELAY_MATERIAL_MIN,
        key: `delayed:${fresh.departure.scheduledTime?.utc ?? ""}:${bucket}`,
        detail: { minutes: Math.round(delay), dep_estimate: new Date(best(fresh.departure)).toISOString(), arr_estimate: new Date(best(fresh.arrival)).toISOString() },
      });
    }
  }

  if (fresh.arrival.airport?.iata && fresh.arrival.airport.iata !== f.arr_iata && st !== "Diverted") {
    ev.push({ kind: "route_changed", material: true, key: `route:${fresh.arrival.airport.iata}`, detail: { from: f.arr_iata, to: fresh.arrival.airport.iata } });
  }
  if (fresh.departure.terminal && f.dep_terminal && fresh.departure.terminal !== f.dep_terminal) {
    ev.push({ kind: "terminal_changed", material: false, key: `terminal:${fresh.departure.terminal}`, detail: { from: f.dep_terminal, to: fresh.departure.terminal } });
  }
  if (["Departed", "EnRoute", "Approaching"].includes(st)) ev.push({ kind: "departed", material: false, key: "departed", detail: {} });
  if (st === "Arrived") ev.push({ kind: "arrived", material: false, key: "arrived", detail: {} });
  return { events: ev, misses: 0 };
}

/** Columns to refresh on the stored flight from a fresh status. */
export function refreshColumns(fresh: AdbFlight) {
  return {
    sched_dep_utc: iso(fresh.departure.scheduledTime?.utc),
    sched_dep_local: fresh.departure.scheduledTime?.local ?? null,
    sched_arr_utc: iso(fresh.arrival.scheduledTime?.utc),
    sched_arr_local: fresh.arrival.scheduledTime?.local ?? null,
    dep_terminal: fresh.departure.terminal ?? null,
    arr_terminal: fresh.arrival.terminal ?? null,
    last_status: fresh,
  };
}
