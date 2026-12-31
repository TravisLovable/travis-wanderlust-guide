// Signed-out home: one example trip, labeled as such, so nobody mistakes it
// for monitoring that's running. It states no entry facts (those depend on the
// passport), only what Travis would watch.

export const EXAMPLE_TRIP = {
  key: "example",
  badge: "Example",
  flag: "🇵🇹",
  title: "Lisbon, Portugal",
  meta: "Example trip",
  status: "Entry rules, strikes, weather, flights",
} as const;

/** The list heading's count: none signed out (the example isn't a monitored trip). */
export function monitoringCount(a: { signedIn: boolean; busy: boolean; trips: number }): number {
  return !a.signedIn || a.busy ? 0 : a.trips;
}
