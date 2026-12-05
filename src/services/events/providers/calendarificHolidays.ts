import { supabase } from "@/integrations/supabase/client";
import type { EventProvider, EventQuery, TravisEvent } from "../types";
import { nagerCovers } from "./nagerHolidays";

// Provider — Calendarific national public holidays, used ONLY for countries
// Nager.Date doesn't cover (e.g. TH, NP, AE, IN). Keyed, so it goes through the
// `calendarific-holidays` Edge Function (CALENDARIFIC_KEY stays server-side).

/**
 * National holidays in [start, end] for a country, or null when unknown
 * (source failed / not configured) — never "none" on error.
 */
export async function fetchCalendarificHolidays(
  cc: string,
  startDate: string,
  endDate: string,
  city = "",
): Promise<TravisEvent[] | null> {
  try {
    const { data, error } = await supabase.functions.invoke<{
      holidays?: { date: string; name: string }[] | null;
    }>("calendarific-holidays", { body: { countryCode: cc, startDate, endDate } });
    if (error || !Array.isArray(data?.holidays)) return null;
    return data.holidays.map((h) => ({
      id: `cal-${cc}-${h.date}-${h.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      title: h.name,
      category: "holiday",
      startDate: h.date,
      city,
      country: cc,
      source: "Calendarific",
    }));
  } catch {
    return null;
  }
}

export const calendarificHolidaysProvider: EventProvider = {
  name: "Calendarific",
  covers: (q: EventQuery) => !!q.countryCode,
  async fetchEvents(q: EventQuery): Promise<TravisEvent[]> {
    const cc = q.countryCode?.trim().toUpperCase();
    if (!cc || (await nagerCovers(cc)) !== false) return [];
    return (await fetchCalendarificHolidays(cc, q.startDate, q.endDate, q.city)) ?? [];
  },
};
