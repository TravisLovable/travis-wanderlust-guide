// visa-requirements — READ path for the rebuilt EntryCard (Path A).
//
// Returns three layers for a (origin, destination) pair, honestly:
//   data           Layer 1 — synthesized headline from the visa_requirements
//                  cache (Travel Buddy AI), with source + syncedAt provenance.
//                  null on cache miss (NEVER fabricated).
//   officialSource Layer 2 — curated official government verification link from
//                  country_visa_official_sources. Stands alone even if data is
//                  null. null only if we have no curated source for the country.
//
// Replaces the legacy implementation entirely: the old hardcoded visa map, the
// always-failing .from('visa_requirements') legacy-schema query, and the
// unreachable OpenAI streaming path are all gone. Cache miss -> 200 with
// data:null (UI shows "—"); only a real DB error returns 500.
//
// Cache misses / rows older than 7 days are filled on demand from Travel Buddy
// (any passport × destination), then cached.
//
// Input body: { destinationCountryCode?, userNationality?, destination? }
//   destinationCountryCode  ISO 3166-1 alpha-2 (preferred; EntryCard sends this)
//   userNationality         passport: ISO alpha-2 or English country name;
//                           missing → "US", unrecognised → no data (never guessed)
//   destination             legacy free-text ("Paris, France") — resolved to a
//                           code via NAME_TO_ISO2 for the deploy window only.
//   trip                    optional { checkin, checkout, lat, lng }: with a signed-in
//                           traveler watching a trip there, form windows come from
//                           its flights and Coming home is filled in.
//
// Also returns `entry` — the Entry card's sections (see _shared/entryPlan.ts):
//   goingIn  { forms, blankPages }   leaving { forms }   comingHome | null

import { entryDocLabel } from '../_shared/entryAuth.ts'
import { comingHomeEntry, formsPlan, type PlanLeg } from '../_shared/entryPlan.ts'
import { blankPagesFor } from '../_shared/onTheGround.ts'
import { locateLegs, portGroundCached } from '../_shared/comingHome.ts'
import { resolvePlace, type ToolContext } from '../_shared/tripTools.ts'
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.54.0"
import { fetchPair, mapResponse, toRow } from "../_shared/travelBuddy.ts"

// Cache rows older than this are refreshed from Travel Buddy on read.
const STALE_MS = 7 * 24 * 60 * 60 * 1000

// ISO 3166-1 alpha-2 ⇄ English name, from the runtime's CLDR data (current
// codes only — retired aliases like DD/YU/ZR are skipped).
const REGION_NAMES = new Intl.DisplayNames(['en'], { type: 'region' })
const NAME_TO_CODE = new Map<string, string>()
const VALID_CODES = new Set<string>()
{
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  for (const a of A) for (const b of A) {
    const c = a + b
    let n: string | undefined
    try { n = REGION_NAMES.of(c) } catch { continue }
    if (!n || n === c) continue
    try { if (new Intl.Locale('und-' + c).maximize().region !== c) continue } catch { continue }
    VALID_CODES.add(c)
    NAME_TO_CODE.set(normName(n), c)
  }
  for (const [n, c] of Object.entries({ 'united states of america': 'US', usa: 'US', uk: 'GB', 'great britain': 'GB', 'south korea': 'KR', 'north korea': 'KP', russia: 'RU', 'czech republic': 'CZ', 'ivory coast': 'CI', turkey: 'TR', 'the bahamas': 'BS', 'the gambia': 'GM', burma: 'MM' })) {
    NAME_TO_CODE.set(normName(n), c)
  }
}
function normName(s: string) {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '')
}

