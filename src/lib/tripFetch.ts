import * as React from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useTravelContext } from '@/contexts/TravelContext';
import { useDeparture } from '@/hooks/useDeparture';
import { homeCountryCode } from '@/lib/home';
import { isHereNow, localToday } from '@/lib/hereNow';
import { loadCdc, yellowFeverFor } from '@/lib/cdcHealth';
import { primeTypical, tripDates, type TypicalDay } from '@/lib/climate';
import { getCurrencyFromCountryCode, getCurrencyFromPlace } from '@/utils/currencyMapping';
import { cca2ToIso3 } from '@/utils/countryIso3';
import type { SelectedPlace } from '@/types/place';

/**
 * Results page data: one request (the trip-facts Edge Function) that runs
 * every source in parallel on the server and streams each one back as it
 * finishes. Started early and shared by key, so the results page (after the
 * transition screen) finds it done:
 *   - destination picked → the sources that don't need dates (warms the cache)
 *   - dates picked       → everything, including the brief
 *   - /search opens      → TripPrefetcher joins that request, or starts it
 *                          (a watched trip on Home, a reload, a link)
 */

export type BriefArgs = {
  firstName: string;
  originCity: string | null;
  originCountry: string | null;
  passportExpires: string | null;
  here: boolean;
  start: string;
  end: string;
};

export type TripArgs = {
  place: SelectedPlace;
  checkin: string | null;
  checkout: string | null;
  passport: string | null;
  /** Departure city label ("Tampa, FL"); null in "here now" mode. */
  homeCity: string | null;
  homeCC: string | null;
  here: boolean;
  /** Signed in with a profile: the brief is part of the request. */
  brief: BriefArgs | null;
};

/**
 * Server brief. `beforeYouGo`: every item, in order, with its results-page
 * category; the brief is written from the first one or two, the icons with
 * an item get a dot, and the chip counts those categories.
 */
export type BriefPart = {
  greeting: string;
  summary: string;
  /** Form names in the summary linked to their official sites (approved forms only; checked on the server). */
  summaryLinks?: { text: string; url: string }[];
  source: 'template' | 'ai';
  beforeYouGo: { text: string; section: string }[];
};

export type Parts = Partial<Record<
  'visa' | 'weather' | 'astronomy' | 'water' | 'currency' | 'holidays' | 'ground' | 'typical' | 'brief' | 'done',
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any
>>;

type Entry = {
  parts: Parts;
  done: boolean;
  startedAt: number;
  listeners: Set<() => void>;
};

const store = new Map<string, Entry>();
const KEEP_MS = 10 * 60_000;

const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

export function tripKey(a: TripArgs): string {
  return JSON.stringify([
    r4(a.place.latitude), r4(a.place.longitude), a.place.country_code ?? null, a.checkin, a.checkout,
    a.passport, a.homeCity, a.homeCC, a.here, a.brief && { ...a.brief },
  ]);
}

function currencyFor(a: TripArgs) {
  const cur = getCurrencyFromPlace(a.place);
  const base = a.homeCC ? getCurrencyFromCountryCode(a.homeCC).code : 'USD';
  return cur?.code ? { base, code: cur.code, name: cur.name } : null;
}

/** Start (or join) the request for these args. Returns the shared entry. */
export function startTrip(a: TripArgs): Entry {
  const key = tripKey(a);
  const hit = store.get(key);
  if (hit && Date.now() - hit.startedAt < KEEP_MS) return hit;
  const entry: Entry = { parts: {}, done: false, startedAt: Date.now(), listeners: new Set() };
  store.set(key, entry);
  const notify = () => entry.listeners.forEach((l) => l());
  run(a, entry, notify).catch((e) => console.error('[trip-facts]', e)).finally(() => {
    entry.done = true;
    notify();
  });
  return entry;
}

/**
 * Resolves in idle time between frames. The transition screen animates while
 * this request runs, so its own work (the CDC data, parsing lines) never
 * takes a frame from the animation.
 */
const idle = () =>
  new Promise<void>((r) => {
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(() => r(), { timeout: 300 });
    // WKWebView has no requestIdleCallback: run just after a frame is painted.
    else requestAnimationFrame(() => setTimeout(r, 0));
  });

/** Load the CDC data (a ~130 KB JSON parse) once, in idle time at app start. */
export function warmTripData() {
  void idle().then(() => loadCdc()).catch(() => undefined);
}

