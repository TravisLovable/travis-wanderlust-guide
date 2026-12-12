// cbp-waits — weekly refresh of typical customs waits at US arrival airports.
// Source: CBP Airport Wait Times, via the CC BY 4.0 dataset
// digitalhen/us-airport-wait-times (Hugging Face, data/cbp/cbp.parquet).

import { parquetReadObjects } from "npm:hyparquet@1.17.1";
import { compressors } from "npm:hyparquet-compressors@1.1.1";
import { type CbpRow, summarize } from "../_shared/customs.ts";
import { adminClient } from "../_shared/sendblue.ts";

const SOURCE = "https://huggingface.co/datasets/digitalhen/us-airport-wait-times/resolve/main/data/cbp/cbp.parquet";
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const secret = Deno.env.get("SYNC_SECRET");
  if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
  try {
    const r = await fetch(SOURCE, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) return json({ error: `source HTTP ${r.status}` }, 502);
    const rows = (await parquetReadObjects({ file: await r.arrayBuffer(), compressors })) as CbpRow[];
    const stats = summarize(rows);
    if (stats.length < 100) return json({ error: "too few rows; keeping last week's data", rows: rows.length, stats: stats.length }, 502);
    const db = adminClient();
    for (let i = 0; i < stats.length; i += 500) {
      const { error } = await db.from("cbp_wait_stats").upsert(stats.slice(i, i + 500).map((s) => ({ ...s, refreshed_at: new Date().toISOString() })));
      if (error) return json({ error: error.message }, 500);
    }
    // Drop groups that no longer have enough data.
    await db.from("cbp_wait_stats").delete().lt("refreshed_at", new Date(Date.now() - 3600_000).toISOString());
    return json({ rows: rows.length, stats: stats.length, airports: new Set(stats.map((s) => s.airport)).size });
  } catch (e) {
    return json({ error: String(e).slice(0, 200) }, 500);
  }
});
