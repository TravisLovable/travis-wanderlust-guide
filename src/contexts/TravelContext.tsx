import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import {
  type CurrentLocation, deviceLocation, type DeviceResult, readManualLocation, saveManualLocation,
} from '@/lib/currentLocation';
import type { SelectedPlace } from '@/types/place';

// ── Normalized country reference ──
export interface CountryRef {
  code: string;   // ISO 3166-1 alpha-2 (e.g. "BR")
  name: string;   // Display name (e.g. "Brazil")
  city?: string;  // City from IP geolocation (e.g. "Rio de Janeiro")
  lat?: number;   // Approximate coordinates from IP geolocation
  lng?: number;
}

// Session-level cache — survives re-mounts but not full page reloads
let ipCache: CountryRef | null = null;

export type BaselineState = 'loading' | 'resolved' | 'unavailable';

interface TravelContextType {
  // Travel identity
  passport: string;
  /**
   * Current location label for the header chip ("Barranquilla, Colombia").
   * NOT the home city: that's users.home_city (profile), used for coming home,
   * texting time zone and units.
   */
  origin: string;
  /** Where `origin` came from: device GPS, picked by the traveler, or IP (approximate). */
  location: CurrentLocation | null;
  setPassport: (v: string) => void;
  /** Set the current location by name (picked by the traveler). */
  setOrigin: (v: string) => void;
  /** Set the current location from a Places pick (any city worldwide). */
  setLocationFromPlace: (p: SelectedPlace) => void;
  /** Ask the device where we are (permission prompt the first time). Clears a picked location. */
  locateDevice: () => Promise<DeviceResult>;
  ready: boolean;

  // Baseline country resolution
  manualBaselineCountry: CountryRef | null;
  ipDetectedCountry: CountryRef | null;
  resolvedBaselineCountry: CountryRef | null;
  baselineState: BaselineState;
  setManualBaselineCountry: (country: CountryRef | null) => void;
}

const TravelContext = createContext<TravelContextType>({
  passport: 'United States',
  origin: '',
  location: null,
  setPassport: () => {},
  setOrigin: () => {},
  setLocationFromPlace: () => {},
  locateDevice: async () => ({ ok: false, reason: 'unavailable' }),
  ready: false,
  manualBaselineCountry: null,
  ipDetectedCountry: null,
  resolvedBaselineCountry: null,
  baselineState: 'loading',
  setManualBaselineCountry: () => {},
});

export const useTravelContext = () => useContext(TravelContext);

const ipLocation = (c: CountryRef): CurrentLocation => ({
  label: c.city ? `${c.city}, ${c.name}` : c.name, city: c.city, country: c.name, code: c.code, lat: c.lat, lng: c.lng, source: 'ip',
});

const COUNTRIES = [
  'United States', 'United Kingdom', 'Canada', 'Australia', 'Germany', 'France',
  'Japan', 'South Korea', 'Brazil', 'Mexico', 'India', 'China', 'South Africa',
  'Nigeria', 'United Arab Emirates', 'Singapore', 'New Zealand', 'Ireland',
  'Italy', 'Spain', 'Netherlands', 'Sweden', 'Switzerland', 'Norway', 'Denmark',
  'Portugal', 'Poland', 'Argentina', 'Chile', 'Colombia', 'Philippines', 'Thailand',
  'Israel', 'Egypt', 'Kenya', 'Ghana',
];

export { COUNTRIES };