/** Passport → ISO code. Missing → 'US' (legacy default); unrecognised → null (never guess). */
function resolveOrigin(raw: unknown): string | null {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return 'US'
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (/^[A-Za-z]{2}$/.test(t)) return VALID_CODES.has(t.toUpperCase()) ? t.toUpperCase() : null
  return NAME_TO_CODE.get(normName(t)) ?? null
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

// Legacy fallback: resolve a free-text destination to an ISO alpha-2 code. Only
// used when destinationCountryCode is absent (old frontend during deploy window).
// Keys are matched as substrings of the lowercased input, longest-first.
const NAME_TO_ISO2: Record<string, string> = {
  'united arab emirates': 'AE', 'dominican republic': 'DO', 'united kingdom': 'GB',
  'ho chi minh': 'VN', 'south korea': 'KR', 'buenos aires': 'AR', 'costa rica': 'CR',
  'são paulo': 'BR', 'sao paulo': 'BR', 'rio de janeiro': 'BR', 'abu dhabi': 'AE',
  'switzerland': 'CH', 'netherlands': 'NL', 'argentina': 'AR', 'indonesia': 'ID',
  'australia': 'AU', 'colombia': 'CO', 'portugal': 'PT', 'thailand': 'TH',
  'germany': 'DE', 'istanbul': 'TR', 'türkiye': 'TR', 'turkiye': 'TR', 'vietnam': 'VN',
  'barcelona': 'ES', 'amsterdam': 'NL', 'shanghai': 'CN', 'jamaica': 'JM',
  'bahamas': 'BS', 'mexico': 'MX', 'canada': 'CA', 'france': 'FR', 'greece': 'GR',
  'britain': 'GB', 'england': 'GB', 'ireland': 'IE', 'germany ': 'DE', 'beijing': 'CN',
  'bangkok': 'TH', 'melbourne': 'AU', 'mumbai': 'IN', 'jakarta': 'ID', 'zurich': 'CH',
  'geneva': 'CH', 'madrid': 'ES', 'athens': 'GR', 'lisbon': 'PT', 'dublin': 'IE',
  'sydney': 'AU', 'turkey': 'TR', 'vietnam ': 'VN', 'bogota': 'CO', 'brazil': 'BR',
  'italy': 'IT', 'japan': 'JP', 'spain': 'ES', 'china': 'CN', 'korea': 'KR',
  'india': 'IN', 'peru': 'PE', 'lima': 'PE', 'paris': 'FR', 'london': 'GB',
  'tokyo': 'JP', 'rome': 'IT', 'berlin': 'DE', 'delhi': 'IN', 'seoul': 'KR',
  'dubai': 'AE', 'bali': 'ID', 'hanoi': 'VN', 'uae': 'AE', 'uk': 'GB',
}
const NAME_KEYS = Object.keys(NAME_TO_ISO2).sort((a, b) => b.length - a.length)

function resolveDestCode(body: any): string | null {
  const code = body?.destinationCountryCode
  if (typeof code === 'string' && /^[A-Za-z]{2}$/.test(code.trim())) {
    return code.trim().toUpperCase()
  }
  const legacy = body?.destination
  if (typeof legacy === 'string' && legacy.trim()) {
    const hay = legacy.toLowerCase()
    for (const key of NAME_KEYS) {
      if (hay.includes(key)) return NAME_TO_ISO2[key]
    }
  }
  return null
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const body = await req.json().catch(() => ({} as any))

  // Previously any non-code passport ("United Kingdom") silently became 'US',
  // showing US rules to non-US travelers. Names are now resolved; unknown → null.
  const origin = resolveOrigin(body?.userNationality)
  const dest = resolveDestCode(body)

  // Can't resolve a destination or passport -> nothing to look up. Honest empty.
  if (!dest || !origin || !VALID_CODES.has(dest)) {
    return json({ originCountryCode: origin, destinationCountryCode: null, data: null, officialSource: null })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
  )

  // Layer 1 (cache) + Layer 2 (official source) — both public-read.
  const [cacheRes, srcRes] = await Promise.all([
    supabase
      .from('visa_requirements')
      .select('status, status_label, rule, max_stay_days, evisa_link, registration_note, registration_link, registration_detail, passport_validity, source, synced_at')
      .eq('origin_country_code', origin)
      .eq('destination_country_code', dest)
      .maybeSingle(),
    supabase
      .from('country_visa_official_sources')
      .select('official_url, url_label, source_authority, language, notes')
      .eq('destination_country_code', dest)
      .eq('is_active', true)
      .eq('is_primary', true)
      .maybeSingle(),
  ])

  // A real DB error (not "no rows") is honest 500 — never fake data.
  if (cacheRes.error) return json({ error: `visa cache lookup failed: ${cacheRes.error.message}` }, 500)
  if (srcRes.error) return json({ error: `official source lookup failed: ${srcRes.error.message}` }, 500)

  let c = cacheRes.data
  const s = srcRes.data

  // On-demand fill: cache miss (any passport/destination pair) or stale row →
  // fetch from Travel Buddy, cache it, serve it. Failures fall back to whatever
  // the cache had (possibly nothing) — never to invented data.
  const stale = c?.synced_at ? Date.now() - new Date(c.synced_at).getTime() > STALE_MS : false
  const tbKey = Deno.env.get('TRAVELBUDDY_RAPIDAPI_KEY')
  if ((!c || stale) && tbKey && origin !== dest) {
    try {
      const r = await fetchPair(tbKey, origin, dest)
      const m = r.ok && r.parsed ? mapResponse(r.parsed) : null
      if (m && m.status_label && m.status !== 'unknown') {
        const row = toRow(origin, dest, m)
        const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
        const { error: upErr } = await admin
          .from('visa_requirements')
          .upsert(row, { onConflict: 'origin_country_code,destination_country_code' })
        if (upErr) console.error('[visa-requirements] cache write failed:', upErr.message)
        c = row
      } else {
        console.error('[visa-requirements] Travel Buddy miss', origin, dest, r.status)
      }
    } catch (e) {
      console.error('[visa-requirements] Travel Buddy error', origin, dest, String(e))
    }
  }

  // Entry card sections: forms (approved curated rules, else Travel Buddy's
  // registration), blank pages, and Coming home for a signed-in traveler.
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const trip = await tripContext(req, admin, body?.trip).catch((e) => (console.error('[visa-requirements] trip', String(e)), null))
  const [forms, blankPages, comingHome] = await Promise.all([
    formsPlan(supabase, { country: dest, passport: origin, legs: trip?.legs ?? [] }),
    origin === 'US' ? blankPagesFor(admin, dest).catch(() => null) : Promise.resolve(null),
    trip ? comingHomeEntry(admin, { passport: origin, homeCountry: trip.homeCountry, legs: trip.legs, programs: trip.programs }).catch(() => null) : Promise.resolve(null),
  ])
  // Coming home: anything on the ground at the arrival city (checks already run; never a new paid one).
  if (comingHome && trip?.legs.length && trip.homeCountry) {
    comingHome.ground = await portGroundCached(admin, trip.legs as any, trip.homeCountry).catch(() => null)
  }

  return json({
    originCountryCode: origin,
    destinationCountryCode: dest,
    entry: {
      goingIn: { forms: forms.goingIn, blankPages: blankPages ? { pages: blankPages.pages, consecutive: blankPages.consecutive, sourceUrl: blankPages.source_url } : null },
      leaving: { forms: forms.leaving },
      comingHome,
      tripMatched: !!trip?.tripId,
    },
    data: c
      ? {
          status: c.status,
          // One name per country for travel authorizations (ESTA, eTA, ETA…): the card and brief read this.
          statusLabel: entryDocLabel(c.status_label, dest),
          statusLabelSource: c.status_label,
          rule: c.rule,
          maxStayDays: c.max_stay_days,
          evisaLink: c.evisa_link,
          registrationNote: c.registration_note,
          registrationLink: (c as { registration_link?: string | null }).registration_link ?? null,
          passportValidity: c.passport_validity,
          source: c.source,
          syncedAt: c.synced_at,
        }
      : null,
    officialSource: s
      ? {
          url: s.official_url,
          label: s.url_label,
          authority: s.source_authority,
          language: s.language,
          notes: s.notes,
        }
      : null,
  })
})

