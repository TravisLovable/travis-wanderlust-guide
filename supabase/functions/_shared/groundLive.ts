// Ground, live layer: political, government, police/state and city/airport
// disruption news for one place and the days a traveler is there, beyond the
// scheduled sources (civic rules, US/UK advisories).
//
//   - Live search (Claude + web search), per place:
//       airport: strikes, understaffing and long security/immigration waits,
//         immigration enforcement or crime reported at or around it, major
//         construction, road closures on the routes in and out;
//       city: protests and unrest, strikes, police/state actions (curfews,
//         checkpoints, states of emergency), military presence, security
//         events, official closures;
//       country (one shared check a day): elections and results from the
//         last 30 days, government shutdowns that affect travel, national
//         strikes, nationwide emergencies, military deployments.
//     Not Ground: festivals and holidays (Events), weather (Weather).
//   - US places: National Weather Service warnings that affect travel
//     (warnings only, never forecasts). Deterministic, no AI; texts only.
//
// The model only finds and extracts. Code decides what's kept:
//   - every source URL must be one the search actually returned, on an
//     allowed site: official (governments, embassies, airports, transit,
//     weather services) or an established news outlet (OUTLETS). Social
//     media, blogs and forums never count (and are blocked in the search);
//   - serious reports (crime, enforcement, unrest, military, police/state
//     actions, security events) need an official source or two outlets;
//   - recency: scheduled for the trip dates, or reported in the last 7 days;
//     election results in the last 30 days;
//   - neutral wording: no alarming or political words, no opinions, never
//     advice on avoiding authorities or enforcement;
//   - the wording sent to travelers is assembled here from those fields:
//     what, where, when, source.
// "Major" items (security events, official countywide/citywide closure or
// traffic warnings, travel strikes, airport disruptions, severe weather
// warnings) are always surfaced, even in the traveler's home city.

import { nowMs, todayUtc } from "./clock.ts";
import { noteSource } from "./sourceHealth.ts";
import { airportCode, statedCounts } from "./groundHeadline.ts";
import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { airportRefreshHours, alertApiBilling, alertIfNeeded, budget, isDue, isUrgent, refreshHours, Spend } from "./liveBudget.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/**
 * Cheapest first. The next model runs only when an answer fails the validator
 * (not JSON, a refusal, or mostly unsourced or badly worded items).
 */
export const MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5"] as const;
const MAX_SEARCHES = { city: 4, airport: 3, country: 4 };
/** Shared checks cover today + this many days; trips starting later get a check of their own dates. */
export const SHARED_DAYS = 60;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type LiveStop = {
  /** country: the shared once-a-day check for national items (city = country name). */
  role: "destination" | "departure" | "connection" | "port_of_entry" | "home" | "country";
  city: string;
  /** State / province, e.g. "Florida". */
  region: string | null;
  country_code: string;
  lat: number;
  lng: number;
  start: string;
  end: string;
  /** Airports checked with this place, e.g. ["Haneda Airport (HND)"]. Empty: the city only. */
  airports?: string[];
  /** Shared checks (country, city, airport): the trip's own dates; the check itself covers a wider window. */
  trip?: { start: string; end: string };
  /** Set by checksFor: a city-only check, or one airport. */
  check?: "city" | "airport";
  /**
   * What flight data already shows here (airportStatus.ts), e.g. "MIA: 80+
   * cancellations so far today". The news check looks for the cause, and a
   * check older than an hour is rerun. Not part of the cache key.
   */
  leads?: string[];
};

export type LiveCategory =
  | "security_event" | "closure" | "strike" | "airport_disruption" | "protest" | "enforcement" | "crime" | "military"
  | "state_action" | "election" | "shutdown" | "rule" | "weather_warning" | "civic_rule" | "safety";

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
  /** Where it is, e.g. "Miami International Airport, Terminal D". */
  where?: string | null;
  /** The stop's airport it's at or affects, e.g. "MIA" (Cuban airspace closed: MIA's Cuba flights). */
  airport?: string | null;
  /** Counts the sources state for that airport, e.g. 150 for "150+ cancellations". */
  cancelled?: number | null;
  delayed?: number | null;
  /** What an official source states about when it ends ("Cuban airspace closed until 9 PM ET Dec 28"), with that source. */
  outlook?: { text: string; source_name: string; url: string } | null;
  /** The day the source reported it (breaking items). */
  reported_date?: string | null;
  /** A rule with no end date: end_date is OPEN_END and the line says "from <start>". */
  open_ended?: boolean;
  official: boolean;
  major: boolean;
  source_name: string;
  sources: { url: string; title: string | null }[];
  /** One plain sentence for texts, e.g. "G20 summit in Doral: countywide road closures and traffic delays, Dec 10–16 (Miami-Dade County)." */
  line: string;
};

