// AeroDataBox client. Works with a key from any of the three sign-up channels:
// set AERODATABOX_VIA = direct | apimarket | rapidapi, or leave it unset and the
// first channel that accepts the key is used (and remembered for this instance).

import { canonicalAirports, codeVariants } from "./airportCodes.ts";
const KEY = () => Deno.env.get("AERODATABOX_API_KEY") ?? "";

type Channel = "direct" | "apimarket" | "rapidapi";
const CHANNELS: Record<Channel, { base: string; headers: (k: string) => Record<string, string> }> = {
  direct: { base: "https://api.aerodatabox.com", headers: (k) => ({ "X-Api-Key": k }) },
  apimarket: { base: "https://prod.api.market/api/v1/aedbx/aerodatabox", headers: (k) => ({ "x-api-market-key": k }) },
  rapidapi: {
    base: "https://aerodatabox.p.rapidapi.com",
    headers: (k) => ({ "X-RapidAPI-Key": k, "X-RapidAPI-Host": "aerodatabox.p.rapidapi.com" }),
  },
};

let chosen: Channel | null = null;

export class AdbError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}

/** GET a path (starting with "/"). Returns parsed JSON, or null for 204/404 (no such flight). */
export async function adbGet(path: string): Promise<unknown> {
  // An airport's new code first, then its old one (feeds can lag a code change).
  const m = path.match(/\/airports\/iata\/([A-Za-z]{3})(?=[/?]|$)/);
  const codes = m ? codeVariants(m[1]) : [null];
  for (const c of codes) {
    const r = await adbRequest("GET", c && m ? path.replace(m[0], `/airports/iata/${c}`) : path);
    if (r !== null) return canonicalAirports(r);
  }
  return null;
}

export async function adbRequest(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<unknown> {
  const key = KEY();
  if (!key) throw new AdbError(500, "AERODATABOX_API_KEY not set");
  const pinned = Deno.env.get("AERODATABOX_VIA") as Channel | undefined;
  const order: Channel[] = pinned && CHANNELS[pinned] ? [pinned] : chosen ? [chosen] : ["direct", "apimarket", "rapidapi"];
  let last: AdbError | null = null;
  for (const ch of order) {
    const c = CHANNELS[ch];
    const r = await fetch(c.base + path, {
      method,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...c.headers(key) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if (r.status === 401 || r.status === 403) {
      last = new AdbError(r.status, `${ch}: key not accepted`);
      await r.body?.cancel();
      continue;
    }
    chosen = ch;
    if (r.status === 204 || r.status === 404) return null;
    if (!r.ok) throw new AdbError(r.status, `${ch}: HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  }
  throw last ?? new AdbError(401, "key not accepted");
}

export const adbChannel = () => chosen;

export type AdbMovement = {
  airport?: { iata?: string; icao?: string; name?: string; municipalityName?: string; countryCode?: string; timeZone?: string };
  scheduledTime?: { utc?: string; local?: string };
  revisedTime?: { utc?: string; local?: string };
  predictedTime?: { utc?: string; local?: string };
  terminal?: string;
  gate?: string;
  checkInDesk?: string;
};
export type AdbFlight = {
  number: string;
  status: string;
  codeshareStatus?: string;
  airline?: { name?: string; iata?: string; icao?: string };
  departure: AdbMovement;
  arrival: AdbMovement;
  lastUpdatedUtc?: string;
};

/** Flight status for one local departure date ("DL1234", "2026-12-15"). One entry per leg. */
export async function flightStatus(number: string, dateLocal: string): Promise<AdbFlight[]> {
  const n = encodeURIComponent(number.replace(/\s+/g, ""));
  const r = await adbGet(`/flights/number/${n}/${dateLocal}?withAircraftImage=false&withLocation=false&dateLocalRole=Departure`);
  return Array.isArray(r) ? (r as AdbFlight[]) : [];
}
