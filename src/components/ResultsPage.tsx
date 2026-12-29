import React, { useEffect, useRef, useState } from 'react';
import { SelectedPlace } from '@/types/place';
import { InsightsProvider } from '@/contexts/InsightsContext';
import { assembleFacts } from '@/hooks/useVerifiedTripFacts';
import { useTrip, useTripArgs, type BriefPart } from '@/lib/tripFetch';
import type { TravisInsights } from '@/types/insights';
import { passportLabel } from '@/lib/origins';
import { useDeparture } from '@/hooks/useDeparture';
import { isHereNow } from '@/lib/hereNow';
import { useTravelContext } from '@/contexts/TravelContext';
import { HomeContext, homeCountryCode, useHomeTimeZone } from '@/lib/home';
import { Topbar } from '@/components/travis/Topbar';
import { ResultsHeader } from '@/components/travis/results/ResultsHeader';
import { BriefBlock } from '@/components/travis/results/BriefBlock';
import { SummaryGrid } from '@/components/travis/results/SummaryGrid';
import { WatchTripBar, useTripMonitor } from '@/components/travis/results/WatchTripBar';
import { TripSections, type SectionKey } from '@/components/travis/results/TripSections';
import { PassportExpiryPrompt } from '@/components/travis/PassportExpiryPrompt';
import { toCountryCode } from '@/lib/countryCodes';
import { shareBrief } from '@/lib/shareBrief';
import { airportsOf, defaultAirport, useArrivalAirports, useTransportGuide } from '@/lib/transportGuide';

interface ResultsPageProps {
  placeDetails: SelectedPlace | null;
  dates: {
    checkin: string;
    checkout: string;
  };
  onBack: () => void;
  onNewSearch: (placeDetails: SelectedPlace | null, dates: { checkin: string; checkout: string }, skipTransition?: boolean) => void;
}

const EMPTY_INSIGHTS: TravisInsights = {
  greeting: null, summary: null, weather: null, localTime: null, waterSafety: null, uvIndex: null, pharmacyIntel: null,
  powerAdapter: null, currency: null, visa: null, healthEntry: null, transportation: null, localHolidays: null,
  localEvents: null, culturalInsights: null, insiderAsides: null,
};

