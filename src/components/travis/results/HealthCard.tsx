import { loadCdc, type CdcData } from "@/lib/cdcHealth";
import * as React from "react";
import { MustKnowCard } from "./MustKnowCard";
import type { StatusKind } from "../StatusPip";
import type { SelectedPlace } from "@/types/place";
import type { GroundItem } from "@/hooks/useVerifiedTripFacts";

/**
 * Health cell of the Must Know strip — sourced only from CDC Travelers' Health
 * destination pages, captured in src/data/cdcHealth.json by
 * scripts/build-cdc-health.py (verbatim CDC text, one page URL per country).
 *
 * Scope is deliberately narrow: CDC's yellow-fever entry rule, the travel
 * vaccines CDC lists for the destination, and CDC's malaria advice. Anything
 * CDC does not state is not shown. The dataset is lazy-loaded (≈130 KB).
 */

type HealthCardProps = {
  placeDetails: SelectedPlace | null;
  /** True when destination is in the traveler's own country. */
  domestic?: boolean;
  isLast?: boolean;
  /** US embassy health alerts for the trip (from Ground). */
  alerts?: GroundItem[];
};

export function HealthCard({ placeDetails, domestic, isLast, alerts = [] }: HealthCardProps) {
  const cc = placeDetails?.country_code?.toUpperCase() ?? null;
  const [data, setData] = React.useState<CdcData | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    loadCdc().then((d) => !cancelled && setData(d));
    return () => {
      cancelled = true;
    };
  }, []);

  const entry = cc && data ? data.countries[cc] ?? null : null;
  const yf = entry?.yellowFever ?? null;

  // CDC phrases entry rules either per-origin ("Direct travel from United
  // States: …") or for everyone ("Vaccine is required for all arriving travelers").
  const requiredForUS =
    !!yf &&
    (/^Vaccine is required/i.test(yf.entryFromUS ?? "") ||
      /^Vaccine is required for all/i.test(yf.entryAll ?? ""));
  const conditional =
    !!yf &&
    !requiredForUS &&
    (!!yf.entryFromRiskCountries || /^Vaccine is required/i.test(yf.entryAll ?? ""));

  // At-a-glance: headline = is anything required; sub = what to consider.
  const vaccines = (entry?.travelVaccines ?? []).map((v) => v.replace(/^Hepatitis /, "Hep "));
  const vaccineLine = vaccines.length
    ? `Recommended: ${vaccines.slice(0, 2).join(", ")}${vaccines.length > 2 ? ` +${vaccines.length - 2}` : ""}`
    : "Routine vaccines only";

  const malaria = entry?.malaria
    ? /certain areas|some areas/i.test(entry.malaria)
      ? "Pills advised in some areas"
      : "Pills advised"
    : undefined;

  const kind: StatusKind = !entry
    ? "note"
    : requiredForUS
      ? "attention"
      : entry.malaria
        ? "note"
        : "cleared";

  const headline = domestic
    ? "Domestic trip"
    : !data
    ? null
    : !entry
      ? "Not listed by CDC"
      : requiredForUS
        ? "Yellow fever shot required"
        : "No vaccines required";

  const sub = domestic
    ? "No entry health requirements"
    : entry
      ? vaccineLine : data ? "Check CDC Travelers' Health before you go" : undefined;

  const retrieved = data
    ? new Date(data._meta.retrieved + "T00:00:00").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return (
    <>
    <MustKnowCard
      kind={alerts.length ? "attention" : domestic ? "cleared" : kind}
      label="Health"
      headline={headline}
      sub={sub}
      details={[
        ...(vaccines.length > 2 ? [{ label: "All recommended", value: vaccines.join(", ") }] : []),
        { label: "Malaria", value: malaria },
        ...(conditional ? [{ label: "Yellow fever", value: "Only if arriving from a risk country" }] : []),
      ]}
      footnote={
        entry ? (
          <>
            <a href={entry.url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline" }}>
              CDC Travelers' Health ↗
            </a>
            {retrieved && ` · checked ${retrieved}`}
          </>
        ) : undefined
      }
      isLast={isLast}
    />
    {alerts.map((a, i) => (
      <div key={`alert-${i}`} className="font-travis" style={{ padding: "0 16px 16px" }}>
        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.4, color: "var(--ink)" }}>{a.body}</p>
        <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--ink-3)" }}>
          {a.when} ·{" "}
          <a href={a.source_url} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline" }}>
            {a.source_name} ↗
          </a>
        </p>
      </div>
    ))}
    </>
  );
}
