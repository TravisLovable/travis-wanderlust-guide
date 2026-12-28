import { assert, assertEquals } from "jsr:@std/assert@1";
import { type CaArea, canadaCountryWording, canadaWording, exceptNames, matchCanadaAreas, parseCanadaAdvisories } from "./canadaAdvice.ts";

// Real travel.gc.ca advisories (Dec 2026), trimmed to the fields used.
const data = (c: string) => JSON.parse(Deno.readTextFileSync(new URL(`./testdata/canada/${c}.json`, import.meta.url)));
const areas = (c: string): CaArea[] => {
  const d = data(c);
  return parseCanadaAdvisories(d.eng.advisories, d["advisory-state"], d.eng.name).areas;
};
const hits = (c: string, ...places: string[]) =>
  matchCanadaAreas(areas(c), places).map((h) => `${h.tier}:${h.partial ? "parts of " : ""}${h.place}${h.dot ? "" : " (no dot)"}${h.carveOut ? " (carve-out)" : ""}`);

Deno.test("parse: country reason, list areas with their exclusions", () => {
  const d = data("mx");
  const r = parseCanadaAdvisories(d.eng.advisories, 1, "Mexico");
  assertEquals(r.reason, "high levels of criminal activity and kidnapping");
  const g = r.areas.find((a) => a.name === "Guerrero")!;
  assertEquals([g.tier, g.partial, g.except], ["non_essential", false, ["the cities of Ixtapa/Zihuatanejo only if accessed by air"]]);
  assertEquals(g.reason, "high levels of violence and organized crime");
  assertEquals(r.areas.find((a) => a.name === "Guanajuato")?.partial, true); // "in all areas south of … 45D"
  assertEquals(r.areas.find((a) => a.name === "Chiapas")?.except.length, 3); // nested "excluding:" list
});

Deno.test("parse: lead-ins aren't places; nested items can be areas", () => {
  const co = areas("co");
  assertEquals(co.find((a) => a.name === "Chocó" && a.tier === "all")?.except, ["Bahía Solano", "Capurganá", "Nuquí"]);
  assert(!co.some((a) => /^the following/i.test(a.name)));
  assert(co.some((a) => a.name === "Nuquí" && a.tier === "non_essential")); // "the following towns in Chocó:" → its items
  const th = areas("th");
  assert(th.some((a) => a.name === "Hat Yai city" && a.tier === "all")); // under "southern Songkhla province:"
});

Deno.test("parse: inline areas, 'includes all of', 'excludes' paragraphs, abbreviations", () => {
  const ind = areas("in");
  assertEquals(ind.find((a) => a.name === "Manipur")?.tier, "non_essential");
  assertEquals(ind.find((a) => /Jammu and Kashmir/.test(a.name))?.except, ["the Union Territory of Ladakh"]);
  assertEquals(ind.find((a) => a.name === "Rajasthan")?.partial, true); // "within 10 km of the border with Pakistan in the following states"
  const eg = areas("eg");
  assert(eg.some((a) => a.name === "Governorate of North Sinai" && !a.partial));
  assert(eg.some((a) => /north of St\. Catherine/.test(a.name))); // not cut at "St."
});

Deno.test("parse: no regional advisories", () => {
  assertEquals(areas("jp"), []);
  assertEquals(areas("af"), []);
});

Deno.test("match: Mexico, with Canada's exclusions", () => {
  assertEquals(hits("mx", "Acapulco de Juárez", "Guerrero"), ["non_essential:Guerrero"]);
  assertEquals(hits("mx", "Zihuatanejo", "Guerrero"), []); // excluded (by air)
  assertEquals(hits("mx", "Ciudad Juárez", "Chihuahua"), ["non_essential:Chihuahua"]);
  assertEquals(hits("mx", "Chihuahua", "Chihuahua"), []); // "excluding Chihuahua City"
  assertEquals(hits("mx", "Monterrey", "Nuevo León"), []); // "excluding the Monterrey Metropolitan Area"
  assertEquals(hits("mx", "Mazatlán", "Sinaloa"), ["non_essential:Sinaloa (carve-out)"]); // only parts of Mazatlán are excluded
  assertEquals(hits("mx", "León", "Guanajuato"), ["non_essential:parts of Guanajuato (no dot)"]); // not "Nuevo León"
  assertEquals(hits("mx", "Palenque", "Chiapas"), []);
  assertEquals(hits("mx", "Mexico City", "Ciudad de México"), []);
  assertEquals(hits("mx", "Cancún", "Quintana Roo"), []);
});

