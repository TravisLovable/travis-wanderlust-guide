// Each Ground source's state (source_health): ok, since when it's been
// failing, the last error. Written as sources are used; the canary
// (ground-canary) texts the owner when one fails for over an hour.

import { now } from "./clock.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
const nowIso = () => now().toISOString();

/** Sources: faa_events, faa_flow, aerodatabox, news_search, scheduled (advisories, embassy, Canada, civic rules). */
export async function noteSource(db: Db, source: string, ok: boolean, error?: string): Promise<void> {
  try {
    const t = nowIso();
    if (ok) {
      // alerted_at stays: the canary sends "recovered" and clears it.
      await db.from("source_health").upsert({ source, ok: true, last_ok_at: t, checked_at: t, failing_since: null, last_error: null });
      return;
    }
    const { data } = await db.from("source_health").select("failing_since, last_ok_at, alerted_at").eq("source", source).maybeSingle();
    await db.from("source_health").upsert({
      source, ok: false, checked_at: t, failing_since: data?.failing_since ?? t, last_ok_at: data?.last_ok_at ?? null,
      alerted_at: data?.alerted_at ?? null, last_error: String(error ?? "").slice(0, 500),
    });
  } catch (e) {
    console.error("[health]", source, String(e).slice(0, 120));
  }
}

