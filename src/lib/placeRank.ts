// Destination search order. The app sends no location bias (the traveler's own
// city or country must not push "Lisbon, Iowa" above Lisbon, Portugal). Google
// still favors places near the request, so prominence is added here: cities and
// countries before areas, widely visited cities before same-name towns. The app
// keeps an identical copy in src/lib/placeRank.ts.

/** A bias covering the whole world: Google then ranks by prominence, not by
 *  where the request (or the traveler) is. Without one it biases by IP. */
export const WORLD_BIAS = "rectangle:-85,-179.99|85,179.99";
export const WORLD_BOUNDS = { south: -85, west: -179.99, north: 85, east: 179.99 };

const TIER: Array<[string[], number]> = [
  [["locality", "postal_town", "country"], 0],
  [["administrative_area_level_1", "colloquial_area", "natural_feature", "archipelago", "administrative_area_level_2"], 1],
];

export function placeTier(types: string[] | undefined): number {
  for (const [names, tier] of TIER) if (types?.some((t) => names.includes(t))) return tier;
  return 2;
}

/** Widely visited cities, as "Name|Country" in Google's wording. Among places
 *  with the same name these come first: prominence Google doesn't report. */
const MAJOR = new Set([
  "New York|USA", "Los Angeles|USA", "Chicago|USA", "San Francisco|USA", "Miami|USA", "Las Vegas|USA",
  "Washington|USA", "Boston|USA", "Orlando|USA", "Honolulu|USA",
  "London|UK", "Edinburgh|UK", "Manchester|UK", "Birmingham|UK", "Dublin|Ireland",
  "Paris|France", "Nice|France", "Lisbon|Portugal", "Porto|Portugal", "Madrid|Spain", "Barcelona|Spain",
  "Rome|Italy", "Milan|Italy", "Venice|Italy", "Florence|Italy", "Naples|Italy",
  "Berlin|Germany", "Munich|Germany", "Amsterdam|Netherlands", "Brussels|Belgium", "Zurich|Switzerland",
  "Geneva|Switzerland", "Vienna|Austria", "Prague|Czechia", "Budapest|Hungary", "Athens|Greece",
  "Copenhagen|Denmark", "Stockholm|Sweden", "Oslo|Norway", "Reykjavík|Iceland", "Istanbul|Türkiye",
  "Moscow|Russia", "Cairo|Egypt", "Marrakesh|Morocco", "Cape Town|South Africa", "Dubai|United Arab Emirates",
  "Tokyo|Japan", "Kyoto|Japan", "Osaka|Japan", "Seoul|South Korea", "Bangkok|Thailand", "Singapore|Singapore",
  "Hong Kong|Hong Kong", "Sydney|Australia", "Melbourne|Australia", "Toronto|Canada", "Vancouver|Canada",
  "Montreal|Canada", "Mexico City|Mexico", "Cancún|Mexico", "Rio de Janeiro|Brazil", "Buenos Aires|Argentina",
]);

type Ranked = {
  types?: string[];
  description?: string;
  structured_formatting?: { main_text?: string; secondary_text?: string };
};

function parts(p: Ranked): { name: string; rest: string[] } {
  const name = p.structured_formatting?.main_text ?? p.description?.split(",")[0] ?? "";
  const sec = p.structured_formatting?.secondary_text ??
    (p.description ?? "").split(",").slice(1).join(",");
  return { name: name.trim(), rest: sec.split(",").map((x) => x.trim()).filter(Boolean) };
}

/** 0: a widely visited city; 1: "City, Country"; 2: "Town, State, Country" or deeper. */
export function prominence(p: Ranked): number {
  const { name, rest } = parts(p);
  if (rest.length && MAJOR.has(`${name}|${rest[rest.length - 1]}`)) return 0;
  return rest.length <= 1 ? 1 : 2;
}

/** Cities and countries first (widely visited cities, then "City, Country", then
 *  deeper), then regions and areas, then the rest; Google's order otherwise. */
export function rankDestinations<T extends Ranked>(list: T[]): T[] {
  return list
    .map((p, i) => ({ p, i, t: placeTier(p.types), m: prominence(p) }))
    .sort((a, b) => a.t - b.t || (a.t === 0 ? a.m - b.m : 0) || a.i - b.i)
    .map((x) => x.p);
}
