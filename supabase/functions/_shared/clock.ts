// The current time for Ground's checks. Real time in production; the golden
// events suite (golden/) replays past disruptions at their own time.

let fixed: Date | null = null;

export const now = (): Date => (fixed ? new Date(fixed) : new Date());
export const nowMs = (): number => now().getTime();
/** UTC date, "2026-12-28". */
export const todayUtc = (): string => now().toISOString().slice(0, 10);

/** Tests only: pin the clock (null to release). */
export function setClock(d: Date | string | null): void {
  fixed = d == null ? null : new Date(d);
}