/** skipped: not checked this time (dates past); items are the last check's, if any. */
/** partial: items from the other sources when the news check failed (groundForStop). */
export type LiveResult = { ok: true; items: LiveItem[]; cached: boolean; skipped?: boolean } | { ok: false; error: string; partial?: LiveItem[] };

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
  "fly2ohare.com", "flychicago.com", "atl.com", "dfwairport.com", "flydenver.com", "iflyairport.com",
  "mwaa.com", "flyreagan.com", "flydulles.com", "massport.com", "flysfo.com", "flysea.org", "portseattle.org",
  "cityofdoral.com", "fll.net", "broward.org", "flytpa.com", "tampaairport.com", "orlandoairports.net", "heathrow.com", "parisaeroport.fr",
  "schiphol.nl", "fraport.com", "aena.es", "metoffice.gov.uk", "meteofrance.com", "tfl.gov.uk", "mta.info", "wmata.com",
  "tokyo-haneda.com", "narita-airport.jp", "aicm.com.mx", "eldorado.aero", "torontopearson.com", "riogaleao.com",
  "aeropuertosargentina.com", "lima-airport.com", "aerocivil.gov.co", "airports.co.za", "changiairport.com", "hongkongairport.com",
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
  "afp.com", "nhk.or.jp", "kyodonews.net", "eluniversal.com.mx", "reforma.com", "milenio.com", "semana.com", "folha.uol.com.br",
  "oglobo.globo.com", "clarin.com", "lanacion.com.ar", "elcomercio.pe", "bangkokpost.com", "news.sky.com",
]);
const isOutlet = (u: string) => {
  const h = host(u), s = site(h);
  if (!h) return false;
  if (OUTLETS.has(h) || OUTLETS.has(s)) return true;
  // US broadcast stations: network-branded sites (nbcmiami.com, cbs12.com) and call-sign sites (wsvn.com, wtsp.com).
  return /^(nbc|cbs|abc|fox)[a-z0-9]*\.com$/.test(s) || /^[kw][a-z]{2,3}(tv)?\.com$/.test(s);
};
/** Never counts as a source. */
const NOT_SOURCES = /(^|\.)(wikipedia\.org|substack\.com|medium\.com|reddit\.com|x\.com|twitter\.com|facebook\.com|instagram\.com|tiktok\.com|youtube\.com|linkedin\.com|quora\.com|threads\.net|tripadvisor\.com|blogspot\.com|wordpress\.com|aa\.com|delta\.com|united\.com|jetblue\.com|southwest\.com|spirit\.com|flyfrontier\.com|alaskaair\.com|allegiantair\.com|hawaiianairlines\.com|suncountry\.com|avianca\.com|copaair\.com|latamairlines\.com|aeromexico\.com|volaris\.com|vivaaerobus\.com|wingo\.com|britishairways\.com|virginatlantic\.com|airfrance\.com|klm\.com|lufthansa\.com|iberia\.com|aircanada\.com|westjet\.com|caribbean-airlines\.com|bahamasair\.com|jal\.co\.jp|ana\.co\.jp|emirates\.com|qatarairways\.com)$/;
/** Kept out of the search itself (social media, blogs, forums). */
const BLOCKED_DOMAINS = [
  "x.com", "twitter.com", "facebook.com", "instagram.com", "tiktok.com", "reddit.com", "youtube.com", "threads.net", "linkedin.com",
  "medium.com", "substack.com", "quora.com", "tripadvisor.com", "blogspot.com", "wordpress.com", "wikipedia.org",
  // Airlines (waivers, rebooking, flight status): the traveler's airline already tells them.
  "aa.com", "delta.com", "united.com", "jetblue.com", "southwest.com", "spirit.com", "flyfrontier.com", "alaskaair.com", "allegiantair.com", "hawaiianairlines.com", "suncountry.com", "avianca.com", "copaair.com", "latamairlines.com", "aeromexico.com", "volaris.com", "vivaaerobus.com", "wingo.com", "britishairways.com", "virginatlantic.com", "airfrance.com", "klm.com", "lufthansa.com", "iberia.com", "aircanada.com", "westjet.com", "caribbean-airlines.com", "bahamasair.com", "jal.co.jp", "ana.co.jp", "emirates.com", "qatarairways.com",
];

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
/** end_date of a rule in force with no stated end. */
export const OPEN_END = "2099-12-31";
/** "Jan 5–9", or "from Jan 1" for a rule with no end date. */
export function whenLabel(it: { start_date: string; end_date: string; open_ended?: boolean }): string {
  return it.open_ended || it.end_date === OPEN_END ? `from ${md(it.start_date)}` : rangeLabel(it.start_date, it.end_date);
}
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

/** Everything in Ground's scope is major (told at every stop) except local, non-official closures. */
export function isMajor(category: LiveCategory, official: boolean, scope: string): boolean {
  if (category === "civic_rule") return false; // scheduled local rules: destination only
  if (category === "closure") return official && /^(countywide|citywide|regional|statewide|airport)$/.test(scope);
  return true;
}

/** Serious reports: shown only with an official source or two different outlets. */
const SERIOUS = new Set<LiveCategory>(["crime", "enforcement", "protest", "military", "state_action", "security_event"]);

/**
 * What, where, when, source: "ICE enforcement activity reported at Miami
 * International Airport, Terminal D, Jan 3 (Miami Herald)." Elections:
 * "Presidential election: <winner> won, Dec 14 (Reuters)."
 */
