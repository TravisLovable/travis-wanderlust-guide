// The monthly check of the travel-program sources (program_sources): each
// official page is fetched, the part that carries the facts (checkpoint hours,
// PreCheck/CLEAR mentions, gate eligibility) is fingerprinted, and ops gets one
// text listing the pages that changed or couldn't be read. Rows are never
// changed by the job: a change is for the owner to review and approve.

// deno-lint-ignore no-explicit-any
type Db = any;

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
/** A line that carries a fact the rows use: a time, an hours phrase, or a program/gate word. */
const FACT = /\b\d{1,2}(:\d{2})?\s*(a\.?m\.?|p\.?m\.?)|\b\d{4}\s*[-–]\s*\d{4}\b|24 hours|\bprecheck|\bpre✓|\bclear\b|checkpoint|\bterminal|\bconcourse|e-?gates?|automat|extranjer|foreign|eligib|registr/i;

/** The page's visible text, one line per block, without scripts, styles or tags. */
export function visibleLines(html: string): string[] {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|div|li|tr|td|th|h\d|br|section|article)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;/g, "'").replace(/&ndash;|&#8211;/g, "–")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** The fact lines only, so a new cookie banner or wait-time widget isn't a "change". */
export function factText(html: string): string {
  return visibleLines(html).filter((l) => FACT.test(l) && l.length < 400)
    // Live counters ("12 min wait", "Updated 3:41 PM") change on every load.
    .filter((l) => !/\bmin(ute)?s?\s+wait|wait time|updated\s+\d|last updated|as of \d{1,2}:\d{2}/i.test(l))
    .join("\n");
}

export async function fingerprint(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type SourceResult = { url: string; status: number | null; changed: boolean; first: boolean; error: string | null };

/** Check every source; record what was seen; return the results (no texting here). */
export async function checkSources(db: Db, fetchFn: typeof fetch = fetch): Promise<SourceResult[]> {
  const { data } = await db.from("program_sources").select("url, fingerprint");
  const out: SourceResult[] = [];
  for (const s of (data ?? []) as { url: string; fingerprint: string | null }[]) {
    const now = new Date().toISOString();
    try {
      const r = await fetchFn(s.url, { headers: { "User-Agent": UA }, redirect: "follow", signal: AbortSignal.timeout(15_000) });
      if (!r.ok) {
        // Blocked or gone: reported, never worked around.
        await db.from("program_sources").update({ last_status: r.status, last_checked_at: now, last_error: `HTTP ${r.status}` }).eq("url", s.url);
        out.push({ url: s.url, status: r.status, changed: false, first: false, error: `HTTP ${r.status}` });
        continue;
      }
      const fp = await fingerprint(factText(await r.text()));
      const first = !s.fingerprint, changed = !first && fp !== s.fingerprint;
      await db.from("program_sources").update({
        fingerprint: fp, last_status: r.status, last_checked_at: now, last_error: null, ...(changed ? { last_changed_at: now } : {}),
      }).eq("url", s.url);
      out.push({ url: s.url, status: r.status, changed, first, error: null });
    } catch (e) {
      const error = String((e as Error)?.message ?? e).slice(0, 200);
      await db.from("program_sources").update({ last_checked_at: now, last_error: error }).eq("url", s.url);
      out.push({ url: s.url, status: null, changed: false, first: false, error });
    }
  }
  return out;
}

/** The ops text, or null when nothing needs a look. */
export function opsMessage(results: SourceResult[]): string | null {
  const changed = results.filter((r) => r.changed), failed = results.filter((r) => r.error);
  if (!changed.length && !failed.length) return null;
  const host = (u: string) => new URL(u).host.replace(/^www\./, "");
  const parts = [`Travis ops: monthly travel-program source check (${results.length} pages).`];
  if (changed.length) parts.push(`Changed, review the rows: ${changed.map((r) => host(r.url)).join(", ")}.`);
  if (failed.length) parts.push(`Couldn't read: ${failed.map((r) => `${host(r.url)} (${r.error})`).join(", ")}.`);
  return parts.join(" ");
}
