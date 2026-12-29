// IATA Bar Coded Boarding Pass (BCBP, Resolution 792) — mandatory fields only.
// We keep the flight facts. The passenger name, seat and sequence number are
// never returned; the booking reference (PNR) is only used to tell whether
// legs are on the same ticket (callers hash it, never store it).

import { canonicalIata } from "./airportCodes.ts";
export type BcbpLeg = {
  pnr: string;
  from: string;
  to: string;
  carrier: string;
  flightNumber: string; // "DL1234"
  julianDay: number;
};

export function parseBcbp(raw: string): { legs: BcbpLeg[] } | null {
  const s = raw.replace(/\r?\n/g, "");
  if (s[0] !== "M" || !/^[1-4]$/.test(s[1])) return null;
  const n = Number(s[1]);
  let i = 23; // after format(1) + legs(1) + name(20) + e-ticket(1)
  const legs: BcbpLeg[] = [];
  for (let k = 0; k < n; k++) {
    if (s.length < i + 37) return null;
    const f = (a: number, b: number) => s.slice(i + a, i + b).trim();
    const carrier = f(13, 16);
    const num = f(16, 21).replace(/^0+(?=\d)/, "");
    const julianDay = Number(f(21, 24));
    if (!/^[A-Z]{3}$/.test(f(7, 10)) || !/^[A-Z]{3}$/.test(f(10, 13)) || !/^[A-Z0-9]{2,3}$/.test(carrier) || !julianDay) return null;
    legs.push({ pnr: f(0, 7), from: canonicalIata(f(7, 10)), to: canonicalIata(f(10, 13)), carrier, flightNumber: `${carrier}${num.replace(/\s/g, "")}`, julianDay });
    const condSize = parseInt(s.slice(i + 35, i + 37), 16);
    i += 37 + (Number.isFinite(condSize) ? condSize : 0);
  }
  return { legs };
}

/** Day-of-year → the date nearest to today that's at most ~30 days in the past. */
export function julianToDate(day: number, today = new Date()): string {
  const y = today.getUTCFullYear();
  for (const year of [y - 1, y, y + 1]) {
    const d = new Date(Date.UTC(year, 0, day));
    const diff = (d.getTime() - today.getTime()) / 86_400_000;
    if (diff >= -30 && diff < 336) return d.toISOString().slice(0, 10);
  }
  return new Date(Date.UTC(y, 0, day)).toISOString().slice(0, 10);
}

export async function hashPnr(pnr: string, salt: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}:${pnr.toUpperCase()}`));
  return Array.from(new Uint8Array(b)).slice(0, 8).map((x) => x.toString(16).padStart(2, "0")).join("");
}
