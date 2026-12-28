// Shared by the scheduled Ground feeds (US embassy alerts, Canada): an
// HTTP/1.1-only client, and a short record of why a read failed.

/**
 * A fetch error in full, with its underlying causes: "TypeError: error
 * sending request … ← Error: connection reset by peer". Up to 1,000 characters.
 */
export function errorChain(err: unknown, max = 1000): string {
  const parts: string[] = [];
  let e: unknown = err;
  for (let depth = 0; e != null && depth < 5; depth++) {
    const x = e as { name?: string; message?: string; code?: string; cause?: unknown };
    const msg = typeof e === "object" ? (x.message ?? String(e)) : String(e);
    parts.push(`${x.name ?? "Error"}${typeof x.code === "string" && x.code ? ` [${x.code}]` : ""}: ${msg}`);
    e = typeof e === "object" ? x.cause : null;
  }
  return parts.join(" ← ").slice(0, max);
}

export function failureReason(status: number | null, contentType: string | null, body: string | null, err?: unknown): string {
  if (err) return errorChain(err);
  const title = body ? (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? "").replace(/\s+/g, " ").trim().slice(0, 80) : "";
  const what = status != null && (status < 200 || status >= 300) ? `HTTP ${status}` : "not a feed";
  return [`${what} ${contentType ?? "no content type"}`.trim(), title].filter(Boolean).join(": ").slice(0, 200);
}

/**
 * An HTTP client limited to HTTP/1.1. The US embassies' host (Amazon CloudFront)
 * resets HTTP/2 requests from Supabase's servers with a protocol error, while
 * the same request works elsewhere. Null when the runtime can't make one (then
 * the default client is used, and the error says so).
 */
let http1: { client: Deno.HttpClient | null; note: string } | null = null;
export function http1Client(): { client: Deno.HttpClient | null; note: string } {
  if (http1) return http1;
  try {
    if (typeof Deno?.createHttpClient !== "function") throw new Error("createHttpClient not available");
    http1 = { client: Deno.createHttpClient({ http1: true, http2: false }), note: "via HTTP/1.1" };
  } catch (e) {
    http1 = { client: null, note: `via default client (no HTTP/1.1 client: ${String((e as Error)?.message ?? e).slice(0, 120)})` };
  }
  return http1;
}
