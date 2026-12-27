// Results-page cache (public.trip_cache): one row per source + inputs, each
// with its own expiry. A miss runs the source and stores the result without
// waiting for the write; concurrent misses for one key share a single run.
// Errors are never cached.

// deno-lint-ignore no-explicit-any
type Db = any;

const inflight = new Map<string, Promise<unknown>>();

export const HOUR = 3600;
export const DAY = 24 * HOUR;

/** Stable short hash for long keys (SHA-256, hex, first 32 chars). */
export async function hashKey(v: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));
  const d = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

export async function readCache<T>(db: Db, key: string): Promise<T | undefined> {
  try {
    const { data } = await db.from("trip_cache").select("value, expires_at").eq("key", key).maybeSingle();
    if (data && new Date(data.expires_at).getTime() > Date.now()) return data.value as T;
  } catch (e) {
    console.error("[trip-cache] read", key, String(e));
  }
  return undefined;
}

export function writeCache(db: Db, key: string, value: unknown, ttlSec: number): Promise<void> {
  return db
    .from("trip_cache")
    .upsert({ key, value, expires_at: new Date(Date.now() + ttlSec * 1000).toISOString(), created_at: new Date().toISOString() })
    .then(({ error }: { error: { message: string } | null }) => {
      if (error) console.error("[trip-cache] write", key, error.message);
    });
}

/**
 * Cached value for `key`, else run `fn` and store it for `ttlSec`.
 * `ok(v)` decides whether a result is worth caching (default: not null).
 * `hit` reports whether the cache answered (for timing logs).
 */
export async function cached<T>(
  db: Db,
  key: string,
  ttlSec: number,
  fn: () => Promise<T>,
  opts: { ok?: (v: T) => boolean; onWrite?: (p: Promise<void>) => void; hit?: (h: boolean) => void } = {},
): Promise<T> {
  const hit = await readCache<T>(db, key);
  if (hit !== undefined) {
    opts.hit?.(true);
    return hit;
  }
  opts.hit?.(false);
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = fn().then((v) => {
    if ((opts.ok ?? ((x: T) => x != null))(v)) {
      const w = writeCache(db, key, v, ttlSec);
      opts.onWrite?.(w);
    }
    return v;
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
