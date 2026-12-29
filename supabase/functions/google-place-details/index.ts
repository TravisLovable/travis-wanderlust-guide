
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { logCall, PLACE_ID, placesFetch, SESSION } from "../_shared/placesLog.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const url = new URL(req.url)
    let placeId = url.searchParams.get('place_id')
    // Ends the autocomplete session started with the same token (see google-places-autocomplete).
    const sessionToken = url.searchParams.get('sessiontoken')
    const hasSession = !!sessionToken && SESSION.test(sessionToken)
    const SESSION_Q = hasSession ? `&sessiontoken=${encodeURIComponent(sessionToken!)}` : ''
    if (!placeId && req.method === 'POST') {
      try {
        const body = await req.json()
        placeId = body?.place_id ?? body?.placeId ?? null
      } catch (_) { /* ignore */ }
    }

    if (!placeId) return json({ error: 'Place ID parameter is required', status: 'INVALID_REQUEST' }, 400)
    // Not a Google place id: refused here (logged), never sent to Google.
    if (!PLACE_ID.test(placeId)) {
      await logCall({ fn: 'details', status: 'BAD_PLACE_ID', http: null, ms: 0, had_session: hasSession, error: `length ${placeId.length}` })
      return json({ error: 'Not a valid place id', status: 'INVALID_REQUEST' }, 400)
    }

    const apiKey = Deno.env.get('GOOGLE_PLACES_KEY')
    if (!apiKey) return json({ error: 'Google Places API key not configured', status: 'REQUEST_DENIED' }, 500)

    const r = await placesFetch(
      `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(placeId)}&fields=name,formatted_address,geometry,address_components&key=${apiKey}${SESSION_Q}`,
      req.signal,
    )
    const data = r.data as { status?: string; error_message?: string }
    const status = String(data.status ?? 'UNKNOWN_ERROR')
    await logCall({ fn: 'details', status, http: r.http, ms: r.ms, had_session: hasSession, error: data.error_message ?? null })
    return json(data, status === 'OK' ? 200 : 502)
  } catch (error) {
    return json({ error: (error as Error).message, status: 'UNKNOWN_ERROR' }, 500)
  }
})
