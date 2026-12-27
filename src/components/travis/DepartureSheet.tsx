import * as React from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useTravelContext } from "@/contexts/TravelContext";
import { useGooglePlaces } from "@/hooks/useGooglePlaces";
import { departureFromPlace, useHomePoint } from "@/lib/departure";
import { homeCountryCode } from "@/lib/home";
import { useDeparture } from "@/hooks/useDeparture";
import { SearchIcon } from "./IconSet";
import { PickerSheet } from "./PassportPicker";

/**
 * "From [city]": any city worldwide via Places (same search as the
 * destination). The pick lasts until the app is closed; "Use my home city"
 * goes back to the automatic choice.
 */
export function DepartureSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <PickerSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Leaving from"
      description="Time difference, currency and flights are compared against this city."
    >
      <DeparturePanel onDone={() => onOpenChange(false)} />
    </PickerSheet>
  );
}

function DeparturePanel({ onDone }: { onDone: () => void }) {
  const { userProfile } = useAuth();
  const { pickedDeparture, setPickedDeparture } = useTravelContext();
  const homeCity = (userProfile?.home_city as string | null | undefined)?.trim() || null;
  const homePoint = useHomePoint(homeCity);
  const departure = useDeparture();
  const [query, setQuery] = React.useState("");
  const [note, setNote] = React.useState<string | null>(null);
  const { suggestions, isLoading, getPlaceDetails } = useGooglePlaces(query, query.trim().length >= 2, "city");

  const pick = async (placeId: string) => {
    const p = await getPlaceDetails(placeId);
    if (!p) return setNote("Couldn't load that city. Try again.");
    setPickedDeparture(departureFromPlace(p));
    onDone();
  };

  return (
    <div>
      {/* Back to home whenever FROM isn't it (a picked city, or where you are while away). */}
      {departure && departure.source !== "home" && departure.label !== homeCity && (homeCity || pickedDeparture) && (
        <button
          type="button"
          onClick={() => {
            setPickedDeparture(
              homeCity
                ? { label: homeCity, city: homeCity.split(",")[0].trim(), cc: homeCountryCode(homeCity), lat: homePoint?.lat, lng: homePoint?.lng, source: "picked" }
                : null,
            );
            onDone();
          }}
          className="w-full cursor-pointer font-travis"
          style={{
            background: "transparent", border: "1px solid var(--hair-strong)", color: "var(--ink)",
            padding: "12px 14px", fontSize: 14, borderRadius: 6, marginBottom: 12,
          }}
        >
          {homeCity ? `Use my home city (${homeCity.split(",")[0]})` : "Use where I am"}
        </button>
      )}
      {note && <div className="font-travis" style={{ fontSize: 12, color: "var(--signal-warn)", marginBottom: 10 }}>{note}</div>}
      <div className="flex items-center gap-2 border border-travis-hair px-3 mb-3" style={{ borderRadius: 6, background: "var(--bg-inset)" }}>
        <SearchIcon style={{ color: "var(--ink-3)" }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search any city"
          className="bg-transparent border-0 outline-none flex-1 font-travis"
          style={{ color: "var(--ink)", padding: "10px 0", fontSize: 14 }}
        />
      </div>
      <ul className="space-y-0.5 max-h-[300px] overflow-auto pr-1" role="listbox">
        {suggestions.map((s) => (
          <li key={s.place_id}>
            <button
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => pick(s.place_id)}
              className="w-full cursor-pointer border-0 bg-transparent text-left"
              style={{ padding: "10px 12px", borderRadius: 4 }}
            >
              <div className="font-travis" style={{ fontSize: 14, color: "var(--ink)" }}>{s.structured_formatting.main_text}</div>
              <div className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)" }}>{s.structured_formatting.secondary_text}</div>
            </button>
          </li>
        ))}
        {query.trim().length >= 2 && !isLoading && suggestions.length === 0 && (
          <li className="font-travis text-center" style={{ padding: 20, color: "var(--ink-4)", fontSize: 13 }}>No matches.</li>
        )}
      </ul>
    </div>
  );
}
