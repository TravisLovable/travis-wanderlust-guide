// Airport codes that changed. Every code we read (typed, texted, a boarding
// pass, AeroDataBox, FAA, CBP) goes through canonicalIata, so the old and new
// codes are one airport everywhere; lookups that find nothing under the new
// code retry the old one (airlines and data feeds can lag a change).
//
// Add a pair only with an official source for the change.

/** Former IATA code → current code. */
export const FORMER_CODES: Readonly<Record<string, string>> = {
  // Palm Beach International → President Donald J. Trump International (flydjt.org/about/name-change-faqs; IATA change Aug 18, 2026)
  PBI: "DJT",
  // Manas, Bishkek (IATA notice of May 9, 2025; in effect August 2025)
  FRU: "BSZ",
  // Chișinău (airport notice; in effect Jan 18, 2024)
  KIV: "RMO",
  // Astana (2020; OurAirports lists TSE as the former code)
  TSE: "NQZ",
};

/** The current code for any code, old or new ("pbi" → "DJT"). */
export function canonicalIata(code: string): string {
  const c = code.trim().toUpperCase();
  return FORMER_CODES[c] ?? c;
}

/** The current code first, then its former codes: try them in this order. */
export function codeVariants(code: string): string[] {
  const c = canonicalIata(code);
  return [c, ...Object.keys(FORMER_CODES).filter((k) => FORMER_CODES[k] === c)];
}

/** Old and new codes are the same airport. */
export const sameAirport = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && canonicalIata(a) === canonicalIata(b);

/** "Palm Beach (PBI)" → "Palm Beach (DJT)": codes in parentheses. */
export const canonicalLabel = (label: string): string => label.replace(/\(([A-Za-z]{3})\)/g, (_m, c: string) => `(${canonicalIata(c)})`);

/**
 * AeroDataBox JSON with airport codes made current: every `iata` inside an
 * `airport` object. Airline codes (also `iata`) are left alone.
 */
export function canonicalAirports<T>(x: T, inAirport = false): T {
  if (Array.isArray(x)) return x.map((v) => canonicalAirports(v, inAirport)) as T;
  if (x && typeof x === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
      out[k] = k === "iata" && inAirport && typeof v === "string" ? canonicalIata(v) : canonicalAirports(v, k === "airport");
    }
    return out as T;
  }
  return x;
}
