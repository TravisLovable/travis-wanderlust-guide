import * as React from "react";
import { SelectedPlace } from "@/types/place";
import { SubcardFrame } from "@/components/travis/results/SubcardFrame";
import otc from "@/data/otcIngredients.json";

/**
 * "Ask for the ingredient, not the brand." US over-the-counter brands mapped to
 * their active ingredient via RxNorm (NLM) — see src/data/otcIngredients.json.
 * Local brand names and OTC/prescription status vary by country and have no
 * trustworthy global source, so they are deliberately not shown.
 */
type Brand = { brand: string; ingredient: string; internationalName: string | null };
const DATA = otc as unknown as { _meta: { sourceUrl: string }; brands: Brand[] };

// The six most commonly needed on a trip.
const SHOWN = ["Tylenol", "Advil", "Benadryl", "Sudafed", "Pepto-Bismol", "Imodium"];

interface PharmacyIntelCardProps {
  placeDetails: SelectedPlace | null;
  animationDelay?: string;
}

const PharmacyIntelCard: React.FC<PharmacyIntelCardProps> = ({ placeDetails }) => {
  // Same-country trips don't need a translation table.
  if (!placeDetails || placeDetails.country_code?.toUpperCase() === "US") return null;

  const rows = SHOWN.map((b) => DATA.brands.find((x) => x.brand === b)).filter(
    (x): x is Brand => !!x,
  );

  return (
    <SubcardFrame
      label="Pharmacy · ask for the ingredient"
      footnote={
        <>
          Source:{" "}
          <a href={DATA._meta.sourceUrl} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "underline" }}>
            RxNorm, U.S. National Library of Medicine
          </a>
          . Local brands and prescription rules vary. Show the ingredient to a pharmacist.
        </>
      }
    >
      <div style={{ padding: "8px 20px" }}>
        {rows.map((r, i) => (
          <div
            key={r.brand}
            className="grid items-baseline font-travis"
            style={{
              gridTemplateColumns: "minmax(0,1fr) auto",
              gap: 12,
              padding: "9px 0",
              borderBottom: i < rows.length - 1 ? "1px dashed var(--hair)" : 0,
              fontSize: 13,
            }}
          >
            <span style={{ color: "var(--ink-3)" }}>{r.brand}</span>
            <span style={{ color: "var(--ink)", textAlign: "right" }}>
              {r.internationalName ?? r.ingredient}
              {r.internationalName && (
                <span style={{ color: "var(--ink-4)" }}> ({r.ingredient})</span>
              )}
            </span>
          </div>
        ))}
      </div>
    </SubcardFrame>
  );
};

export default PharmacyIntelCard;
