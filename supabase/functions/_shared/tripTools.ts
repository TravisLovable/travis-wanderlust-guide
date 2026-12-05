// Trip-data tools for the texting assistant (Anthropic tool use).
//
// Every tool reads the SAME sources as the results page — no new providers:
//   place lookup   → google-places-autocomplete + google-place-details (Edge Functions)
//   entry/visa     → visa-requirements (Travel Buddy cache, user's passport)
//   weather        → Open-Meteo (keyless; forecast ≤16 days out, otherwise the same
//                    dates in each of the last 3 years from Open-Meteo's archive)
//   events         → Nager.Date / calendarific-holidays + predicthq-events
//   currency       → ExchangeRate-API (open endpoint) + CLDR country→currency table
//   local time     → get-astronomy (IANA tz, sunrise/sunset) + Intl offset math
//   airport        → airport-transfer (Google Places + Routes)
//
// Tools never throw: each returns { ok: true, source, ... } or
// { ok: false, unavailable: "<what>" } so the model can say exactly what's missing.

import type Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import countryCurrency from "../../../src/data/countryCurrency.json" with { type: "json" };

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

type Json = Record<string, unknown>;
export type Place = {
  name: string;
  formatted_address: string;
  country_code: string | null;
  lat: number;
  lng: number;
  is_country: boolean;
};
export type ToolContext = {
  passport: string | null; // users.passport_country
  homeCity: string | null; // users.home_city
  homeTimeZone: string | null;
  fahrenheit?: boolean; // home is in the US → weather tools return °F, so the model never converts
  placeCache: Map<string, Promise<Place | null>>;
};

async function callFn(name: string, body: Json, timeoutMs = 20000): Promise<Json | null> {
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${ANON}`, apikey: ANON },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      console.error(`[tripTools] ${name} HTTP ${r.status}`);
      return null;
    }
    return await r.json();
  } catch (e) {
    console.error(`[tripTools] ${name} failed`, String(e));
    return null;
  }
}

async function getJson(url: string, timeoutMs = 15000): Promise<Json | Json[] | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    const t = await r.text();
    return t.trim() ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- place lookup

export function resolvePlace(ctx: ToolContext, query: string): Promise<Place | null> {
  const key = query.trim().toLowerCase();
  if (!ctx.placeCache.has(key)) ctx.placeCache.set(key, lookupPlace(query));
  return ctx.placeCache.get(key)!;
}

async function lookupPlace(query: string): Promise<Place | null> {
  const ac = await callFn("google-places-autocomplete", { input: query });
  const preds = (ac?.predictions as { place_id: string; types?: string[] }[] | undefined) ?? [];
  if (!preds.length) return null;
  const pick = preds[0];
  // The deployed function reads place_id from the query string (as the app calls it).
  const det = await callFn(`google-place-details?place_id=${encodeURIComponent(pick.place_id)}`, {});
  const r = det?.result as
    | {
      name?: string;
      formatted_address?: string;
      geometry?: { location?: { lat: number; lng: number } };
      address_components?: { short_name: string; types: string[] }[];
    }
    | undefined;
  const loc = r?.geometry?.location;
  if (!r || !loc) return null;
  const cc = r.address_components?.find((c) => c.types.includes("country"))?.short_name ?? null;
  return {
    name: r.name ?? query,
    formatted_address: r.formatted_address ?? query,
    country_code: cc,
    lat: loc.lat,
    lng: loc.lng,
    is_country: !!pick.types?.includes("country"),
  };
}

const placeSummary = (p: Place) => ({ place: p.formatted_address, country_code: p.country_code });

// ---------------------------------------------------------------- tool schemas

const DEST = { type: "string", description: "City (preferred) or country, e.g. 'Kathmandu' or 'Tokyo, Japan'." };
const DATE = { type: "string", description: "YYYY-MM-DD" };

export const TOOLS: Anthropic.Tool[] = [
  {
    name: "get_entry_requirements",
    description:
      "Visa/entry rules for the traveler's own passport (already known; don't ask) going to a destination: whether a visa/eVisa/ETA is needed, max stay, passport validity, arrival forms.",
    input_schema: { type: "object", properties: { destination: DEST }, required: ["destination"] },
  },
  {
    name: "get_weather",
    description:
      "Weather for a destination and date range. Returns a daily forecast if the dates are within ~16 days; otherwise what the same dates were like in each of the last 3 years (label it as typical, not a forecast).",
    input_schema: {
      type: "object",
      properties: { destination: DEST, start_date: DATE, end_date: DATE },
      required: ["destination", "start_date", "end_date"],
    },
  },
  {
    name: "get_events",
    description:
      "Public holidays (country-wide) plus major sporting events and festivals (2,000+ attendees, within 20 km of the city) during the dates. Needs a city for events.",
    input_schema: {
      type: "object",
      properties: { destination: DEST, start_date: DATE, end_date: DATE },
      required: ["destination", "start_date", "end_date"],
    },
  },
  {
    name: "get_currency",
    description: "Local currency and the live exchange rate from the traveler's home currency.",
    input_schema: { type: "object", properties: { destination: DEST }, required: ["destination"] },
  },
  {
    name: "get_local_time",
    description: "Current local time, time zone, today's sunrise/sunset, and the time difference from the traveler's home city.",
    input_schema: { type: "object", properties: { destination: DEST }, required: ["destination"] },
  },
  {
    name: "get_airport_transfer",
    description: "Main passenger airports for a city with typical taxi and public-transit times into the center.",
    input_schema: { type: "object", properties: { destination: DEST }, required: ["destination"] },
  },
];

// ---------------------------------------------------------------- tool impls

export async function runTool(ctx: ToolContext, name: string, input: Json): Promise<Json> {
  const destination = String(input.destination ?? "").trim();
  if (!destination) return { ok: false, unavailable: "no destination given" };
  const place = await resolvePlace(ctx, destination);
  if (!place) return { ok: false, unavailable: `couldn't find "${destination}" on the map` };

  switch (name) {
    case "get_entry_requirements":
      return entry(ctx, place);
    case "get_weather":
      return weather(ctx, place, String(input.start_date ?? ""), String(input.end_date ?? ""));
    case "get_events":
      return events(place, String(input.start_date ?? ""), String(input.end_date ?? ""));
    case "get_currency":
      return currency(ctx, place);
    case "get_local_time":
      return localTime(ctx, place);
    case "get_airport_transfer":
      return airport(place);
    default:
      return { ok: false, unavailable: `unknown tool ${name}` };
  }
}