export function makeLine(it: Omit<LiveItem, "line" | "key">, today = todayUtc()): string {
  const when = whenLabel(it);
  if (it.category === "rule") {
    return `${it.event}${it.where ? ` in ${it.where}` : ""}, in force ${when}${it.effect && it.effect !== it.event ? `: ${it.effect}` : ""} (${it.source_name}).`;
  }
  const effect = it.effect && it.effect !== it.event ? `: ${it.effect}` : "";
  if (it.category === "election" || it.category === "weather_warning" || !it.where) {
    return `${it.event}${it.where && it.category !== "election" ? ` in ${it.where}` : ""}, ${when}${effect} (${it.source_name}).`;
  }
  const verb = it.start_date > today ? "planned" : "reported";
  const prep = /\b(airport|terminal|station|port|border|checkpoint|highway|road|route|avenue|street)\b/i.test(it.where) ? "at" : "in";
  return `${it.event} ${verb} ${prep} ${it.where}, ${when}${effect} (${it.source_name}).`;
}

// ------------------------------------------------------------ live search

const RULES = `Rules:
- Use only official sources (governments, embassies, police, airports, transit authorities) or established news outlets. Never social media, blogs, forums or press-release sites.
- Every item needs sources from your search results. Copy the URLs exactly as they appear in the results. Serious reports (crime, enforcement, protests or unrest, military presence, curfews, checkpoints, states of emergency, security events) need an official source or two different news outlets.
- Recency: include an item only if it is scheduled during the traveler's dates, or was reported in the last 7 days. Election results: only if reported in the last 30 days.
- Dates (YYYY-MM-DD): start_date and end_date are when it happens or applies, as the sources state them. For a one-off report, both are the day it happened. reported_date is when the source published it.
- One item per event. If nothing qualifies, return {"items": []}.
- Wording: neutral and factual, as a wire service would write it. No alarming or political words, no opinions, no advice, and never anything about avoiding authorities or enforcement.
- event: what happened, at most 50 characters, e.g. "ICE enforcement activity", "Air traffic controller strike", "Presidential election: Jane Doe won".
- Write agency and place names in full in event and effect ("Miami Beach Police", not "MBPD"); only well-known initials (FAA, TSA, US, UN) stay.
- where: one specific place where it is happening, at most 40 characters, e.g. "Miami International Airport", "Little Havana", "central Tokyo". No addresses, no lists, no slashes, no parentheses, no comments. Empty if it happened elsewhere (e.g. a conflict abroad that closes airspace).
- airport: the code of the listed airport it happens at or affects (e.g. "MIA" when flights there are cancelled because airspace elsewhere closed), else "".
- cancellations, delays: the numbers of cancelled and delayed flights at that airport that a source states (e.g. 150 for "more than 150 cancellations"), else null.
- outlook: only what an official source (government, FAA, airport) states about when it ends or whether it was extended or lifted, at most 80 characters, e.g. "Cuban airspace closed until 9 PM ET Dec 28", "ground stop lifted at 4:10 PM". outlook_source_url: that official page. Both empty if no official source says so. Never a guess or an estimate.
- Never report what the traveler's airline tells them: a flight's status, rebooking, refunds, waivers, baggage. Airline websites are not sources.
- effect: only a concrete effect on travelers, at most 80 characters, e.g. "some flights cancelled", "security lines of 2+ hours". Empty if none is stated.
- scope: airport, area, citywide, countywide, regional, statewide or national.

JSON shape:
{"items":[{"category":"enforcement","event":"...","where":"...","airport":"","cancellations":null,"delays":null,"outlook":"","outlook_source_url":"","effect":"","scope":"airport","start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD","reported_date":"YYYY-MM-DD","official_source_name":"","source_urls":["https://..."]}]}`;

const PLACE_SYSTEM = `You check one city and its airports for news that could affect a traveler: political, government, police/state and city or airport disruption only. Search the web, then answer with JSON only.

Report only these categories:
- strike: strikes or walkouts by airport, airline, rail, transit, taxi or port workers, or general strikes.
- airport_disruption: airport understaffing, long security or immigration lines reported in the news, terminal or checkpoint closures, major construction at the airport.
- closure: major road closures or official traffic warnings in the city or on the routes to and from the airport.
- enforcement: immigration enforcement activity (e.g. ICE) reported at or around the airport.
- crime: crime reported at or around the airport.
- protest: protests, demonstrations or civil unrest.
- state_action: curfews, police checkpoints, states of emergency or other police or state actions affecting travelers.
- military: active military presence or deployment in the city.
- security_event: summits, heads-of-state visits or major security operations.
- rule: a new or changed government rule that affects travelers and is in force during the traveler's dates (e.g. a new border or entry declaration, a long-term curfew or restriction). Official source required. end_date empty if the rule has no end date.

Do not report: festivals, holidays, concerts, sports, weather, storm seasons, routine crime away from the airport, general travel advice.

${RULES}`;

const COUNTRY_SYSTEM = `You check one country for national news that could affect a traveler: political and government only. Search the web, then answer with JSON only.

Report only these categories:
- election: national or major regional elections during the traveler's dates, and election results reported in the last 30 days (winner and date; effect only if the sources state a concrete one for travelers).
- shutdown: government shutdowns and their effect on travel (airport security or air traffic staffing, closed agencies, parks or services).
- strike: national or general strikes, or nationwide transport strikes.
- state_action: nationwide states of emergency, curfews or border closures.
- military: active military deployment affecting daily life or travel.
- rule: a new or changed national government rule that affects travelers and is in force during the traveler's dates (e.g. a new border or entry declaration). Official source required. end_date empty if the rule has no end date.

Do not report: festivals, holidays, weather, local news, general travel advice.

${RULES}`;

