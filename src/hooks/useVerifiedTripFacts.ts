import { useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { getCurrencyFromCountryCode, getCurrencyFromPlace } from '@/utils/currencyMapping';
import { homeCountryCode, useHomeTimeZone } from '@/lib/home';
import { cca2ToIso3 } from '@/utils/countryIso3';
import { nagerCovers, nagerHolidaysProvider } from '@/services/events/providers/nagerHolidays';
import { fetchCalendarificHolidays } from '@/services/events/providers/calendarificHolidays';
import { POWER } from '@/components/PowerAdaptorWidget';
import type { SelectedPlace } from '@/types/place';
import { toCountryCode } from '@/lib/countryCodes';

/** One plain-language item from the on-the-ground Edge Function. */
export type GroundItem = {
  kind: 'civic_rule' | 'safety';
  headline: string;
  /** One short clause for the brief, e.g. "no alcohol sales election weekend (May 30–Jun 1)". */
  short: string;
  when: string;
  body: string;
  why: string | null;
  what_to_do: string | null;
  source_name: string;
  source_url: string;
  start_date: string | null;
  end_date: string | null;
  /** Affects the trip dates: show a dot on the icon. */
  dot: boolean;
};

export type OnTheGround = { items: GroundItem[] };

/**
 * Collects the facts the AI brief is allowed to talk about — every value here
 * comes from a trusted source (Travel Buddy visa cache, WeatherAPI, IANA tz
 * data, ExchangeRate-API, Nager.Date, WHO/UNICEF JMP, the static plug table).
 * The brief is grounded on this object; it must not add facts of its own.
 *
 * A source that fails or has no data is reported as `null` so the brief can
 * say "not verified" instead of filling the gap from model memory.
 */
export type VerifiedTripFacts = {
  _grounded: true;
  /** No passport (signed out): entry rules weren't checked; the Entry tile asks to sign in. */
  entryLocked?: boolean;
  entry:
    | {
        status: string | null;
        statusLabel: string | null;
        maxStayDays: number | null;
        passportValidity: string | null;
        arrivalFormality: string | null;
        source: string | null;
      }
    | null;
  weather:
    | {
        /** Today's conditions; null unless the trip is underway. */
        currentTempC: number | null;
        currentCondition: string | null;
        tripDaysInForecast: { date: string; highC: number; lowC: number; condition: string }[];
        tripStartsBeyondForecast: boolean;
        source: 'WeatherAPI';
      }
    | null;
  time:
    | {
        destinationTimeZone: string;
        /** vs the traveler's home city (or where the phone is, when unknown or "here now"). */
        hoursVsTravelerNow: number;
        sunrise: string | null;
        sunset: string | null;
      }
    | null;
  /** Destination currency vs the traveler's home currency (`base`). perUSD only when home is USD. */
  currency: { code: string; name: string; base: string; perBase: number; perUSD?: number; source: 'ExchangeRate-API' } | null;
  holidaysDuringTrip: { date: string; name: string }[] | null;
  water: { safelyManagedPct: number; year: number; source: string } | null;
  /** Short clauses for items that affect the trip dates (null = source unavailable).
   *  The full version lives in the Ground overlay only. */
  onTheGround: string[] | null;
  power:
    | {
        plugTypes: string[];
        voltage: number;
        homePlugTypes: string[] | null;
        homeVoltage: number | null;
      }
    | null;
};

/** UTC offset of an IANA zone at `at`, in minutes (handles :30/:45 zones). */
export function tzOffsetMinutes(timeZone: string, at: Date = new Date()): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(at);
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
  } catch {
    return null;
  }
}

/** When the signed-in traveler started watching this trip (null if not watching). */
async function watchedSince(lat: number | undefined, lng: number | undefined, checkin: string, checkout: string): Promise<string | null> {
  if (lat == null || lng == null) return null;
  try {
    // `trips` isn't in the generated Database types yet; RLS limits rows to this user.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data } = await (supabase as any)
      .from('trips')
      .select('created_at, latitude, longitude')
      .eq('status', 'watching')
      .eq('start_date', checkin)
      .eq('end_date', checkout);
    const near = ((data ?? []) as { created_at: string; latitude: number; longitude: number }[]).find(
      (t) => Math.abs(t.latitude - lat) < 0.25 && Math.abs(t.longitude - lng) < 0.25,
    );
    return near?.created_at ?? null;
  } catch {
    return null;
  }
}

