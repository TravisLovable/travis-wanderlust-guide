import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { buildBrief, greetingFor, THRESHOLD } from "../_shared/briefInsights.ts";
import { phrase } from "../_shared/briefPhrasing.ts";
import { approvedFormUrls, briefLinks } from "../_shared/briefLinks.ts";
import { adminClient } from "../_shared/sendblue.ts";
import { authUid, isTestUser } from "../_shared/testAccount.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");
const ANTHROPIC_MODEL = "claude-sonnet-4-6";

const TRAVIS_SYSTEM_PROMPT = `You are Travis — a sharp, experienced traveler briefing a friend before their trip.

VOICE RULES:
- Maximum 12 words per insight
- No hedging ("you might want to", "consider", "I recommend")
- Sound experienced, not researched
- Confident and direct
- Warm but never cute (no "Happy travels!", no exclamation marks)
- Actionable over descriptive ("Bring layers" not "It gets cold")

NEVER SAY:
- "I recommend..."
- "You might want to..."
- "Don't forget to..."
- "Pro tip:"
- "Fun fact:"
- "Did you know..."

YOU SOUND LIKE:
- "Cash only outside the center."
- "Skip the tourist SIM counter."
- "The 3pm lull is real — museum to yourself."
- "Punctuality here is a suggestion. Relax into it."`;

