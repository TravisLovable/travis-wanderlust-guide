/**
 * Where to land after sign-in (and onboarding, for new accounts): set by
 * "Sign in to check" on a results or shared page, taken when onboarding
 * finishes. Kept for 30 minutes so an abandoned sign-in can't redirect later.
 */
const KEY = "travis.returnTo";
const TTL_MS = 30 * 60_000;

export function setReturnTo(path: string) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() }));
  } catch { /* private mode */ }
}

export function takeReturnTo(): string | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    sessionStorage.removeItem(KEY);
    return v && typeof v.path === "string" && v.path.startsWith("/") && Date.now() - v.at < TTL_MS ? v.path : null;
  } catch {
    return null;
  }
}
