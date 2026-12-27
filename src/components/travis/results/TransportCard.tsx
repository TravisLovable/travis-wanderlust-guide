import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { TransitCard } from "./TransitCard";
import { openRideApp, rideApp } from "@/lib/rideApps";
import type { SelectedPlace } from "@/types/place";

/**
 * Transport overlay, from the curated, approval-gated transport_guides table.
 * One container (like the weather overlay), in this order:
 *   1. Ride apps in the city (tap to open the app, or its App Store page)
 *   2. At the airport: pickup rules
 *   3. Other ways into the city: train / bus / taxi with time and cost
 * When the city has no approved guide, it falls back to Google drive and
 * transit times (TransitCard).
 */

export type TransportOption = {
  mode: "train" | "bus" | "taxi" | "metro" | "shuttle" | "ride_app";
  label: string;
  minutes_min: number | null;
  minutes_max: number | null;
  cost: string | null;
  note?: string | null;
};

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
  options?: TransportOption[] | null;
  sources: { name: string; url: string }[];
  last_verified: string | null;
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
  const [state, setState] = React.useState<{ guide: TransportGuide | null; done: boolean }>({ guide: null, done: false });

  React.useEffect(() => {
    if (!cc) return setState({ guide: null, done: true });
    let cancelled = false;
    supabase
      .from("transport_guides" as never)
      .select("*")
      .eq("country_code", cc)
      .then(({ data, error }) => {
        if (cancelled) return;
        setState({ guide: error ? null : pickGuide((data ?? []) as unknown as TransportGuide[], placeDetails), done: true });
      });
    return () => {
      cancelled = true;
    };
  }, [cc, placeDetails]);

  if (!state.done) return null;
  if (!state.guide) return <TransitCard placeDetails={placeDetails} />;
  return <GuideView guide={state.guide} />;
}

/** Older rows have only the main option; newer ones list every option. */
export function optionsOf(g: TransportGuide): TransportOption[] {
  if (g.options?.length) return g.options;
  return [{
    mode: "taxi", label: g.main_option, minutes_min: g.typical_minutes_min, minutes_max: g.typical_minutes_max,
    cost: g.typical_cost, note: g.main_option_detail,
  }];
}

/** "Dec 27" this year, "Dec 27, 2026" otherwise; null when missing or invalid. */
export function checkedLabel(d: string | null | undefined, now = new Date()): string | null {
  if (!d) return null;
  const dt = new Date(`${String(d).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  const sameYear = dt.getUTCFullYear() === now.getUTCFullYear();
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

const LABEL = { fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--ink-3)", margin: 0, fontWeight: 400 } as const;

function minutes(o: TransportOption): string | null {
  if (o.minutes_min == null) return null;
  return o.minutes_max != null && o.minutes_max !== o.minutes_min ? `${o.minutes_min}–${o.minutes_max} min` : `${o.minutes_min} min`;
}

export function GuideView({ guide: g }: { guide: TransportGuide }) {
  const checked = checkedLabel(g.last_verified);
  const options = optionsOf(g);
  return (
    <div className="font-travis">
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink-3)" }}>
        {g.airport_code} → {g.city}
      </p>

      {g.ride_apps.length > 0 && (
        <section style={{ marginTop: 16 }}>
          <h3 style={LABEL}>Ride apps in {g.city}</h3>
          <div className="flex flex-wrap" style={{ gap: 8, marginTop: 10 }}>
            {g.ride_apps.map((name) => (
              <RideAppButton key={name} name={name} />
            ))}
          </div>
        </section>
      )}

      {g.airport_rules.length > 0 && (
        <section style={{ marginTop: 22 }}>
          <h3 style={LABEL}>At {g.airport_name}</h3>
          <ul style={{ margin: "4px 0 0", padding: 0, listStyle: "none" }}>
            {g.airport_rules.map((r) => (
              <li key={r} style={{ fontSize: 14, lineHeight: 1.45, color: "var(--ink)", marginTop: 6 }}>{r}</li>
            ))}
          </ul>
        </section>
      )}

      {options.length > 0 && (
        <section style={{ marginTop: 22 }}>
          <h3 style={LABEL}>Other ways into the city</h3>
          {options.map((o, i) => {
            const meta = [minutes(o), o.cost].filter(Boolean).join(" · ");
            return (
              <div key={`${o.label}-${i}`} style={{ marginTop: 10 }}>
                <div style={{ fontSize: 14.5, fontWeight: 500, color: "var(--ink)" }}>{o.label}</div>
                {meta && <div style={{ fontSize: 13.5, color: "var(--ink-2)", marginTop: 2 }}>{meta}</div>}
                {o.note && <div style={{ fontSize: 13, color: "var(--ink-3)", marginTop: 2 }}>{o.note}</div>}
              </div>
            );
          })}
        </section>
      )}

      <p style={{ margin: "22px 0 0", fontSize: 10.5, color: "var(--ink-3)" }}>
        Source: {g.sources.map((s) => s.name).join(", ")}
        {checked ? ` · checked ${checked}` : ""}
      </p>
    </div>
  );
}

function RideAppButton({ name }: { name: string }) {
  const app = rideApp(name);
  const style = {
    fontSize: 15, fontWeight: 500, color: "var(--ink)", padding: "8px 14px", borderRadius: 999,
    border: "1px solid var(--hair-strong)", background: "transparent",
  } as const;
  if (!app) return <span style={style}>{name}</span>;
  return (
    <button type="button" style={{ ...style, cursor: "pointer" }} onClick={() => void openRideApp(app)} aria-label={`Open ${name}`}>
      {name}
    </button>
  );
}
