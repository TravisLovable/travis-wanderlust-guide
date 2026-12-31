// AI phrasing on top of the deterministic brief selection.
//
// Code picks the insights (briefInsights.ts). Claude only rewrites the picked
// insights into one or two natural sentences in Travis's voice. A validator
// then checks the output: every number, date, place, name and amount must come
// from the picked insights (or the traveler's own profile), banned topics are
// blocked, and length is capped. Any failure -> the template wording is used.

import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import type { Candidate } from "./briefInsights.ts";

// Same model and key as the texting assistant ("use the existing AI setup").
// Fastest model that passes validate() (checked on live briefs; brief_logs.ai_valid).
// Thinking off: a two-sentence rewrite needs none, and it would add seconds.
const MODEL = Deno.env.get("BRIEF_MODEL") ?? "claude-sonnet-5-5";
// No thinking: one short rewrite. Haiku takes "disabled"; Sonnet/Opus 5.5
// reject it (400) and take "between_tools" for the same thing.
// deno-lint-ignore no-explicit-any
const NO_THINKING: any = /haiku/i.test(MODEL) ? { type: "disabled" } : { type: "between_tools" };
export const AI_MAX_CHARS = 200;

export type Profile = { firstName: string; homeCity?: string | null; passportCountry?: string | null };

export type Phrased = {
  /** What the brief shows after the greeting. */
  text: string;
  source: "ai" | "template";
  template: string;
  ai: string | null;
  valid: boolean;
  errors: string[];
};

const SYSTEM = `You are Travis, a well-travelled friend writing the one-line brief at the top of a trip page.

You get one or two INSIGHTS that code has already chosen. Rewrite them into one or two natural sentences.

Rules:
- Use only the facts in the INSIGHTS. Do not add any fact: no new numbers, dates, places, names, prices, reasons or advice.
- You may connect insights causally when it follows from them ("you land on X, so Y").
- Do not mention the traveler's home city or passport country; the page already shows them. Keep it short.
- Keep every date, number and name exactly as written in the INSIGHTS.
- Never mention weather, temperature, exchange rates or time differences, or visa status unless an INSIGHT is about it.
- No generic advice (pack, stay hydrated, have documents ready, check the forecast, enjoy).
- No greeting (it is added separately), no exclamation marks, no emojis, no questions.
- At most ${AI_MAX_CHARS} characters in total.

Reply with only the sentence(s), nothing else.`;

