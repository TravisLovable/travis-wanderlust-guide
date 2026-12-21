import { useAuth } from "@/contexts/AuthContext";

export type TempUnit = "C" | "F";

export const US_STATES = new Set(
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR GU VI AS MP".split(" "),
);

/**
 * °F when the traveler's home is in the US, else °C — the same rule the
 * texting assistant uses. Onboarding stores US home cities as "City, ST"
 * and others as "City, Country".
 */
export function unitForHomeCity(homeCity: string | null | undefined): TempUnit | null {
  const tail = homeCity?.split(",").pop()?.trim() ?? "";
  if (!tail) return null;
  if (US_STATES.has(tail.toUpperCase()) || /^(united states|usa|us)$/i.test(tail)) return "F";
  return "C";
}

/** Signed-out fallback: the browser's region (en-US → °F). */
function unitForLocale(): TempUnit {
  try {
    const region = new Intl.Locale(navigator.language).maximize().region;
    return region === "US" ? "F" : "C";
  } catch {
    return "C";
  }
}

export function useTempUnit(): TempUnit {
  const { userProfile } = useAuth();
  return unitForHomeCity(userProfile?.home_city) ?? unitForLocale();
}

/** Whole degrees in `unit`, from Celsius. */
export const toUnit = (c: number, unit: TempUnit) => Math.round(unit === "F" ? (c * 9) / 5 + 32 : c);