async function entry(ctx: ToolContext, p: Place): Promise<Json> {
  if (!ctx.passport) return { ok: false, unavailable: "traveler's passport country isn't on their profile" };
  if (!p.country_code) return { ok: false, unavailable: "couldn't tell which country that is" };
  const r = await callFn("visa-requirements", {
    destinationCountryCode: p.country_code,
    destination: p.formatted_address,
    userNationality: ctx.passport,
  });
  const d = r?.data as Json | null | undefined;
  if (!d) return { ok: false, unavailable: "entry rules for this passport/destination pair" };
  return {
    ok: true,
    source: "Travel Buddy visa data",
    ...placeSummary(p),
    passport: ctx.passport,
    status: d.statusLabel,
    max_stay_days: d.maxStayDays,
    passport_validity: d.passportValidity,
    arrival_form: d.registrationNote,
    evisa_link: d.evisaLink,
    data_updated: d.syncedAt,
  };
}

const WMO: Record<number, string> = {
  0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "overcast", 45: "fog", 48: "fog",
  51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 61: "light rain", 63: "rain", 65: "heavy rain",
  71: "light snow", 73: "snow", 75: "heavy snow", 80: "rain showers", 81: "rain showers", 82: "violent showers",
  95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with hail",
};
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const addDays = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);

