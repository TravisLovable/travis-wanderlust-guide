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
  /**
   * "watching" = Monitoring (alerts + background checks); "paused" = listed,
   * nothing runs; "pending" = saved, waiting for the opt-in text (listed as
   * "Waiting for your first text").
   */
  status: "watching" | "paused" | "pending";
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
      .in("status", ["watching", "pending", "paused"])
      .gte("end_date", localToday())
      .order("start_date");
    setLoading(false);
    if (e) {
      setError(e.message);
      setRows([]);
      return;
    }
    // Pending (saved, opt-in text not arrived yet) stays pending: the list shows it as waiting.
    setRows(((data ?? []) as (Omit<MonitoredTrip, "status"> & { status: string })[]).map((r) => ({
      ...r,
      status: r.status === "paused" ? "paused" : r.status === "pending" ? "pending" : "watching",
    })));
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
    const r = await setTripStatus(id, status);
    if (r !== "ok") fetchRows();
    return r;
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
          // Pending goes back as watching; the server holds it as pending until the opt-in text arrives.
          if (!(await updateTrip(trip.id, trip.status === "paused" ? "paused" : "watching"))) fetchRows();
        },
      },
    });
    return true;
  }, [fetchRows]);

  return { rows, loading, error, refetch: fetchRows, setStatus, remove };
}

/**
 * Monitoring on/off/removed, through the server: turning a trip on needs a
 * subscription (or free access), and before the opt-in text arrives "on" is
 * held as pending. "subscription" = no access: show the paywall.
 */
export async function setTripStatus(id: string, status: "watching" | "paused" | "removed"): Promise<"ok" | "subscription" | "error"> {
  const { data, error } = await supabase.functions.invoke("watch-trip", { body: { set_status: { trip_id: id, status } } });
  if (!error && data?.status) return "ok";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ctx = (error as any)?.context;
  if (ctx?.status === 402) return "subscription";
  return "error";
}

export async function updateTrip(id: string, status: "watching" | "paused" | "removed"): Promise<boolean> {
  return (await setTripStatus(id, status)) === "ok";
}

const bySoonest = (a: MonitoredTrip, b: MonitoredTrip) => a.start_date.localeCompare(b.start_date);