type Raw = {
  category?: string; event?: string; effect?: string; scope?: string; area?: string; where?: string;
  airport?: string; cancellations?: number | null; delays?: number | null; outlook?: string; outlook_source_url?: string;
  start_date?: string; end_date?: string; reported_date?: string; official_source_name?: string; source_urls?: string[];
};

// deno-lint-ignore no-explicit-any
type Block = any;

async function searchLive(stop: LiveStop, spend: Spend, model: string): Promise<{ raws: Raw[]; resultUrls: Map<string, string | null>; searches: number }> {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const today = todayUtc();
  const country = stop.role === "country";
  const where = [stop.city, stop.region, stop.country_code].filter(Boolean).join(", ");
  const airports = (stop.airports ?? []).filter(Boolean);
  const place = stop.check === "airport"
    ? `Airport: ${airports[0]}, serving ${where}.\nReport only items at or around this airport, or on the routes to and from it.\n`
    : stop.check === "city"
    ? `City: ${where}, including its surrounding metro area.\nIts airports are checked separately: leave out items about them.\n`
    : `City: ${where}, including its surrounding metro area.\n${airports.length ? `Airports: ${airports.join("; ")}.\n` : ""}`;
  const maxUses = country ? MAX_SEARCHES.country : stop.check === "airport" ? MAX_SEARCHES.airport : MAX_SEARCHES.city;
  const user = country
    ? `Country: ${stop.city} (${stop.country_code}).\nTraveler's dates: ${stop.start} to ${stop.end}.\nToday: ${today}.`
    : `${place}Traveler's dates: ${stop.start} to ${stop.end}.\nToday: ${today}.` +
      (stop.leads?.length
        ? `\nFlight data already shows (find what caused it and report it as an airport_disruption item with that cause, if a source explains it):\n${stop.leads.map((l) => `- ${l}`).join("\n")}`
        : "");
  // deno-lint-ignore no-explicit-any
  const messages: any[] = [{ role: "user", content: user }];
  const resultUrls = new Map<string, string | null>();
  let text = "";
  // Web search localizes by country only for some countries (e.g. not CO):
  // on "Country code XX is not supported", search without the location.
  let localize = !country;
  // deno-lint-ignore no-explicit-any
  let tool: any = null, last: Block[] = [];
  const system = country ? COUNTRY_SYSTEM : PLACE_SYSTEM;
  for (let turn = 0; turn < 3; turn++) {
    tool = {
      type: "web_search_20250305", name: "web_search", max_uses: maxUses, blocked_domains: BLOCKED_DOMAINS,
      ...(localize ? { user_location: { type: "approximate", city: stop.city, ...(stop.region ? { region: stop.region } : {}), country: stop.country_code } } : {}),
    };
    let r;
    try {
      // deno-lint-ignore no-explicit-any
      r = await client.messages.create({ model, max_tokens: 6000, system, messages, tools: [tool as any] });
    } catch (e) {
      if (localize && /country code .* not supported/i.test(String(e))) {
        localize = false;
        turn--;
        continue;
      }
      throw e;
    }
    spend.add(r.usage as never, model);
    for (const b of r.content as Block[]) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const x of b.content) if (x?.url) resultUrls.set(normUrl(x.url), x.title ?? null);
      }
      if (b.type === "text") text += b.text;
    }
    last = r.content as Block[];
    if (r.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: r.content });
  }
  let raws = parseItems(text);
  if (!raws && tool) {
    // Not valid JSON (prose, a cut-off answer): ask once for just the JSON,
    // with searching switched off, so the searches already paid for aren't lost.
    messages.push({ role: "assistant", content: last });
    messages.push({ role: "user", content: 'Reply with only the JSON object in the required shape for what you found, or {"items": []}. Do not search again.' });
    try {
      const r = await client.messages.create({
        // deno-lint-ignore no-explicit-any
        model, max_tokens: 6000, system, messages, tools: [tool as any], tool_choice: { type: "none" } as never,
      });
      spend.add(r.usage as never, model);
      raws = parseItems((r.content as Block[]).map((b) => (b.type === "text" ? b.text : "")).join(""));
    } catch (e) {
      console.error("[ground-live] JSON retry failed", String(e).slice(0, 160));
    }
  }
  // Still no valid answer: fail the check (never read as "nothing found").
  if (!raws) throw new Error("live search: answer was not JSON");
  return { raws, resultUrls, searches: spend.searches };
}

