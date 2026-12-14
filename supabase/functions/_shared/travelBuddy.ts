// Shared Travel Buddy AI (RapidAPI) client — used by sync-visa-requirements (cron)
// and visa-requirements (on-demand fill of cache misses). One mapping, one source.

export const TB_HOST = 'visa-requirement.p.rapidapi.com'
const TB_CHECK_URL = `https://${TB_HOST}/v2/visa/check`

export const parseDays = (duration?: string | number | null): number | null => {
  if (duration == null) return null
  if (typeof duration === 'number') return Number.isFinite(duration) ? duration : null
  const m = String(duration).match(/(\d+)/)
  return m ? parseInt(m[1], 10) : null
}

export type MappedVisa = {
  status: string                 // category from primary_rule.color: green|blue|yellow|red
  status_label: string | null    // human rule name: "eVisa", "Visa not required", ...
  rule: string | null
  max_stay_days: number | null
  evisa_link: string | null
  registration_note: string | null
  registration_link: string | null    // official form link, e.g. https://etravel.gov.ph/
  registration_detail: string | null  // provider note, e.g. "min 72h"
  passport_validity: string | null  // e.g. "6 months", "Valid for period of stay"
}

// Map a Travel Buddy /v2/visa/check response -> our cache row. Confirmed against
// live US->BR and US->TH payloads (2026-06-20):
//   data.visa_rules.primary_rule = { name, duration, color, link? }
//   data.visa_rules.secondary_rule = { ..., link? }   (alternative, e.g. eVisa)
//   data.mandatory_registration = { name, color, link }  (e.g. Thailand "Arrival Card")
// status stores the COLOR category (clean pip signal); name is the human label.
export function mapResponse(payload: any): MappedVisa {
  const data = payload?.data ?? payload ?? {}
  const primary = data?.visa_rules?.primary_rule ?? null
  const secondary = data?.visa_rules?.secondary_rule ?? null
  const regs = Array.isArray(data?.mandatory_registrations) ? data.mandatory_registrations : []
  const reg = regs[0] ?? data?.mandatory_registration ?? null

  return {
    status: String(primary?.color ?? data?.status ?? 'unknown'),
    status_label: primary?.name ?? data?.statusLabel ?? null,
    rule: primary?.name ?? data?.rule ?? null,
    max_stay_days: parseDays(primary?.duration ?? data?.days),
    evisa_link: primary?.link ?? secondary?.link ?? null,
    registration_note: reg ? (typeof reg === 'string' ? reg : (reg?.name ?? reg?.label ?? null)) : null,
    registration_link: reg && typeof reg === 'object' && typeof reg.link === 'string' && /^https:\/\//.test(reg.link) ? reg.link : null,
    registration_detail: reg && typeof reg === 'object' ? (reg.note ?? reg.comment ?? null) : null,
    passport_validity: data?.destination?.passport_validity ?? null,
  }
}

export async function fetchPair(apiKey: string, passport: string, destination: string) {
  // The plan allows ~1 request/second. When two lookups collide the provider
  // answers 429; wait and retry (up to 4 more times, staggered) instead of returning nothing.
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(TB_CHECK_URL, {
      method: 'POST',
      headers: {
        'X-RapidAPI-Key': apiKey,
        'X-RapidAPI-Host': TB_HOST,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ passport, destination }),
    })
    const raw = await res.text()
    if (res.status === 429 && attempt < 4) {
      // Random stagger so colliding lookups don't retry in lock-step.
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1) + Math.random() * 800))
      continue
    }
    let parsed: any = null
    try { parsed = JSON.parse(raw) } catch { /* keep raw for debugging */ }
    return { ok: res.ok, status: res.status, parsed, raw }
  }
}

/** Cache row for public.visa_requirements. */
export function toRow(origin: string, destination: string, m: MappedVisa) {
  return {
    origin_country_code: origin,
    destination_country_code: destination,
    status: m.status,
    status_label: m.status_label,
    rule: m.rule,
    max_stay_days: m.max_stay_days,
    evisa_link: m.evisa_link,
    registration_note: m.registration_note,
    registration_link: m.registration_link,
    registration_detail: m.registration_detail,
    passport_validity: m.passport_validity,
    source: 'Travel Buddy AI',
    synced_at: new Date().toISOString(),
  }
}
