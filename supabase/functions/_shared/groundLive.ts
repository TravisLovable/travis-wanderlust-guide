// Ground, live layer: what's happening on the ground in one place for the
// days a traveler is there, beyond the scheduled sources (civic rules,
// State Dept advisories).
//
//   - Live search (Claude + web search): security events (National Special
//     Security Events, summits, heads-of-state visits), official closure and
//     traffic warnings, strikes that hit travel, airport disruptions.
//   - US places: National Weather Service warnings that affect travel
//     (warnings only, never forecasts). Deterministic, no AI.
//
// The model only finds and extracts. Code decides what's kept:
//   - every source URL must be one the search actually returned,
//   - sourcing rule: an official source (.gov, county/city/state, airport,
//     weather service), or two different credible news outlets,
//   - dated: start and end dates that overlap the window,
//   - the wording sent to travelers is assembled here from those fields.
// "Major" items (security events, official countywide/citywide closure or
// traffic warnings, travel strikes, airport disruptions, severe weather
// warnings) are always surfaced, even in the traveler's home city.

import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { alertIfNeeded, budget, isUrgent, refreshHours, Spend } from "./liveBudget.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const MODEL = "claude-sonnet-4-6"; // same model as the texting assistant
const MAX_SEARCHES = 5;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type LiveStop = {
  role: "destination" | "departure" | "connection" | "port_of_entry" | "home";
  city: string;
  /** State / province, e.g. "Florida". */
  region: string | null;
  country_code: string;
  lat: number;
  lng: number;
  start: string;
  end: string;
};

export type LiveCategory = "security_event" | "closure" | "strike" | "airport_disruption" | "weather_warning" | "civic_rule" | "safety";

export type LiveItem = {
  /** Stable across runs: category + event + start date (+ place). */
  key: string;
  category: LiveCategory;
  event: string;
  effect: string;
  scope: string;
  area: string | null;
  start_date: string;
  end_date: string;
  official: boolean;
  major: boolean;
  source_name: string;
  sources: { url: string; title: string | null }[];
  /** One plain sentence for texts, e.g. "G20 summit in Doral: countywide road closures and traffic delays, Dec 10–16 (Miami-Dade County)." */
  line: string;
};

export type LiveResult = { ok: true; items: LiveItem[]; cached: boolean } | { ok: false; error: string };

// --------------------------------------------------------------- sourcing

