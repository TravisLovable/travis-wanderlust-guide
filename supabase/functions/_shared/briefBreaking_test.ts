import { assert, assertEquals } from "jsr:@std/assert@1";
import { checkFacts, fitBreaking, lines, MAX_LINES_SE, validateBreakingBrief } from "./briefBreaking.ts";

const G = "Evening, Test.";
const facts = [
  "U.S. F-35 airstrikes on Cuban naval shipyard in Havana, Dec 28 (reported by NBC News and CBS News).",
  "Reported with it: triggered FAA airspace closure.",
  "Miami International Airport has 190+ cancellations and 640+ delays today, with the FAA Cuba airspace closure.",
  "The US advisory for Colombia is unchanged.",
];

Deno.test("brief limits: 40 words, 3 sentences, 5 lines on an iPhone SE", () => {
  const good = "The US struck a Cuban naval shipyard on Dec 28. Miami's airport has 190+ cancellations and 640+ delays today. The US advisory for Colombia is unchanged.";
  assertEquals(validateBreakingBrief(G, good, facts), []);
  assert(lines(`${G} ${good}`) <= MAX_LINES_SE);
  // The Dec 28 brief as shipped in #138: colons, a semicolon, abbreviations, a flight number, 8 lines.
  const old = "U.S. F-35 airstrikes on Cuban naval shipyard in Havana on Dec 28. FAA Cuba airspace closure: 190+ cancellations and 640+ delays at MIA today. US Embassy Colombia posted a demonstration alert on Dec 28; Air France Flt 90 potential threat: 73-min ground stop, avg 41-min delay at MIA.";
  const why = validateBreakingBrief(G, old, facts).join(" | ");
  for (const w of ["words", "lines", "colon", "abbreviation", "flight number"]) assert(why.includes(w), `${w}: ${why}`);
  assert(validateBreakingBrief(G, "One. Two. Three. Four.").some((e) => e.includes("sentences")));
});

Deno.test("brief: a time of day the facts don't state is refused", () => {
  assert(validateBreakingBrief(G, "The US struck a Cuban naval shipyard overnight.", facts).some((e) => e.includes("overnight")));
});

Deno.test("brief: over the limits, the lowest-priority sentence goes (destination, then scale; the story stays)", () => {
  const parts = [
    { kind: "story" as const, text: "U.S. F-35 airstrikes on Cuban naval shipyard in Havana were reported on Dec 28." },
    { kind: "scale" as const, text: "Miami's airport has 190+ cancellations and 640+ delays today." },
    { kind: "destination" as const, text: "The US advisory for Colombia is unchanged." },
  ];
  const b = fitBreaking(G, parts);
  assertEquals(b, `${parts[0].text} ${parts[1].text}`);
  assertEquals(validateBreakingBrief(G, b), []);
  // Short enough: all three.
  const short = [{ ...parts[0], text: "The US struck a Cuban naval shipyard on Dec 28." }, parts[1], parts[2]];
  assertEquals(fitBreaking(G, short), short.map((p) => p.text).join(" "));
});

Deno.test("brief: the natural wording keeps to the facts", () => {
  assertEquals(checkFacts("The US struck a Cuban naval shipyard in Havana on Dec 28. Miami's airport has 190+ cancellations and 640+ delays today.", facts, "Test"), []);
  assert(checkFacts("Miami's airport has 300+ cancellations today.", facts, "Test").some((e) => e.includes("300")));
  assert(checkFacts("Flights to Bogotá are cancelled.", facts, "Test").some((e) => e.includes("Bogot")));
});