const ResultsPage = ({ placeDetails, dates, onBack }: ResultsPageProps) => {
  const { passport, location } = useTravelContext();
  // "I'm here now": dates include today, or the device is at the destination.
  const here = isHereNow(dates.checkin, dates.checkout, location, placeDetails);
  // Comparisons (time difference, currency, plugs) and the brief's origin are
  // against the departure city (lib/departure); "here now" compares against
  // where the phone is, as before.
  const departure = useDeparture(dates.checkin);
  const departureCity = here ? null : departure?.label ?? null;
  const homeTz = useHomeTimeZone(departureCity).tz;
  const home = React.useMemo(
    () => ({ cc: here ? null : departure?.cc ?? homeCountryCode(departureCity), tz: homeTz }),
    [here, departure?.cc, departureCity, homeTz],
  );
  const [widgetKey, setWidgetKey] = useState(0);

  const destination = placeDetails?.formatted_address || placeDetails?.name || 'Unknown Destination';
  const destinationParts = destination.split(',').map((s: string) => s.trim());
  const destinationName = destinationParts[0];
  const countryName = destinationParts.length > 1 ? destinationParts[destinationParts.length - 1] : null;
  const countryCode = placeDetails?.country_code?.toUpperCase() || null;

  const passportShort = passportLabel(passport);
  // The header's passport chip sets the context directly: re-check entry rules
  // (remount the cards) as soon as it changes.
  const firstPassport = useRef(true);
  useEffect(() => {
    if (firstPassport.current) { firstPassport.current = false; return; }
    setWidgetKey((k) => k + 1);
  }, [passport]);


  // Everything comes from one request (lib/tripFetch), fetched during the
  // transition screen, so the page renders fully populated at once. A piece
  // that's still out (rare) shows its fallback and swaps in quietly.
  const tripArgs = useTripArgs(placeDetails, dates.checkin, dates.checkout);
  const { parts } = useTrip(tripArgs);
  const factsReady = true;
  const { facts, ground } = React.useMemo(
    () =>
      placeDetails
        ? assembleFacts(parts, { place: placeDetails, checkin: dates.checkin, checkout: dates.checkout, passport, homeCC: home.cc, homeTz })
        : { facts: null, ground: null },
    [parts, placeDetails, dates.checkin, dates.checkout, passport, home.cc, homeTz],
  );

  // The brief and the status chip come from the same server list
  // (beforeYouGo), so they can't disagree. The server sends its template
  // wording first and the AI wording when it passes the validator; the brief
  // shows whichever is newest. Not in yet (rare): the greeting alone, no chip.
  const serverBrief = (parts.brief ?? null) as BriefPart | null;
  const wantsBrief = !!tripArgs?.brief;
  const firstName = tripArgs?.brief?.firstName ?? '';
  const insights: TravisInsights | null = React.useMemo(() => {
    if (serverBrief) return { ...EMPTY_INSIGHTS, greeting: serverBrief.greeting, summary: serverBrief.summary, summaryLinks: serverBrief.summaryLinks ?? null };
    if (!wantsBrief) return null;
    const h = new Date().getHours();
    const tod = h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
    return { ...EMPTY_INSIGHTS, greeting: firstName && !/^traveler$/i.test(firstName) ? `${tod}, ${firstName}.` : `${tod}.` };
  }, [serverBrief, wantsBrief, firstName]);
  const insightsLoading = false;
  const insightsError = null;
  // One dot per category with an item.
  const dots = React.useMemo(() => {
    const out: Partial<Record<SectionKey, string>> = {};
    for (const it of serverBrief?.beforeYouGo ?? []) if (!out[it.section as SectionKey]) out[it.section as SectionKey] = it.text;
    return out;
  }, [serverBrief]);
  // The chip counts things to know: every item on the server's list (a Breaking
  // story is one), the same list the brief leads with and the cards dot.
  const badgeCount = serverBrief ? (serverBrief.beforeYouGo ?? []).length : null;

  // When the verified facts arrived ("Checked X min ago").
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  useEffect(() => {
    setCheckedAt(factsReady ? Date.now() : null);
  }, [factsReady, dates.checkin, dates.checkout, placeDetails?.latitude, placeDetails?.longitude]);

  // Share: a read-only link to the brief as shown now.
  const briefText = [insights?.greeting, insights?.summary].filter(Boolean).join('\n\n') || null;
  const monitor = useTripMonitor({ placeDetails, dates, briefText });
  // Transport tile: the best way in from the arrival airport (else the main one).
  const tripId = monitor.state.kind === 'trip' ? monitor.state.tripId : null;
  const transport = useTransportGuide(placeDetails);
  const arrival = useArrivalAirports(tripId);
  const airport = transport.guide ? defaultAirport(airportsOf(transport.guide), arrival) : null;
  const [shareState, setShareState] = useState<'idle' | 'busy' | 'copied'>('idle');
  const handleShare = async () => {
    if (!briefText) return;
    setShareState('busy');
    // The sender's greeting ("Evening, Travis.") isn't for the recipient.
    const sharedText = insights?.summary?.trim() || briefText;
    const r = await shareBrief({
      destination_name: destinationName,
      country_name: countryName,
      country_code: countryCode,
      start_date: dates.checkin,
      end_date: dates.checkout,
      brief_text: sharedText,
      passport_label: passportShort ? `${passportShort} passport` : null,
      checked_at: checkedAt ? new Date(checkedAt).toISOString() : null,
    });
    setShareState(r === 'copied' ? 'copied' : 'idle');
    if (r === 'copied') setTimeout(() => setShareState('idle'), 2500);
  };

  return (
    <HomeContext.Provider value={home}>
    <InsightsProvider value={{ insights, loading: insightsLoading, error: insightsError }}>
      {/* One screen, no scrolling: every section's full card opens as an
          overlay from the icon row instead of living below the fold. */}
      <div className="results-screen h-[100dvh] overflow-hidden flex flex-col" style={{ background: 'var(--bg)' }}>
        <Topbar />

        <main
          key={widgetKey}
          className="flex-1 min-h-0 w-full max-w-[560px] mx-auto px-5 flex flex-col overflow-y-auto rs-main rs-fade"
          style={{
            paddingTop: 'calc(var(--sat) + var(--rs-top, 16px))',
            paddingBottom: 'calc(var(--sab) + var(--rs-bottom, 16px))',
          }}
        >
          {/* Five sections (title, icons, brief, tiles, monitor) with equal
              gaps between them: each gap takes an equal share of the spare
              height, 16-48px. Past 48px the rest is split above and below
              the whole stack; if it doesn't fit, gaps stay 16px and the page
              scrolls. */}
          <ResultsHeader
            city={destinationName}
            country={countryName}
            checkin={dates.checkin}
            checkout={dates.checkout}
            onNewQuery={onBack}
            onShare={briefText && !insightsLoading ? handleShare : undefined}
            shareState={shareState}
            here={here}
            timeZone={factsReady ? facts?.time?.destinationTimeZone ?? null : null}
            entryBadge={
              // No passport: entry wasn't checked, so no "Clear to go".
              factsReady && badgeCount !== null && !facts?.entryLocked
                ? !badgeCount && ground?.live_failed
                  // The news check failed: nothing found isn't the same as all clear.
                  ? { text: "Couldn't check the news", ok: false }
                  : {
                    text: here
                      ? badgeCount ? `${badgeCount} thing${badgeCount === 1 ? '' : 's'} to know now` : 'All clear'
                      : badgeCount
                      ? `${badgeCount} thing${badgeCount === 1 ? '' : 's'} before you go`
                      : 'Clear to go',
                    ok: true,
                  }
                : null
            }
          />

          <span aria-hidden className="rs-gap" />
          <div>
          <TripSections
            placeDetails={placeDetails}
            dates={dates}
            destination={destination}
            passport={passport}
            facts={factsReady ? facts : null}
            ground={factsReady && ground ? { ...ground, checked_at: ground.checked_at ?? (checkedAt ? new Date(checkedAt).toISOString() : null) } : null}
            dots={dots}
            tripId={tripId}
          />
          </div>
          <span aria-hidden className="rs-gap" />
          <BriefBlock
            insights={insights}
            loading={insightsLoading}
            factsReady={factsReady}
            checkedAt={checkedAt}
          />
          <span aria-hidden className="rs-gap" />
          <SummaryGrid
            facts={factsReady ? facts : null}
            trip={{ lat: placeDetails?.latitude, lng: placeDetails?.longitude, checkin: dates.checkin, checkout: dates.checkout, airport }}
          />
          <span aria-hidden className="rs-gap" />
          <WatchTripBar monitor={monitor} dates={dates} here={here} />
        </main>

        <PassportExpiryPrompt
          // Only once the brief is on screen, so it never covers the first look at the results.
          ready={factsReady && !insightsLoading && !!insights}
          international={!!countryCode && !!passport && toCountryCode(passport) !== countryCode}
        />


      </div>
    </InsightsProvider>
    </HomeContext.Provider>
  );
};


export default ResultsPage;
