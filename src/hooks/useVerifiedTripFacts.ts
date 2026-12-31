import { getCurrencyFromPlace } from '@/utils/currencyMapping';
import { entryDocLabel } from '@/lib/entryAuth';
import { POWER } from '@/components/PowerAdaptorWidget';
import type { SelectedPlace } from '@/types/place';
import { toCountryCode } from '@/lib/countryCodes';
import type { Parts } from '@/lib/tripFetch';

/** One plain-language item from the on-the-ground Edge Function. */
export type GroundItem = {
  kind: 'civic_rule' | 'safety';
  /** Card it belongs to: Ground (civic), Events (festival seasons), Weather (weather seasons, weather and disaster alerts) or Health (health alerts). */
  section?: 'ground' | 'events' | 'weather' | 'health';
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
  /** A dated alert (US embassy): shown with its date and a link to it. */
  ages_out?: boolean;
};

/** checked_at: when the sources were read (ISO). */
/** One part of a Breaking story, with its linked sources. */
export type BreakingPart = { text: string; short?: string; sources: { name: string; url: string }[] };
/** The disruption story, complete, from reported sources only (breaking.ts). */
export type Breaking = {
  headline: string;
  when: string;
  story: BreakingPart;
  outlook: BreakingPart[];
  places: BreakingPart[];
  flights: BreakingPart[];
  brief: string;
};

export type OnTheGround = {
  items: GroundItem[];
  /** A disruption story for this trip: the card's Breaking section. */
  breaking?: Breaking | null;
  checked_at?: string | null;
  /** Sources actually read, e.g. ["US State Dept", "UK government", "local rules and elections"]. */
  checked_sources?: string[] | null;
  /** The news and official-sites check is still running (a second update follows). */
  live_pending?: boolean;
  /** The news check or the airport checks didn't run for every place: don't say "nothing affecting your trip". */
  live_failed?: boolean;
  live_failed_places?: string[];
};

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

type Args = {
  place: SelectedPlace;
  checkin: string;
  checkout: string;
  /** null = no passport (signed out): entry rules aren't checked. */
  passport: string | null;
  /** Departure country (time, plugs and currency compare against it). */
  homeCC: string | null;
  /** Departure city's IANA zone; null = the phone's clock. */
  homeTz: string | null;
};

/**
 * The verified facts, from the trip-facts parts (see lib/tripFetch). A part
 * that hasn't arrived or failed is null, so the page and the brief say "not
 * verified" instead of guessing; it fills in when the part arrives.
 */
export function assembleFacts(parts: Parts, { place, checkin, checkout, passport, homeCC, homeTz }: Args): { facts: VerifiedTripFacts; ground: OnTheGround | null } {
  const cc = place.country_code?.toUpperCase() ?? null;

  // Entry — only what the Travel Buddy cache returned.
  const visa = parts.visa ?? null;
  const v = visa?.data ?? null;
  // Forms (approved curated rules, else Travel Buddy's), entry and exit: the same list the Entry card shows.
  const sections = visa?.entry ?? null;
  const formNames = [...(sections?.goingIn?.forms ?? []), ...(sections?.leaving?.forms ?? [])]
    .map((f: { rule?: { name?: string } }) => f.rule?.name)
    .filter((n: string | undefined, i: number, a: (string | undefined)[]): n is string => !!n && a.indexOf(n) === i);
  const domestic = !!cc && !!passport && toCountryCode(passport) === cc;
  const entry = domestic
    ? { status: 'green', statusLabel: 'Domestic trip', maxStayDays: null, passportValidity: null, arrivalFormality: null, source: null }
    : v
    ? {
        status: v.status ?? null,
        statusLabel: entryDocLabel(v.statusLabel ?? null, cc),
        maxStayDays: v.maxStayDays ?? null,
        passportValidity: v.passportValidity ?? null,
        // Approved forms only (each with its official link); never Travel Buddy's registration note.
        arrivalFormality: formNames.length ? formNames.join(' · ') : null,
        source: v.source ?? null,
      }
    : null;

  // Weather — keep only forecast days that fall inside the trip.
  const w = parts.weather ?? null;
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
  const a = parts.astronomy ?? null;
  const destTz: string | undefined = a?.timezone;
  const destOff = destTz ? tzOffsetMinutes(destTz) : null;
  // Departure city's clock when known; else (or "here now") the phone's.
  const homeOff = (homeTz ? tzOffsetMinutes(homeTz) : null) ?? -new Date().getTimezoneOffset();
  const time =
    destTz && destOff != null
      ? { destinationTimeZone: destTz, hoursVsTravelerNow: (destOff - homeOff) / 60, sunrise: a?.sunrise ?? null, sunset: a?.sunset ?? null }
      : null;

  const wa = parts.water ?? null;
  const water =
    wa && typeof wa.value_pct === 'number'
      ? { safelyManagedPct: Math.round(wa.value_pct), year: wa.year, source: wa.source_name ?? 'WHO/UNICEF JMP' }
      : null;

  const fxp = parts.currency ?? null;
  const cur = getCurrencyFromPlace(place);
  const currency: VerifiedTripFacts['currency'] =
    fxp && typeof fxp.rate === 'number'
      ? {
          code: fxp.code, name: cur?.name ?? fxp.code, base: fxp.base, perBase: fxp.rate,
          ...(fxp.base === 'USD' ? { perUSD: fxp.rate } : {}),
          source: 'ExchangeRate-API',
        }
      : null;

  const g = parts.ground as OnTheGround | null | undefined;
  const ground = g && Array.isArray(g.items) ? g : null;
  const onTheGround = ground ? ground.items.filter((i) => i.dot).map((i) => i.short) : null;

  const p = cc ? POWER[cc] : undefined;
  // Home plugs from the departure country; else assume US for US passports.
  const homePower = homeCC ? POWER[homeCC] : passport === 'United States' || passport === 'US' ? POWER.US : undefined;
  const power = p
    ? { plugTypes: p.plugTypes, voltage: p.voltage, homePlugTypes: homePower?.plugTypes ?? null, homeVoltage: homePower?.voltage ?? null }
    : null;

  const holidays = Array.isArray(parts.holidays) ? (parts.holidays as { date: string; name: string }[]) : null;

  return {
    facts: {
      _grounded: true,
      ...(passport ? {} : { entryLocked: true }),
      entry,
      weather,
      time,
      currency,
      holidaysDuringTrip: holidays,
      water,
      power,
      onTheGround,
    },
    ground,
  };
}