async function weather(ctx: ToolContext, p: Place, start: string, end: string): Promise<Json> {
  if (!isDate(start) || !isDate(end) || end < start) return { ok: false, unavailable: "valid trip dates" };
  const today = new Date().toISOString().slice(0, 10);
  const horizon = addDays(today, 15);
  const daily = "temperature_2m_max,temperature_2m_min,precipitation_sum,weather_code";
  if (start <= horizon) {
    const s = start < today ? today : start;
    const e = end > horizon ? horizon : end;
    const d = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lng}&daily=${daily},precipitation_probability_max&timezone=auto&start_date=${s}&end_date=${e}`,
    ) as { daily?: Record<string, (number | string)[]> } | null;
    if (!d?.daily?.time) return { ok: false, unavailable: "weather forecast" };
    const t = d.daily;
    return {
      ok: true,
      source: "Open-Meteo forecast",
      kind: "forecast",
      ...placeSummary(p),
      unit: unit(ctx),
      note: end > horizon ? `forecast only goes to ${horizon}` : undefined,
      days: (t.time as string[]).map((date, i) => ({
        date,
        high: temp(ctx, Number(t.temperature_2m_max[i])),
        low: temp(ctx, Number(t.temperature_2m_min[i])),
        rain_chance_pct: t.precipitation_probability_max?.[i],
        conditions: WMO[Number(t.weather_code[i])] ?? "mixed",
      })),
    };
  }
  // Beyond the forecast: the same calendar dates in the 3 most recent years
  // that are fully in the past (the archive lags ~5 days).
  const cutoff = addDays(today, -6);
  const offs = (iso: string, y: number) => `${y}${iso.slice(4)}`;
  const years: number[] = [];
  for (let y = Number(start.slice(0, 4)) - 1; years.length < 3 && y > Number(start.slice(0, 4)) - 8; y--) {
    if (offs(end, y + (end.slice(0, 4) > start.slice(0, 4) ? 1 : 0)) <= cutoff) years.push(y);
  }
  const endYear = (y: number) => y + (Number(end.slice(0, 4)) - Number(start.slice(0, 4)));
  const results = await Promise.all(years.map((y) =>
    getJson(
      `https://archive-api.open-meteo.com/v1/archive?latitude=${p.lat}&longitude=${p.lng}&daily=${daily}&timezone=auto&start_date=${offs(start, y)}&end_date=${offs(end, endYear(y))}`,
    ) as Promise<{ daily?: Record<string, number[]> } | null>
  ));
  const got = results.map((r, i) => ({ y: years[i], d: r?.daily })).filter((x) => x.d?.temperature_2m_max?.length);
  if (!got.length) return { ok: false, unavailable: "historical weather for those dates" };
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const byYear = got.map(({ y, d }) => ({
    year: y,
    avg_high: temp(ctx, avg(d!.temperature_2m_max)),
    avg_low: temp(ctx, avg(d!.temperature_2m_min)),
    wet_days: d!.precipitation_sum.filter((v) => v >= 1).length,
    days: d!.temperature_2m_max.length,
  }));
  const span = (xs: number[]) => (Math.min(...xs) === Math.max(...xs) ? `${xs[0]}` : `${Math.min(...xs)}-${Math.max(...xs)}`);
  return {
    ok: true,
    source: "Open-Meteo historical archive",
    kind: "typical_from_past_years (not a forecast)",
    ...placeSummary(p),
    unit: unit(ctx),
    // Precomputed so the reply quotes the true spread, not one year.
    avg_high_range: span(byYear.map((b) => b.avg_high)),
    avg_low_range: span(byYear.map((b) => b.avg_low)),
    wet_days_range: span(byYear.map((b) => b.wet_days)),
    by_year: byYear,
  };
}

const unit = (ctx: ToolContext) => (ctx.fahrenheit ? "°F" : "°C");
/** Whole degrees in the traveler's unit. */
function temp(ctx: ToolContext, c: number): number {
  return Math.round(ctx.fahrenheit ? c * 9 / 5 + 32 : c);
}

let nagerCountries: Promise<Set<string> | null> | null = null;
async function nagerCovers(cc: string): Promise<boolean | null> {
  nagerCountries ??= getJson("https://date.nager.at/api/v3/AvailableCountries").then((d) =>
    Array.isArray(d) ? new Set(d.map((x) => String((x as Json).countryCode))) : null
  );
  const s = await nagerCountries;
  if (!s) nagerCountries = null;
  return s ? s.has(cc) : null;
}

async function events(p: Place, start: string, end: string): Promise<Json> {
  if (!isDate(start) || !isDate(end) || end < start) return { ok: false, unavailable: "valid trip dates" };
  const cc = p.country_code;
  const holidaysP = (async () => {
    if (!cc) return null;
    const covered = await nagerCovers(cc);
    if (covered) {
      const ys = [...new Set([start.slice(0, 4), end.slice(0, 4)])];
      const all = (await Promise.all(ys.map((y) => getJson(`https://date.nager.at/api/v3/PublicHolidays/${y}/${cc}`))))
        .flatMap((d) => (Array.isArray(d) ? d as Json[] : []));
      if (!all.length) return null;
      return { source: "Nager.Date", list: all.filter((h) => String(h.date) >= start && String(h.date) <= end)
        .map((h) => ({ date: h.date, name: h.name })) };
    }
    if (covered === false) {
      const r = await callFn("calendarific-holidays", { countryCode: cc, startDate: start, endDate: end });
      return Array.isArray(r?.holidays) ? { source: "Calendarific", list: r!.holidays as Json[] } : null;
    }
    return null;
  })();
  const sportsP = p.is_country
    ? Promise.resolve("country")
    : callFn("predicthq-events", { latitude: p.lat, longitude: p.lng, startDate: start, endDate: end });
  const [hol, sp] = await Promise.all([holidaysP, sportsP]);
  const out: Json = { ok: true, ...placeSummary(p) };
  out.public_holidays = hol ? { source: hol.source, list: hol.list } : { unavailable: "public holiday dates for this country" };
  if (sp === "country") out.sports_and_festivals = { unavailable: "needs a city, not a whole country" };
  else if (sp && Array.isArray((sp as Json).events)) {
    out.sports_and_festivals = { source: "PredictHQ", list: (sp as Json).events };
  } else out.sports_and_festivals = { unavailable: "sports and festival listings" };
  return out;
}