interface InsightRequestBody {
  destination?: { city?: string; country?: string; lat?: number; lng?: number };
  dates?: { start?: string; end?: string };
  user?: { firstName?: string; originCity?: string; originCountry?: string; passportExpires?: string | null; localHour?: number };
  widgetData?: Record<string, unknown>;
  /** Traveler is there now (dates include today or device at destination). */
  here?: boolean;
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!ANTHROPIC_API_KEY) {
      return new Response(
        JSON.stringify({ error: "ANTHROPIC_API_KEY not configured" }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const body = (await req.json()) as InsightRequestBody;
    const destination = body?.destination;
    const dates = body?.dates;
    const user = body?.user;
    const widgetData = body?.widgetData ?? {};

    if (!destination?.city) {
      return new Response(
        JSON.stringify({ error: "destination.city is required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // No name → "Evening." (never "Traveler"); older apps sent "Traveler".
    const firstName = user?.firstName?.trim() && !/^traveler$/i.test(user.firstName.trim()) ? user.firstName.trim() : "";
    const originCity = user?.originCity ?? "New York";
    const originCountry = user?.originCountry ?? "United States";
    const startDate = dates?.start ?? "";
    const endDate = dates?.end ?? "";

    // Prefer the traveler's own clock; the server runs on UTC.
    const currentHour =
      typeof user?.localHour === "number" && user.localHour >= 0 && user.localHour < 24
        ? user.localHour
        : new Date().getHours();
    // Grounded mode: the app sends facts from trusted sources and the brief may
    // only restate / interpret those. Older clients (no flag) keep the legacy prompt.
    const grounded = (widgetData as { _grounded?: unknown })._grounded === true;
    const timeOfDay =
      currentHour < 12 ? "Morning" : currentHour < 17 ? "Afternoon" : "Evening";

    // Grounded mode: the brief is picked from scored candidate insights built
    // from trusted sources (no free writing); see _shared/briefInsights.ts.
    if (grounded && typeof destination.lat === "number" && typeof destination.lng === "number" && destination.lat !== 0) {
      const d = destination as Record<string, unknown>;
      const place = {
        name: String(destination.city),
        formatted_address: String(d.formattedAddress ?? `${destination.city}, ${destination.country ?? ""}`),
        country_code: typeof d.countryCode === "string" ? d.countryCode.toUpperCase() : null,
        lat: Number(destination.lat),
        lng: Number(destination.lng),
        is_country: d.isCountry === true,
      };
      const db = adminClient();
      const isTest = isTestUser(db, authUid(req.headers.get("Authorization")));
      const w = widgetData as Record<string, Record<string, unknown> | null | undefined>;
      const r = await buildBrief(db, {
        place,
        start: String(startDate),
        end: String(endDate),
        firstName,
        timeOfDay,
        entry: w.entry ?? null,
        currency: w.currency ?? null,
        passport: { country: user?.originCountry ?? null, expires: user?.passportExpires ?? null },
        here: body?.here === true,
      });
      // Code picked the insights; Claude only rephrases them, and a validator
      // falls back to the template wording if anything doesn't check out.
      const p = await phrase(r.picked, r.summary, {
        firstName,
        homeCity: user?.originCity ?? null,
        passportCountry: user?.originCountry ?? null,
      });
      // Form names link to their official sites: approved curated forms only, re-checked here.
      const shown = `${r.greeting} ${p.text}`;
      const { links, rejected } = briefLinks(shown, r.picked, await approvedFormUrls(db, place.country_code).catch(() => new Set<string>()));
      if (rejected.length) console.warn("[travis-insights] links dropped:", rejected.join("; "));
      await db.from("brief_logs").insert({
        is_test: await isTest,
        destination: place.formatted_address,
        country_code: place.country_code,
        start_date: startDate || null,
        end_date: endDate || null,
        brief: `${r.greeting} ${p.text}`,
        picked: r.picked,
        candidates: r.candidates,
        threshold: THRESHOLD,
        template_text: p.template,
        ai_text: p.ai,
        ai_valid: p.ai ? p.valid : null,
        ai_errors: p.errors,
        shown: p.source,
      }).then(({ error }: { error: { message: string } | null }) => error && console.error("[travis-insights] log:", error.message));
      const nulls = Object.fromEntries(
        ["weather", "localTime", "waterSafety", "uvIndex", "pharmacyIntel", "powerAdapter", "currency", "visa",
          "localHolidays", "healthEntry", "transportation", "culturalInsights", "localEvents"].map((k) => [k, null]),
      );
      return new Response(JSON.stringify({ ...nulls, greeting: r.greeting, summary: p.text, summaryLinks: links, insiderAsides: [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (grounded) {
      const wx = (widgetData as { weather?: Record<string, unknown> | null }).weather;
      const today = new Date().toISOString().slice(0, 10);
      const underway = String(startDate) <= today && today <= String(endDate);
      if (wx && !underway) {
        wx.currentTempC = null;
        wx.currentCondition = null;
      }
    }

    const groundedPrompt = `
CONTEXT:
- User: ${firstName || "(name unknown)"}
- Origin: ${originCity}, ${originCountry}
- Destination: ${destination.city}, ${destination.country ?? ""}
- Dates: ${startDate} to ${endDate}

VERIFIED DATA (from trusted sources — the ONLY facts you may use):
${JSON.stringify(widgetData, null, 2)}

FIELD NOTES:
- time.hoursVsTravelerNow: positive = destination clock is AHEAD of the traveler, negative = behind.
- entry: null means no verified entry rule exists for this passport/destination.
- weather.tripDaysInForecast is empty when the trip is beyond the forecast window.
- onTheGround: short clauses for local conditions that affect this trip's dates
  (e.g. "no alcohol sales election weekend (May 30–Jun 1)"). Empty or null = none.

HARD RULES:
- Every factual claim must come from VERIFIED DATA. Do not add facts from memory:
  no visa/permit/ETA rules, stay lengths, vaccine or health requirements, safety
  claims, prices, phone numbers, apps, transport options, or exchange-rate advice
  that are not in the data.
- If the data for a field is null or missing, set that field to null.
- Never contradict the data. Interpretation is fine ("pack layers" from a forecast).
- Weather for the trip comes ONLY from weather.tripDaysInForecast. If it is empty,
  say nothing about the trip's weather (no conditions, fog, rain, temperatures or
  "pack layers"), except: if weather.tripStartsBeyondForecast is true you may say
  the forecast isn't out yet. currentTempC/currentCondition are today's conditions
  and are only present while the trip is underway.
- Power: name the plug types and voltage. Do not say a voltage converter is needed;
  say to check the device's voltage label (most chargers are dual-voltage).
- onTheGround: use at most ONE item, as one short clause (about 12 words), in its
  own words, e.g. "Heads up: no alcohol sales election weekend (May 30–Jun 1)."
  No explanation, no reason, no source, and never point to another part of the app
  ("tap Ground", "see below"). No jargon ("level", "advisory", "decree").
- healthEntry, pharmacyIntel, transportation, culturalInsights, localEvents,
  uvIndex: always null for now.
- insiderAsides: always [].

TASK:
- summary: at most 2 short sentences, plain words. Greeting + summary together must
  stay under 200 characters. Lead with the single thing that most affects this trip
  (an entry action, a holiday closure, rough weather). Do not list numbers the app
  already shows (temperatures, exchange rate, time difference). No metaphors, no
  filler, no guesses about mood, crowds or atmosphere.
  If entry requires any action (visa, eVisa, ETA/eTA, visa on arrival), the summary
  MUST lead with that action. Only mention holidays whose date is within the trip.
  If onTheGround has an item, add it as one short clause (see above): it may be the
  lead when nothing else needs action, otherwise the second sentence.
- For weather, localTime, waterSafety, powerAdapter, currency, visa, localHolidays:
  one line (max 14 words) when the data supports it, else null.

RESPONSE FORMAT (JSON only, no markdown, no code blocks):
{
  "greeting": "${greetingFor(timeOfDay, firstName)}",
  "summary": "string",
  "weather": "string or null",
  "localTime": "string or null",
  "waterSafety": "string or null",
  "uvIndex": null,
  "pharmacyIntel": null,
  "powerAdapter": "string or null",
  "currency": "string or null",
  "visa": "string or null",
  "healthEntry": null,
  "transportation": null,
  "localHolidays": "string or null",
  "localEvents": null,
  "culturalInsights": null,
  "insiderAsides": []
}`;

    const legacyPrompt = `
CONTEXT:
- User: ${firstName || "(name unknown)"}
- Origin: ${originCity}, ${originCountry}
- Destination: ${destination.city}, ${destination.country ?? ""}
- Dates: ${startDate} to ${endDate}
- Time of day: ${timeOfDay}

WIDGET DATA:
${JSON.stringify(widgetData, null, 2)}

TASK:
Generate a single insight (max 12 words) for each relevant widget.
Return JSON only. Skip widgets where the data speaks for itself.
If there's nothing non-obvious to say, set the value to null.

Also produce \`insiderAsides\`: EXACTLY 5 single-sentence asides — the kind
of quick observation a well-traveled friend would drop in conversation.
Each must:
- Be max 14 words
- Reveal something a guidebook would miss (rhythms, social codes, hidden
  costs, small frictions, the texture of daily life)
- Avoid duplicating the other insight fields (weather, visa, currency, etc.)
- Avoid generic travel advice ("be respectful", "carry cash") — be specific
  to this destination

Example for Tokyo:
[
  "Train staff bow at empty platforms. Just trust the rhythm.",
  "Convenience stores beat most cafés for breakfast. The egg sandwiches are real.",
  "Tipping in cabs gets your money returned, sometimes with a chase.",
  "Lines form themselves. Don't ask where it starts — just stand.",
  "Smoking is banned on sidewalks but allowed in bars. It's inverted."
]

RESPONSE FORMAT (JSON only, no markdown, no code blocks):
{
  "greeting": "${greetingFor(timeOfDay, firstName)}",
  "weather": "string or null",
  "localTime": "string or null",
  "waterSafety": "string or null",
  "uvIndex": "string or null",
  "pharmacyIntel": "string or null",
  "powerAdapter": "string or null",
  "currency": "string or null",
  "visa": "string or null",
  "healthEntry": "string or null",
  "transportation": "string or null",
  "localHolidays": "string or null",
  "localEvents": "string or null",
  "culturalInsights": "string or null",
  "insiderAsides": ["string", "string", "string", "string", "string"]
}`;

    const anthropicRes = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: 700,
        temperature: grounded ? 0.3 : 0.7,
        system: [
          {
            type: "text",
            text: TRAVIS_SYSTEM_PROMPT,
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [{ role: "user", content: grounded ? groundedPrompt : legacyPrompt }],
      }),
    });

    if (!anthropicRes.ok) {
      const errText = await anthropicRes.text();
      console.error("[travis-insights] Anthropic error:", anthropicRes.status, errText);
      return new Response(
        JSON.stringify({ error: "AI service unavailable", status: anthropicRes.status }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const data = await anthropicRes.json();
    const text: string | undefined = data?.content?.[0]?.text;

    if (!text) {
      console.error("[travis-insights] No text in response");
      return new Response(
        JSON.stringify({ error: "AI returned empty response" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const cleaned = text
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();

    let parsed: unknown;
    try {
      parsed = JSON.parse(cleaned);
    } catch (e) {
      console.error("[travis-insights] JSON parse failed:", e, "raw:", cleaned);
      return new Response(
        JSON.stringify({ error: "AI returned malformed JSON" }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Defense in depth: in grounded mode, topics with no trusted source are
    // never returned, whatever the model produced.
    if (grounded && parsed && typeof parsed === "object") {
      const out = parsed as Record<string, unknown>;
      for (const k of ["healthEntry", "pharmacyIntel", "transportation", "culturalInsights", "localEvents", "uvIndex"]) {
        out[k] = null;
      }
      out.insiderAsides = [];
      // The greeting is fixed text; don't let the model vary it ("Hey, ...").
      out.greeting = greetingFor(timeOfDay, firstName);
      // Brief = greeting + at most 2 sentences, ~200 characters. If the model ran
      // long, keep sentences from the start while they fit.
      if (typeof out.summary === "string") {
        const greet = typeof out.greeting === "string" ? out.greeting.length + 1 : 0;
        const sentences = out.summary.trim().match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) ?? [out.summary];
        let kept = "";
        for (const sn of sentences.slice(0, 2)) {
          const next = `${kept}${kept ? " " : ""}${sn.trim()}`;
          if (kept && greet + next.length > 210) break;
          kept = next;
        }
        out.summary = kept;
      }
    }

    console.log(
      `[travis-insights] ${originCity} -> ${destination.city}: OK`,
    );

    return new Response(JSON.stringify(parsed), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("[travis-insights] Error:", error);
    return new Response(
      JSON.stringify({
        error: error instanceof Error ? error.message : "Internal error",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
