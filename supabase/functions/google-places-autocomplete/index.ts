import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { classify, isFailure, logCall, placesFetch, SESSION } from "../_shared/placesLog.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

type Prediction = { place_id: string; types?: string[] }
type Answer = { status?: string; error_message?: string; predictions?: Prediction[] }

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const url = new URL(req.url)
    let input = url.searchParams.get('input')
    let mode = url.searchParams.get('mode') // 'city' | 'destination' (default)
    // Places session token: the app sends one per search so Google bills the
    // keystrokes + the closing details call as one session.
    let sessionToken = url.searchParams.get('sessiontoken')
    if (!input || !mode || !sessionToken) {
      try {
        const text = await req.text()
        if (text) {
          const body = JSON.parse(text)
          if (!input) input = body?.input ?? body?.query ?? null
          if (!mode) mode = body?.mode ?? null
          if (!sessionToken) sessionToken = body?.sessiontoken ?? null
        }
      } catch (_) { /* ignore */ }
    }

    if (!input || !String(input).trim()) return json({ error: 'Input parameter is required', status: 'INVALID_REQUEST' }, 400)

    const apiKey = Deno.env.get('GOOGLE_PLACES_KEY')
    if (!apiKey) return json({ error: 'Google Places API key not configured', status: 'REQUEST_DENIED' }, 500)

    // Soft location bias toward the continental US (geographic center, ~2500km
    // radius) — reorders/ranks results, doesn't exclude anything outside it. Just
    // a tiebreaker on ambiguous queries; kept wide so it doesn't dominate over an
    // exact match elsewhere (e.g. "Paris" should still surface Paris, France).
    const US_BIAS = 'location=39.8283,-98.5795&radius=2500000'
    // A malformed token is left off (Google would reject the request), never sent.
    const hasSession = typeof sessionToken === 'string' && SESSION.test(sessionToken)
    const SESSION_Q = hasSession ? `&sessiontoken=${encodeURIComponent(sessionToken!)}` : ''
    const baseUrl = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(String(input).slice(0, 200))}&key=${apiKey}&${US_BIAS}${SESSION_Q}`

    // One Google call, timed and logged. The app hanging up (next keystroke) cancels it.
    const call = async (u: string, m: string): Promise<Answer> => {
      const r = await placesFetch(u, req.signal)
      const a = r.data as Answer
      const status = String(a.status ?? 'UNKNOWN_ERROR')
      await logCall({ fn: 'autocomplete', mode: m, status, http: r.http, ms: r.ms, had_session: hasSession, error: a.error_message ?? null })
      return a
    }
    // A failed search says so (the app shows a retry); "no matches" is a normal answer.
    const failure = (a: Answer) => json({ status: a.status ?? 'UNKNOWN_ERROR', error: a.error_message ?? 'Places search failed', predictions: [] }, 502)

    // Home City (mode=city): Google's own `(cities)` collection excludes businesses
    // entirely, so a single restricted call is enough — no merge needed.
    if (mode === 'city') {
      const a = await call(`${baseUrl}&types=${encodeURIComponent('(cities)')}`, 'city')
      if (isFailure(classify('autocomplete', String(a.status), a.error_message))) return failure(a)
      return json({ ...a, predictions: a.predictions ?? [] })
    }

    // Destination search (default): unrestricted autocomplete surfaces businesses/POIs
    // (e.g. "Sam's Club", event venues) alongside real places, and Autocomplete only
    // ever returns 5 candidates — so on a business-crowded query (e.g. "Sam" near lots
    // of Sam's Clubs) an unrestricted call plus client-side filtering can come back
    // empty, because the real places never made Google's top 5 in the first place.
    //
    // Fix: run `types=(regions)` (country/admin-area/locality/sublocality — Google's
    // own ranking excludes businesses from this collection, so it isn't crowded out)
    // in parallel with the old unrestricted call, then fold in any colloquial_area /
    // natural_feature results from the unrestricted call (things like "Amalfi Coast"
    // that (regions) structurally excludes) that (regions) didn't already return.
    const [regionsData, broadData] = await Promise.all([
      call(`${baseUrl}&types=${encodeURIComponent('(regions)')}`, 'regions'),
      call(baseUrl, 'broad'),
    ])
    const regionsFailed = isFailure(classify('autocomplete', String(regionsData.status), regionsData.error_message))
    const broadFailed = isFailure(classify('autocomplete', String(broadData.status), broadData.error_message))
    // Both calls failed: the search failed. One failed: show what the other found.
    if (regionsFailed && broadFailed) return failure(regionsData)

    const regionsPredictions = Array.isArray(regionsData.predictions) ? regionsData.predictions : []
    const seenPlaceIds = new Set(regionsPredictions.map((p) => p.place_id))

    const extraPredictions = (Array.isArray(broadData.predictions) ? broadData.predictions : []).filter(
      (p) =>
        !seenPlaceIds.has(p.place_id) &&
        (p.types?.includes('colloquial_area') || p.types?.includes('natural_feature'))
    )
    const predictions = [...regionsPredictions, ...extraPredictions]
    // Only (regions) failed and the broad call added nothing: that's a failure, not "no matches".
    if (regionsFailed && !predictions.length) return failure(regionsData)

    return json({
      ...(regionsFailed ? broadData : regionsData),
      predictions,
      status: predictions.length > 0 ? 'OK' : 'ZERO_RESULTS',
    })
  } catch (error) {
    return json({ error: (error as Error).message, status: 'UNKNOWN_ERROR' }, 500)
  }
})
