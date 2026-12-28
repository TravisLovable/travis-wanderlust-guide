// Region-level US State Department warnings ("Guerrero state – Do not travel"),
// from the curated, approval-gated region_warnings table. The data API only
// carries each advisory's summary, which often leaves out the state-by-state
// list, so these rows are made from the full page and approved by hand.
//
// When the API shows a country's advisory was updated after its rows were
// made, the rows keep showing (the old warning most likely still applies)
// and the ops user gets one text asking for a re-check.

import { sendText } from "./sendblue.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type RegionWarningRow = {
  country_code: string;
  area: string;
  match_names: string[];
  excluded_names: string[];
  tier: "do_not_travel" | "reconsider";
  reason: string | null;
  source_url: string;
  source_updated_at: string;
};

export type RegionHit = { tier: "do_not" | "reconsider"; place: string; area: string; reason: string | null; url: string };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Approved rows whose names match the traveler's places, minus carve-outs. */
export function matchRegionWarnings(rows: RegionWarningRow[], places: string[]): RegionHit[] {
  const mine = new Set(places.map(fold).filter((p) => p.length >= 3));
  const hits: RegionHit[] = [];
  for (const r of rows) {
    // The traveler's place is carved out (e.g. "except Zihuatanejo/Ixtapa").
    if ((r.excluded_names ?? []).some((n) => mine.has(fold(n)))) continue;
    const name = [r.area, ...(r.match_names ?? [])].find((n) => mine.has(fold(n)));
    if (!name) continue;
    hits.push({ tier: r.tier === "do_not_travel" ? "do_not" : "reconsider", place: r.area, area: r.area, reason: r.reason, url: r.source_url });
  }
  return hits;
}

export async function regionWarningsFor(db: Db, cc: string, places: string[]): Promise<RegionHit[]> {
  const { data, error } = await db.from("region_warnings").select("*")
    .eq("country_code", cc).eq("active", true).not("approved_at", "is", null);
  if (error || !data?.length) return [];
  return matchRegionWarnings(data as RegionWarningRow[], places);
}

/** Countries whose advisory changed after their region rows were made. */
export function staleCountries(
  rows: { country_code: string; source_updated_at: string }[],
  advisories: { country_code: string; source_updated_at: string | null }[],
): { country_code: string; advisory_updated_at: string }[] {
  const made = new Map<string, number>();
  for (const r of rows) made.set(r.country_code, Math.max(made.get(r.country_code) ?? 0, Date.parse(r.source_updated_at)));
  const out: { country_code: string; advisory_updated_at: string }[] = [];
  for (const a of advisories) {
    const m = made.get(a.country_code);
    if (m == null || !a.source_updated_at) continue;
    if (Date.parse(a.source_updated_at) > m) out.push({ country_code: a.country_code, advisory_updated_at: a.source_updated_at });
  }
  return out;
}

/** After an advisory refresh: one ops text per country whose advisory changed since its region rows. */
export async function alertRegionRechecks(
  db: Db,
  advisories: { country_code: string; area_name: string; source_updated_at: string | null }[],
): Promise<void> {
  const { data: rows } = await db.from("region_warnings").select("country_code, source_updated_at")
    .eq("active", true).not("approved_at", "is", null);
  if (!rows?.length) return;
  const stale = staleCountries(rows, advisories);
  if (!stale.length) return;
  const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
  const userId = typeof who?.value === "string" ? who.value : null;
  if (!userId) return console.error("[region-warnings] no ops_alert_user_id");
  for (const s of stale) {
    const { data: done } = await db.from("region_warning_checks").select("advisory_updated_at").eq("country_code", s.country_code).maybeSingle();
    if (done && Date.parse(done.advisory_updated_at) >= Date.parse(s.advisory_updated_at)) continue;
    // Claim it first so parallel refreshes send it once.
    const { error } = await db.from("region_warning_checks").upsert({ country_code: s.country_code, advisory_updated_at: s.advisory_updated_at, alerted_at: new Date().toISOString() });
    if (error) continue;
    const name = advisories.find((a) => a.country_code === s.country_code)?.area_name ?? s.country_code;
    const day = new Date(s.advisory_updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const r = await sendText(userId, `Travis ops: the US State Department updated its ${name} advisory (${day}). Its region warnings need a re-check: paste the new page text.`, "ops");
    if (!r.ok) console.error("[region-warnings] alert not sent", s.country_code, r);
  }
}
