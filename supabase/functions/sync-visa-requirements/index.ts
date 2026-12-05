// sync-visa-requirements — populates the public.visa_requirements cache from
// Travel Buddy AI (RapidAPI). US-only origin to start.
//
// Modes (POST body { mode }):
//   "validate"  -> fetch ONE pair, return raw + mapped response, write nothing.
//                  Body: { mode:"validate", destination:"TH" }
//   "sync"      -> (default; cron) loop US x active curated destinations, upsert
//                  into the cache. Guarded by the x-sync-secret header. Throttled
//                  to stay under the provider's per-second rate limit.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   TRAVELBUDDY_RAPIDAPI_KEY  (required)  RapidAPI key for the Travel Buddy PRO plan
//   SYNC_SECRET               (required for sync)  shared secret the cron must send
// SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are auto-injected by the platform.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.54.0"
import { fetchPair, mapResponse, toRow } from "../_shared/travelBuddy.ts"

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret',
}

const ORIGIN = 'US' // US-only to start

// Provider enforces a per-second rate limit (PRO). Space sync calls out.
const THROTTLE_MS = 1500

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const apiKey = Deno.env.get('TRAVELBUDDY_RAPIDAPI_KEY')
  if (!apiKey) {
    return json({ error: 'TRAVELBUDDY_RAPIDAPI_KEY not configured in Edge Function secrets' }, 503)
  }

  const body = await req.json().catch(() => ({} as any))
  const mode = body?.mode ?? 'sync'

  // Both validate and sync require the shared secret (prevents quota abuse of the
  // Travel Buddy API). Default-deny if the secret is not configured.
  const syncSecret = Deno.env.get('SYNC_SECRET')
  if (!syncSecret) {
    return json({ error: 'disabled: SYNC_SECRET not configured' }, 503)
  }
  if (req.headers.get('x-sync-secret') !== syncSecret) {
    return json({ error: 'unauthorized' }, 401)
  }

  // --- validate: single pair, raw + mapped, no writes ---
  if (mode === 'validate') {
    const dest = String(body?.destination ?? 'BR').toUpperCase()
    const r = await fetchPair(apiKey, ORIGIN, dest)
    return json({
      mode: 'validate',
      destination: dest,
      upstreamStatus: r.status,
      mapped: r.parsed ? mapResponse(r.parsed) : null,
      raw: r.parsed ?? r.raw,
    }, r.ok ? 200 : 502)
  }

  // --- sync: cron path ---
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  // Sync set = the destinations we curate official sources for.
  const { data: dests, error: destErr } = await supabase
    .from('country_visa_official_sources')
    .select('destination_country_code')
    .eq('is_active', true)
  if (destErr) return json({ error: `failed to load destinations: ${destErr.message}` }, 500)

  const codes = [...new Set((dests ?? []).map((d: any) => d.destination_country_code))]
  const results: Array<Record<string, unknown>> = []
  let synced = 0, failed = 0

  for (let i = 0; i < codes.length; i++) {
    const dest = codes[i]
    if (i > 0) await sleep(THROTTLE_MS) // stay under the per-second rate limit
    try {
      const r = await fetchPair(apiKey, ORIGIN, dest)
      if (!r.ok || !r.parsed) { failed++; results.push({ dest, ok: false, upstreamStatus: r.status }); continue }
      const m = mapResponse(r.parsed)
      const { error: upErr } = await supabase.from('visa_requirements').upsert(toRow(ORIGIN, dest, m), { onConflict: 'origin_country_code,destination_country_code' })
      if (upErr) { failed++; results.push({ dest, ok: false, error: upErr.message }) }
      else { synced++; results.push({ dest, ok: true, status: m.status }) }
    } catch (e) {
      failed++; results.push({ dest, ok: false, error: String(e) })
    }
  }

  // Run-summary log for the cron (checkable via the visa_job_runs table).
  await supabase.from('visa_job_runs').insert({
    job: 'sync',
    total: codes.length,
    succeeded: synced,
    failed,
    details: { failures: results.filter((r: any) => !r.ok) },
  })

  return json({ mode: 'sync', origin: ORIGIN, total: codes.length, synced, failed, results }, 200)
})
