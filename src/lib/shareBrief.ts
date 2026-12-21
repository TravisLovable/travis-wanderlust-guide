import { supabase } from "@/integrations/supabase/client";

/** Public site for share links (the iOS app runs on capacitor://localhost). */
export const SITE_URL = (import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined) || "https://poweredbytravis.netlify.app";

export type SharePayload = {
  destination_name: string;
  country_name: string | null;
  country_code: string | null;
  start_date: string;
  end_date: string;
  brief_text: string;
  passport_label: string | null;
  checked_at: string | null;
};

/** Create the link, then open the share sheet (or copy the link). */
export async function shareBrief(p: SharePayload): Promise<"shared" | "copied" | "failed"> {
  const { data, error } = await supabase.functions.invoke("share-brief", { body: p });
  if (error || !data?.id) return "failed";
  const url = `${SITE_URL}/share/${data.id}`;
  const title = `${p.destination_name} trip brief`;
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      // The link goes inside the text (no separate url): iOS "Copy" copies
      // only the text when both are given, which dropped the link.
      await navigator.share({ title, text: `${title} from Travis: ${url}` });
      return "shared";
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return "shared"; // they closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    window.prompt("Copy this link", url);
    return "copied";
  }
}
