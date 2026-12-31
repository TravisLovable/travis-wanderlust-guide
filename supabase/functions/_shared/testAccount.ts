// Is this request from a test account (public.users.is_test)? Used to tag
// brief_logs rows so test page views are excluded and easy to clear.
// The gateway has already checked the JWT signature (verify_jwt is on).

/** The signed-in user's auth id from the Authorization header, or null (anon key, none, malformed). */
export function authUid(authHeader: string | null): string | null {
  try {
    const part = (authHeader ?? "").replace(/^Bearer\s+/i, "").split(".")[1];
    const p = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    return p?.role === "authenticated" && typeof p.sub === "string" ? p.sub : null;
  } catch {
    return null;
  }
}

// deno-lint-ignore no-explicit-any
type Db = { from: (t: string) => any };

/** True only when the user is marked as a test account. Any error → false (the row is logged untagged). */
export async function isTestUser(db: Db, uid: string | null): Promise<boolean> {
  if (!uid) return false;
  try {
    const { data } = await db.from("users").select("is_test").eq("auth_id", uid).maybeSingle();
    return data?.is_test === true;
  } catch {
    return false;
  }
}
