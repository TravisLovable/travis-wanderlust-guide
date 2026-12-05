/**
 * English country name ⇄ ISO 3166-1 alpha-2, built from the runtime's CLDR data
 * (current codes only; retired aliases like DD/YU/ZR are skipped).
 */
const norm = (s: string) =>
  s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, "and").replace(/[^a-z]/g, "");

let byName: Map<string, string> | null = null;

function table(): Map<string, string> {
  if (byName) return byName;
  byName = new Map();
  const dn = new Intl.DisplayNames(["en"], { type: "region" });
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of A)
    for (const b of A) {
      const c = a + b;
      let n: string | undefined;
      try {
        n = dn.of(c);
        if (!n || n === c || new Intl.Locale("und-" + c).maximize().region !== c) continue;
      } catch {
        continue;
      }
      byName.set(norm(n), c);
    }
  for (const [n, c] of Object.entries({
    "united states of america": "US",
    usa: "US",
    uk: "GB",
    "great britain": "GB",
    "south korea": "KR",
    russia: "RU",
    "czech republic": "CZ",
    turkey: "TR",
  }))
    byName.set(norm(n), c);
  return byName;
}

/** "United States" | "US" | "us" → "US"; unknown → null. */
export function toCountryCode(nameOrCode: string | null | undefined): string | null {
  if (!nameOrCode) return null;
  const t = nameOrCode.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return table().get(norm(t)) ?? null;
}
