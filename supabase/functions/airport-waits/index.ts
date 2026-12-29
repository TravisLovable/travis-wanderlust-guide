// airport-waits — records live security wait readings every 15 minutes
// (pg_cron, x-sync-secret). Only live operator readings are stored; stale or
// modelled figures are skipped. Builds the history for "well above normal".

import { adminClient } from "../_shared/sendblue.ts";
import { canonicalIata } from "../_shared/airportCodes.ts";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

type Reading = {
  airport: string;
  checkpoint: string;
  lane: "standard" | "precheck";
  minutes: number | null;
  is_open: boolean | null;
  precheck_open: boolean | null;
  source: string;
  read_at: string;
};

const UA = "TravisWaitRecorder/1.0 (+https://poweredbytravis.netlify.app)";
const MAX_AGE_MIN = 15;

async function getJson(url: string) {
  const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
  return await r.json();
}

/** Port of Seattle: per checkpoint; PreCheck=1 when the PreCheck lane is open there. */
export function parseSeattle(raw: unknown): Reading[] {
  if (!Array.isArray(raw)) return [];
  const out: Reading[] = [];
  for (const c of raw) {
    const ms = Number(/Date\((\d+)\)/.exec(String(c.LastUpdated))?.[1]);
    if (!c.IsDataAvailable || !Number.isFinite(ms) || Number(c.MinutesSinceLastUpdate) > MAX_AGE_MIN) continue;
    out.push({
      airport: "SEA",
      checkpoint: String(c.Name),
      lane: "standard",
      minutes: c.IsOpen ? Number(c.WaitTimeMinutes) : null,
      is_open: Boolean(c.IsOpen),
      precheck_open: c.IsOpen ? Number(c.PreCheck) === 1 : false,
      source: "port_of_seattle",
      read_at: new Date(ms).toISOString(),
    });
  }
  return out;
}

/** Security Wait Times: airport-level, only where the figure is the operator's live feed. */
export function parseSwt(raw: unknown, now = Date.now()): Reading[] {
  // deno-lint-ignore no-explicit-any
  const list: any[] = Array.isArray((raw as any)?.airports) ? (raw as any).airports : [];
  const out: Reading[] = [];
  for (const a of list) {
    if (a.measurement !== "live" || a.iata === "SEA") continue;
    const at = Date.parse(String(a.updated_at).replace(" ", "T") + "Z");
    if (!Number.isFinite(at) || now - at > MAX_AGE_MIN * 60_000) continue;
    const base = { airport: canonicalIata(String(a.iata)), checkpoint: "*", is_open: null, precheck_open: null, source: "securitywaittimes", read_at: new Date(at).toISOString() };
    if (Number.isFinite(Number(a.standard_minutes))) out.push({ ...base, lane: "standard", minutes: Number(a.standard_minutes) });
    if (a.precheck_measurement === "live" && Number.isFinite(Number(a.precheck_minutes))) {
      out.push({ ...base, lane: "precheck", minutes: Number(a.precheck_minutes) });
    }
  }
  return out;
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    const secret = Deno.env.get("SYNC_SECRET");
    if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
    const db = adminClient();
    const result: Record<string, unknown> = {};
    const sources: [string, () => Promise<Reading[]>][] = [
      ["port_of_seattle", async () => parseSeattle(await getJson("https://www.portseattle.org/api/cwt/wait-times"))],
      ["securitywaittimes", async () => parseSwt(await getJson("https://securitywaittimes.com/wp-json/swt/v1/wait"))],
    ];
    for (const [name, load] of sources) {
      try {
        const rows = await load();
        const { error } = rows.length
          ? await db.from("airport_wait_readings").upsert(rows, { onConflict: "airport,checkpoint,lane,read_at", ignoreDuplicates: true })
          : { error: null };
        result[name] = error ? { error: error.message } : { readings: rows.length };
      } catch (e) {
        result[name] = { error: String(e).slice(0, 200) };
      }
    }
    return json(result);
  });
}
