/** "(555) 555-0123" grouping for US/CA digits; as-you-type safe. */
export function formatPhoneDisplay(digits: string): string {
  const d = digits.replace(/\D/g, "");
  const core = d.slice(0, 10);
  const extra = d.slice(10);
  let formatted = core;
  if (core.length > 6) formatted = `(${core.slice(0, 3)}) ${core.slice(3, 6)}-${core.slice(6)}`;
  else if (core.length > 3) formatted = `(${core.slice(0, 3)}) ${core.slice(3)}`;
  return extra ? `${formatted} ${extra}` : formatted;
}

/**
 * A full number for display: "(555) 555-0123" for +1 (US/CA), else
 * "+44 7700900123". Never the raw "+1 5555550123".
 */
export function formatPhone(dialCode: string | null | undefined, digits: string | null | undefined): string {
  const d = (digits ?? "").replace(/\D/g, "");
  if (!d) return "";
  const code = (dialCode ?? "").trim();
  if (!code || code === "+1") return formatPhoneDisplay(d);
  return `${code} ${d}`;
}
