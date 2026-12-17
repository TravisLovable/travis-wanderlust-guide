import { useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useMonitoredTrips } from "@/hooks/useMonitoredTrips";
import { textsConnected } from "@/lib/texting";

/**
 * LIVE means Travis is actively monitoring: signed in, texts connected, and at
 * least one monitored trip. Otherwise it's hidden. Tapping it opens the
 * monitored trips list on the homepage.
 */
export function LiveChip() {
  const { isAuthenticated, userProfile } = useAuth();
  const { rows: all } = useMonitoredTrips();
  const rows = all.filter((r) => r.status === "watching"); // paused trips don't count
  const navigate = useNavigate();
  if (!isAuthenticated || !textsConnected(userProfile) || rows.length === 0) return null;
  return (
    <button
      type="button"
      onClick={() => navigate("/#monitoring")}
      aria-label={`Live: monitoring ${rows.length} trip${rows.length === 1 ? "" : "s"}`}
      className="inline-flex items-center gap-1.5 font-travis-mono uppercase bg-transparent border-0 cursor-pointer"
      style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-3)", padding: "6px 4px" }}
    >
      <span
        aria-hidden
        className="travis-pulse"
        style={{ width: 6, height: 6, borderRadius: 99, background: "var(--signal-ok)", display: "inline-block" }}
      />
      Live
    </button>
  );
}