/** The items array from an answer: {"items": [...]}, maybe inside prose or a code fence. Null if there isn't one. */
export function parseItems(text: string): Raw[] | null {
  const t = text.replace(/```(?:json)?/gi, "");
  for (let at = t.indexOf('"items"'); at >= 0; at = t.indexOf('"items"', at + 1)) {
    const open = t.lastIndexOf("{", at);
    if (open < 0) continue;
    // The shortest balanced-looking candidate first, then longer ones (prose after the JSON may hold braces).
    for (let close = t.indexOf("}", at); close >= 0; close = t.indexOf("}", close + 1)) {
      try {
        const v = JSON.parse(t.slice(open, close + 1));
        if (v && Array.isArray(v.items)) return v.items as Raw[];
      } catch { /* keep looking */ }
    }
  }
  return null;
}

// Neutral wording only (checked on every field that reaches a traveler).
const ALARMING = /\b(chaos|chaotic|terror|terrifying|horrific|nightmare|panic|carnage|mayhem|bloodbath|siege|invasion|invaders?|crackdown|raids?|swarm(ed|ing)?|hordes?|thugs?|illegals?|illegal (aliens?|immigrants?)|regime|radical|extremists?|far[- ](left|right)|fascis\w*|tyrann\w*|outrage\w*|shocking|brutal|slaughter)\b/i;
const OPINION = /\b(should|must|outrageous|shameful|unfair|unjust|cruel|heroic|disgrace\w*|sadly|unfortunately|luckily|thankfully|we|i|our)\b/i;
/** A guess, not a statement: never in a Breaking line. */
export const SPECULATION = /\b(may|might|could|likely|unlikely|expected|expect(s|ing)?|possibl[ey]|probabl[ey]|anticipated?|feared|rumou?r(s|ed)?|unconfirmed|reportedly|appears? to|seems? to|uncertain(ty)?|unclear|unknown)\b/i;
const EVASION = /\b(avoid\w*|evad\w*|bypass\w*|hid(e|ing)|steer clear|stay away|get around|escap\w*|tip[- ]?offs?|warn (others|friends)|without being (seen|caught|stopped|checked))\b/i;

const CATS = new Set<LiveCategory>([
  "security_event", "closure", "strike", "airport_disruption", "protest", "enforcement", "crime", "military", "state_action", "election", "shutdown", "rule",
]);
const daysAgo = (d: string, today: string) => (Date.parse(today) - Date.parse(d)) / 86_400_000;

/** Keep only what meets the sourcing rule, recency, wording and the categories. */
export function validate(raws: Raw[], resultUrls: Map<string, string | null>, stop: LiveStop, today = todayUtc()): { items: LiveItem[]; rejected: { raw: Raw; why: string }[] } {
  const items: LiveItem[] = [], rejected: { raw: Raw; why: string }[] = [];
  for (let raw of raws.slice(0, 12)) {
    const no = (why: string) => rejected.push({ raw, why });
    const category = raw.category as LiveCategory;
    if (!CATS.has(category)) { no("category"); continue; }
    // Rules in force: no end date needed and no length limit, but an official source (below).
    const isRule = category === "rule";
    const openEnded = isRule && !isDate(raw.end_date);
    if (openEnded) raw = { ...raw, end_date: OPEN_END };
    if (!isDate(raw.start_date) || !isDate(raw.end_date) || raw.end_date < raw.start_date) { no("dates"); continue; }
    if (!isRule && (Date.parse(raw.end_date) - Date.parse(raw.start_date)) / 86_400_000 > 60) { no("longer than 60 days"); continue; }
    const reported = isDate(raw.reported_date) ? raw.reported_date : null;
    if (reported && reported > today) { no("reported in the future"); continue; }
    // Scheduled for the trip dates, or reported in the last 7 days (election results: 30).
    const inTrip = overlaps(raw.start_date, raw.end_date, stop.start, stop.end);
    // Happened (or was reported) 0..n days ago; future dates are never "recent".
    const fresh = (d: string | null, n: number) => !!d && daysAgo(d, today) >= 0 && daysAgo(d, today) <= n;
    const recent = category === "election"
      ? fresh(reported ?? raw.end_date, 30)
      : fresh(reported, 7) || (raw.end_date >= today && fresh(raw.start_date, 7));
    if (isRule ? !inTrip : !inTrip && !recent) { no(isRule ? "not in force during the trip" : "not in the trip dates or the recency window"); continue; }
    const urls = [...new Set((raw.source_urls ?? []).filter((u) => typeof u === "string"))];
    const found = urls.filter((u) => resultUrls.has(normUrl(u)) && !NOT_SOURCES.test(host(u)));
    if (!found.length) { no("sources not in search results"); continue; }
    const official = found.filter(isOfficial);
    const outlets = [...new Set(found.filter(isOutlet).map((u) => site(host(u))))];
    if (!official.length && !outlets.length) { no("no official source or established outlet"); continue; }
    if (SERIOUS.has(category) && !official.length && outlets.length < 2) { no("serious report needs an official source or two outlets"); continue; }
    if (isRule && !official.length) { no("a rule needs an official source"); continue; }
    const event = clean(raw.event, 60), effect = clean(raw.effect, 80), where = clean(raw.where ?? raw.area, 60);
    if (event.length < 3) { no("wording"); continue; }
    const words = [event, effect, where].join(" ");
    if (ALARMING.test(words)) { no("alarming or political wording"); continue; }
    if (OPINION.test(words)) { no("opinion"); continue; }
    if (EVASION.test(words)) { no("advice about avoiding authorities"); continue; }
    const scope = clean(raw.scope, 20).toLowerCase() || "area";
    const isOff = official.length > 0;
    const sources = (isOff ? official : found.filter(isOutlet)).slice(0, 3).map((u) => ({ url: u, title: resultUrls.get(normUrl(u)) ?? null }));
    const source_name = isOff
      ? officialName(official[0], raw.official_source_name ? clean(raw.official_source_name, 50) : null)
      : outlets.slice(0, 2).map(outletName).join(" and ");
    // The airport and the counts, from the model's fields or the wording itself.
    const codes = stopAirports(stop);
    const rawCode = String(raw.airport ?? "").trim().toUpperCase();
    const airport = codes.some((a) => a.iata === rawCode) ? rawCode : airportCode(`${where} ${event}`, codes);
    const stated = statedCounts(`${event}; ${effect}`);
    // The outlook: an official page from the search, stated, never a guess.
    const oText = clean(raw.outlook, 80), oUrl = String(raw.outlook_source_url ?? "");
    const outlook = oText && !SPECULATION.test(oText) && !ALARMING.test(oText) && resultUrls.has(normUrl(oUrl)) && isOfficial(oUrl)
      ? { text: oText, source_name: officialName(oUrl, null), url: oUrl } : null;
    const count = (n: unknown, fallback: number | null) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : fallback);
    const base = {
      category, event, effect, scope, area: where || null, where: where || null, reported_date: reported, ...(openEnded ? { open_ended: true } : {}),
      ...(outlook ? { outlook } : {}),
      ...(airport ? { airport, cancelled: count(raw.cancellations, stated.cancelled), delayed: count(raw.delays, stated.delayed) } : {}),
      start_date: raw.start_date, end_date: raw.end_date, official: isOff, major: isMajor(category, isOff, scope), source_name, sources,
    };
    items.push({ ...base, key: liveKey(category, event, raw.start_date), line: makeLine(base, today) });
  }
  // One item per event (the model sometimes lists the same summit twice).
  const seen = new Set<string>();
  return { items: items.filter((i) => !seen.has(i.key) && seen.add(i.key)), rejected };
}

/** "miamiherald.com" → "Miami Herald" for the outlets we know; else the site. */
const OUTLET_NAMES: Record<string, string> = {
  "apnews.com": "AP", "reuters.com": "Reuters", "afp.com": "AFP", "bbc.com": "BBC", "bbc.co.uk": "BBC", "nytimes.com": "New York Times",
  "washingtonpost.com": "Washington Post", "wsj.com": "Wall Street Journal", "npr.org": "NPR", "cnn.com": "CNN", "nbcnews.com": "NBC News",
  "cbsnews.com": "CBS News", "abcnews.go.com": "ABC News", "go.com": "ABC News", "usatoday.com": "USA Today", "bloomberg.com": "Bloomberg",
  "theguardian.com": "The Guardian", "axios.com": "Axios", "politico.com": "Politico", "foxnews.com": "Fox News", "latimes.com": "LA Times",
  "miamiherald.com": "Miami Herald", "nbcmiami.com": "NBC Miami", "local10.com": "Local 10", "wsvn.com": "WSVN 7News", "cbs12.com": "CBS12", "wlrn.org": "WLRN", "abc7ny.com": "ABC7 New York", "news.miami-airport.com": "Miami International Airport", "chicagotribune.com": "Chicago Tribune", "aljazeera.com": "Al Jazeera", "france24.com": "France 24",
  "dw.com": "DW", "euronews.com": "Euronews", "japantimes.co.jp": "Japan Times", "nhk.or.jp": "NHK", "kyodonews.net": "Kyodo",
  "scmp.com": "South China Morning Post", "abc.net.au": "ABC Australia", "cbc.ca": "CBC", "globalnews.ca": "Global News",
  "eltiempo.com": "El Tiempo", "semana.com": "Semana", "eluniversal.com.mx": "El Universal", "reforma.com": "Reforma", "milenio.com": "Milenio",
  "clarin.com": "Clarín", "lanacion.com.ar": "La Nación", "elcomercio.pe": "El Comercio", "elpais.com": "El País", "lemonde.fr": "Le Monde",
  "spiegel.de": "Der Spiegel", "bangkokpost.com": "Bangkok Post", "skynews.com": "Sky News", "independent.co.uk": "The Independent",
  "telegraph.co.uk": "The Telegraph", "sun-sentinel.com": "Sun Sentinel", "tampabay.com": "Tampa Bay Times", "orlandosentinel.com": "Orlando Sentinel",
};
export const outletName = (s: string) => OUTLET_NAMES[s] ?? s;
/** "Fox News and nbcmiami.com" → "Fox News and NBC Miami" (names stored before an outlet was known). */
export const sourceLabel = (s: string) => s.split(/\s+and\s+/).map((p) => outletName(p.trim())).join(" and ");

/** The stop's airports with codes: "Miami International Airport (MIA)" → { iata: "MIA", name }. */
export function stopAirports(stop: { airports?: string[] }): { iata: string; name: string }[] {
  return (stop.airports ?? []).flatMap((l) => {
    const m = l.match(/^(.*?)\s*\(([A-Z]{3})\)\s*$/);
    return m ? [{ iata: m[2], name: m[1] }] : [];
  });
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

// One check per city and one per airport, shared by every user and trip.
// A city without known airports is checked with whatever airports it has nearby.
export const placeKey = (s: LiveStop) =>
  s.role === "country"
    ? `${s.country_code}:__country__`
    : s.check === "airport"
    ? `airport:${stopAirports(s)[0]?.iata ?? (s.airports?.[0] ?? "").toLowerCase()}`
    : `${s.country_code}:${s.city.toLowerCase()}:${(s.region ?? "").toLowerCase()}${s.check === "city" ? "" : ":with-airports"}`;

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The shared checks one stop reads: its city (airports left out) and each of
 * its airports, over today + 60 days. A trip starting later than that gets
 * checks of its own dates. Flight-data leads go to the airport they're about.
 */
export function checksFor(stop: LiveStop, today = todayUtc()): LiveStop[] {
  if (stop.role === "country") return [stop];
  const horizon = addDays(today, SHARED_DAYS);
  const win = stop.start > horizon ? { start: stop.start, end: stop.end } : { start: today, end: horizon };
  const base: LiveStop = { ...stop, ...win, trip: { start: stop.start, end: stop.end } };
  delete base.leads;
  const labels = (stop.airports ?? []).filter(Boolean);
  if (!labels.length) return [{ ...base }];
  const codes = labels.map((l) => stopAirports({ airports: [l] })[0]?.iata ?? null);
  const leadsFor = (i: number) => (stop.leads ?? []).filter((l) => (codes[i] && l.includes(codes[i]!)) || (i === 0 && !codes.some((c) => c && l.includes(c))));
  return [
    { ...base, airports: [], check: "city" },
    ...labels.map((l, i): LiveStop => {
      const leads = leadsFor(i);
      return { ...base, airports: [l], check: "airport", ...(leads.length ? { leads } : {}) };
    }),
  ];
}

/** A shared check (today + 60 days): read by place alone, whatever trip ran it. */
const isShared = (c: LiveStop, today = todayUtc()) => c.start <= today;

/**
 * The last successful live check for this place and window, however old, without
 * running a new one (no cost). For read-only views like the Entry card.
 */
export async function cachedLiveGround(db: Db, stop: LiveStop): Promise<{ items: LiveItem[]; checked_at: string } | null> {
  const found = await Promise.all(checksFor(stop).map((c) => lastCheck(db, c, null, "items, checked_at")));
  const hits = found.filter((x): x is { items: LiveItem[]; checked_at: string } => !!x);
  if (!hits.length) return null;
  const items = dedupe(hits.flatMap((h) => h.items));
  return { items: forTrip(items, stop.start, stop.end), checked_at: hits.map((h) => h.checked_at).sort()[0] };
}

async function lastCheck(db: Db, c: LiveStop, since: string | null, cols = "items") {
  let q = db.from("ground_live_checks").select(cols).eq("place_key", placeKey(c)).eq("ok", true);
  q = isShared(c) ? q.lte("start_date", todayUtc()) : q.eq("start_date", c.start).eq("end_date", c.end);
  if (since) q = q.gte("checked_at", since);
  const { data } = await q.order("checked_at", { ascending: false }).limit(1).maybeSingle();
  return data as { items: LiveItem[]; checked_at: string } | null;
}

const dedupe = (items: LiveItem[]) => {
  const seen = new Set<string>();
  return items.filter((i) => !seen.has(i.key) && !!seen.add(i.key));
};

/**
 * Live Ground items for one place and window. Fresh for 24h while the dates
 * are >7 days out, 12h within 7 days (liveBudget.refreshHours). At the monthly
 * cap only urgent places (within 48h or under way) are re-checked; others get
 * their last result, however old, or fail (so no "all clear" is sent).
 */
export async function liveGround(db: Db, stop: LiveStop): Promise<LiveResult> {
  if (stop.role === "country") {
    const r = await runCheck(db, stop);
    return r.ok && stop.trip ? { ...r, items: forTrip(r.items, stop.trip.start, stop.trip.end) } : r;
  }
  const rs = await Promise.all(checksFor(stop).map((c) => runCheck(db, c)));
  const got = rs.flatMap((r) => (r.ok ? r.items : r.partial ?? []));
  const items = forTrip(dedupe(got), stop.start, stop.end);
  const bad = rs.filter((r): r is Extract<LiveResult, { ok: false }> => !r.ok);
  if (bad.length) return { ok: false, error: bad.map((r) => r.error).join("; "), partial: items };
  const ok = rs as Extract<LiveResult, { ok: true }>[];
  return { ok: true, items, cached: ok.every((r) => r.cached), ...(ok.every((r) => r.skipped) ? { skipped: true } : {}) };
}

/**
 * The country check for one trip: one search per country per day, shared by
 * every trip there (its window is today + 90 days; each trip keeps what falls
 * in its own dates or is recent).
 */
export function countryStop(cc: string, name: string, tripStart: string, tripEnd: string, today = todayUtc()): LiveStop {
  const end = new Date(Date.parse(today + "T00:00:00Z") + 90 * 86_400_000).toISOString().slice(0, 10);
  return { role: "country", city: name, region: null, country_code: cc, lat: 0, lng: 0, start: today, end, trip: { start: tripStart, end: tripEnd } };
}

/** Items for a trip's dates: scheduled during them, or reported in the last 7 days (election results: 30). */
export function forTrip(items: LiveItem[], start: string, end: string, today = todayUtc()): LiveItem[] {
  // Days since d; future dates are never "recent" (Infinity).
  const ago = (d: string | null | undefined) => {
    if (!d) return Infinity;
    const n = (Date.parse(today) - Date.parse(d)) / 86_400_000;
    return n < 0 ? Infinity : n;
  };
  return items.filter((i) =>
    overlaps(i.start_date, i.end_date, start, end) ||
    // Rules count only while in force during the trip.
    (i.category !== "rule" &&
      (i.category === "election" ? ago(i.reported_date ?? i.end_date) <= 30 : ago(i.reported_date) <= 7 || (i.end_date >= today && ago(i.start_date) <= 7)))
  );
}

/** Rejections that say the answer itself was poor (not just out of the dates). */
const QUALITY = new Set([
  "category", "dates", "longer than 60 days", "reported in the future", "sources not in search results", "wording",
  "alarming or political wording", "opinion", "advice about avoiding authorities",
]);
/** An answer passes when at most half its items were rejected for quality. */
export function passesValidator(raws: Raw[], rejected: { why: string }[]): boolean {
  const bad = rejected.filter((r) => QUALITY.has(r.why)).length;
  return bad === 0 || bad * 2 < raws.length;
}

/**
 * One shared check (country, city or airport). Fresh enough for the soonest
 * trip reading it: the last result is reused; otherwise a new search runs,
 * cheapest model first.
 */
async function runCheck(db: Db, c: LiveStop): Promise<LiveResult> {
  const key = placeKey(c);
  // Freshness, due and urgency follow the trip's own dates, not the check's window.
  const t = { ...c, ...(c.role !== "country" && c.trip ? c.trip : {}) };
  const baseH = c.check === "airport" ? airportRefreshHours(t) : refreshHours(t);
  // An airport more than 2 days from a flight, with nothing in the flight data: no search (its last result, if any).
  if (baseH == null && !c.leads?.length) return { ok: true, items: (await lastCheck(db, c, null))?.items ?? [], cached: true, skipped: true };
  // A disruption in the flight data: rerun a check older than an hour so the cause shows.
  const freshH = c.leads?.length ? Math.min(1, baseH ?? 1) : baseH!;
  // 15 minutes' slack: the hourly alert run that comes due rechecks, rather than an hour later.
  const hit = await lastCheck(db, c, new Date(nowMs() - freshH * 3600_000 + 15 * 60_000).toISOString());
  if (hit) return { ok: true, items: hit.items, cached: true };
  if (!isDue(t)) return { ok: true, items: (await lastCheck(db, c, null))?.items ?? [], cached: true, skipped: true };

  const b = await budget(db).catch(() => ({ atCap: false, spend: 0, cap: 0 }));
  if (b.atCap && !isUrgent(t)) {
    const stale = await lastCheck(db, c, null);
    if (stale) return { ok: true, items: stale.items, cached: true };
    return { ok: false, error: "monthly live-check cap reached" };
  }

  const spend = new Spend();
  // Weather warnings (free) run alongside; handled at once so a failure never goes unhandled.
  const nws: Promise<{ ok: true; items: LiveItem[] } | { ok: false; reason: unknown }> = (c.role === "country" || c.check === "airport" ? Promise.resolve([]) : nwsWarnings(c))
    .then((v) => ({ ok: true as const, items: v }), (reason) => ({ ok: false as const, reason }));
  let found: { items: LiveItem[]; rejected: { raw: Raw; why: string }[] } | null = null, model: string = MODELS[0], err: unknown = null;
  for (const [i, m] of MODELS.entries()) {
    model = m;
    try {
      const s = await searchLive(c, spend, m);
      const v = validate(s.raws, s.resultUrls, c);
      found = v;
      if (passesValidator(s.raws, v.rejected)) break;
      if (i < MODELS.length - 1) console.log("[ground-live] escalating", key, m, v.rejected.map((r) => r.why).join(", ").slice(0, 160));
    } catch (e) {
      err = e;
      if (i < MODELS.length - 1) console.log("[ground-live] escalating", key, m, String(e).slice(0, 160));
    }
  }
  const cost = { searches: spend.searches, cost_usd: Number(spend.usd.toFixed(4)), input_tokens: spend.input, output_tokens: spend.output };
  if (!found) {
    const error = String(err).slice(0, 300);
    await db.from("ground_live_checks").insert({ place_key: key, place: { ...c, model }, start_date: c.start, end_date: c.end, ok: false, error, ...cost });
    await alertIfNeeded(db).catch((e) => console.error("[live-budget]", String(e).slice(0, 120)));
    await alertApiBilling(db, err).catch((e) => console.error("[live-budget]", String(e).slice(0, 120)));
    await noteSource(db, "news_search", false, `${c.city}: ${error}`);
    return { ok: false, error };
  }
  const { items, rejected } = found;
  const w = await nws;
  if (w.ok) items.push(...w.items);
  else console.error("[ground-live] NWS failed", String(w.reason).slice(0, 120));
  await db.from("ground_live_checks").insert({
    place_key: key, place: { ...c, model }, start_date: c.start, end_date: c.end, ok: true, items, rejected, ...cost,
  });
  await alertIfNeeded(db).catch((e) => console.error("[live-budget]", String(e).slice(0, 120)));
  await noteSource(db, "news_search", true);
  return { ok: true, items, cached: false };
}