const host = (u: string) => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};
/** Registrable-ish domain: last two labels (three for co.uk-style). */
const site = (h: string) => {
  const p = h.split(".");
  return p.length > 2 && p[p.length - 2].length <= 3 && p[p.length - 1].length === 2 ? p.slice(-3).join(".") : p.slice(-2).join(".");
};
const normUrl = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "").toLowerCase()}${x.pathname.replace(/\/+$/, "")}`;
  } catch {
    return u;
  }
};

/** Government, military, and official airport / transit / weather sites. */
const OFFICIAL_SUFFIX = /(^|\.)(gov|mil|us)$|\.(gov|gob|gouv|govt|go|gv|admin)\.[a-z]{2}$|(^|\.)(gc\.ca|europa\.eu|canada\.ca|gov\.uk)$/;
const OFFICIAL_HOSTS = new Set([
  "miami-airport.com", "flylaxairport.com", "flylax.com", "jfkairport.com", "laguardiaairport.com", "newarkairport.com",
  "flyfrontier.com", "fly2ohare.com", "flychicago.com", "atl.com", "dfwairport.com", "flydenver.com", "iflyairport.com",
  "mwaa.com", "flyreagan.com", "flydulles.com", "massport.com", "flysfo.com", "flysea.org", "portseattle.org",
  "cityofdoral.com", "fll.net", "broward.org", "flytpa.com", "tampaairport.com", "orlandoairports.net", "heathrow.com", "parisaeroport.fr",
  "schiphol.nl", "fraport.com", "aena.es", "metoffice.gov.uk", "meteofrance.com", "tfl.gov.uk", "mta.info", "wmata.com",
]);
export const isOfficial = (u: string) => {
  const h = host(u);
  return !!h && (OFFICIAL_SUFFIX.test(h) || OFFICIAL_HOSTS.has(h) || OFFICIAL_HOSTS.has(site(h)));
};

/** National and major regional news outlets, plus US broadcast stations. */
const OUTLETS = new Set([
  "apnews.com", "reuters.com", "nytimes.com", "washingtonpost.com", "wsj.com", "bbc.com", "bbc.co.uk", "npr.org", "cnn.com",
  "nbcnews.com", "abcnews.go.com", "go.com", "cbsnews.com", "usatoday.com", "bloomberg.com", "theguardian.com", "axios.com",
  "politico.com", "foxnews.com", "latimes.com", "chicagotribune.com", "miamiherald.com", "sun-sentinel.com", "tampabay.com",
  "orlandosentinel.com", "palmbeachpost.com", "local10.com", "click2houston.com", "news4jax.com", "clickorlando.com",
  "aljazeera.com", "france24.com", "dw.com", "elpais.com", "eltiempo.com", "lemonde.fr", "spiegel.de", "japantimes.co.jp",
  "scmp.com", "abc.net.au", "cbc.ca", "globalnews.ca", "independent.co.uk", "telegraph.co.uk", "skynews.com", "euronews.com",
]);
const isOutlet = (u: string) => {
  const h = host(u), s = site(h);
  if (!h) return false;
  if (OUTLETS.has(h) || OUTLETS.has(s)) return true;
  // US broadcast stations: network-branded sites (nbcmiami.com, cbs12.com) and call-sign sites (wsvn.com, wtsp.com).
  return /^(nbc|cbs|abc|fox)[a-z0-9]*\.com$/.test(s) || /^[kw][a-z]{2,3}(tv)?\.com$/.test(s);
};
/** Never counts as a source. */
const NOT_SOURCES = /(^|\.)(wikipedia\.org|substack\.com|medium\.com|reddit\.com|x\.com|twitter\.com|facebook\.com|instagram\.com|tiktok\.com|youtube\.com|linkedin\.com|quora\.com)$/;

/** Plain names for official sites, e.g. "Miami-Dade County". */
const OFFICIAL_NAMES: Record<string, string> = {
  "miamidade.gov": "Miami-Dade County", "weather.gov": "National Weather Service", "tsa.gov": "TSA", "faa.gov": "FAA",
  "secretservice.gov": "US Secret Service", "dhs.gov": "Department of Homeland Security", "fdot.gov": "Florida DOT",
  "cityofdoral.com": "City of Doral", "miami-airport.com": "Miami International Airport", "state.gov": "US State Department",
};
const officialName = (u: string, given: string | null) => {
  const h = host(u);
  return OFFICIAL_NAMES[h] ?? OFFICIAL_NAMES[site(h)] ?? (given && given.length <= 50 ? given : h);
};

// ------------------------------------------------------------------- copy

const md = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`;
export function rangeLabel(a: string, b: string): string {
  if (a === b) return md(a);
  return a.slice(0, 7) === b.slice(0, 7) ? `${md(a)}–${Number(b.slice(8, 10))}` : `${md(a)}–${md(b)}`;
}
/** Tidy text to at most `max` characters, cutting at a word boundary (never mid-word). */
export function clean(s: unknown, max: number): string {
  const t = String(s ?? "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  const tidy = (x: string) => x.replace(/[\s.;,:–—-]+$/, "").replace(/\s+(and|or|of|the|a|an|to|in|at|on|for|with|across|near)$/i, "").trim();
  if (t.length <= max) return tidy(t);
  const cut = t.slice(0, max + 1);
  const sp = cut.lastIndexOf(" ");
  return tidy(sp > 0 ? cut.slice(0, sp) : t.slice(0, max));
}
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const overlaps = (a1: string, a2: string, b1: string, b2: string) => a1 <= b2 && b1 <= a2;

/** Security events, travel strikes, airport disruptions and weather warnings are major; closures when official and wide. */
export function isMajor(category: LiveCategory, official: boolean, scope: string): boolean {
  if (category === "civic_rule") return false; // scheduled local rules: destination only
  if (category === "closure") return official && /^(countywide|citywide|regional|statewide)$/.test(scope);
  return true;
}

function makeLine(it: Omit<LiveItem, "line" | "key">): string {
  return `${it.event}: ${it.effect}, ${rangeLabel(it.start_date, it.end_date)} (${it.source_name}).`;
}

// ------------------------------------------------------------ live search

const SYSTEM = `You check one place for things that could disrupt a traveler on specific dates. Search the web, then answer with JSON only.

Report only these, and only if their dates overlap the traveler's dates:
- security_event: National Special Security Events, summits, heads-of-state visits, major security operations with road closures or checkpoints.
- closure: official road closure or traffic warnings from a city, county, state, transport department or police (say the scope).
- strike: strikes or walkouts by airport, airline, rail, transit, taxi or port workers.
- airport_disruption: terminal or checkpoint closures, airport access problems, major airport operations disruptions.
- weather_warning: official severe weather warnings that affect travel (not forecasts, not watches).

Do not report: concerts, sports, festivals, routine construction, crime, general advice, anything outside the dates.

Rules:
- Every item needs sources from your search results: an official page (government, county, city, police, airport, weather service), or two different news outlets. Copy the URLs exactly as they appear in the results.
- Dates: the dates the closures or disruption apply (YYYY-MM-DD), as the sources state them. If sources differ, use the official source's dates.
- One item per event: road closures, checkpoints, airport restrictions and security perimeters caused by the same summit, visit or storm are ONE item. Put the biggest effects in its effect.
- event: a short name, at most 40 characters, e.g. "G20 summit in Doral".
- effect: what travelers will notice, plain words, at most 80 characters, e.g. "countywide road closures and traffic delays across Miami-Dade". No advice.
- scope: countywide, citywide, regional, statewide, area (a few streets or a neighborhood) or airport.
- If nothing qualifies, return {"items": []}.

JSON shape:
{"items":[{"category":"security_event","event":"...","effect":"...","scope":"countywide","area":"Miami-Dade County","start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD","official_source_name":"Miami-Dade County","source_urls":["https://..."]}]}`;

type Raw = {
  category?: string; event?: string; effect?: string; scope?: string; area?: string;
  start_date?: string; end_date?: string; official_source_name?: string; source_urls?: string[];
};

// deno-lint-ignore no-explicit-any
type Block = any;

async function searchLive(stop: LiveStop, spend: Spend): Promise<{ raws: Raw[]; resultUrls: Map<string, string | null>; searches: number }> {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const where = [stop.city, stop.region, stop.country_code].filter(Boolean).join(", ");
  const user = `Place: ${where}, including its county and the surrounding metro area.\nDates: ${stop.start} to ${stop.end}.\nToday: ${new Date().toISOString().slice(0, 10)}.`;
  // deno-lint-ignore no-explicit-any
  const messages: any[] = [{ role: "user", content: user }];
  const resultUrls = new Map<string, string | null>();
  let text = "";
  // Web search localizes by country only for some countries (e.g. not CO):
  // on "Country code XX is not supported", search without the location.
  let localize = true;
  for (let turn = 0; turn < 3; turn++) {
    const tool = {
      type: "web_search_20250305", name: "web_search", max_uses: MAX_SEARCHES,
      ...(localize ? { user_location: { type: "approximate", city: stop.city, ...(stop.region ? { region: stop.region } : {}), country: stop.country_code } } : {}),
    };
    let r;
    try {
      // deno-lint-ignore no-explicit-any
      r = await client.messages.create({ model: MODEL, max_tokens: 2000, system: SYSTEM, messages, tools: [tool as any] });
    } catch (e) {
      if (localize && /country code .* not supported/i.test(String(e))) {
        localize = false;
        turn--;
        continue;
      }
      throw e;
    }
    spend.add(r.usage as never);
    for (const b of r.content as Block[]) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const x of b.content) if (x?.url) resultUrls.set(normUrl(x.url), x.title ?? null);
      }
      if (b.type === "text") text += b.text;
    }
    if (r.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: r.content });
  }
  const m = /\{[\s\S]*\}/.exec(text.slice(text.indexOf('{"items"') >= 0 ? text.indexOf('{"items"') : 0));
  let raws: Raw[] = [];
  try {
    raws = (JSON.parse(m?.[0] ?? "{}").items ?? []) as Raw[];
  } catch {
    throw new Error("live search: answer was not JSON");
  }
  return { raws, resultUrls, searches: spend.searches };
}

