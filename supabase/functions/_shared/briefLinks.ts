// Links in the brief: a form the brief names (Visit Japan Web, Check-Mig)
// links to its official site, and nothing else is ever linked.
//
// A link survives only when all of these hold:
//   - its URL is exactly the official_url of an owner-approved curated form
//     (public.entry_forms, status 'approved'), re-read here, never taken from
//     the model or from Travel Buddy;
//   - it is https;
//   - the brief as shown names the form (the linked text appears in it).
// The brief text itself may contain no URL at all (the phrasing validator
// rejects one).

import type { Candidate } from "./briefInsights.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type BriefLink = { text: string; url: string };

/** Official URLs of approved curated forms for a country. */
export async function approvedFormUrls(db: Db, cc: string | null): Promise<Set<string>> {
  if (!cc) return new Set();
  const { data, error } = await db.from("entry_forms").select("official_url").eq("country_code", cc.toUpperCase()).eq("status", "approved");
  if (error) return new Set();
  return new Set(((data ?? []) as { official_url: string }[]).map((r) => r.official_url));
}

/** Links for the brief: candidates' form links, kept only if they pass every check above. */
export function briefLinks(text: string, picked: Candidate[], approved: Set<string>): { links: BriefLink[]; rejected: string[] } {
  const links: BriefLink[] = [], rejected: string[] = [];
  const seen = new Set<string>();
  for (const p of picked) {
    const l = p.link;
    if (!l) continue;
    if (!approved.has(l.url)) rejected.push(`not an approved form URL: ${l.url}`);
    else if (!/^https:\/\/[^\s/]+\.[^\s/]+/.test(l.url)) rejected.push(`not https: ${l.url}`);
    else if (!l.text.trim() || !text.includes(l.text)) rejected.push(`brief doesn't name the form: ${l.text}`);
    else if (!seen.has(l.text)) {
      seen.add(l.text);
      links.push({ text: l.text, url: l.url });
    }
  }
  return { links, rejected };
}
