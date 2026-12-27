import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { smsHref, textsConnected, type LinkText } from "@/lib/texting";

// One link text per session, fetched ahead of time so "Monitor this trip" can
// open Messages in the same tap (a link opened after a network wait can be
// blocked). Codes last 7 days server-side; reuse one for up to 6.
const CACHE_KEY = "travis.linkText";
const MAX_AGE_MS = 6 * 24 * 3600_000;
type Cached = LinkText & { code: string; userId: string; at: number };
let inFlight: Promise<Cached | null> | null = null; // one request even if several parts of the page ask

function readCache(userId: string): Cached | null {
  try {
    const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) ?? "null") as Cached | null;
    return c && c.userId === userId && Date.now() - c.at < MAX_AGE_MS ? c : null;
  } catch {
    return null;
  }
}

/**
 * Texting state for the signed-in user. Texts off: a link text is ready ahead
 * of time; `openMessages()` opens Messages with it pre-filled (sending it turns
 * texts on, consent recorded server-side), and the app re-reads the profile
 * when the user comes back.
 */
export function useTexting() {
  const { user, userProfile, updateProfile } = useAuth();
  const connected = textsConnected(userProfile);
  // After STOP, Travis ignores everything but START, so that's the text to send.
  const optedOut = !!userProfile?.sms_opted_out_at;
  const [link, setLink] = useState<Cached | null>(() => (user ? readCache(user.id) : null));

  const refresh = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase.from("users").select("*").eq("auth_id", user.id).maybeSingle();
    if (data) updateProfile(data);
  }, [user, updateProfile]);

  const fetchLink = useCallback(async (): Promise<Cached | null> => {
    if (!user) return null;
    const cached = readCache(user.id);
    if (cached) return cached;
    inFlight ??= (async () => {
      const { data, error } = await supabase.functions.invoke("watch-trip", { body: { link_only: true } });
      if (error || !data) return null;
      if (data.linked) {
        refresh();
        return null;
      }
      const code = String(data.text?.body ?? "").match(/\bref ([A-Z0-9]{6})\b/i)?.[1];
      if (!data.text?.number || !code) return null;
      const c: Cached = { number: data.text.number, body: data.text.body, code, userId: user.id, at: Date.now() };
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(c));
      return c;
    })().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }, [user, refresh]);

  // Texts off: have a link text ready before the user taps anything.
  useEffect(() => {
    if (!user || connected) return;
    let cancelled = false;
    fetchLink().then((c) => !cancelled && setLink(c));
    return () => {
      cancelled = true;
    };
  }, [user, connected, fetchLink]);

  // After Messages opens: re-read the profile when the app is visible again,
  // and a couple more times in case the text is still on its way.
  const armed = useRef(false);
  useEffect(() => {
    const timers: number[] = [];
    const onBack = () => {
      if (document.visibilityState !== "visible" || !armed.current) return;
      armed.current = false;
      sessionStorage.removeItem(CACHE_KEY); // the code may now be used
      refresh();
      timers.push(window.setTimeout(refresh, 5000), window.setTimeout(refresh, 15000));
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [refresh]);

  /** Open Messages with the first text pre-filled. Call from the tap itself when `link` is ready. */
  const openMessages = useCallback((text: LinkText) => {
    armed.current = true;
    window.location.href = smsHref(text.number, optedOut ? "START" : text.body);
  }, [optedOut]);

  /** Open Messages, fetching a link text first if none is ready yet. */
  const finishSetup = useCallback(async () => {
    const c = link ?? (await fetchLink());
    if (c) openMessages(c);
  }, [link, fetchLink, openMessages]);

  return { connected, optedOut, link, refresh, openMessages, finishSetup };
}
