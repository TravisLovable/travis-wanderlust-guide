import { assertEquals } from "jsr:@std/assert@1";
import { placeTier, rankDestinations, WORLD_BIAS } from "./placeRank.ts";

const p = (id: string, ...types: string[]) => ({ place_id: id, types });

Deno.test("destination order: cities and countries before areas, Google's order kept inside each", () => {
  const out = rankDestinations([
    p("paris-15e", "sublocality", "political"),
    p("paris", "locality", "political"),
    p("ile-de-france", "administrative_area_level_1", "political"),
    p("paris-tx", "locality", "political"),
    p("france", "country", "political"),
  ]);
  assertEquals(out.map((x) => x.place_id), ["paris", "paris-tx", "france", "ile-de-france", "paris-15e"]);
});

Deno.test("destination order: unknown types go last; nothing is dropped", () => {
  assertEquals(placeTier(undefined), 2);
  assertEquals(placeTier(["natural_feature"]), 1);
  assertEquals(rankDestinations([p("a"), p("b", "locality")]).map((x) => x.place_id), ["b", "a"]);
});

const q = (main: string, sec: string) => ({
  place_id: `${main}, ${sec}`,
  types: ["locality", "political"],
  structured_formatting: { main_text: main, secondary_text: sec },
});

Deno.test("Lisbon (as Google returned it from Tampa): Lisbon, Portugal comes first", () => {
  const out = rankDestinations([q("Lisbon", "IA, USA"), q("Lisbon", "ND, USA"), q("Lisbon", "ME, USA"), q("Lisbon", "OH, USA"), q("Lisbon", "Portugal")]);
  assertEquals(out[0].place_id, "Lisbon, Portugal");
  assertEquals(out.slice(1).map((x) => x.place_id), ["Lisbon, IA, USA", "Lisbon, ND, USA", "Lisbon, ME, USA", "Lisbon, OH, USA"]);
});

Deno.test("Paris from London, and New York: the real city comes first", () => {
  assertEquals(rankDestinations([q("Paris", "TX, USA"), q("Paris", "TN, USA"), q("Paris", "France"), q("Paris", "KY, USA")])[0].place_id, "Paris, France");
  assertEquals(rankDestinations([q("New York", "Lincolnshire, UK"), q("New York", "NY, USA")])[0].place_id, "New York, NY, USA");
  assertEquals(rankDestinations([q("London", "ON, Canada"), q("London", "UK")])[0].place_id, "London, UK");
});

Deno.test("no location bias: the world-wide rectangle, never the US center or the traveler's IP", () => {
  assertEquals(WORLD_BIAS.startsWith("rectangle:-85,"), true);
  const fn = Deno.readTextFileSync(new URL("../google-places-autocomplete/index.ts", import.meta.url));
  assertEquals(/location=39\.8283|radius=2500000/.test(fn), false);
  assertEquals(fn.includes("locationbias=${WORLD_BIAS}"), true);
});

Deno.test("the app's copy of the ranking is identical", () => {
  const a = Deno.readTextFileSync(new URL("./placeRank.ts", import.meta.url));
  const b = Deno.readTextFileSync(new URL("../../../src/lib/placeRank.ts", import.meta.url));
  assertEquals(a, b);
});