Deno.test("match: Colombia, cities named on their own, the stricter line wins", () => {
  assertEquals(hits("co", "Medellín", "Antioquia"), ["non_essential:parts of Antioquia (no dot)"]);
  assertEquals(hits("co", "Cali", "Valle del Cauca"), []);
  assertEquals(hits("co", "Buenaventura", "Valle del Cauca"), ["all:Buenaventura"]);
  assertEquals(hits("co", "Cúcuta", "Norte de Santander"), ["non_essential:Cúcuta"]); // excluded from "all", listed as non-essential
  assertEquals(hits("co", "Nuquí", "Chocó"), ["non_essential:Nuquí"]);
  assertEquals(hits("co", "Quibdó", "Chocó"), ["all:Chocó"]);
  assertEquals(hits("co", "Popayán", "Cauca"), ["non_essential:Popayán"]);
  assertEquals(hits("co", "Bogotá", "Bogota"), []);
});

Deno.test("match: Thailand, Egypt, India, Philippines", () => {
  assertEquals(hits("th", "Hat Yai", "Songkhla"), ["all:Hat Yai"]);
  assertEquals(hits("th", "Bangkok"), []);
  assertEquals(hits("eg", "Arish", "North Sinai"), ["all:North Sinai"]);
  assertEquals(hits("eg", "Cairo", "Cairo Governorate"), []);
  assertEquals(hits("in", "Srinagar", "Jammu and Kashmir"), ["all:Jammu and Kashmir"]);
  assertEquals(hits("in", "Leh", "Ladakh"), []);
  assertEquals(hits("in", "Jaipur", "Rajasthan"), ["all:parts of Rajasthan (no dot)"]);
  assertEquals(hits("ph", "Davao City", "Davao del Sur"), []); // "excluding Davao City"
  assertEquals(hits("ph", "General Luna", "Surigao del Norte"), ["non_essential:Surigao del Norte"]);
});

Deno.test("excluded names: lists, slashes, qualifiers", () => {
  assertEquals(exceptNames("the cities of Hermosillo, Guaymas/San Carlos and Puerto Peñasco"), ["Hermosillo", "Guaymas", "San Carlos", "Puerto Peñasco"]);
  assertEquals(exceptNames("the city of Tampico only if accessed by air or sea"), ["Tampico"]);
  assertEquals(exceptNames("the Port of Tumaco and the city of Buenaventura"), ["Tumaco", "Buenaventura"]);
});

Deno.test("wording: areas and the whole country", () => {
  const [g] = matchCanadaAreas(areas("mx"), ["Acapulco de Juárez", "Guerrero"]);
  assertEquals(canadaWording(g), {
    headline: "The Canadian government advises against non-essential travel to Guerrero",
    short: "Canadian government advises against non-essential travel to Guerrero",
    body: "The Canadian government advises against non-essential travel to Guerrero, excluding the cities of Ixtapa/Zihuatanejo only if accessed by air.",
    why: "The Canadian government points to high levels of violence and organized crime.",
  });
  const [m] = matchCanadaAreas(areas("mx"), ["Mazatlán", "Sinaloa"]);
  assert(canadaWording(m).body.endsWith(" It makes exceptions for parts of Mazatlán."));
  const af = data("af");
  const w = canadaCountryWording(af["advisory-state"], "Afghanistan", "the volatile security situation")!;
  assertEquals([w.tier, w.headline], ["all", "The Canadian government advises against all travel to Afghanistan"]);
  assertEquals(canadaCountryWording(2, "Haiti", null)?.headline, "The Canadian government advises against non-essential travel to Haiti");
  assertEquals(canadaCountryWording(1, "Mexico", null), null);
  assertEquals(canadaCountryWording(0, "Japan", null), null);
});
