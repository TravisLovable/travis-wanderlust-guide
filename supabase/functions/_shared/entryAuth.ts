// The name of each country's online travel authorization (the permit some
// passports need instead of a visa), so the Entry card and the brief call it
// the same thing. The data feed's label only says that one is needed, and its
// wording varies ("eTA" for the UK, whose scheme is the ETA). Names are the
// schemes' own, from each government's site (domain noted). The app keeps an
// identical copy in src/lib/entryAuth.ts.

const NAMES: Record<string, string> = {
  US: "ESTA", // esta.cbp.dhs.gov
  CA: "eTA", // canada.ca
  GB: "ETA", // gov.uk/eta
  AU: "ETA", // immi.homeaffairs.gov.au
  NZ: "NZeTA", // immigration.govt.nz
  KR: "K-ETA", // k-eta.go.kr
  LK: "ETA", // eta.gov.lk
  KE: "eTA", // etakenya.go.ke
  IL: "ETA-IL", // israel-entry.piba.gov.il
};

/** Does this entry label mean an online travel authorization (not a visa)? */
export function isTravelAuth(label: string | null | undefined): boolean {
  return /\be-?ta\b|\besta\b|\betias\b|nzeta|k-eta|electronic travel auth/i.test(label ?? "");
}

/** The scheme's name for this destination, or the generic "ETA". */
export function travelAuthName(countryCode: string | null | undefined): string {
  return NAMES[(countryCode ?? "").toUpperCase()] ?? "ETA";
}

/** The label to show: "ESTA required" for a travel authorization; anything else unchanged. */
export function entryDocLabel(label: string | null | undefined, countryCode: string | null | undefined): string | null {
  if (!label) return label ?? null;
  return isTravelAuth(label) ? `${travelAuthName(countryCode)} required` : label;
}

/** The Entry card headline for a travel-authorization label: the source's name
 *  ("ESTA required") as is, or named from the destination when given. */
export function travelAuthHeadline(label: string | null | undefined, countryCode: string | null | undefined): string {
  return countryCode || !/ required$/i.test(label ?? "") ? `${travelAuthName(countryCode)} required` : String(label);
}
