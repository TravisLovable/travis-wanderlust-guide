import { useState, useEffect } from 'react';
import { TravisInsights } from '@/types/insights';
import { useAuth } from '@/contexts/AuthContext';

interface UseTravisInsightsProps {
  destination: {
    city: string;
    country: string;
    lat: number;
    lng: number;
    countryCode?: string | null;
    formattedAddress?: string | null;
    isCountry?: boolean;
  };
  dates: {
    start: string;
    end: string;
  };
  widgetData: Record<string, unknown>;
  /** Departure city for the trip ("Tampa, FL"); defaults to the profile home city. */
  originCity?: string | null;
  enabled?: boolean;
  /** Traveler is there now: the brief covers what matters today, not getting there. */
  here?: boolean;
}

const asString = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
};

const asStringArray = (v: unknown): string[] | null => {
  if (!Array.isArray(v)) return null;
  const cleaned = v
    .map((x) => (typeof x === 'string' ? x.trim() : ''))
    .filter((x) => x.length > 0);
  return cleaned.length > 0 ? cleaned : null;
};

function normalize(raw: unknown): TravisInsights {
  const r = (raw ?? {}) as Record<string, unknown>;
  return {
    greeting: asString(r.greeting),
    summary: asString(r.summary),
    weather: asString(r.weather),
    localTime: asString(r.localTime),
    waterSafety: asString(r.waterSafety),
    uvIndex: asString(r.uvIndex),
    pharmacyIntel: asString(r.pharmacyIntel),
    powerAdapter: asString(r.powerAdapter),
    currency: asString(r.currency),
    visa: asString(r.visa),
    healthEntry: asString(r.healthEntry),
    transportation: asString(r.transportation),
    localHolidays: asString(r.localHolidays),
    localEvents: asString(r.localEvents),
    culturalInsights: asString(r.culturalInsights),
    insiderAsides: asStringArray(r.insiderAsides),
  };
}

// Last brief per trip, kept on this device so reopening a trip shows it at
// once ("Checked 2 hr ago") while a fresh one loads behind it.
const BRIEFS_KEY = 'travis.briefs.v1';
const BRIEFS_MAX = 20;
type SavedBrief = { insights: TravisInsights; at: number };

function readBriefs(): Record<string, SavedBrief> {
  try {
    return JSON.parse(localStorage.getItem(BRIEFS_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function readBrief(key: string): SavedBrief | null {
  const b = readBriefs()[key];
  return b && b.insights && typeof b.at === 'number' ? b : null;
}

function saveBrief(key: string, insights: TravisInsights, at: number) {
  try {
    const all = readBriefs();
    all[key] = { insights, at };
    const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, BRIEFS_MAX);
    localStorage.setItem(BRIEFS_KEY, JSON.stringify(Object.fromEntries(keep)));
  } catch {
    // Storage full or blocked: just no instant brief next time.
  }
}

export function useTravisInsights({
  destination,
  dates,
  widgetData,
  enabled = true,
  here = false,
  originCity: originOverride,
}: UseTravisInsightsProps) {
  const [insights, setInsights] = useState<TravisInsights | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** When the brief on screen was written (saved copy or fresh). */
  const [checkedAt, setCheckedAt] = useState<number | null>(null);

  // Personalize from the captured onboarding profile (public.users row).
  const { user, userProfile } = useAuth();
  const briefKey = user && destination.city
    ? [user.id, destination.city, destination.country, dates.start, dates.end, here ? 'here' : ''].join('|')
    : null;

  // The saved brief for this trip shows right away, before the profile and
  // facts are ready; the fetch below replaces it.
  useEffect(() => {
    const saved = briefKey ? readBrief(briefKey) : null;
    setInsights(saved ? saved.insights : null);
    setCheckedAt(saved ? saved.at : null);
  }, [briefKey]);
  const profileReady = !!userProfile;
  const fullName = asString(userProfile?.full_name);
  // Unknown name → '' and the greeting is just "Evening." (never "Traveler").
  const firstName = fullName ? fullName.split(/\s+/)[0] : '';
  const originCity = originOverride?.trim() || (asString(userProfile?.home_city) ?? '');
  const originCountry = asString(userProfile?.passport_country) ?? '';
  const passportExpires = asString(userProfile?.passport_expires) ?? null;

  useEffect(() => {
    // Wait for the profile to load before firing — never request with stand-in
    // identity. RequireOnboarding keeps un-onboarded users off this page.
    if (!enabled || !destination.city || !profileReady) return;
    let cancelled = false;

    const fetchInsights = async () => {
      setLoading(true);
      setError(null);

      try {
        const res = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/travis-insights`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
            },
            body: JSON.stringify({
              destination,
              dates,
              here,
              user: {
                firstName,
                originCity,
                originCountry,
                passportExpires,
                // Traveler's local hour, so the greeting matches their clock (not the server's).
                localHour: new Date().getHours(),
              },
              widgetData,
            }),
          },
        );

        if (!res.ok) throw new Error(`travis-insights: ${res.status}`);
        const raw: unknown = await res.json();
        if (cancelled) return;
        if ((raw as { error?: unknown })?.error) {
          throw new Error(String((raw as { error: unknown }).error));
        }
        const fresh = normalize(raw);
        const at = Date.now();
        setInsights(fresh);
        setCheckedAt(at);
        if (briefKey) saveBrief(briefKey, fresh, at);
      } catch (err) {
        if (!cancelled) {
          setError(err as Error);
          // Keep a saved brief on screen if there is one.
          if (!(briefKey && readBrief(briefKey))) setInsights(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchInsights();

    return () => {
      cancelled = true;
    };
    // Re-fetch when the destination, dates, or resolved profile identity change
    // (the latter so the request fires once userProfile loads) — not when the
    // widgetData reference changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    destination.city,
    destination.country,
    dates.start,
    dates.end,
    enabled,
    profileReady,
    firstName,
    originCity,
    originCountry,
    passportExpires,
    here,
  ]);

  return { insights, loading, error, checkedAt };
}
