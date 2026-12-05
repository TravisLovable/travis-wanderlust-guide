// CDC Travelers' Health data (src/data/cdcHealth.json, built by
// scripts/build-cdc-health.py). Lazy-loaded once (~130 KB).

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