async function run(a: TripArgs, entry: Entry, notify: () => void) {
  const cc = a.place.country_code?.toUpperCase() ?? null;
  await idle();
  const usPassport = !!a.passport && /^(us|usa|united states)/i.test(a.passport);
  const [session, yellowFever] = await Promise.all([
    supabase.auth.getSession().then((r) => r.data.session).catch(() => null),
    a.brief && cc && usPassport
      ? loadCdc().then((d) => yellowFeverFor(d.countries[cc], cc, { name: a.place.name, formatted_address: a.place.formatted_address ?? '' })).catch(() => null)
      : null,
  ]);
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/trip-facts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anon, Authorization: `Bearer ${session?.access_token ?? anon}` },
    body: JSON.stringify({
      place: {
        name: a.place.name, formatted_address: a.place.formatted_address, lat: a.place.latitude, lng: a.place.longitude,
        country_code: cc, is_country: !a.place.formatted_address?.includes(','),
      },
      checkin: a.checkin, checkout: a.checkout,
      passport: a.passport,
      iso3: cc ? cca2ToIso3(cc) : null,
      currency: currencyFor(a),
      // today: the phone's date, so the server knows the trip's stage (leaving, under way, coming home).
      brief: a.brief && { ...a.brief, yellowFever, localHour: new Date().getHours(), today: localToday() },
    }),
  });
  if (!res.ok || !res.body) throw new Error(`trip-facts HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    await idle();
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const { k, v } = JSON.parse(line) as { k: keyof Parts; v: unknown };
        if (k === 'typical' && a.checkin && a.checkout) {
          primeTypical(a.place.latitude, a.place.longitude, tripDates(a.checkin, a.checkout), v as TypicalDay[] | null);
        }
        entry.parts = { ...entry.parts, [k]: v };
        notify();
      } catch { /* partial line */ }
    }
    if (done) break;
  }
}

/**
 * The request's parts. The results page mounts after the transition screen,
 * by which time the request (started at the dates step or by TripPrefetcher)
 * is normally done; a part that's still out fills in when it arrives.
 */
export function useTrip(a: TripArgs | null) {
  const key = a ? tripKey(a) : null;
  const [, bump] = React.useReducer((x: number) => x + 1, 0);
  const entry = React.useMemo(() => (a ? startTrip(a) : null), // eslint-disable-next-line react-hooks/exhaustive-deps
    [key]);
  React.useEffect(() => {
    if (!entry) return;
    entry.listeners.add(bump);
    bump();
    return () => {
      entry.listeners.delete(bump);
    };
  }, [entry]);
  const parts = entry?.parts ?? {};
  const done = !!entry && (entry.done || 'done' in parts);
  return { parts, done };
}

/**
 * Args for a trip, from the same contexts on Home and the results page, so
 * the prefetch and the page share one request. Dates null = destination only.
 */
export function useTripArgs(place: SelectedPlace | null, checkin: string | null, checkout: string | null): TripArgs | null {
  const { passport, location } = useTravelContext();
  const { userProfile } = useAuth();
  const here = !!checkin && !!checkout && isHereNow(checkin, checkout, location, place);
  const departure = useDeparture(checkin);
  const homeCity = here ? null : departure?.label ?? null;
  const homeCC = here ? null : departure?.cc ?? homeCountryCode(homeCity);
  const today = localToday();
  const fullName = typeof userProfile?.full_name === 'string' ? userProfile.full_name.trim() : '';
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return React.useMemo(() => {
    if (!place) return null;
    const dated = !!checkin && !!checkout;
    return {
      place, checkin: dated ? checkin : null, checkout: dated ? checkout : null, passport: passport ?? null,
      homeCity, homeCC, here,
      brief: dated && userProfile
        ? {
            firstName: fullName.split(/\s+/)[0] ?? '',
            originCity: departure?.label ?? str(userProfile.home_city),
            originCountry: str(userProfile.passport_country),
            passportExpires: str(userProfile.passport_expires),
            here,
            // Here now: from today on (what already happened, like the arrival, is out).
            start: here && checkin! < today ? (today <= checkout! ? today : checkout!) : checkin!,
            end: checkout!,
          }
        : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place, checkin, checkout, passport, homeCity, homeCC, here, !!userProfile, fullName, departure?.label,
    userProfile?.home_city, userProfile?.passport_country, userProfile?.passport_expires, today]);
}

/** Start the request as soon as the place (and, later, the dates) are known. */
export function usePrefetchTrip(place: SelectedPlace | null, checkin: string | null, checkout: string | null) {
  const a = useTripArgs(place, checkin, checkout);
  const key = a ? tripKey(a) : null;
  React.useEffect(() => {
    if (a) startTrip(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** One exchange rate via trip-facts (server cache, 3 h): the API key stays on the server. */
export async function fetchRate(base: string, code: string): Promise<{ rate: number; updated: string | null } | null> {
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string;
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/trip-facts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: anon, Authorization: `Bearer ${anon}` },
    body: JSON.stringify({ only: ['currency'], currency: { base, code } }),
  });
  if (!res.ok) return null;
  for (const line of (await res.text()).split('\n')) {
    try {
      const { k, v } = JSON.parse(line);
      if (k === 'currency') return v && typeof v.rate === 'number' ? { rate: v.rate, updated: v.updated ?? null } : null;
    } catch { /* blank line */ }
  }
  return null;
}