// Words that may start or appear capitalized without being a "name".
const COMMON = new Set(
  `a an and as at be before but by can do don't during expect for from get go have heads here if in into is it its just keep land landing leave leaving
  more most no not note of on or plan plans so since some that the their then there these this those to up us we when while with you your you'll you're
  also arrive arriving book booked busy crowds crowded fills worth because nothing unlike like after once between both all any
  each every good quick fair there's it's that's you've you'd we're they're one two first second next heads-up how what which who
  until till though although however meanwhile otherwise instead even still yet only right well around about across over under`.split(/\s+/),
);
const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/gi;
const WEEKDAYS = /\b(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?\b/gi;

const WEATHER = /\b(weather|forecast|temperatures?|degrees?|rain(y|fall)?|sunny|snow(y)?|humid(ity)?|heat ?wave|chilly|cold|hot|warm|cool|fog(gy)?|haze|hazy)\b|°/gi;

// If the insight hedges ("usually Mar 24–Apr 7"), the rewrite must too.
const HEDGE = /\b(usually|typically|normally|often|about|around|roughly|may|might|can|could)\b/i;
// Advice the insight doesn't give is an added claim ("so renew before this trip").
const ADVICE = /\b(renew|book|bring|apply|pack|consider|make sure|you'?ll want|you should|should|remember|don'?t forget|plan (to|ahead)|try to|be sure)\b/gi;

/** Verbs that only restate a requirement as an action ("requires proof of X" → "bring proof of X"). */
const RESTATE = /^(bring|carry|pack|make sure|remember|don'?t forget|be sure)$/i;
const REQUIRES = /\b(requires?|required|needs?|must (show|have|carry))\b/i;
const STOP = new Set(["requires", "required", "require", "needs", "enter", "entry", "travelers", "traveler", "your", "their", "there", "before", "about", "which", "proof"]);

/**
 * An entry requirement stated as a fact ("Ghana requires proof of a yellow
 * fever vaccine to enter.") may be phrased as the action it implies ("bring
 * proof of your yellow fever vaccine"): allowed when the sentence with the
 * verb names the same thing (two content words of that requirement), so
 * "bring cash" or "pack sunscreen" still fail.
 */
function restatesRequirement(verb: string, text: string, picked: Candidate[]): boolean {
  if (!RESTATE.test(verb)) return false;
  // What the verb acts on: the next few words, up to a comma, colon or semicolon.
  const f = fold(text), at = f.indexOf(fold(verb));
  const object = at < 0 ? "" : f.slice(at + verb.length).split(/[,;:.]/)[0].split(/\s+/).slice(0, 8).join(" ");
  const words = new Set(object.match(/[a-z]{4,}/g) ?? []);
  return picked.some((p) => {
    if (!REQUIRES.test(p.text)) return false;
    const key = (fold(p.text).match(/[a-z]{4,}/g) ?? []).filter((w) => !STOP.has(w));
    return key.filter((w) => words.has(w)).length >= 2;
  });
}

const BANNED: [RegExp, string][] = [
  [/\b(visa|eta|evisa)\b/i, "visa status (tile)"],
  [/(\$\s?1\s?=|exchange rate|per (us )?dollar)/i, "exchange rate (tile)"],
  [/\b(hours? (ahead|behind)|time difference|time zone)\b/i, "time difference (tile)"],
  [/\b(pack (layers|light)|stay hydrated|have (your )?documents|check the forecast|enjoy|safe travels|bon voyage|have fun)\b/i, "generic advice"],
  [/[!?]/, "exclamation or question"],
  // Links are added by code from approved forms only (briefLinks.ts), never written into the text.
  [/https?:\/\/|www\.|\b[a-z0-9-]+\.(com|gov|go\.jp|gob\.[a-z]{2}|org|net)\b/i, "URL in text"],
];

// Abbreviations a sentence may use for a country named in the insights or profile.
const ABBREV: Record<string, string> = {
  US: "united states", USA: "united states", UK: "united kingdom", UAE: "united arab emirates",
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function validate(text: string, picked: Candidate[], profile: Profile): string[] {
  const errors: string[] = [];
  const t = text.trim();
  if (!t) return ["empty"];
  if (t.length > AI_MAX_CHARS) errors.push(`too long (${t.length} > ${AI_MAX_CHARS})`);
  const sentences = t.split(/(?<=[.])\s+/).filter(Boolean);
  if (sentences.length > 2) errors.push(`more than 2 sentences (${sentences.length})`);

  const source = fold(picked.map((p) => p.text).join(" "));
  // A tile topic is allowed when a picked insight is itself about it (a visa
  // or ETA to apply for is now a "before you go" item, so the brief says it).
  for (const [re, why] of BANNED) if (re.test(t) && !re.test(source)) errors.push(`banned: ${why}`);

  // Weather words are banned unless the picked insight itself is about them
  // (e.g. a monsoon insight that says heavy rain blocks roads).
  for (const w of t.match(WEATHER) ?? []) if (!source.includes(fold(w))) errors.push(`banned: weather (${w})`);
  if (HEDGE.test(source) && !HEDGE.test(t)) errors.push("dropped a hedge (usually/about/may) from the insight");
  // A form's status comes from entry_forms, word for word ("required" /
  // "recommended, not required"): a rewrite that drops or swaps it is rejected.
  for (const p of picked) for (const w of p.keep ?? []) if (!fold(t).includes(w)) errors.push(`dropped the form status: ${w}`);
  for (const a of t.match(ADVICE) ?? []) {
    if (source.includes(fold(a)) || restatesRequirement(a, t, picked)) continue;
    errors.push(`advice not in insights: ${a}`);
  }
  const allowed = fold([profile.firstName, profile.homeCity ?? "", profile.passportCountry ?? "", "Travis"].join(" "));
  const known = (w: string) => source.includes(fold(w)) || allowed.includes(fold(w));

  // Numbers and amounts (incl. "52k", "6", "2,000", "1.5").
  for (const n of t.match(/\d[\d,.]*k?/gi) ?? []) {
    const bare = n.replace(/[.,]$/, "");
    if (!known(bare)) errors.push(`number not in insights: ${bare}`);
  }
  for (const sym of t.match(/[$€£¥₹]/g) ?? []) if (!source.includes(sym)) errors.push(`currency not in insights: ${sym}`);
  // Months and weekdays (dates).
  for (const m of t.match(MONTHS) ?? []) if (!known(m.slice(0, 3))) errors.push(`month not in insights: ${m}`);
  for (const d of t.match(WEEKDAYS) ?? []) if (!known(d.slice(0, 3))) errors.push(`weekday not in insights: ${d}`);
  // Capitalized words = places / names / events. Must come from the insights or profile.
  for (const w of t.match(/\b\p{Lu}[\p{L}'’-]*/gu) ?? []) {
    const lw = fold(w).replace(/[’']s$/, "");
    // All-caps abbreviations (US, UK, EU) are names, never common words: they must
    // appear in the insights/profile, directly or as the country they stand for.
    if (w.length >= 2 && w === w.toUpperCase()) {
      if (!known(lw) && !(ABBREV[w] && known(ABBREV[w]))) errors.push(`abbreviation not in insights: ${w}`);
      continue;
    }
    // A capitalised verb opening a sentence ("Bring proof…") is policed by the advice check.
    if (COMMON.has(lw) || RESTATE.test(lw)) continue;
    if (!known(lw)) errors.push(`name not in insights: ${w}`);
  }
  return [...new Set(errors)];
}

export async function phrase(picked: Candidate[], template: string, profile: Profile): Promise<Phrased> {
  const base: Phrased = { text: template, source: "template", template, ai: null, valid: false, errors: [] };
  if (!picked.length) return { ...base, errors: ["nothing picked: fallback line kept"] };
  // Safety-critical lines (a passport that's too short, required blank pages)
  // are shown exactly as written. A rewrite can keep every fact and still flip
  // the meaning: live on 2026-12-11 "Your passport expires Apr 2027; Nepal needs
  // 6 months' validity." became "...which clears Nepal's 6-month validity
  // requirement", the opposite of the truth.
  if (picked.some((p) => p.tier === "blocker")) return { ...base, errors: ["blocker line: shown as written"] };
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return { ...base, errors: ["no ANTHROPIC_API_KEY"] };

  const user = `INSIGHTS:\n${picked.map((p, i) => `${i + 1}. ${p.text}`).join("\n")}\n\nPROFILE:\n- Home city: ${
    profile.homeCity || "unknown"
  }\n- Passport country: ${profile.passportCountry || "unknown"}`;

  let ai: string;
  try {
    const client = new Anthropic(); // reads ANTHROPIC_API_KEY
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 160,
      thinking: NO_THINKING,
      system: SYSTEM,
      messages: [{ role: "user", content: user }],
    });
    ai = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim().replace(/^"|"$/g, "");
  } catch (e) {
    return { ...base, errors: [`ai call failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)] };
  }
  const errors = validate(ai, picked, profile);
  return errors.length
    ? { ...base, ai, valid: false, errors }
    : { text: ai, source: "ai", template, ai, valid: true, errors: [] };
}