/** Keep only what meets the sourcing rule, the dates, and the categories. */
export function validate(raws: Raw[], resultUrls: Map<string, string | null>, stop: LiveStop): { items: LiveItem[]; rejected: { raw: Raw; why: string }[] } {
  const items: LiveItem[] = [], rejected: { raw: Raw; why: string }[] = [];
  const CATS = new Set(["security_event", "closure", "strike", "airport_disruption", "weather_warning"]);
  for (const raw of raws.slice(0, 10)) {
    const no = (why: string) => rejected.push({ raw, why });
    if (!CATS.has(String(raw.category))) { no("category"); continue; }
    // Weather: official warnings only (not watches, advisories or statements).
    if (raw.category === "weather_warning" && !/\bwarning\b/i.test(String(raw.event ?? ""))) { no("not a warning"); continue; }
    if (!isDate(raw.start_date) || !isDate(raw.end_date) || raw.end_date < raw.start_date) { no("dates"); continue; }
    if ((Date.parse(raw.end_date) - Date.parse(raw.start_date)) / 86_400_000 > 60) { no("longer than 60 days"); continue; }
    if (!overlaps(raw.start_date, raw.end_date, stop.start, stop.end)) { no("outside the dates"); continue; }
    const urls = [...new Set((raw.source_urls ?? []).filter((u) => typeof u === "string"))];
    const found = urls.filter((u) => resultUrls.has(normUrl(u)) && !NOT_SOURCES.test(host(u)));
    if (!found.length) { no("sources not in search results"); continue; }
    const official = found.filter(isOfficial);
    const outlets = [...new Set(found.filter(isOutlet).map((u) => site(host(u))))];
    if (!official.length && outlets.length < 2) { no("needs an official source or two credible outlets"); continue; }
    const event = clean(raw.event, 50), effect = clean(raw.effect, 80);
    if (event.length < 3 || effect.length < 3) { no("wording"); continue; }
    const category = raw.category as LiveCategory;
    const scope = clean(raw.scope, 20).toLowerCase() || "area";
    const isOff = official.length > 0;
    const sources = (isOff ? official : found.filter(isOutlet)).slice(0, 3).map((u) => ({ url: u, title: resultUrls.get(normUrl(u)) ?? null }));
    const source_name = isOff
      ? officialName(official[0], raw.official_source_name ? clean(raw.official_source_name, 50) : null)
      : `${outlets.slice(0, 2).join(" and ")} reports`;
    const base = {
      category, event, effect, scope, area: raw.area ? clean(raw.area, 60) : null,
      start_date: raw.start_date, end_date: raw.end_date, official: isOff, major: isMajor(category, isOff, scope), source_name, sources,
    };
    items.push({ ...base, key: liveKey(category, event, raw.start_date), line: makeLine(base) });
  }
  // One item per event (the model sometimes lists the same summit twice).
  const seen = new Set<string>();
  return { items: items.filter((i) => !seen.has(i.key) && seen.add(i.key)), rejected };
}

