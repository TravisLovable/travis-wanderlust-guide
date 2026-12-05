import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// predicthq-events — major SPORTING EVENTS and FESTIVALS near the destination
// during the trip. Holds PREDICTHQ_TOKEN as a secret.
//
// Product rule: only sports and festivals (no concerts, club nights,
// conferences, expos). PredictHQ files some club nights / small parties under
// "festivals", so a size floor applies: ≥ 2,000 predicted attendees (keeps e.g.
// Winter Wonderland, Benfica vs OFI, Pelicans games; drops "Christmas party
// cruise", under-23 basketball, club nights).
//
// Festivals that START before the trip but run through it are included
// (`active` window), with their real start/end dates.
//
// Body: { latitude, longitude, startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD" }
// Response: { events: [{ id, title, category: "Sports"|"Festival", startDate,
//             endDate, venue, attendance }] } — always 200; failures → [].

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MIN_ATTENDANCE = 2000;
const RADIUS_KM = 20;
const MAX_EVENTS = 8;

type PhqEvent = {
  id: string;
  title: string;
  category: string;
  start?: string;
  end?: string;
  start_local?: string;
  end_local?: string;
  timezone?: string | null;
  phq_attendance?: number | null;
  entities?: Array<{ type?: string; name?: string }>;
};

/** Local calendar date of an instant in an IANA zone (falls back to UTC date). */
function localDate(iso: string | undefined, tz: string | null | undefined): string | null {
  if (!iso) return null;
  if (!tz) return iso.slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
      .format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const lat = Number(body?.latitude);
  const lng = Number(body?.longitude);
  const start = String(body?.startDate ?? "");
  const end = String(body?.endDate ?? start);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    return json({ error: "latitude, longitude, startDate, endDate required" }, 400);
  }
  const token = Deno.env.get("PREDICTHQ_TOKEN");
  if (!token) return json({ events: [] });

  try {
    const q = new URLSearchParams({
      within: `${RADIUS_KM}km@${lat},${lng}`,
      "active.gte": start,
      "active.lte": end,
      "active.tz": "UTC",
      category: "sports,festivals",
      "phq_attendance.gte": String(MIN_ATTENDANCE),
      state: "active,predicted",
      limit: "50",
    });
    const r = await fetch(`https://api.predicthq.com/v1/events/?${q}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) {
      console.error("[predicthq-events] HTTP", r.status, (await r.text()).slice(0, 200));
      return json({ events: [] });
    }
    const j = await r.json();
    const seen = new Set<string>();
    const events = (j.results as PhqEvent[] ?? [])
      .filter((e) => (e.phq_attendance ?? 0) >= MIN_ATTENDANCE && (e.category === "sports" || e.category === "festivals"))
      .sort((a, b) => (b.phq_attendance ?? 0) - (a.phq_attendance ?? 0))
      .flatMap((e) => {
        const s = e.start_local?.slice(0, 10) ?? localDate(e.start, e.timezone);
        const en = e.end_local?.slice(0, 10) ?? localDate(e.end, e.timezone);
        if (!s) return [];
        // Overlap with the trip in the venue's LOCAL dates (the API window is UTC).
        if (s > end || (en ?? s) < start) return [];
        const key = norm(e.title);
        if (seen.has(key)) return [];
        seen.add(key);
        const venue = e.entities?.find((x) => x.type === "venue")?.name;
        return [{
          id: `phq-${e.id}`,
          title: e.title,
          category: e.category === "sports" ? "Sports" : "Festival",
          startDate: s,
          endDate: en && en !== s ? en : undefined,
          venue: venue || undefined,
          attendance: e.phq_attendance ?? null,
        }];
      })
      .slice(0, MAX_EVENTS);
    return json({ events, source: "PredictHQ" });
  } catch (e) {
    console.error("[predicthq-events]", String(e));
    return json({ events: [] });
  }
});