const CURRENCY = (countryCurrency as { countries?: Record<string, string> }).countries ??
  (countryCurrency as unknown as Record<string, string>);

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
/** "US" or "United States" → "US"; null if unrecognised. */
function countryCodeOf(v: string | null): string | null {
  if (!v) return null;
  const t = v.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  const want = t.toLowerCase();
  return Object.keys(CURRENCY).find((cc) => {
    try {
      return REGION_NAMES.of(cc)?.toLowerCase() === want;
    } catch {
      return false;
    }
  }) ?? null;
}

async function currency(ctx: ToolContext, p: Place): Promise<Json> {
  const cc = p.country_code;
  const local = cc ? CURRENCY[cc] : undefined;
  if (!local) return { ok: false, unavailable: "which currency this country uses" };
  const homeCc = countryCodeOf(ctx.passport);
  const base = (homeCc && CURRENCY[homeCc]) || "USD";
  if (base === local) return { ok: true, ...placeSummary(p), currency: local, same_as_home: true };
  const d = await getJson(`https://open.er-api.com/v6/latest/${base}`) as
    | { result?: string; rates?: Record<string, number>; time_last_update_utc?: string }
    | null;
  const rate = d?.result === "success" ? d.rates?.[local] : undefined;
  if (!rate) return { ok: false, ...placeSummary(p), currency: local, unavailable: "today's exchange rate" };
  return {
    ok: true,
    source: "ExchangeRate-API",
    ...placeSummary(p),
    currency: local,
    rate: `1 ${base} = ${rate} ${local}`,
    updated: d!.time_last_update_utc,
    home_currency_assumed: !homeCc,
  };
}

function offsetMinutes(tz: string, at = new Date()): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(at);
    const g = (t: string) => Number(parts.find((x) => x.type === t)?.value);
    const asUtc = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
  } catch {
    return null;
  }
}

export async function timeZoneAt(lat: number, lng: number): Promise<Json | null> {
  return await callFn("get-astronomy", { latitude: lat, longitude: lng });
}

async function localTime(ctx: ToolContext, p: Place): Promise<Json> {
  const a = await timeZoneAt(p.lat, p.lng);
  const tz = a?.timezone as string | undefined;
  if (!tz) return { ok: false, unavailable: "local time zone" };
  const now = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" })
    .format(new Date());
  const dest = offsetMinutes(tz);
  const home = ctx.homeTimeZone ? offsetMinutes(ctx.homeTimeZone) : null;
  const diff = dest != null && home != null ? dest - home : null;
  const fmt = (m: number) => {
    const s = m < 0 ? "-" : "+";
    const h = Math.floor(Math.abs(m) / 60);
    const mm = Math.abs(m) % 60;
    return `${s}${h}h${mm ? ` ${mm}m` : ""}`;
  };
  return {
    ok: true,
    source: "IANA time zone data (via WeatherAPI)",
    ...placeSummary(p),
    time_zone: tz,
    local_time_now: now,
    sunrise: a?.sunrise,
    sunset: a?.sunset,
    vs_home: diff == null
      ? { unavailable: "traveler's home time zone" }
      : diff === 0
      ? `same time as ${ctx.homeCity}`
      : `${fmt(diff)} vs ${ctx.homeCity}`,
  };
}

async function airport(p: Place): Promise<Json> {
  if (p.is_country) return { ok: false, unavailable: "airport times need a city, not a whole country" };
  const r = await callFn("airport-transfer", { latitude: p.lat, longitude: p.lng }, 40000);
  const list = r?.airports as Json[] | undefined;
  if (!list?.length) return { ok: false, unavailable: "airport transfer times" };
  return {
    ok: true,
    source: "Google Maps (typical early-afternoon times)",
    ...placeSummary(p),
    airports: list.map((a) => ({
      name: a.name,
      distance_km: a.distanceKm,
      taxi_minutes: (a.drive as Json | null)?.minutes ?? null,
      transit_minutes: (a.transit as Json | null)?.minutes ?? null,
      transit_lines: ((a.transit as Json | null)?.lines as Json[] | undefined)?.map((l) => l.name) ?? null,
      transit_fare: (a.transit as Json | null)?.fare ?? null,
    })),
  };
}
