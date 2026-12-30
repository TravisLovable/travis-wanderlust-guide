// US (+1) numbers only during the beta: Travis texts from a US line. Plain
// logic (no React, no app imports) so it runs under `deno test`.

export const US_ONLY_MESSAGE = "Texts are available for US numbers during the beta.";

export type UsPhone =
  | { kind: "empty" }
  /** Still typing a US number. */
  | { kind: "partial"; national: string }
  /** A complete US number: 10 national digits, sent as +1 + national. */
  | { kind: "us"; national: string; e164: string }
  /** Another country's number (or not a US one): show US_ONLY_MESSAGE, send nothing. */
  | { kind: "non_us" };

/**
 * Reads what the traveler typed or pasted into a +1 phone field. Never cuts a
 * longer number down to 10 digits: "+44 7700 900123" pasted used to become
 * +1 (447) 700-9001, someone else's US number.
 */
export function parseUsPhone(raw: string | null | undefined): UsPhone {
  const s = String(raw ?? "").trim();
  if (!s) return { kind: "empty" };
  const plus = s.startsWith("+") || s.startsWith("00");
  let d = s.replace(/\D/g, "");
  if (s.startsWith("00")) d = d.slice(2);
  if (plus) {
    // An international number: only +1 is a US one.
    if (!d.startsWith("1")) return d.length ? { kind: "non_us" } : { kind: "empty" };
    d = d.slice(1);
  } else if (d.startsWith("1")) {
    // "1 212 555 2123": the country code, typed or mid-typing.
    if (d.length > 11) return { kind: "non_us" };
    d = d.slice(1);
  }
  if (!d) return { kind: "partial", national: "" };
  // A leading 0 is a trunk prefix elsewhere ("07700 900123"); US area codes start 2–9.
  if (/^[01]/.test(d)) return { kind: "non_us" };
  if (d.length > 10) return { kind: "non_us" };
  if (d.length < 10) return { kind: "partial", national: d };
  // North American numbering: the exchange starts 2–9 too.
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(d)) return { kind: "non_us" };
  return { kind: "us", national: d, e164: `+1${d}` };
}

/** A stored E.164 number that isn't +1 (a profile saved before the beta rule, e.g. "+447700900123"). */
export function isNonUsE164(e164: string | null | undefined): boolean {
  const s = String(e164 ?? "").trim();
  return !!s && s.startsWith("+") && !s.startsWith("+1");
}

/** A non-US number as typed, without the US "(555) 123-" grouping it picked up while typing. */
export function unformatted(raw: string): string {
  return raw.replace(/[()\-.\s]/g, "");
}
