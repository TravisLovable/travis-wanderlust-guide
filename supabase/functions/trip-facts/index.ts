// Results page, one request: every source in parallel, streamed back as
// NDJSON lines ({"k":"weather","v":...}) as each one finishes, then
// {"k":"done"} with per-source timings. The app renders the page in one go
// when "done" arrives, or at its 1.5 s cap with what it has (late lines swap
// in quietly).
//
// POST {
//   place: { name, formatted_address, lat, lng, country_code, is_country },
//   checkin?, checkout?,            // omitted on the destination-only prefetch
//   passport?: "United States",    // null when signed out (no entry check)
//   iso3?: "PRT",                  // for WHO water data
//   currency?: { base: "USD", code: "EUR", name: "Euro" },
//   brief?: { firstName, originCity, originCountry, passportExpires, localHour,
//             here, start, end, yellowFever }
// }
//
// Each source is cached server-side (public.trip_cache): visa by passport +
// country 24 h (shared across users), weather 3 h, currency 3 h, holidays / Ground 24 h,
// the brief's picks 24 h and its wording until its inputs change.

import { entryDocLabel } from "../_shared/entryAuth.ts";
import { adminClient } from "../_shared/sendblue.ts";
import { cached, DAY, hashKey, HOUR } from "../_shared/tripCache.ts";
import { buildBrief, THRESHOLD, yellowFeverInput } from "../_shared/briefInsights.ts";
import { phrase } from "../_shared/briefPhrasing.ts";
import { phraseBreaking } from "../_shared/briefBreaking.ts";
import { approvedFormUrls, briefLinks } from "../_shared/briefLinks.ts";
import { briefGround, type TripLive, tripLive, tripStops } from "../_shared/groundTrip.ts";
import { alertApiBilling } from "../_shared/liveBudget.ts";
import { isTestUser } from "../_shared/testAccount.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

// deno-lint-ignore no-explicit-any
type Json = Record<string, any>;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Brief item source → results-page category (icon row). */
const SECTION: Record<string, string> = {
  entry: "entry", exit: "entry", passport: "entry", health: "health",
  holidays: "events", events: "events", ground: "ground", airport: "transfer", money: "money", weather: "weather",
};

/** Bump to drop every cached entry of one source after a shape change. */
const V = "v1";

/** The hour (0–23) now in an IANA time zone. */
const hourIn = (tz: string) => {
  try {
    return Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date())) % 24;
  } catch {
    return new Date().getUTCHours();
  }
};
const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const r2 = (n: number) => n.toFixed(2);

