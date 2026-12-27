import { useAuth } from "@/contexts/AuthContext";
import { useTravelContext } from "@/contexts/TravelContext";
import { chooseDeparture, useHomePoint, type Departure } from "@/lib/departure";

/**
 * The departure city for a trip starting `checkin` (omit before dates are
 * picked): picked → current location when far from home and leaving soon →
 * home city → current location. See lib/departure.
 */
export function useDeparture(checkin?: string | null): Departure | null {
  const { userProfile } = useAuth();
  const { pickedDeparture, location } = useTravelContext();
  const homeCity = (userProfile?.home_city as string | null | undefined) ?? null;
  const homePoint = useHomePoint(homeCity);
  return chooseDeparture({ picked: pickedDeparture, homeCity, homePoint, location, checkin });
}
