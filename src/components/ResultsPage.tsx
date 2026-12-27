import React, { useEffect, useRef, useState } from 'react';
import { SelectedPlace } from '@/types/place';
import { InsightsProvider } from '@/contexts/InsightsContext';
import { useTravisInsights } from '@/hooks/useTravisInsights';
import { useVerifiedTripFacts } from '@/hooks/useVerifiedTripFacts';
import { originChip, passportLabel } from '@/lib/origins';
import { isHereNow, localToday } from '@/lib/hereNow';
import { useTravelContext } from '@/contexts/TravelContext';
import { useAuth } from '@/contexts/AuthContext';
import { HomeContext, homeCountryCode, useHomeTimeZone } from '@/lib/home';
import { Topbar } from '@/components/travis/Topbar';
import { ContextPicker } from '@/components/travis/ContextPicker';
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
  const { passport, origin, location, setPassport, setOrigin } = useTravelContext();
  const { userProfile } = useAuth();
  // "I'm here now": dates include today, or the device is at the destination.
  const here = isHereNow(dates.checkin, dates.checkout, location, placeDetails);
  const homeCity = (userProfile?.home_city as string | null | undefined) ?? null;
  const homeTz = useHomeTimeZone(here ? null : homeCity).tz;
  const home = React.useMemo(
    () => ({ cc: here ? null : homeCountryCode(homeCity), tz: homeTz }),
    [here, homeCity, homeTz],
  );
  const today = localToday();
  const [contextOpen, setContextOpen] = useState(false);
  const [widgetKey, setWidgetKey] = useState(0);

  const destination = placeDetails?.formatted_address || placeDetails?.name || 'Unknown Destination';
  const destinationParts = destination.split(',').map((s: string) => s.trim());
  const destinationName = destinationParts[0];
  const countryName = destinationParts.length > 1 ? destinationParts[destinationParts.length - 1] : null;
  const countryCode = placeDetails?.country_code?.toUpperCase() || null;

  const passportShort = passportLabel(passport);
  const originShort = originChip(origin, location?.source);
  // The location picker sets the context directly: refresh the widgets when it changes.
  const firstOrigin = useRef(true);
  useEffect(() => {
    if (firstOrigin.current) { firstOrigin.current = false; return; }
    setWidgetKey((k) => k + 1);
  }, [origin]);


  // The AI brief is grounded: it only receives (and may only restate) facts
  // fetched from trusted sources. It fires once those facts are collected.
  const { facts, ready: factsReady, ground } = useVerifiedTripFacts({
    place: placeDetails,
    checkin: dates.checkin,
    checkout: dates.checkout,
    passport,
    homeCity,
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
    if (countryCode && /^(us|united states)/i.test(passport || 'US'))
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

  // Context changes refresh the widget grid by remounting via key bump.
  const handleSetPassport = (next: string) => {
    setPassport(next);
    setWidgetKey((k) => k + 1);
  };
  const handleSetOrigin = (next: string) => {
    setOrigin(next);
    setWidgetKey((k) => k + 1);
  };

  return (
    <HomeContext.Provider value={home}>
    <InsightsProvider value={{ insights, loading: insightsLoading, error: insightsError }}>
      {/* One screen, no scrolling: every section's full card opens as an
          overlay from the icon row instead of living below the fold. */}
      <div className="results-screen h-[100dvh] overflow-hidden flex flex-col" style={{ background: 'var(--bg)' }}>
        <Topbar
          context={{ clockLocal: localClock(), passport: passportShort, home: originShort ?? '—' }}
          onContextClick={() => setContextOpen(true)}
        />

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
              factsReady && badgeCount !== null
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
          international={!!countryCode && toCountryCode(passport || 'US') !== countryCode}
        />

        <ContextPicker
          open={contextOpen}
          onOpenChange={setContextOpen}
          passport={passport}
          setPassport={handleSetPassport}
          origin={origin}
          setOrigin={handleSetOrigin}
        />

      </div>
    </InsightsProvider>
    </HomeContext.Provider>
  );
};

function localClock(): string {
  const now = new Date();
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop() ?? '';
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return tz ? `${hh}:${mm} ${tz}` : `${hh}:${mm}`;
}

export default ResultsPage;
