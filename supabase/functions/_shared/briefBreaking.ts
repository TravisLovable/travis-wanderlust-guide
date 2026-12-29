// The brief for a Breaking story: short, natural, complete enough.
//
// Hard limits, checked on every brief before it's shown (validateBreakingBrief):
//   - at most 40 words and 3 sentences, greeting included;
//   - at most 5 lines on an iPhone SE (the tiles and the Monitor button stay
//     on screen): 17px text in a 335pt column, about 37 characters a line;
//   - natural sentences: no colon- or semicolon-chained fragments, no
//     abbreviations ("Flt", "avg", "min"), no flight numbers;
//   - no guess, nothing the airline already tells (breaking.ts);
//   - every number, date and name from the facts (briefPhrasing.validate).
// Granular detail (a flight's threat, ground-stop minutes, average delays)
// is the Ground card's, never the brief's. Over a limit: the lowest-priority
// sentence goes (destination, then scale; the story stays).

import Anthropic from "npm:@anthropic-ai/sdk@1.17.0";
import { validate as factCheck } from "./briefPhrasing.ts";
import type { Candidate } from "./briefInsights.ts";
import { AIRLINE_OWN } from "./groundHeadline.ts";
import { SPECULATION } from "./groundLive.ts";

export const MAX_WORDS = 40;
export const MAX_SENTENCES = 3;
export const MAX_LINES_SE = 5;
/** Characters a line holds on an iPhone SE at the brief's size (measured on the simulator: 38–40 fit; one short for safety). */
export const SE_LINE_CHARS = 37;

/** A brief sentence and what it is, in priority order: story, scale, destination. */
export type BriefPart = { kind: "story" | "outlook" | "scale" | "destination"; text: string };
/** Dropped first when the brief is over a limit: the destination, then the outlook, then the scale. The first sentence (the lead) stays. */
const DROP_ORDER: BriefPart["kind"][] = ["destination", "outlook", "scale"];

const ABBREVIATION = /\b(flt|flts|avg|min|mins|hr|hrs|approx|est|intl|int'l|govt|dept|apt|nr|w\/)\b\.?/i;
const FLIGHT_NUMBER = /\b(flight|flt)\s*#?\s*\d{1,4}\b|\b[A-Z]{2}\s?\d{2,4}\b|\b[A-Z][a-z]+ [A-Z][a-z]+ \d{2,4}\b/;
/** A time the facts didn't state. */
const TIME_WORDS = /\b(overnight|tonight|last night|this (morning|afternoon|evening)|yesterday|earlier today|late (last )?night|at dawn)\b/i;

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;
export const sentences = (t: string) => t.split(/(?<=[a-z0-9)%+])[.]\s+(?=[A-Z])/).filter(Boolean);

/** Lines the text wraps to in a column of `cols` characters (whole words). */
export function lines(t: string, cols = SE_LINE_CHARS): number {
  let n = 1, used = 0;
  for (const w of t.split(/\s+/).filter(Boolean)) {
    const add = used ? w.length + 1 : w.length;
    if (used + add > cols && used) {
      n++;
      used = w.length;
    } else used += add;
  }
  return n;
}

/** Why a brief can't be shown. `facts`: the lines it was written from (for the time-word check). */
export function validateBreakingBrief(greeting: string, text: string, facts: string[] = []): string[] {
  const all = `${greeting} ${text}`.trim(), out: string[] = [];
  if (words(all) > MAX_WORDS) out.push(`more than ${MAX_WORDS} words (${words(all)})`);
  if (sentences(text).length > MAX_SENTENCES) out.push(`more than ${MAX_SENTENCES} sentences`);
  if (lines(all) > MAX_LINES_SE) out.push(`more than ${MAX_LINES_SE} lines on an iPhone SE (${lines(all)})`);
  if (/[:;]/.test(text)) out.push("colon or semicolon");
  if (ABBREVIATION.test(text)) out.push(`abbreviation (${text.match(ABBREVIATION)![0]})`);
  if (FLIGHT_NUMBER.test(text)) out.push("flight number");
  if (SPECULATION.test(text)) out.push(`a guess (${text.match(SPECULATION)![0]})`);
  if (AIRLINE_OWN.test(text)) out.push("airline information");
  const tw = text.match(TIME_WORDS)?.[0];
  if (tw && !facts.some((f) => f.toLowerCase().includes(tw.toLowerCase()))) out.push(`time not in the facts (${tw})`);
  return out;
}