async function settle<T>(p: PromiseLike<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

type Args = {
  place: SelectedPlace | null;
  checkin: string;
  checkout: string;
  /** null = no passport (signed out): entry rules aren't checked. */
  passport: string | null;
  /** Profile home city: the comparison point for time, plugs and currency. */
  homeCity?: string | null;
  /** Traveler is at the destination now: compare against where the phone is. */
  here?: boolean;
};

export function useVerifiedTripFacts({ place, checkin, checkout, passport, homeCity, here = false }: Args) {
  const homeCC = here ? null : homeCountryCode(homeCity);
  const home = useHomeTimeZone(here ? null : homeCity);
  const [facts, setFacts] = useState<VerifiedTripFacts | null>(null);
  const [ready, setReady] = useState(false);
  const [ground, setGround] = useState<OnTheGround | null>(null);

  const cc = place?.country_code?.toUpperCase() ?? null;
  const lat = place?.latitude;
  const lng = place?.longitude;
  const destination = place ? place.formatted_address || place.name : '';

  useEffect(() => {
    if (!place) return;
    // Wait for the home time zone (usually cached) so the first facts are right.
    if (!home.settled) return;
    let cancelled = false;
    setReady(false);
    setGround(null);

    (async () => {
      const [visaRes, weatherRes, astroRes, waterRes, holidays, fx, groundRes] = await Promise.all([
        passport
          ? settle(
              supabase.functions.invoke('visa-requirements', {
                body: { destinationCountryCode: cc ?? undefined, destination, userNationality: passport },
              }),
            )
          : Promise.resolve(null),
        settle(
          supabase.functions.invoke('get-weather-low-tier', {
            body: { days: 7, latitude: lat, longitude: lng, location: place.name },
          }),
        ),
        settle(supabase.functions.invoke('get-astronomy', { body: { latitude: lat, longitude: lng } })),
        cc && cca2ToIso3(cc)
          ? settle(supabase.functions.invoke('who-water-safety', { body: { iso3: cca2ToIso3(cc) } }))
          : Promise.resolve(null),
        // Holidays only count as "none" when the source actually covers the
        // country; otherwise null (unknown), so the brief never claims "no holidays".
        cc
          ? nagerCovers(cc).then((ok) =>
              ok
                ? settle(nagerHolidaysProvider.fetchEvents({ countryCode: cc, city: place.name, startDate: checkin, endDate: checkout }))
                : ok === false
                  ? fetchCalendarificHolidays(cc, checkin, checkout, place.name)
                  : null,
            )
          : Promise.resolve(null),
        settle(fetchRate(homeCC ? getCurrencyFromCountryCode(homeCC).code : 'USD', getCurrencyFromPlace(place))),
        cc
          ? watchedSince(lat, lng, checkin, checkout).then((since) =>
              settle(
                supabase.functions.invoke('on-the-ground', {
                  body: {
                    country_code: cc,
                    start_date: checkin,
                    end_date: checkout,
                    // City + region names, so area-specific guidance can match.
                    places: [place.name, ...(place.formatted_address ?? '').split(',').slice(0, -1)].map((x) => x.trim()).filter(Boolean),
                    watched_since: since,
                  },
                }),
              ),
            )
          : Promise.resolve(null),
      ]);
      if (cancelled) return;

      // Entry — only what the Travel Buddy cache returned.
      const v = (visaRes?.error ? null : visaRes?.data?.data) ?? null;
      // Forms (approved curated rules, else Travel Buddy's), entry and exit: the same list the Entry card shows.
      const sections = (visaRes?.error ? null : visaRes?.data?.entry) ?? null;
      const formNames = [...(sections?.goingIn?.forms ?? []), ...(sections?.leaving?.forms ?? [])]
        .map((f: { rule?: { name?: string } }) => f.rule?.name)
        .filter((n: string | undefined, i: number, a: (string | undefined)[]): n is string => !!n && a.indexOf(n) === i);
      const domestic = !!cc && !!passport && toCountryCode(passport) === cc;
      const entry = domestic
        ? { status: 'green', statusLabel: 'Domestic trip', maxStayDays: null, passportValidity: null, arrivalFormality: null, source: null }
        : v
        ? {
            status: v.status ?? null,
            statusLabel: v.statusLabel ?? null,
            maxStayDays: v.maxStayDays ?? null,
            passportValidity: v.passportValidity ?? null,
            arrivalFormality: formNames.length ? formNames.join(' · ') : v.registrationNote ?? null,
            source: v.source ?? null,
          }
        : null;

      // Weather — keep only forecast days that fall inside the trip.
      const w = weatherRes?.error ? null : weatherRes?.data;
      const fc: { date: string; high: number; low: number; condition: string }[] = Array.isArray(w?.forecast) ? w.forecast : [];
      // Today's conditions describe the trip only while it's underway; otherwise
      // the brief would present them as the trip's weather.
      const todayLocal = new Date().toLocaleDateString('en-CA');
      const underway = checkin <= todayLocal && todayLocal <= checkout;
      const weather = w
        ? {
            currentTempC: underway ? w.current?.temp ?? null : null,
            currentCondition: underway ? w.current?.condition ?? null : null,
            tripDaysInForecast: fc
              .filter((d) => d.date >= checkin && d.date <= checkout)
              .map((d) => ({ date: d.date, highC: d.high, lowC: d.low, condition: d.condition })),
            tripStartsBeyondForecast: fc.length > 0 ? checkin > fc[fc.length - 1].date : true,
            source: 'WeatherAPI' as const,
          }
        : null;

      // Time — computed from IANA tz data, not from the model.
      const a = astroRes?.error ? null : astroRes?.data;
      const destTz: string | undefined = a?.timezone;
      const destOff = destTz ? tzOffsetMinutes(destTz) : null;
      // Home city's clock when known; else (or "here now") the phone's.
      const homeOff = (home.tz ? tzOffsetMinutes(home.tz) : null) ?? -new Date().getTimezoneOffset();
      const time =
        destTz && destOff != null
          ? {
              destinationTimeZone: destTz,
              hoursVsTravelerNow: (destOff - homeOff) / 60,
              sunrise: a?.sunrise ?? null,
              sunset: a?.sunset ?? null,
            }
          : null;

      const wa = waterRes?.error ? null : waterRes?.data;
      const water =
        wa && typeof wa.value_pct === 'number'
          ? { safelyManagedPct: Math.round(wa.value_pct), year: wa.year, source: wa.source_name ?? 'WHO/UNICEF JMP' }
          : null;

      const g = groundRes?.error ? null : (groundRes?.data as OnTheGround | undefined);
      const groundOk = g && Array.isArray(g.items) ? g : null;
      setGround(groundOk);
      const onTheGround = groundOk
        ? groundOk.items.filter((i) => i.dot).map((i) => i.short)
        : null;

      const p = cc ? POWER[cc] : undefined;
      // Home plugs from the home city's country; else assume US for US passports.
      const homePower = homeCC ? POWER[homeCC] : passport === 'United States' || passport === 'US' ? POWER.US : undefined;
      const power = p
        ? { plugTypes: p.plugTypes, voltage: p.voltage, homePlugTypes: homePower?.plugTypes ?? null, homeVoltage: homePower?.voltage ?? null }
        : null;

      setFacts({
        _grounded: true,
        ...(passport ? {} : { entryLocked: true }),
        entry,
        weather,
        time,
        currency: fx,
        holidaysDuringTrip: holidays ? holidays.map((h) => ({ date: h.startDate, name: h.title })) : null,
        water,
        power,
        onTheGround,
      });
      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
    // place identity is captured by its coordinates + country.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cc, lat, lng, destination, checkin, checkout, passport, homeCC, home.tz, home.settled]);

  return { facts, ready, ground };
}

async function fetchRate(base: string, cur: { code: string; name: string }): Promise<VerifiedTripFacts['currency']> {
  const key = import.meta.env.VITE_EXCHANGERATE_KEY;
  if (!key || !cur?.code || cur.code === base) return null;
  const res = await fetch(`https://v6.exchangerate-api.com/v6/${key}/pair/${base}/${cur.code}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const j = await res.json();
  if (j?.result !== 'success' || typeof j.conversion_rate !== 'number') return null;
  return {
    code: cur.code, name: cur.name, base, perBase: j.conversion_rate,
    ...(base === 'USD' ? { perUSD: j.conversion_rate } : {}),
    source: 'ExchangeRate-API',
  };
}
