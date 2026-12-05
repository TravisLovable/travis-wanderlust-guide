import * as React from "react";
import { SelectedPlace } from "@/types/place";
import { SubcardFrame } from "@/components/travis/results/SubcardFrame";
import { KeyValueRow } from "@/components/travis/results/KeyValueRow";
import emergency from "@/data/emergencyNumbers.json";

/**
 * Emergency numbers from a curated, versioned dataset (src/data/emergencyNumbers.json,
 * built by scripts/build-emergency-numbers.py). No model output, no network call.
 * Countries missing from the dataset render nothing rather than a guess.
 */
type Entry = { police: string[]; ambulance: string[]; fire: string[] };
const DATA = emergency as unknown as {
  _meta: { sourceUrl: string; revisionTimestamp: string };
  countries: Record<string, Entry>;
};

interface EmergencyContactsCardProps {
  placeDetails: SelectedPlace | null;
  animationDelay?: string;
}

const join = (xs: string[]) => (xs.length ? xs.join(" / ") : undefined);

const EmergencyContactsCard: React.FC<EmergencyContactsCardProps> = ({ placeDetails }) => {
  const cc = placeDetails?.country_code?.toUpperCase();
  const entry = cc ? DATA.countries[cc] : undefined;
  if (!entry) return null;

  const p = join(entry.police);
  const a = join(entry.ambulance);
  const f = join(entry.fire);
  // One shared number for all three services reads better as a single row.
  const rows =
    p && p === a && a === f
      ? [{ label: "All emergencies", value: p }]
      : [
          { label: "Police", value: p },
          { label: "Ambulance", value: a },
          { label: "Fire", value: f },
        ];

  const asOf = new Date(DATA._meta.revisionTimestamp).toLocaleDateString("en-US", {
    month: "short",
    year: "numeric",
  });

  return (
    <SubcardFrame
      label="Emergency"
      footnote={
        <>
          Source:{" "}
          <a
            href={DATA._meta.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{ textDecoration: "underline" }}
          >
            national numbers list
          </a>{" "}
          · {asOf}
        </>
      }
    >
      <div style={{ padding: "12px 20px" }}>
        {rows.map((r, i) => (
          <KeyValueRow key={r.label} label={r.label} value={r.value} noBorder={i === rows.length - 1} />
        ))}
      </div>
    </SubcardFrame>
  );
};

export default EmergencyContactsCard;