/** The verified user id from the JWT (the gateway checked the signature; verify_jwt is on). */
function userIdFrom(auth: string): string | null {
  try {
    const p = JSON.parse(atob(auth.replace(/^Bearer\s+/i, "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return p?.role === "authenticated" && typeof p.sub === "string" ? p.sub : null;
  } catch {
    return null;
  }
}

async function callFn(name: string, body: Json, auth: string, timeoutMs = 12000): Promise<Json | null> {
  const r = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: auth, apikey: ANON },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`${name} HTTP ${r.status}`);
  return await r.json();
}

async function getJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) return null;
  const t = await r.text();
  return t.trim() ? JSON.parse(t) : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  const t0 = performance.now();
  const b = (await req.json().catch(() => ({}))) as Json;
  // `only: ["currency"]`: just the rate (the Money card), no place needed.
  const only: string[] | null = Array.isArray(b.only) ? b.only.map(String) : null;
  const want = (k: string) => !only || only.includes(k);
  const currencyOnly = !!only && only.every((k) => k === "currency");
  const p = (b.place ?? (currencyOnly ? { lat: 0, lng: 0 } : undefined)) as Json | undefined;
  if (!p || typeof p.lat !== "number" || typeof p.lng !== "number") {
    return new Response(JSON.stringify({ error: "place.lat/lng required" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const auth = req.headers.get("Authorization") ?? `Bearer ${ANON}`;
  const uid = userIdFrom(auth);
  const db = adminClient();
  const isTest = isTestUser(db, uid);
  const cc: string | null = typeof p.country_code === "string" ? p.country_code.toUpperCase() : null;
  const name = String(p.name ?? "");
  const address = String(p.formatted_address ?? name);
  const checkin = isDate(b.checkin) ? b.checkin : null;
  const checkout = isDate(b.checkout) && checkin && b.checkout >= checkin ? b.checkout : null;
  const dated = !!(checkin && checkout);
  const passport = typeof b.passport === "string" && b.passport.trim() ? b.passport.trim() : null;

  const writes: Promise<void>[] = [];
  const timings: Record<string, { ms: number; hit: boolean | null }> = {};
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
  const send = (k: string, v: unknown) => {
    try {
      ctrl.enqueue(enc.encode(JSON.stringify({ k, v }) + "\n"));
    } catch { /* client went away */ }
  };

  /** One source: cached, timed, streamed. Errors become null (never cached). */
  const source = <T>(k: string, key: string, ttl: number, fn: () => Promise<T>, ok?: (v: T) => boolean): Promise<T | null> => {
    const s = performance.now();
    let hit: boolean | null = null;
    return cached(db, key, ttl, fn, { ok, onWrite: (w) => writes.push(w), hit: (h) => (hit = h) })
      .catch((e) => (console.error(`[trip-facts] ${k}`, String(e)), null))
      .then((v) => {
        timings[k] = { ms: Math.round(performance.now() - s), hit };
        send(k, v);
        return v;
      });
  };

  // ------------------------------------------------------------ sources
  const visaP = want("visa") && passport && cc
    // Shared by every traveler with this passport going to this country: the
    // call is made without the user's token, so nothing user-specific is in
    // it. Per-user checks sit on top: passport expiry in the brief (below),
    // flights / programs / coming home in the Entry card's own request.
    ? source("visa", `visa:v2:${passport.toUpperCase()}|${cc}`, DAY,
      () => callFn("visa-requirements", { destinationCountryCode: cc, destination: address, userNationality: passport }, `Bearer ${ANON}`),
      (v) => !!v && !(v as Json).error)
    : Promise.resolve(null);

  const weatherP = !want("weather") ? Promise.resolve(null) : source("weather", `wx:v2:${r2(p.lat)},${r2(p.lng)}`, 3 * HOUR,
    () => callFn("get-weather-low-tier", { days: 14, latitude: p.lat, longitude: p.lng, location: name }, `Bearer ${ANON}`),
    (v) => !!v && !(v as Json).error);

  const astroP = !want("astronomy") ? Promise.resolve(null) : source("astronomy", `astro:${V}:${r2(p.lat)},${r2(p.lng)}:${new Date().toISOString().slice(0, 10)}`, 3 * HOUR,
    () => callFn("get-astronomy", { latitude: p.lat, longitude: p.lng }, `Bearer ${ANON}`),
    (v) => !!v && !(v as Json).error);

  // The destination's time zone (from the astronomy source), for the greeting once the trip is under way.
  const destTimeZone = async (): Promise<string | null> => {
    const v = (await (want("astronomy") ? astroP : callFn("get-astronomy", { latitude: p.lat, longitude: p.lng }, `Bearer ${ANON}`)).catch(() => null)) as Json | null;
    return typeof v?.timezone === "string" ? v.timezone : null;
  };

  const iso3 = typeof b.iso3 === "string" && /^[A-Z]{3}$/.test(b.iso3) ? b.iso3 : null;
  const waterP = want("water") && iso3
    ? source("water", `water:${V}:${iso3}`, DAY, () => callFn("who-water-safety", { iso3 }, `Bearer ${ANON}`), (v) => !!v && !(v as Json).error)
    : Promise.resolve(null);

  const cur = b.currency as Json | undefined;
  const fxKey = Deno.env.get("EXCHANGERATE_KEY");
  const fxP = want("currency") && cur?.base && cur?.code && cur.base !== cur.code && fxKey
    ? source("currency", `fx:v2:${cur.base}:${cur.code}`, 3 * HOUR, async () => {
      const j = (await getJson(`https://v6.exchangerate-api.com/v6/${fxKey}/pair/${cur.base}/${cur.code}`)) as Json | null;
      if (j?.result !== "success" || typeof j.conversion_rate !== "number") return null;
      return { base: cur.base, code: cur.code, rate: j.conversion_rate, updated: j.time_last_update_utc ?? null };
    })
    : Promise.resolve(null);

  const holidaysP = want("holidays") && dated && cc
    ? source("holidays", `hol:${V}:${cc}:${checkin}:${checkout}`, DAY, () => holidays(db, cc, checkin!, checkout!))
    : Promise.resolve(null);

  const places = [name, ...address.split(",").slice(0, -1)].map((x) => x.trim()).filter(Boolean);
  // Scheduled sources (advisories, civic rules, elections calendar): sent with the live layer below.
  const schedP: Promise<Json | null> = want("ground") && dated && cc
    ? (async () => {
      const s = performance.now();
      const since = uid ? await watchedSince(db, uid, p.lat, p.lng, checkin!, checkout!).catch(() => null) : null;
      // checked_at: when the sources were read (the card shows "Checked 3 hr ago").
      // 3 hours: US embassy alerts are "happening now" (their feed is read at most every 3 hours too).
      const v = await cached(db, `ground:v5:${await hashKey([cc, checkin, checkout, places, since])}`, 3 * HOUR,
        async () => {
          const g = await callFn("on-the-ground", { country_code: cc, start_date: checkin, end_date: checkout, places, watched_since: since }, `Bearer ${ANON}`);
          return g && Array.isArray((g as Json).items) ? { ...(g as Json), checked_at: new Date().toISOString() } : g;
        },
        { ok: (v) => !!v && Array.isArray((v as Json).items), onWrite: (w) => writes.push(w) }).catch((e) => (console.error("[trip-facts] ground", String(e)), null));
      timings.ground = { ms: Math.round(performance.now() - s), hit: null };
      return v as Json | null;
    })()
    : Promise.resolve(null);

  // Past-year averages, only for trips that start beyond the forecast
  // (WeatherAPI: 14 days counting today, so trips starting in 13+1 days on).
  const typicalP = want("typical") && dated && daysBetween(new Date().toISOString().slice(0, 10), checkin!) > 13
    ? source("typical", `clim:v3:${p.lat.toFixed(3)},${p.lng.toFixed(3)}:${checkin}:${checkout}`, 7 * DAY,
      () => pastYears(p.lat, p.lng, tripDates(checkin!, checkout!)))
    : Promise.resolve(null);

  // ------------------------------------------------------------- brief
  const br = b.brief as Json | undefined;
  // The traveler's today, on their own clock (the app sends it); else the earliest date it can be anywhere (UTC−12).
  const travelerToday = isDate(br?.today) ? br!.today as string : new Date(Date.now() - 12 * 3_600_000).toISOString().slice(0, 10);
  // Left already: past the first day, or the phone is at the destination (the app's "In Tokyo").
  const departed = br?.here === true || (!!checkin && travelerToday > checkin);

  // Live Ground (news and official sites) for the destination city and its
  // airports, the country, and the home airport within 3 days of travel
  // (groundTrip.ts). Usually cached; a fresh check can take ~30 s, so the card
  // and brief first go out with what's ready, then again when it's in.
  const liveAttempted = !!(want("ground") && dated && cc);
  const liveP: Promise<TripLive | null> = liveAttempted
    ? tripStops(db, {
      place: { name, formatted_address: address, country_code: cc, lat: p.lat, lng: p.lng }, start: checkin!, end: checkout!,
      homeCity: typeof br?.originCity === "string" ? br.originCity : null, today: travelerToday, departed,
    }).then((stops) => tripLive(db, stops, undefined, { today: travelerToday, departed })).catch((e) => (console.error("[trip-facts] live ground", String(e)), null))
    : Promise.resolve(null);
  const NOT_YET = Symbol("pending");
  const soon = <T>(q: Promise<T>, ms: number) => Promise.race([q, new Promise<typeof NOT_YET>((r) => setTimeout(() => r(NOT_YET), ms))]);
  const mergeGround = (g: Json, l: TripLive | null, pending: boolean) => ({
    ...g,
    // Advisories first (US, then UK), then live items.
    // A live item that links to an alert already listed (an embassy alert) isn't shown twice.
    items: [...((g.items as Json[]) ?? []), ...(l?.items ?? []).filter((it) => !((g.items as Json[]) ?? []).some((x) => x.source_url && x.source_url === it.source_url))],
    checked_sources: [
      ...((g.checked_sources as string[]) ?? []),
      ...(l?.aviation_checked ?? []),
      ...(l?.complete && l.checked.length ? ["news and official sites"] : []),
    ],
    // The disruption story, complete (breaking.ts): the card's Breaking section.
    breaking: l?.breaking ?? null,
    live_pending: pending,
    // The news check (or the flight data) didn't run for every place: the card must not say "nothing affecting your trip".
    live_failed: !pending && liveAttempted && (!l || !l.complete),
    ...(l && !l.complete && l.failed.length ? { live_failed_places: l.failed } : {}),
  });
  const groundP = (async () => {
    const g = await schedP;
    if (!g) return send("ground", null);
    const first = await soon(liveP, 2500);
    send("ground", mergeGround(g, first === NOT_YET ? null : first, first === NOT_YET));
    if (first === NOT_YET) send("ground", mergeGround(g, await liveP, false));
  })();
  const briefP = want("brief") && br && dated
    ? (async () => {
      const s = performance.now();
      const runBrief = async (liveItems: TripLive["items"], newsUnchecked = false, breaking: TripLive["breaking"] = null) => {
        const visa = (await visaP) as Json | null;
        const entry = entryFacts(visa);
        const start = isDate(br.start) ? br.start : checkin!;
        const end = isDate(br.end) ? br.end : checkout!;
        const firstName = typeof br.firstName === "string" && !/^traveler$/i.test(br.firstName.trim()) ? br.firstName.trim() : "";
        // Under way (past the first day, or the phone is there): the destination's clock ("Afternoon" at 1:55 PM in Tokyo).
        const underWay = departed;
        const tz = underWay ? await destTimeZone() : null;
        const hour = tz ? hourIn(tz) : typeof br.localHour === "number" && br.localHour >= 0 && br.localHour < 24 ? br.localHour : new Date().getUTCHours();
        const timeOfDay = hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening";
        const place = { name, formatted_address: address, country_code: cc, lat: p.lat, lng: p.lng, is_country: p.is_country === true };
        const input = {
          place, start, end, firstName, timeOfDay, entry, currency: null,
          passport: { country: br.originCountry ?? null, expires: br.passportExpires ?? null },
          here: br.here === true, yellowFever: yellowFeverInput(br.yellowFever),
          // Live Ground items count in the chip and can lead the brief.
          // Home-city items wait for the return day: while away, the brief is about where the traveler is
          // (a disruption at the return airport comes through Breaking). The Ground card still lists them.
          liveGround: briefGround(liveItems, travelerToday, checkout!),
          newsUnchecked,
          // A disruption story is the whole brief.
          breaking: breaking ? { brief_parts: breaking.brief_parts, facts: breaking.facts, story: breaking.story } : null,
        };
        // Picks: cached per input set (sources inside have their own lifetimes).
        const picks = await cached(db, `brief:v6:${await hashKey(input)}`, DAY, () => buildBrief(db, input), {
          onWrite: (w) => writes.push(w),
        });
        // Every eligible item, in order: the status chip counts these, and the
        // brief is the first one or two. One source, so they can't disagree.
        // Each item carries the results-page category it belongs to: the app
        // dots those icons and the chip counts the dotted categories.
        const beforeYouGo = picks.candidates.filter((c) => c.eligible).map((c) => ({ text: c.text, section: SECTION[c.source] ?? "entry" }));
        const base = { greeting: picks.greeting, beforeYouGo, ms: 0 };
        // Form names link to their official sites: approved curated forms only, re-read here (briefLinks.ts).
        const approved = await approvedFormUrls(db, cc).catch(() => new Set<string>());
        const linksFor = (text: string) => {
          const r = briefLinks(`${picks.greeting} ${text}`, picks.picked, approved);
          if (r.rejected.length) console.warn("[trip-facts] brief links dropped:", r.rejected.join("; "));
          return r.links;
        };
        send("brief", { ...base, summary: picks.summary, summaryLinks: linksFor(picks.summary), source: "template", ms: Math.round(performance.now() - s) });
        const profile = { firstName, homeCity: br.originCity ?? null, passportCountry: br.originCountry ?? null };
        // Wording: cached until the picked lines or the profile change.
        // Breaking: natural wording of its facts, checked against them and the limits
        // (40 words, 3 sentences, 5 lines on an iPhone SE, no colons, abbreviations or flight numbers).
        if (picks.picked[0]?.breaking && breaking) {
          const pb = await cached(db, `phrase:breaking:v2:${await hashKey([picks.greeting, breaking.facts, picks.summary])}`, DAY,
            () => phraseBreaking(picks.greeting, breaking.facts, picks.summary, firstName), { ok: (x) => x.source === "ai", onWrite: (w) => writes.push(w) });
          timings.brief = { ms: Math.round(performance.now() - s), hit: null };
          if (pb.source === "ai") send("brief", { ...base, summary: pb.text, summaryLinks: [], source: "ai", ms: timings.brief.ms });
          writes.push(Promise.resolve(db.from("brief_logs").insert({
            is_test: await isTest,
            destination: address, country_code: cc, start_date: start, end_date: end, brief: `${picks.greeting} ${pb.text}`,
            picked: picks.picked, candidates: picks.candidates, threshold: THRESHOLD, template_text: pb.template, ai_text: pb.ai, ai_valid: pb.ai ? pb.source === "ai" : null, ai_errors: pb.errors, shown: pb.source,
          }).then(({ error }: { error: { message: string } | null }) => void (error && console.error("[trip-facts] log:", error.message)))));
          return;
        }
        const ph = await cached(db, `phrase:v2:${await hashKey([picks.picked.map((c) => c.text), picks.summary, profile])}`, 7 * DAY,
          () => phrase(picks.picked, picks.summary, profile), { ok: (x) => !!x, onWrite: (w) => writes.push(w), hit: (h) => (timings.phraseHit = { ms: 0, hit: h }) });
        timings.brief = { ms: Math.round(performance.now() - s), hit: null };
        if (ph.source === "ai") send("brief", { ...base, summary: ph.text, summaryLinks: linksFor(ph.text), source: "ai", ms: timings.brief.ms });
        writes.push(Promise.resolve(db.from("brief_logs").insert({
            is_test: await isTest,
          destination: address, country_code: cc, start_date: start, end_date: end,
          brief: `${picks.greeting} ${ph.text}`, picked: picks.picked, candidates: picks.candidates, threshold: THRESHOLD,
          template_text: ph.template, ai_text: ph.ai, ai_valid: ph.ai ? ph.valid : null, ai_errors: ph.errors, shown: ph.source,
        }).then(({ error }: { error: { message: string } | null }) => void (error && console.error("[trip-facts] log:", error.message)))));
        if (ph.errors?.length) writes.push(alertApiBilling(db, JSON.stringify(ph.errors)).catch(() => {}));
      };
      // Live items that are already cached go into the first brief; a fresh check that finds something resends it.
      const unchecked = (l: TripLive | null) => liveAttempted && (!l || !l.complete);
      const first = await soon(liveP, 2500);
      await runBrief(first === NOT_YET ? [] : first?.items ?? [], first !== NOT_YET && unchecked(first), first === NOT_YET ? null : first?.breaking ?? null);
      if (first === NOT_YET) {
        const l = await liveP;
        // Resend when something was found, or when the check failed (no "straightforward trip").
        if (l?.items.length || l?.breaking || unchecked(l)) await runBrief(l?.items ?? [], unchecked(l), l?.breaking ?? null);
      }
    })().catch((e) => console.error("[trip-facts] brief", String(e)))
    : Promise.resolve();

  (async () => {
    await Promise.all([visaP, weatherP, astroP, waterP, fxP, holidaysP, groundP, typicalP, briefP]);
    send("done", { ms: Math.round(performance.now() - t0), sources: timings });
    try {
      ctrl.close();
    } catch { /* closed */ }
    const all = Promise.allSettled(writes);
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(all);
  })();

  return new Response(stream, {
    headers: { ...cors, "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
  });
});

// ------------------------------------------------------------- helpers

/** The entry facts the brief reads, from the visa-requirements response (same as the app). */
function entryFacts(visa: Json | null): Json | null {
  if (!visa) return null;
  if (visa.originCountryCode && visa.originCountryCode === visa.destinationCountryCode) {
    return { status: "green", statusLabel: "Domestic trip", maxStayDays: null, passportValidity: null, arrivalFormality: null, source: null };
  }
  const v = visa.data as Json | null;
  if (!v) return null;
  const s = visa.entry as Json | null;
  const names = [...(s?.goingIn?.forms ?? []), ...(s?.leaving?.forms ?? [])]
    .map((f: Json) => f?.rule?.name as string | undefined)
    .filter((n: string | undefined, i: number, a: (string | undefined)[]): n is string => !!n && a.indexOf(n) === i);
  return {
    status: v.status ?? null,
    statusLabel: entryDocLabel(v.statusLabel ?? null, visa.destinationCountryCode as string | null),
    maxStayDays: v.maxStayDays ?? null,
    passportValidity: v.passportValidity ?? null,
    // Approved forms only (each with its official link); never Travel Buddy's registration note.
    arrivalFormality: names.length ? names.join(" · ") : null,
    source: v.source ?? null,
  };
}

/** When the signed-in traveler started watching this trip (null if not watching). */
async function watchedSince(db: Json, authId: string, lat: number, lng: number, checkin: string, checkout: string): Promise<string | null> {
  const { data: u } = await db.from("users").select("id").eq("auth_id", authId).maybeSingle();
  if (!u) return null;
  const { data } = await db.from("trips").select("created_at, latitude, longitude")
    .eq("user_id", u.id).eq("status", "watching").eq("start_date", checkin).eq("end_date", checkout);
  const near = ((data ?? []) as { created_at: string; latitude: number; longitude: number }[])
    .find((t) => Math.abs(t.latitude - lat) < 0.25 && Math.abs(t.longitude - lng) < 0.25);
  return near?.created_at ?? null;
}

/**
 * Public holidays in the trip window: Nager.Date where it publishes the
 * country, else Calendarific. null = unknown (never "no holidays").
 */
async function holidays(db: Json, cc: string, start: string, end: string): Promise<{ date: string; name: string }[] | null> {
  const covered = await cached(db, `nager-countries:${V}`, 7 * DAY, async () => {
    const d = await getJson("https://date.nager.at/api/v3/AvailableCountries");
    return Array.isArray(d) ? d.map((x: Json) => String(x.countryCode)) : null;
  }).catch(() => null);
  if (covered?.includes(cc)) {
    const ys = [...new Set([start.slice(0, 4), end.slice(0, 4)])];
    const all = (await Promise.all(ys.map((y) => getJson(`https://date.nager.at/api/v3/PublicHolidays/${y}/${cc}`).catch(() => null))))
      .flatMap((d) => (Array.isArray(d) ? (d as Json[]) : []));
    return all.filter((h) => h.date >= start && h.date <= end).map((h) => ({ date: String(h.date), name: String(h.localName || h.name) }));
  }
  if (covered) {
    const r = await callFn("calendarific-holidays", { countryCode: cc, startDate: start, endDate: end }, `Bearer ${ANON}`).catch(() => null);
    return Array.isArray(r?.holidays) ? (r!.holidays as Json[]).map((h) => ({ date: String(h.date), name: String(h.name) })) : null;
  }
  return null;
}

// Past-year averages (same rule as src/lib/climate.ts).
const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => {
  const x = utc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
function tripDates(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 60; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Per-date averages over the last 10 complete years (same as src/lib/climate.ts). */
const YEARS = 10;
async function pastYears(lat: number, lng: number, dates: string[]) {
  const start = dates[0];
  const end = dates[dates.length - 1];
  const span = Number(end.slice(0, 4)) - Number(start.slice(0, 4));
  const cutoff = addDays(new Date().toISOString().slice(0, 10), -6); // the archive lags ~5 days
  // The last YEARS complete years for these dates, fetched as one range.
  const years: number[] = [];
  for (let y = Number(start.slice(0, 4)) - 1; years.length < YEARS && y > Number(start.slice(0, 4)) - YEARS - 5; y--) {
    if (`${y + span}${end.slice(4)}` <= cutoff) years.push(y);
  }
  if (!years.length) return null;
  const from = `${years[years.length - 1]}${start.slice(4)}`;
  const to = `${years[0] + span}${end.slice(4)}`;
  const d = ((await getJson(
    `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&start_date=${from}&end_date=${to}`,
    12000,
  ).catch(() => null)) as Json | null)?.daily;
  if (!d?.time?.length) return null;
  const at = new Map<string, number>(d.time.map((t: string, i: number) => [t, i]));
  return dates.map((date) => {
    const off = Number(date.slice(0, 4)) - Number(start.slice(0, 4));
    const rows = years
      .map((y) => ({ y, i: at.get(`${y + off}${date.slice(4)}`) }))
      .map(({ y, i }) => (i == null ? null : { y, hi: d.temperature_2m_max[i], lo: d.temperature_2m_min[i], p: d.precipitation_sum[i] }))
      .filter((x): x is { y: number; hi: number; lo: number; p: number } => !!x && x.hi != null && x.lo != null);
    const avg = (xs: number[]) => xs.reduce((a, c) => a + c, 0) / (xs.length || 1);
    return {
      date,
      high: avg(rows.map((r) => r.hi)),
      low: avg(rows.map((r) => r.lo)),
      wetYears: rows.filter((r) => (r.p ?? 0) >= 1).length,
      years: rows.length,
      // Each year's values for this date, for season patterns (rainy most days, extreme heat).
      byYear: rows.map((r) => ({ y: r.y, hi: r.hi, lo: r.lo, p: r.p ?? 0 })),
    };
  });
}
