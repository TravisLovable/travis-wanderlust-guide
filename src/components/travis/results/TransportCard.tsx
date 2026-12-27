import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { SubcardFrame } from "./SubcardFrame";
import { TransitCard } from "./TransitCard";
import type { SelectedPlace } from "@/types/place";

/**
 * Transport overlay. From the curated, approval-gated transport_guides table:
 * the ride apps that work in the city, airport-specific rules, and the main
 * airport-to-city option with its typical time and cost. When the city has no
 * approved guide, it falls back to Google drive and transit times (TransitCard).
 */

export type TransportGuide = {
  city: string;
  places: string[];
  ride_apps: string[];
  airport_code: string;
  airport_name: string;
  airport_rules: string[];
  main_option: string;
  main_option_detail: string | null;
  typical_minutes_min: number;
  typical_minutes_max: number;
  typical_cost: string;
  sources: { name: string; url: string }[];
  last_verified: string;
};

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

/** The guide for this city, from rows for its country. */
export function pickGuide(rows: TransportGuide[], place: SelectedPlace | null): TransportGuide | null {
  if (!place) return null;
  const names = [place.name, ...(place.formatted_address ?? "").split(",")].filter(Boolean).map((s) => fold(String(s)));
  return rows.find((r) => [r.city, ...(r.places ?? [])].some((n) => names.includes(fold(n)))) ?? null;
}

export function TransportCard({ placeDetails }: { placeDetails: SelectedPlace | null }) {
  const cc = placeDetails?.country_code?.trim().toUpperCase();
  const [state, setState] = React.useState<{ cc?: string; guide: TransportGuide | null; done: boolean }>({ guide: null, done: false });

  React.useEffect(() => {
    if (!cc) return setState({ guide: null, done: true });
    let cancelled = false;
    supabase
      .from("transport_guides" as never)
      .select("*")
      .eq("country_code", cc)
      .then(({ data, error }) => {
        if (cancelled) return;
        setState({ cc, guide: error ? null : pickGuide((data ?? []) as unknown as TransportGuide[], placeDetails), done: true });
      });
    return () => {
      cancelled = true;
    };
  }, [cc, placeDetails]);

  if (!state.done) return null;
  if (!state.guide) return <TransitCard placeDetails={placeDetails} />;
  return <GuideView guide={state.guide} />;
}

export function GuideView({ guide: g }: { guide: TransportGuide }) {
  const label = { fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--ink-3)" } as const;
  const minutes = g.typical_minutes_min === g.typical_minutes_max ? `${g.typical_minutes_min}` : `${g.typical_minutes_min}–${g.typical_minutes_max}`;
  return (
    <SubcardFrame
      label={`${g.airport_code} → ${g.city}`}
      footnote={`Source: ${g.sources.map((s) => s.name).join(", ")}${g.last_verified ? ` · checked ${monthYear(g.last_verified)}` : ""}`}
    >
      <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--hair)" }}>
        <div className="font-travis" style={label}>Airport to city</div>
        <div className="font-travis" style={{ fontSize: 15, fontWeight: 500, color: "var(--ink)", marginTop: 6 }}>{g.main_option}</div>
        <div className="font-travis" style={{ fontSize: 13.5, color: "var(--ink-2)", marginTop: 3 }}>
          {minutes} min · {g.typical_cost}
        </div>
        {g.main_option_detail && (
          <div className="font-travis" style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 3 }}>{g.main_option_detail}</div>
        )}
      </div>
      {g.airport_rules.length > 0 && (
        <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--hair)" }}>
          <div className="font-travis" style={label}>At {g.airport_name}</div>
          <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none" }}>
            {g.airport_rules.map((r) => (
              <li key={r} className="font-travis" style={{ fontSize: 13.5, lineHeight: 1.45, color: "var(--ink)", marginTop: 4 }}>
                {r}
              </li>
            ))}
          </ul>
        </div>
      )}
      {g.ride_apps.length > 0 && (
        <div style={{ padding: "14px 20px" }}>
          <div className="font-travis" style={label}>Ride apps in {g.city}</div>
          <div className="font-travis" style={{ fontSize: 14, color: "var(--ink)", marginTop: 6 }}>{g.ride_apps.join(" · ")}</div>
        </div>
      )}
    </SubcardFrame>
  );
}

function monthYear(d: string): string {
  const dt = new Date(`${d}T00:00:00Z`);
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}
