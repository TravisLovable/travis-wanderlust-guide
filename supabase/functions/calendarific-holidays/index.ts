import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// calendarific-holidays — national public holidays for countries that
// Nager.Date (the app's primary, keyless holiday source) doesn't cover,
// e.g. TH, NP, AE, IN. Holds CALENDARIFIC_KEY as a secret.
//
// Only entries Calendarific types as "National holiday" are returned (days
// when offices/banks/shops may close) — not observances, optional or local days.
//
// Body: { countryCode: "TH", startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD" }
// Response: { holidays: [{ date, name }] }  — 200 with holidays: null when
// the source failed (unknown), so the app never reports "no holidays" on error.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

type Holiday = { date: string; name: string };

// Per-instance cache: a country's year changes rarely, and the free plan has a
// monthly request quota.
const cache = new Map<string, { at: number; list: Holiday[] }>();
const TTL_MS = 7 * 24 * 3600_000;

async function year(key: string, cc: string, y: number): Promise<Holiday[]> {
  const k = `${cc}-${y}`;
  const hit = cache.get(k);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.list;
  const r = await fetch(
    `https://calendarific.com/api/v2/holidays?api_key=${key}&country=${cc}&year=${y}&type=national`,
    { signal: AbortSignal.timeout(10000) },
  );
  const j = await r.json();
  if (!r.ok || j?.meta?.code !== 200) throw new Error(`calendarific:${j?.meta?.code ?? r.status}`);
  const seen = new Set<string>();
  const list: Holiday[] = [];
  for (const h of j.response?.holidays ?? []) {
    const date = String(h?.date?.iso ?? "").slice(0, 10);
    const name = String(h?.name ?? "").trim();
    const types: string[] = h?.type ?? [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) continue;
    if (!types.some((t) => /national holiday/i.test(t))) continue;
    const id = `${date}|${name.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    list.push({ date, name });
  }
  cache.set(k, { at: Date.now(), list });
  return list;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const cc = String(body?.countryCode ?? "").trim().toUpperCase();
  const start = String(body?.startDate ?? "");
  const end = String(body?.endDate ?? start);
  if (!/^[A-Z]{2}$/.test(cc) || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    return json({ error: "countryCode, startDate, endDate required" }, 400);
  }
  const key = Deno.env.get("CALENDARIFIC_KEY");
  if (!key) return json({ holidays: null, error: "not configured" });
  try {
    const years = [...new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4))])];
    const all = (await Promise.all(years.map((y) => year(key, cc, y)))).flat();
    const holidays = all.filter((h) => h.date >= start && h.date <= end).sort((a, b) => a.date.localeCompare(b.date));
    return json({ holidays, source: "Calendarific" });
  } catch (e) {
    console.error("[calendarific-holidays]", cc, String(e));
    return json({ holidays: null, error: "source unavailable" });
  }
});
