// How a form's window is said, the same on the Entry card and in the brief.
// An identical copy lives at src/lib/formWindow.ts (the app can't import from
// supabase/); formWindow_test.ts checks the two stay the same.

/** "7 days" for a whole number of days (2 or more), else "72 hours"/"1 hour". */
export function spanText(hours: number): string {
  if (hours >= 48 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}

/** The travel condition from the data, e.g. "by air only". */
export function conditionText(r: { air_only: boolean }): string | null {
  return r.air_only ? "by air only" : null;
}
