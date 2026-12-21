import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";

/** A monitored trip, started on the results page or by texting Travis a flight. */
export type MonitoredTrip = {
  id: string;
  destination_name: string;
  formatted_address: string | null;
  place_id: string | null;
  country_code: string | null;
  latitude: number;
  longitude: number;
  start_date: string;
  end_date: string;
  /** Only the flight home is known (start_date = end_date). */
  open_start: boolean;
  /** Only the outbound flight is known (end_date = start_date). */
  open_end: boolean;
  source: string;
  created_at: string;
  /** "watching" = Monitoring (alerts + background checks); "paused" = listed, nothing runs. */
  status: "watching" | "paused";
};

const COLS =
  "id, destination_name, formatted_address, place_id, country_code, latitude, longitude, start_date, end_date, open_start, open_end, source, created_at, status";

/** Today in the device's time zone (a trip ending today is still monitored). */
const localToday = () => new Intl.DateTimeFormat("en-CA").format(new Date());

/**
 * The signed-in user's monitored and paused trips that haven't ended, soonest
 * first. RLS limits rows to this user. Re-reads when the app comes back to the
 * front, so a trip paused by text ("stop watching Lisbon") shows as Paused.
 */
export function useMonitoredTrips() {
  const { user } = useAuth();
  const [rows, setRows] = useState<MonitoredTrip[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchRows = useCallback(async () => {
    if (!user) {
      setRows([]);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    // `trips` isn't in the generated Database types yet.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: e } = await (supabase as any)
      .from("trips")
      .select(COLS)
      .in("status", ["watching", "paused"])
      .gte("end_date", localToday())
      .order("start_date");
    setLoading(false);
    if (e) {
      setError(e.message);
      setRows([]);
      return;
    }
    setRows((data ?? []) as MonitoredTrip[]);
  }, [user]);

  useEffect(() => {
    fetchRows();
    const onBack = () => document.visibilityState === "visible" && fetchRows();
    document.addEventListener("visibilitychange", onBack);
    return () => document.removeEventListener("visibilitychange", onBack);
  }, [fetchRows]);

  /** Monitoring on/off. Never deletes. */
  const setStatus = useCallback(async (id: string, status: "watching" | "paused") => {
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, status } : r)));
    const ok = await updateTrip(id, status);
    if (!ok) fetchRows();
    return ok;
  }, [fetchRows]);

  /**
   * Take the trip off the list right away (kept on record as removed), with
   * "Lisbon removed · Undo" for 5 seconds. Undo puts it back as it was.
   */
  const remove = useCallback(async (trip: MonitoredTrip) => {
    setRows((rs) => rs.filter((r) => r.id !== trip.id));
    const ok = await updateTrip(trip.id, "removed");
    if (!ok) {
      fetchRows();
      toast("Couldn't remove that trip. Try again.", { duration: 4000 });
      return false;
    }
    toast(`${trip.destination_name} removed`, {
      duration: 5000,
      action: {
        label: "Undo",
        onClick: async () => {
          setRows((rs) => (rs.some((r) => r.id === trip.id) ? rs : [...rs, trip].sort(bySoonest)));
          if (!(await updateTrip(trip.id, trip.status))) fetchRows();
        },
      },
    });
    return true;
  }, [fetchRows]);

  return { rows, loading, error, refetch: fetchRows, setStatus, remove };
}

export async function updateTrip(id: string, status: "watching" | "paused" | "removed"): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (supabase as any)
    .from("trips")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", id);
  return !error;
}

const bySoonest = (a: MonitoredTrip, b: MonitoredTrip) => a.start_date.localeCompare(b.start_date);
