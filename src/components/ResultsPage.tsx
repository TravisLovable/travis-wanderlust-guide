import React, { useEffect, useRef, useState } from 'react';
import { SelectedPlace } from '@/types/place';
import { InsightsProvider } from '@/contexts/InsightsContext';
import { useTravisInsights } from '@/hooks/useTravisInsights';
import { useVerifiedTripFacts } from '@/hooks/useVerifiedTripFacts';
import { passportLabel } from '@/lib/origins';
import { useDeparture } from '@/hooks/useDeparture';
import { isHereNow, localToday } from '@/lib/hereNow';
import { useTravelContext } from '@/contexts/TravelContext';
import { HomeContext, homeCountryCode, useHomeTimeZone } from '@/lib/home';
import { Topbar } from '@/components/travis/Topbar';
import { ResultsHeader } from '@/components/travis/results/ResultsHeader';
import { BriefBlock } from '@/components/travis/results/BriefBlock';
import { WatchTripBar, useTripMonitor } from '@/components/travis/results/WatchTripBar';
import { TripSections } from '@/components/travis/results/TripSections';
import { PassportExpiryPrompt } from '@/components/travis/PassportExpiryPrompt';
import { toCountryCode } from '@/lib/countryCodes';
import { loadCdc, yellowFeverRequiredFromUS } from '@/lib/cdcHealth';
import { shareBrief } from '@/lib/shareBrief';

interface ResultsPageProps {
  placeDetails: SelectedPlace | null;
  dates: {
    checkin: string;
    checkout: string;
  };
  onBack: () => void;
  onNewSearch: (placeDetails: SelectedPlace | null, dates: { checkin: string; checkout: string }, skipTransition?: boolean) => void;
}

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
  const today = localToday();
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


  // The AI brief is grounded: it only receives (and may only restate) facts
  // fetched from trusted sources. It fires once those facts are collected.
  const { facts, ready: factsReady, ground } = useVerifiedTripFacts({
    place: placeDetails,
    checkin: dates.checkin,
    checkout: dates.checkout,
    passport,
    homeCity: departureCity,
    here,
  });

  const { insights, loading: insightsLoading, error: insightsError, checkedAt: briefCheckedAt } = useTravisInsights({
    destination: {
      city: destinationName,
      country: countryName || '',
      lat: placeDetails?.latitude || 0,
      lng: placeDetails?.longitude || 0,
      countryCode: placeDetails?.country_code?.toUpperCase() ?? null,
      formattedAddress: placeDetails?.formatted_address ?? null,
      // A country pick has no comma in its address ("Japan").
      isCountry: !!placeDetails && !placeDetails.formatted_address.includes(','),
    },
    // Here now: from today on (what already happened, like the arrival, is out).
    dates: { start: here && dates.checkin < today ? (today <= dates.checkout ? today : dates.checkout) : dates.checkin, end: dates.checkout },
    widgetData: facts ?? {},
    enabled: !!destinationName && factsReady,
    here,
    originCity: departure?.label ?? null,
  });

  // "Checked X ago": when the brief on screen was written (a saved one shows
  // its own time until the fresh one lands), else when the facts arrived.
  const [factsAt, setFactsAt] = useState<number | null>(null);
  useEffect(() => {
    setFactsAt(factsReady ? Date.now() : null);
  }, [factsReady, dates.checkin, dates.checkout, placeDetails?.latitude, placeDetails?.longitude]);
  const checkedAt = briefCheckedAt ?? factsAt;

  // CDC: is a yellow fever vaccine required to enter from the US?
  const [yellowFever, setYellowFever] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setYellowFever(false);
    if (countryCode && passport && /^(us|united states)/i.test(passport))
      loadCdc().then((d) => !cancelled && setYellowFever(yellowFeverRequiredFromUS(d.countries[countryCode])));
    return () => {
      cancelled = true;
    };
  }, [countryCode, passport]);

  // Share: a read-only link to the brief as shown now.
  const briefText = [insights?.greeting, insights?.summary].filter(Boolean).join('\n\n') || null;
  const monitor = useTripMonitor({ placeDetails, dates, briefText });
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

  // Verdict kicker counts the badged section icons, so it refers to dots on screen.
  const [badgeCount, setBadgeCount] = useState<number | null>(null);

  return (
    <HomeContext.Provider value={home}>
    <InsightsProvider value={{ insights, loading: insightsLoading, error: insightsError }}>
      {/* One screen, no scrolling: every section's full card opens as an
          overlay from the icon row instead of living below the fold. */}
      <div className="results-screen h-[100dvh] overflow-hidden flex flex-col" style={{ background: 'var(--bg)' }}>
        <Topbar />

        <main
          key={widgetKey}
          className="flex-1 min-h-0 w-full max-w-[560px] mx-auto px-5 flex flex-col justify-between overflow-y-auto rs-main"
          style={{
            paddingTop: 'calc(var(--sat) + var(--rs-top, 16px))',
            paddingBottom: 'calc(var(--sab) + var(--rs-bottom, 16px))',
            rowGap: 'var(--rs-gap, 24px)',
          }}
        >
          <ResultsHeader
            city={destinationName}
            country={countryName}
            checkin={dates.checkin}
            checkout={dates.checkout}
            onNewQuery={onBack}
            onShare={briefText && !insightsLoading ? handleShare : undefined}
            shareState={shareState}
            here={here}
            monitor={monitor}
            entryBadge={
              // No passport: entry wasn't checked, so no "Clear to go".
              factsReady && badgeCount !== null && !facts?.entryLocked
                ? {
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

          <TripSections
            placeDetails={placeDetails}
            dates={dates}
            destination={destination}
            passport={passport}
            facts={factsReady ? facts : null}
            ground={factsReady ? ground : null}
            yellowFeverRequired={yellowFever}
            onBadgeCount={setBadgeCount}
          />

          <BriefBlock
            insights={insights}
            loading={insightsLoading}
            factsReady={factsReady}
            facts={factsReady ? facts : null}
            checkedAt={checkedAt}
            trip={{ lat: placeDetails?.latitude, lng: placeDetails?.longitude, checkin: dates.checkin, checkout: dates.checkout }}
          />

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