/**
 * The signed-in traveler's watched trip at this place and these dates, with
 * its flights located (countries), home country and programs. Null when
 * signed out or no trip matches.
 */
async function tripContext(req: Request, admin: any, t: any): Promise<{ tripId: string | null; legs: PlanLeg[]; homeCountry: string | null; programs: Record<string, unknown> } | null> {
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!jwt) return null
  const { data: auth } = await admin.auth.getUser(jwt)
  if (!auth?.user) return null
  const { data: u } = await admin.from('users').select('id, home_city, travel_programs').eq('auth_id', auth.user.id).maybeSingle()
  if (!u) return null
  const ctx: ToolContext = { passport: null, homeCity: u.home_city, homeTimeZone: null, placeCache: new Map() }
  const homeCountry = u.home_city ? (await resolvePlace(ctx, u.home_city).catch(() => null))?.country_code ?? null : null
  const base = { homeCountry, programs: (u.travel_programs ?? {}) as Record<string, unknown> }
  if (!t?.checkin || !t?.checkout || typeof t.lat !== 'number' || typeof t.lng !== 'number') return { tripId: null, legs: [], ...base }
  const { data: trips } = await admin.from('trips').select('id, latitude, longitude')
    .eq('user_id', u.id).in('status', ['watching', 'paused']).lte('start_date', t.checkout).gte('end_date', t.checkin)
  const hit = ((trips ?? []) as { id: string; latitude: number; longitude: number }[])
    .find((x) => Math.abs(x.latitude - t.lat) < 0.25 && Math.abs(x.longitude - t.lng) < 0.25)
  if (!hit) return { tripId: null, legs: [], ...base }
  const { data: flights } = await admin.from('trip_flights')
    .select('flight_number, dep_date, dep_iata, arr_iata, dep_city, arr_city, sched_dep_utc, sched_dep_local, sched_arr_utc, sched_arr_local, arr_terminal')
    .eq('trip_id', hit.id)
  const legs = await locateLegs(ctx, ((flights ?? []) as any[]).map((f) => ({ ...f, complete: true })))
  return { tripId: hit.id, legs: legs as PlanLeg[], ...base }
}
