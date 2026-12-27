// Ground, second source: UK government (FCDO) foreign travel advice, from the
// GOV.UK Content API. Automated and labeled as UK advice. Read daily per
// country, cached in uk_travel_advice. Region matching works like the US rows:
// the traveler's place names against the areas the UK names, minus carve-outs.
//
// The "Warnings and insurance" part lists areas under headings such as
// "FCDO advises against all travel to:" followed by list items, or inline
// ("…all but essential travel to the state of Guerrero, except the town of
// Zihuatanejo/Ixtapa accessed by air."). "…except:" introduces a list of
// carve-outs instead of areas.

import { sendText } from "./sendblue.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const API = "https://www.gov.uk/api/content/foreign-travel-advice";
const DAY_MS = 24 * 60 * 60 * 1000;

export type UkTier = "all" | "all_but_essential";
export type UkArea = { tier: UkTier; text: string; except: string[]; heading: string | null };
export type UkHit = { tier: UkTier; place: string; partial: boolean; text: string; url: string };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const strip = (h: string) =>
  h.replace(/<[^>]+>/g, " ").replace(/&nbsp;| /g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "’")
    .replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

function tierOf(t: string): UkTier | null {
  if (/advises against all but essential travel/i.test(t)) return "all_but_essential";
  if (/advises against all travel/i.test(t)) return "all";
  return null;
}