/** The template brief within the limits: the parts in order, the lowest-priority ones dropped until it fits. */
export function fitBreaking(greeting: string, parts: BriefPart[]): string {
  let keep = [...parts];
  for (const kind of DROP_ORDER) {
    if (!validateBreakingBrief(greeting, keep.map((p) => p.text).join(" ")).length) break;
    keep = keep.filter((p, i) => i === 0 || p.kind !== kind);
  }
  return keep.map((p) => p.text).join(" ");
}

const SYSTEM = `You write the brief at the top of a trip page, in Travis's voice: a well-travelled friend, plain and calm.

You get FACTS about a breaking event, most important first. Write at most three short, natural sentences, in the order of the FACTS: the first fact leads the first sentence. When the first fact is the impact at the traveler's airport, say the impact first and the cause after it ("MIA has 190+ cancellations and 640+ delays today after US strikes on Cuba closed Cuban airspace.").

Rules:
- Use only the FACTS. Do not add any fact: no new numbers, dates, places, names, times of day or causes. Say one thing caused another only if a fact says so.
- Keep every number and date exactly as written ("190+" stays "190+").
- Plain words: no colons or semicolons, no abbreviations (write "average", "minutes", "flight"), no flight numbers. An airport code from the FACTS ("MIA") is fine; don't add the airport's full name.
- No guesses, no advice, no greeting (it is added separately), no exclamation marks, no questions.
- At most ${MAX_WORDS - 4} words and ${SE_LINE_CHARS * MAX_LINES_SE - 30} characters in total. Leave out the least important fact rather than go over.

Reply with only the sentences.`;

// Same model and key as the other brief phrasing.
const MODEL = Deno.env.get("BRIEF_MODEL") ?? "claude-sonnet-5-5";
// deno-lint-ignore no-explicit-any
const NO_THINKING: any = /haiku/i.test(MODEL) ? { type: "disabled" } : { type: "between_tools" };

export type PhrasedBreaking = { text: string; source: "ai" | "template"; template: string; ai: string | null; errors: string[] };

/** Natural wording of the facts, checked; the template when the check fails. */
export async function phraseBreaking(greeting: string, facts: string[], template: string, firstName: string): Promise<PhrasedBreaking> {
  const base: PhrasedBreaking = { text: template, source: "template", template, ai: null, errors: [] };
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return { ...base, errors: ["no ANTHROPIC_API_KEY"] };
  // One try, then one retry told what the check refused.
  // deno-lint-ignore no-explicit-any
  const messages: any[] = [{ role: "user", content: `FACTS:\n${facts.map((f, i) => `${i + 1}. ${f}`).join("\n")}` }];
  let ai = "", errors: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const client = new Anthropic();
      const res = await client.messages.create({ model: MODEL, max_tokens: 160, thinking: NO_THINKING, system: SYSTEM, messages });
      ai = res.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim().replace(/^"|"$/g, "");
    } catch (e) {
      return { ...base, ai: ai || null, errors: [...errors, `ai call failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200)] };
    }
    errors = [...validateBreakingBrief(greeting, ai, facts), ...checkFacts(ai, facts, firstName)];
    if (!errors.length) return { text: ai, source: "ai", template, ai, errors: [] };
    messages.push({ role: "assistant", content: ai }, { role: "user", content: `That fails the check: ${errors.join("; ")}. Rewrite it shorter, same rules. Reply with only the sentences.` });
  }
  return { ...base, ai, errors };
}

/** Every number, date and name from the facts (the brief's own checks, without its length rules). */
export function checkFacts(text: string, facts: string[], firstName: string): string[] {
  const picked = facts.map((f) => ({ text: f }) as Candidate);
  return factCheck(text, picked, { firstName }).filter((e) => !/^too long|^more than 2 sentences|^dropped a hedge/.test(e));
}
