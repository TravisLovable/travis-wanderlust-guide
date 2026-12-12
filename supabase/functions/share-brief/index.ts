// share-brief — create a read-only link to a brief (signed-in), or read one (public).
//   POST { destination_name, country_name, country_code, start_date, end_date, brief_text, passport_label, checked_at }
//   GET  ?id=<id>

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.54.0";
import { adminClient } from "../_shared/sendblue.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => ALPHABET[b % ALPHABET.length]).join("");
const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const str = (s: unknown, max: number) => (typeof s === "string" && s.trim() ? s.trim().slice(0, max) : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const db = adminClient();

  if (req.method === "GET") {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    if (!/^[A-Za-z0-9]{12}$/.test(id)) return json({ error: "not found" }, 404);
    const { data } = await db.from("shared_briefs")
      .select("destination_name, country_name, country_code, start_date, end_date, brief_text, passport_label, checked_at, created_at")
      .eq("id", id).gt("expires_at", new Date().toISOString()).maybeSingle();
    return data ? json(data) : json({ error: "not found" }, 404);
  }

  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const asUser = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: auth } = await asUser.auth.getUser();
  if (!auth?.user) return json({ error: "sign in required" }, 401);
  const { data: user } = await db.from("users").select("id").eq("auth_id", auth.user.id).maybeSingle();

  const b = await req.json().catch(() => ({}));
  const brief = str(b.brief_text, 2000), dest = str(b.destination_name, 120);
  if (!brief || !dest || !isDate(b.start_date) || !isDate(b.end_date)) return json({ error: "missing brief or trip" }, 422);
  const row = {
    id: newId(),
    user_id: user?.id ?? null,
    destination_name: dest,
    country_name: str(b.country_name, 80),
    country_code: str(b.country_code, 2)?.toUpperCase() ?? null,
    start_date: b.start_date,
    end_date: b.end_date,
    brief_text: brief,
    passport_label: str(b.passport_label, 40),
    checked_at: typeof b.checked_at === "string" ? b.checked_at : null,
  };
  const { error } = await db.from("shared_briefs").insert(row);
  return error ? json({ error: "couldn't create link" }, 500) : json({ id: row.id });
});
