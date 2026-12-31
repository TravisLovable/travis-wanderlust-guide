// Sign-in by email: catch typos before a code goes nowhere, and say plainly
// what went wrong when sending fails.

const DOMAINS = [
  "gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "icloud.com", "aol.com", "live.com", "me.com",
  "msn.com", "mac.com", "proton.me", "protonmail.com", "comcast.net", "att.net", "verizon.net",
  "yahoo.co.uk", "hotmail.co.uk", "btinternet.com", "googlemail.com", "ymail.com",
];

const SHAPE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

/** Edit distance with swaps (Damerau-Levenshtein, optimal string alignment). */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** "name@gmai" → "name@gmail.com"; null when the domain looks right or is unknown. */
export function suggestEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at < 1) return null;
  const user = e.slice(0, at), domain = e.slice(at + 1);
  if (!domain || DOMAINS.includes(domain)) return null;
  let best: string | null = null, bestD = Infinity;
  for (const d of DOMAINS) {
    // "gmai", "gmail", "gmail.c": a known domain cut short.
    const cut = domain.length >= 3 && d.startsWith(domain) ? 0.5 : Infinity;
    const dist = Math.min(cut, distance(domain, d));
    if (dist < bestD) [best, bestD] = [d, dist];
  }
  // Close enough to be a typo: 1 edit for short domains, 2 for longer ones.
  const limit = domain.length <= 6 ? 1 : 2;
  return best && bestD <= limit ? `${user}@${best}` : null;
}

export type EmailCheck = { ok: boolean; message: string | null; suggestion: string | null };

export function checkEmail(raw: string): EmailCheck {
  const e = raw.trim();
  const suggestion = suggestEmail(e);
  if (!e) return { ok: false, message: null, suggestion: null };
  if (!SHAPE.test(e)) return { ok: false, message: "That email address isn't complete. Check it and try again.", suggestion };
  return { ok: true, message: null, suggestion };
}

/** A clear message for a failed send, instead of the server's wording. */
export function sendErrorMessage(err: { message?: string; status?: number } | null | undefined, email: string): string {
  const m = String(err?.message ?? "");
  if (err?.status === 429 || /rate limit|only request this after|too many/i.test(m)) {
    return "Too many codes requested. Wait a minute, then try again.";
  }
  if (/invalid|validate email|unable to validate/i.test(m)) {
    return "That email address doesn't look right. Check it and try again.";
  }
  if (/sending|confirmation email|magic link|smtp/i.test(m)) {
    const s = suggestEmail(email);
    return s ? `We couldn't send a code to ${email.trim()}. Did you mean ${s}?` : `We couldn't send a code to ${email.trim()}. Check the address and try again.`;
  }
  if (/network|fetch|load failed|offline/i.test(m)) return "No connection. Check your internet and try again.";
  return "Couldn't send the code. Try again in a moment.";
}
