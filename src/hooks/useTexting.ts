import { useCallback, useEffect, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { textsConnected, type LinkText } from "@/lib/texting";

/**
 * Texting state for the signed-in user, plus the two actions around turning
 * texts on: getting a pre-filled link text (no trip needed) and noticing when
 * the user comes back from Messages so the app shows the new state.
 */
export function useTexting() {
  const { user, userProfile, updateProfile } = useAuth();
  const connected = textsConnected(userProfile);

  const refresh = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase.from("users").select("*").eq("auth_id", user.id).maybeSingle();
    if (data) updateProfile(data);
  }, [user, updateProfile]);

  // After "Text Travis": re-read the profile when the app is visible again, and
  // a couple more times in case the text is still on its way.
  const armed = useRef(false);
  useEffect(() => {
    const timers: number[] = [];
    const onBack = () => {
      if (document.visibilityState !== "visible" || !armed.current) return;
      armed.current = false;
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
  const watchForReturn = useCallback(() => {
    armed.current = true;
  }, []);

  /** A link text not tied to a trip (homepage). Null if already connected or on error. */
  const linkText = useCallback(async (): Promise<LinkText | null> => {
    const { data, error } = await supabase.functions.invoke("watch-trip", { body: { link_only: true } });
    if (error || !data) return null;
    if (data.linked) {
      refresh();
      return null;
    }
    return data.text ?? null;
  }, [refresh]);

  return { connected, refresh, watchForReturn, linkText };
}