export const TravelProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  console.log('[TravelContext] ===== TravelProvider MOUNTED =====');

  const [passport, setPassportRaw] = useState('United States');
  // Current location: a picked city (kept across launches) wins, then the
  // device's location, then IP lookup, which is only approximate (roaming
  // data often exits through the home carrier's US gateway).
  const [location, setLocation] = useState<CurrentLocation | null>(() => readManualLocation());
  const origin = location?.label ?? '';
  const setOrigin = useCallback((v: string) => {
    const l: CurrentLocation = { label: v, source: 'manual' };
    saveManualLocation(l);
    setLocation(l);
  }, []);
  const setLocationFromPlace = useCallback((p: SelectedPlace) => {
    const tail = p.country_code?.toLowerCase() === 'us' ? p.region_code : p.country;
    const l: CurrentLocation = {
      label: tail ? `${p.name}, ${tail}` : p.formatted_address || p.name,
      city: p.name, country: p.country, code: p.country_code?.toUpperCase(), lat: p.latitude, lng: p.longitude, source: 'manual',
    };
    saveManualLocation(l);
    setLocation(l);
  }, []);
  const locateDevice = useCallback(async () => {
    const r = await deviceLocation().catch(() => ({ ok: false as const, reason: 'unavailable' as const }));
    if (r.ok) {
      saveManualLocation(null);
      setLocation(r.location);
    }
    return r;
  }, []);

  // Device location on launch, unless the traveler picked a city. Never on a
  // shared brief: the recipient only came to read it.
  useEffect(() => {
    if (readManualLocation()) return;
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/share/')) return;
    deviceLocation()
      .then((r) => {
        if (r.ok) setLocation((prev) => (prev?.source === 'manual' ? prev : r.location));
      })
      .catch(() => {});
  }, []);
  const [ready, setReady] = useState(false);

  // ── Baseline country state ──
  const [manualBaselineCountry, setManualBaselineCountry] = useState<CountryRef | null>(null);
  const [ipDetectedCountry, setIpDetectedCountry] = useState<CountryRef | null>(null);
  const [ipLookupFinished, setIpLookupFinished] = useState(false);

  // Results page dropdown sets both passport display and manual baseline
  const setPassport = useCallback((v: string) => {
    setPassportRaw(v);
  }, []);

  // ── IP geolocation via direct browser call (single source of truth) ──
  const ipFetchStarted = useRef(false);

  useEffect(() => {
    // Prevent duplicate fetches from strict mode double-mount
    if (ipFetchStarted.current) return;
    ipFetchStarted.current = true;

    // Use session cache if available
    if (ipCache) {
      console.debug('[TravelContext] Using cached IP result:', ipCache);
      setIpDetectedCountry(ipCache);
      const c = ipCache;
      setLocation((prev) => prev ?? ipLocation(c));
      setIpLookupFinished(true);
      return;
    }

    // Try ipapi.co first (reliable free tier), fall back to ipwhois.is
    const tryIpwhois = async (): Promise<CountryRef | null> => {
      console.debug('[TravelContext] Trying ipwhois.is (fallback)...');
      const res = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`ipwhois returned ${res.status}`);
      const data = await res.json();
      console.debug('[TravelContext] Raw ipwhois.is response:', {
        country_code: data.country_code,
        country: data.country,
        city: data.city,
        success: data.success,
      });
      if (!data.success) throw new Error('ipwhois returned success=false');
      const cc2 = data.country_code;
      const name = data.country;
      const city = data.city || undefined;
      const lat = Number.isFinite(data.latitude) ? data.latitude : undefined;
      const lng = Number.isFinite(data.longitude) ? data.longitude : undefined;
      if (cc2 && name) return { code: cc2, name, city, lat, lng };
      return null;
    };

    const tryIpapi = async (): Promise<CountryRef | null> => {
      console.debug('[TravelContext] Trying ipapi.co...');
      const res = await fetch('https://ipapi.co/json/', { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`ipapi.co returned ${res.status}`);
      const data = await res.json();
      console.debug('[TravelContext] Raw ipapi.co response:', {
        country_code: data.country_code,
        country_name: data.country_name,
        city: data.city,
      });
      const cc2 = data.country_code;
      const name = data.country_name;
      const city = data.city || undefined;
      const lat = Number.isFinite(data.latitude) ? data.latitude : undefined;
      const lng = Number.isFinite(data.longitude) ? data.longitude : undefined;
      if (cc2 && name) return { code: cc2, name, city, lat, lng };
      return null;
    };

    const detectCountry = async () => {
      try {
        let result = await tryIpapi().catch((err) => {
          console.warn('[TravelContext] ipapi.co failed:', err.message);
          return null;
        });

        if (!result) {
          result = await tryIpwhois().catch((err) => {
            console.warn('[TravelContext] ipwhois.is also failed:', err.message);
            return null;
          });
        }

        if (result) {
          ipCache = result;
          setIpDetectedCountry(result);
          console.debug('[TravelContext] ipDetectedCountry set to:', result);

          const r = result;
          setLocation((prev) => prev ?? ipLocation(r));
        } else {
          console.warn('[TravelContext] All IP geolocation providers failed');
        }
      } catch (err) {
        console.warn('[TravelContext] IP geolocation unexpected error:', err);
      } finally {
        setIpLookupFinished(true);
        console.debug('[TravelContext] IP lookup finished');
      }
    };

    detectCountry();
  }, []);

  // ── Load passport from user profile ──
  useEffect(() => {
    const loadProfile = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          const { data } = await supabase
            .from('users')
            .select('country_data')
            .eq('auth_id', user.id);
          if (data?.[0]?.country_data) {
            const name = data[0].country_data.name || data[0].country_data.code;
            if (name) setPassportRaw(name);
          }
        }
      } catch {
        // Keep defaults
      } finally {
        setReady(true);
      }
    };
    loadProfile();
  }, []);

  // ── Derived baseline resolution ──
  // Precedence: manual > current location (picked or device) > IP > unavailable
  const resolvedBaselineCountry = useMemo(
    () => manualBaselineCountry
      ?? (location && location.source !== 'ip' && location.code && location.country
        ? { code: location.code, name: location.country, city: location.city, lat: location.lat, lng: location.lng }
        : null)
      ?? ipDetectedCountry ?? null,
    [manualBaselineCountry, ipDetectedCountry, location]
  );

  const baselineState: BaselineState = useMemo(() => {
    if (manualBaselineCountry || ipDetectedCountry) return 'resolved';
    if (ipLookupFinished) return 'unavailable';
    return 'loading';
  }, [manualBaselineCountry, ipDetectedCountry, ipLookupFinished]);

  // Debug: log derived baseline on every change
  console.debug('[TravelContext] Baseline state:', {
    manualBaselineCountry,
    ipDetectedCountry,
    resolvedBaselineCountry,
    baselineState,
    ipLookupFinished,
  });

  const value = useMemo<TravelContextType>(() => ({
    passport,
    origin,
    location,
    setPassport,
    setOrigin,
    setLocationFromPlace,
    locateDevice,
    ready,
    manualBaselineCountry,
    ipDetectedCountry,
    resolvedBaselineCountry,
    baselineState,
    setManualBaselineCountry,
  }), [passport, origin, location, setPassport, setOrigin, setLocationFromPlace, locateDevice, ready, manualBaselineCountry, ipDetectedCountry, resolvedBaselineCountry, baselineState]);

  return (
    <TravelContext.Provider value={value}>
      {children}
    </TravelContext.Provider>
  );
};
