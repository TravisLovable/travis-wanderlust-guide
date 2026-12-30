import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTexting } from "@/hooks/useTexting";
import { MonitorToggle } from "./MonitorToggle";

/**
 * Settings: "Texts from Travis". Off pauses every trip text (like texting STOP);
 * on turns them back on. Kept in step with STOP/START by text: the switch reads
 * the same profile fields those texts change. After a STOP by text, turning it
 * on opens Messages with START (only START lifts a STOP).
 */
export function TextingSwitch() {
  const { userProfile } = useAuth();
  const { connected, optedOut, link, refresh, openMessages } = useTexting();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const phone = userProfile?.phone_e164 as string | null | undefined;

  const change = async (on: boolean) => {
    setError(null);
    // Never opted in: the first text is the opt-in. Open it inside this tap.
    if (on && !optedOut && !connected && link) return openMessages(link);
    setBusy(true);
    const { data, error: e } = await supabase.functions.invoke<{ on: boolean; text?: { number: string; body: string } }>(
      "watch-trip",
      { body: { set_texting: { on } } },
    );
    setBusy(false);
    if (e || !data) return setError("Couldn't change texts. Try again.");
    if (data.text) return openMessages(data.text);
    await refresh();
  };

  const note = !phone
    ? "Add a phone number to get texts."
    : connected
      ? "Trip alerts and briefs by text. Turning this off pauses them for every trip; your trips stay saved."
      : optedOut
        ? "Off. Trip texts are paused. Turn on here, or text START to Travis."
        : "Off until your first text to Travis arrives.";

  return (
    <div style={{ padding: "10px 12px" }}>
      <div className="flex items-center justify-between gap-3">
        <span className="font-travis" style={{ fontSize: 15, color: "var(--ink)" }}>Texts from Travis</span>
        <MonitorToggle on={connected} onChange={(v) => void change(v)} label="Texts from Travis" disabled={busy || !phone} />
      </div>
      <div className="font-travis" style={{ fontSize: 12.5, color: error ? "var(--signal-warn)" : "var(--ink-3)", marginTop: 6, lineHeight: 1.45 }}>
        {error ?? note}
      </div>
    </div>
  );
}
