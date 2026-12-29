// CDC Travelers' Health data (src/data/cdcHealth.json, built by
// scripts/build-cdc-health.py). Lazy-loaded once (~130 KB).

import yfAreas from "@/data/yellowFeverAreas.json";

export type YellowFever = {
  cdcRecommendation: string | null;
  entryFromUS: string | null;
  entryFromRiskCountries: string | null;
  entryAll: string | null;
};
export type CdcCountry = {
  name: string;
  url: string;
  travelVaccines: string[];
  malaria: string | null;
  yellowFever: YellowFever | null;
};
export type CdcData = { _meta: { retrieved: string }; countries: Record<string, CdcCountry> };

let cache: Promise<CdcData> | null = null;
export const loadCdc = () =>
  (cache ??= import("@/data/cdcHealth.json").then((m) => m.default as unknown as CdcData));

/** CDC says a yellow fever vaccine is required to enter when coming from the US. */
export function yellowFeverRequiredFromUS(c: CdcCountry | null | undefined): boolean {
  const yf = c?.yellowFever;
  return !!yf && (/^Vaccine is required/i.test(yf.entryFromUS ?? "") || /^Vaccine is required for all/i.test(yf.entryAll ?? ""));
}

// Countries where the yellow fever rule is about areas inside the country,
// not entry (src/data/yellowFeverAreas.json, from the official lists). For
// these, CDC's "required for all arriving travelers" line is not used: a
// requirement is stated only for a destination on the high-risk list.

type AreaRule = {
  entry: string; entry_source: { name: string; url: string };
  area_rule: string; area_source: { name: string; url: string; list_url: string; as_of: string };
  municipalities: Record<string, Record<string, "high" | "very_high">>;
};
const AREAS = yfAreas as unknown as Record<string, AreaRule>;

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s*\(cd\)\s*$/, "").replace(/[^a-z0-9]+/g, " ").trim();

/** What applies to this traveler: an entry requirement, an area requirement (with the place), or nothing. */
export type YellowFeverRule =
  | { rule: "entry" }
  | { rule: "area"; place: string; level: "high" | "very_high"; source: string; url: string };

export function areaRuleFor(cc: string): AreaRule | null {
  return AREAS[cc.toUpperCase()] ?? null;
}

/** The destination on the country's high-risk list: city + department from the address ("Leticia, Amazonas, Colombia"). */
export function highRiskArea(cc: string, name: string, address: string): { place: string; level: "high" | "very_high" } | null {
  const a = areaRuleFor(cc);
  if (!a) return null;
  const parts = [name, ...address.split(",")].map((s) => s.trim()).filter(Boolean);
  const folded = parts.map(fold);
  for (const [dep, towns] of Object.entries(a.municipalities)) {
    const depHit = folded.some((p) => p === fold(dep) || p === fold(dep.replace(/^Archipiélago de /, "")));
    for (const [town, level] of Object.entries(towns)) {
      // The town must be named; the department alone is not enough (most departments mix risk levels).
      if (folded[0] === fold(town) && (depHit || parts.length < 3)) return { place: `${town}, ${dep}`, level };
    }
  }
  return null;
}

/** Yellow fever rule for a US traveler going to this place, or null when nothing is required. */
export function yellowFeverFor(c: CdcCountry | null | undefined, cc: string, place: { name: string; formatted_address: string }): YellowFeverRule | null {
  const a = areaRuleFor(cc);
  if (a) {
    const hit = highRiskArea(cc, place.name, place.formatted_address);
    return hit ? { rule: "area", ...hit, source: a.area_source.name, url: a.area_source.url } : null;
  }
  return yellowFeverRequiredFromUS(c) ? { rule: "entry" } : null;
}
