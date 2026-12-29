// program-sources: the monthly check of the travel-program sources (cron, the
// 2nd of each month). Texts ops once when a page changed or couldn't be read.
// Guarded by x-sync-secret. See _shared/programSources.ts.

import { adminClient, sendText } from "../_shared/sendblue.ts";
import { checkSources, opsMessage } from "../_shared/programSources.ts";

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const secret = Deno.env.get("SYNC_SECRET");
  if (!secret || req.headers.get("x-sync-secret") !== secret) return json({ error: "unauthorized" }, 401);
  const db = adminClient();
  const results = await checkSources(db);
  const body = opsMessage(results);
  let texted = false;
  if (body) {
    // Once a month, even if the job is run again.
    const month = new Date().toISOString().slice(0, 7);
    const { error } = await db.from("ops_alerts_sent").insert({ month, kind: `program_sources:${month}`, spend_usd: 0 });
    if (!error) {
      const { data: who } = await db.from("ops_settings").select("value").eq("key", "ops_alert_user_id").maybeSingle();
      if (typeof who?.value === "string") texted = (await sendText(who.value, body, "ops")).ok;
      else console.error("[program-sources] no ops_alert_user_id");
    }
  }
  return json({ checked: results.length, changed: results.filter((r) => r.changed).length, failed: results.filter((r) => r.error).length, texted });
});
