
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const url = new URL(req.url)
    let placeId = url.searchParams.get('place_id')
    // Ends the autocomplete session started with the same token (see google-places-autocomplete).
    const sessionToken = url.searchParams.get('sessiontoken')
    const SESSION = sessionToken && /^[\w-]{8,64}$/.test(sessionToken)
      ? `&sessiontoken=${encodeURIComponent(sessionToken)}`
      : ''
    if (!placeId && req.method === 'POST') {
      try {
        const body = await req.json()
        placeId = body?.place_id ?? body?.placeId ?? null
      } catch (_) { /* ignore */ }
    }

    if (!placeId) {
      return new Response(
        JSON.stringify({ error: 'Place ID parameter is required' }),
        {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      )
    }

    const apiKey = Deno.env.get('GOOGLE_PLACES_KEY')
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: 'Google Places API key not configured' }),
        {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      )
    }

    const googleResponse = await fetch(
      `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&fields=name,formatted_address,geometry,address_components&key=${apiKey}${SESSION}`
    )

    const data = await googleResponse.json()

    return new Response(
      JSON.stringify(data),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    )
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    )
  }
})
