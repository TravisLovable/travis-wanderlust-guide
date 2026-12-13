import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";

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
};

const COLS =
  "id, destination_name, formatted_address, place_id, country_code, latitude, longitude, start_date, end_date, open_start, open_end, source, created_at";

/** Today in the device's time zone (a trip ending today is still monitored). */
const localToday = () => new Intl.DateTimeFormat("en-CA").format(new Date());

/** The signed-in user's monitored trips that haven't ended, soonest first. RLS limits rows to this user. */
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
      .eq("status", "watching")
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
  }, [fetchRows]);

  return { rows, loading, error, refetch: fetchRows };
}