/** Areas the UK advises against, in page order. */
export function parseUkWarnings(html: string): UkArea[] {
  const out: UkArea[] = [];
  let inSection = false;
  let heading: string | null = null;
  // What following <li> items are: areas for a tier, or carve-outs of the last area.
  let mode: { kind: "areas"; tier: UkTier } | { kind: "except"; area: UkArea } | null = null;
  for (const m of html.matchAll(/<(h2|h3|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase();
    const text = strip(m[2]);
    if (tag === "h2") {
      // Area groups can be h2s too (Thailand); the section ends at the next standard part.
      if (/advises against/i.test(text)) inSection = true;
      else if (/^(before you travel|travel insurance|about fcdo|global travel|get travel advice|if you choose to travel)/i.test(text)) inSection = false;
      heading = inSection && !/advises against/i.test(text) ? text : null;
      mode = null;
      continue;
    }
    if (!inSection) continue;
    if (tag === "h3") {
      heading = text;
      mode = null;
      continue;
    }
    if (tag === "p") {
      const tier = tierOf(text);
      // "…travel on the Hat Yai to Padang Besar train line" is a route, not a place.
      if (!tier || /advises against all (but essential )?travel on\b/i.test(text)) {
        mode = null;
        continue;
      }
      const after = text.replace(/^.*?advises against all (but essential )?travel( on| to)?\s*/i, "");
      // "…travel to:" or "…near the Thailand-Malaysia border:" introduces a list.
      if (/^:?$/.test(after.trim()) || (/:\s*$/.test(text) && !/except\s*:\s*$/i.test(text))) {
        mode = { kind: "areas", tier };
        continue;
      }
      // Inline area, maybe with "except …" (a list follows when it ends with "except:").
      const [kept, exc = ""] = after.split(/,?\s*\bexcept\b(?: for)?\s*:?\s*/i);
      const area: UkArea = { tier, text: kept.replace(/[.:]$/, "").trim(), except: splitNames(exc), heading };
      out.push(area);
      mode = /except\s*:\s*$/i.test(text) ? { kind: "except", area } : null;
      continue;
    }
    // <li>
    if (!mode) continue;
    if (mode.kind === "except") {
      mode.area.except.push(...splitNames(text));
      continue;
    }
    const [kept, exc = ""] = text.split(/,?\s*\bexcept\b(?: for)?\s*:?\s*/i);
    out.push({ tier: mode.tier, text: kept.replace(/[.;:]$/, "").trim(), except: splitNames(exc), heading });
  }
  return out;
}

/** "the department capital Quibdó, the towns of Nuquí and Bahía Solano and Capurganá" → names. */
function splitNames(s: string): string[] {
  if (!s.trim()) return [];
  // Drop route phrases whole first ("federal toll road 45D connecting the cities
  // of Chihuahua and Ciudad Juárez"), so their place names aren't carve-outs.
  return s.replace(/\.$/, "").split(",").filter((chunk) => !ROUTE.test(chunk)).join(",")
    .split(/,|\band\b|\//)
    .map((x) => x.replace(/\b(the|town|towns|city|cities|of|department capital|capital|state|accessed by air|by air)\b/gi, " ").replace(/\s+/g, " ").trim())
    .filter((x) => x.length >= 3);
}

const ROUTE = /\b(road|roads|route|highway|toll|crossing|transit|rail|train|line|bridge|airport|airside|corridor)\b/i;
const PARTIAL = /\b(part|parts|within|region|regions|municipality|districts?|areas?|north|south|east|west|northern|southern|eastern|western|along|border)\b/i;
const REGION_WORD = "(?:state|province|department|region|territory|governorate|county|prefecture)";
function regionNamed(n: string, text: string): boolean {
  const x = fold(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${REGION_WORD} of ${x}([^a-z]|$)|(^|[^a-z])${x} ${REGION_WORD}`).test(text) || fold(text).replace(/^(all of |the )/, "") === fold(n);
}
const word = (n: string) => new RegExp(`(^|[^a-z])${fold(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`);

/**
 * Areas that cover the traveler's places. `places` is city first, then region.
 * For a partial area ("the western part of Valle del Cauca, including
 * Buenaventura"), only the city itself counts, not the region it's in.
 */
export function matchUkAreas(areas: UkArea[], places: string[], url: string): UkHit[] {
  const names = places.map((p) => p.trim()).filter((p) => p.length >= 3);
  if (!names.length) return [];
  const hits: UkHit[] = [];
  const seen = new Set<string>();
  for (const a of areas) {
    const text = fold(a.text);
    const partial = PARTIAL.test(a.text);
    // Carve-outs that are places, not routes ("the border crossing in Ciudad Juárez" isn't one).
    const placeExcepts = a.except.filter((e) => !ROUTE.test(e));
    // Only the traveler's city can be carved out ("except the city of Chihuahua" doesn't exempt Ciudad Juárez).
    const city = names[0];
    if (placeExcepts.some((e) => fold(city) === fold(e) || (e.split(" ").length <= 4 && word(city).test(fold(e))))) continue;
    // The city matches by name; a region only where the area names it as one
    // ("the state of Guerrero", "Pattani Province"), so "Villa Guerrero" isn't Guerrero.
    const candidates = partial ? names.slice(0, 1) : names;
    const hit = candidates.find((n, i) => i === 0 ? word(n).test(text) : regionNamed(n, text));
    if (!hit || seen.has(`${a.tier}:${fold(hit)}`)) continue;
    seen.add(`${a.tier}:${fold(hit)}`);
    // A partial area matched by the city itself covers that city.
    hits.push({ tier: a.tier, place: hit, partial: partial && fold(hit) !== fold(names[0]), text: a.text, url });
  }
  // One item per place: the stricter tier wins.
  return hits.filter((h) => h.tier === "all" || !hits.some((o) => o.tier === "all" && fold(o.place) === fold(h.place)));
}

type CacheRow = { country_code: string; slug: string | null; uk_updated_at: string | null; areas: UkArea[] | null; fetched_at: string };

async function getJson(url: string, ms = 15000): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { accept: "application/json" } });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** GOV.UK slug for a country name, from the advice index (names and synonyms). */
async function slugFor(country: string): Promise<string | null> {
  const idx = await getJson(API, 20000);
  // deno-lint-ignore no-explicit-any
  const children = ((idx?.links as any)?.children ?? []) as any[];
  const want = fold(country);
  for (const c of children) {
    const co = c?.details?.country;
    if (!co?.slug) continue;
    if ([co.name, ...(co.synonyms ?? [])].some((n: string) => fold(String(n)) === want)) return String(co.slug);
  }
  return null;
}

/** UK areas for a country: cached for a day; null when GOV.UK has no page or is down. */
export async function ukAdviceFor(db: Db, cc: string, country: string): Promise<{ areas: UkArea[]; url: string; updated_at: string | null } | null> {
  const { data: row } = await db.from("uk_travel_advice").select("*").eq("country_code", cc).maybeSingle();
  const cached = row as CacheRow | null;
  const url = (slug: string) => `https://www.gov.uk/foreign-travel-advice/${slug}/warnings-and-insurance`;
  if (cached?.slug && cached.areas && Date.now() - Date.parse(cached.fetched_at) < DAY_MS) {
    return { areas: cached.areas, url: url(cached.slug), updated_at: cached.uk_updated_at };
  }
  const slug = cached?.slug ?? await slugFor(country);
  if (!slug) return null;
  const page = await getJson(`${API}/${slug}`);
  // deno-lint-ignore no-explicit-any
  const parts = ((page?.details as any)?.parts ?? []) as { slug: string; body: string }[];
  const warn = parts.find((p) => p.slug === "warnings-and-insurance");
  if (!page || !warn) {
    // Down or changed shape: keep serving the last good copy.
    return cached?.slug && cached.areas ? { areas: cached.areas, url: url(cached.slug), updated_at: cached.uk_updated_at } : null;
  }
  const areas = parseUkWarnings(warn.body);
  const updated = typeof page.public_updated_at === "string" ? page.public_updated_at : null;
  await db.from("uk_travel_advice").upsert({ country_code: cc, slug, uk_updated_at: updated, areas, fetched_at: new Date().toISOString() });
  // The UK changed its advice for a country with curated US region rows: flag it
  // between re-checks (the cache row above makes this fire once per change).
  if (cached?.uk_updated_at && updated && Date.parse(updated) > Date.parse(cached.uk_updated_at)) {
    // deno-lint-ignore no-explicit-any
    const change = String((page.details as any)?.change_description ?? "").slice(0, 160);
    await flagUkChange(db, cc, country, updated, change).catch((e) => console.error("[uk-advice] flag failed", cc, String(e).slice(0, 120)));
  }
  return { areas, url: url(slug), updated_at: updated };
}

async function flagUkChange(db: Db, cc: string, country: string, updated: string, change: string): Promise<void> {
  const { data: rows } = await db.from("region_warnings").select("id").eq("country_code", cc).eq("active", true).limit(1);
  if (!rows?.length) return;
  const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
  const userId = typeof who?.value === "string" ? who.value : null;
  if (!userId) return;
  const day = new Date(updated).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const what = change ? ` ("${change}")` : "";
  await sendText(userId, `Travis ops: the UK government updated its ${country} travel advice (${day})${what}. Worth re-checking the US region warnings for ${country}.`, "ops");
}
