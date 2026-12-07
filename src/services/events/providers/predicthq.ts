import { supabase } from "@/integrations/supabase/client";
import type { EventProvider, EventQuery, TravisEvent } from "../types";

// Provider — PredictHQ, via the `predicthq-events` Edge Function
// (PREDICTHQ_TOKEN stays server-side). Product rule: ONLY sporting events and
// festivals, with a crowd-size floor applied server-side so club nights and
// small parties are excluded. Works anywhere we have coordinates.

type Row = {
  id?: string;
  title?: string;
  category?: string;
  startDate?: string;
  endDate?: string;
  venue?: string;
  attendance?: number | null;
};

/**
 * Match listings read "League Cup - 1st Round - Bangkok vs Buriram United".
 * Show the teams as the title and the competition on the detail line, so the
 * part that matters isn't truncated.
 */
function splitTitle(title: string, category: string): { title: string; category: string } {
  const parts = title.split(" - ").map((p) => p.trim()).filter(Boolean);
  if (category === "Sports" && parts.length >= 2 && / vs\.? /i.test(parts[parts.length - 1])) {
    return { title: parts[parts.length - 1], category: `Sports · ${parts[0]}` };
  }
  return { title, category };
}

export const predicthqProvider: EventProvider = {
  name: "PredictHQ",

  covers: (q: EventQuery) => Number.isFinite(q.latitude) && Number.isFinite(q.longitude),

  async fetchEvents(q: EventQuery): Promise<TravisEvent[]> {
    try {
      const { data, error } = await supabase.functions.invoke<{ events?: Row[] }>("predicthq-events", {
        body: { latitude: q.latitude, longitude: q.longitude, startDate: q.startDate, endDate: q.endDate },
      });
      if (error || !Array.isArray(data?.events)) return [];
      return data.events.flatMap((e) =>
        e?.id && e.title && e.startDate && (e.category === "Sports" || e.category === "Festival")
          ? [{
              id: e.id,
              ...splitTitle(e.title, e.category),
              startDate: e.startDate,
              endDate: e.endDate || undefined,
              venue: e.venue || undefined,
              attendance: typeof e.attendance === "number" ? e.attendance : undefined,
              city: q.city,
              country: q.countryCode?.toUpperCase() ?? "",
              source: "PredictHQ",
            }]
          : [],
      );
    } catch {
      return [];
    }
  },
};
