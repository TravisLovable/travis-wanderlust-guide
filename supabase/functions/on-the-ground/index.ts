// On the ground: civic context for a destination + trip dates.
// POST { country_code: "CO", start_date: "2026-05-28", end_date: "2026-06-03" }
// Returns items overlapping the trip (what, when, impact, official reason, source).
// Deterministic sources only; see ../_shared/onTheGround.ts.

import { adminClient } from "../_shared/sendblue.ts";
import { onTheGround } from "../_shared/onTheGround.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
  try {
    const b = await req.json().catch(() => ({}));
    const data = await onTheGround(adminClient(), String(b.country_code ?? ""), String(b.start_date ?? ""), String(b.end_date ?? ""));
    return json(data);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return json({ error: msg }, /required/.test(msg) ? 400 : 500);
  }
});