export const liveKey = (category: string, event: string, start: string) =>
  `live:${category}:${event.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}:${start.slice(0, 7)}`;

// ----------------------------------------------------- NWS (US, no AI)

const TRAVEL_WARNINGS = /^(Hurricane|Tropical Storm|Storm Surge|Blizzard|Winter Storm|Ice Storm|Snow Squall|Lake Effect Snow|Flash Flood|Flood|High Wind|Extreme Wind|Tornado|Dust Storm|Extreme Heat|Excessive Heat|Extreme Cold|Dense Fog) Warning$/;

export async function nwsWarnings(stop: LiveStop): Promise<LiveItem[]> {
  if (stop.country_code !== "US") return [];
  const r = await fetch(`https://api.weather.gov/alerts/active?point=${stop.lat.toFixed(4)},${stop.lng.toFixed(4)}`, {
    headers: { "User-Agent": "Travis trip alerts (poweredbytravis.netlify.app)", Accept: "application/geo+json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`NWS ${r.status}`);
  const j = await r.json();
  const out: LiveItem[] = [];
  for (const f of (j?.features ?? []) as Block[]) {
    const p = f?.properties ?? {};
    const ev = String(p.event ?? "");
    if (!TRAVEL_WARNINGS.test(ev) || p.status !== "Actual" || p.messageType === "Cancel") continue;
    const start = String(p.onset ?? p.effective ?? "").slice(0, 10), end = String(p.ends ?? p.expires ?? "").slice(0, 10);
    if (!isDate(start) || !isDate(end) || !overlaps(start, end, stop.start, stop.end)) continue;
    const base = {
      category: "weather_warning" as const, event: ev, effect: clean(String(p.areaDesc ?? "").split(";")[0], 80) || stop.city,
      scope: "area", area: clean(p.areaDesc, 60) || null, start_date: start, end_date: end, official: true, major: true,
      source_name: "National Weather Service", sources: [{ url: "https://www.weather.gov/", title: p.headline ?? null }],
    };
    out.push({ ...base, key: liveKey("weather_warning", ev, start), line: `${ev} for ${base.effect}, ${rangeLabel(start, end)} (National Weather Service).` });
  }
  return out;
}

// ------------------------------------------------------------------- main

const placeKey = (s: LiveStop) => `${s.country_code}:${s.city.toLowerCase()}:${(s.region ?? "").toLowerCase()}`;

/**
 * The last successful live check for this place and window, however old, without
 * running a new one (no cost). For read-only views like the Entry card.
 */
export async function cachedLiveGround(db: Db, stop: LiveStop): Promise<{ items: LiveItem[]; checked_at: string } | null> {
  const { data } = await db.from("ground_live_checks").select("items, checked_at").eq("place_key", placeKey(stop))
    .eq("start_date", stop.start).eq("end_date", stop.end).eq("ok", true)
    .order("checked_at", { ascending: false }).limit(1).maybeSingle();
  return (data as { items: LiveItem[]; checked_at: string } | null) ?? null;
}

/**
 * Live Ground items for one place and window. Fresh for 24h while the dates
 * are >7 days out, 12h within 7 days (liveBudget.refreshHours). At the monthly
 * cap only urgent places (within 48h or under way) are re-checked; others get
 * their last result, however old, or fail (so no "all clear" is sent).
 */
export async function liveGround(db: Db, stop: LiveStop): Promise<LiveResult> {
  const key = placeKey(stop);
  const last = async (since: string | null) => {
    let q = db.from("ground_live_checks").select("items").eq("place_key", key)
      .eq("start_date", stop.start).eq("end_date", stop.end).eq("ok", true);
    if (since) q = q.gte("checked_at", since);
    const { data } = await q.order("checked_at", { ascending: false }).limit(1).maybeSingle();
    return data as { items: LiveItem[] } | null;
  };
  const hit = await last(new Date(Date.now() - refreshHours(stop) * 3600_000).toISOString());
  if (hit) return { ok: true, items: hit.items, cached: true };

  const b = await budget(db).catch(() => ({ atCap: false, spend: 0, cap: 0 }));
  if (b.atCap && !isUrgent(stop)) {
    const stale = await last(null);
    if (stale) return { ok: true, items: stale.items, cached: true };
    return { ok: false, error: "monthly live-check cap reached" };
  }

  const spend = new Spend();
  const [live, nws] = await Promise.allSettled([searchLive(stop, spend), nwsWarnings(stop)]);
  const cost = { searches: spend.searches, cost_usd: Number(spend.usd.toFixed(4)), input_tokens: spend.input, output_tokens: spend.output };
  if (live.status === "rejected") {
    const error = String(live.reason).slice(0, 300);
    await db.from("ground_live_checks").insert({ place_key: key, place: stop, start_date: stop.start, end_date: stop.end, ok: false, error, ...cost });
    await alertIfNeeded(db).catch((e) => console.error("[live-budget]", String(e).slice(0, 120)));
    return { ok: false, error };
  }
  const { items, rejected } = validate(live.value.raws, live.value.resultUrls, stop);
  if (nws.status === "fulfilled") items.push(...nws.value);
  else console.error("[ground-live] NWS failed", String(nws.reason).slice(0, 120));
  await db.from("ground_live_checks").insert({
    place_key: key, place: stop, start_date: stop.start, end_date: stop.end, ok: true, items, rejected, ...cost,
  });
  await alertIfNeeded(db).catch((e) => console.error("[live-budget]", String(e).slice(0, 120)));
  return { ok: true, items, cached: false };
}
