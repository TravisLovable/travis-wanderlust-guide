import * as React from "react";
import { supabase } from "@/integrations/supabase/client";
import { MustKnowCard } from "./MustKnowCard";
import { entryVerdict, shortPassportRule } from "@/lib/entryVerdict";
import { toCountryCode } from "@/lib/countryCodes";
import type { SelectedPlace } from "@/types/place";
import { useAuth } from "@/contexts/AuthContext";
import { atCutoff, formatDay, formatExpiry, parseValidity, passportOk, savePassportExpiry, validUntil } from "@/lib/passportExpiry";
import { PassportExpiryEditor } from "../PassportExpiryField";

type EntryCardProps = {
  placeDetails: SelectedPlace | null;
  passport?: string;
  dates?: { checkin: string; checkout: string };
  isLast?: boolean;
};

/** Layer 1 — synthesized headline from the visa_requirements cache. */
interface VisaData {
  status: string; // provider color category: green | blue | yellow | red
  statusLabel: string | null; // "eVisa", "Visa not required", "Visa required", "eTA"
  rule: string | null;
  maxStayDays: number | null;
  evisaLink: string | null;
  registrationNote: string | null; // e.g. "Arrival Card" (TDAC)
  passportValidity: string | null; // e.g. "6 months", "Valid for period of stay"
  source: string | null;
  syncedAt: string | null;
}

/** Layer 2 — curated official government verification link. */
interface OfficialSource {
  url: string;
  label: string;
  authority: string | null;
  language: string | null;
  notes: string | null;
}

interface VisaResponse {
  originCountryCode?: string;
  destinationCountryCode?: string | null;
  data?: VisaData | null;
  officialSource?: OfficialSource | null;
}

/**
 * Entry cell of the Must Know strip — three honest layers:
 *   1. Headline + stay: synthesized from the visa_requirements cache (Travel
 *      Buddy AI). Renders "—" on a cache miss; never fabricated.
 *   2. Official source: an always-present "Verify ↗" link to the destination's
 *      official government visa page. Shown even when the headline is missing,
 *      so verification never disappears.
 *   3. Provenance: source + synced date in the footnote, so users see this is
 *      synthesized data with a date attached.
 *
 * Sends destinationCountryCode (ISO alpha-2) from the selected place; the Edge
 * Function also accepts a legacy free-text destination as a fallback.
 */
export function EntryCard({ placeDetails, passport, dates, isLast }: EntryCardProps) {
  const [resp, setResp] = React.useState<VisaResponse | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!placeDetails) {
      setResp(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);

    const destinationCountryCode = placeDetails.country_code
      ? placeDetails.country_code.toUpperCase()
      : undefined;
    const destination = placeDetails.formatted_address || placeDetails.name;
    const userNationality = passport || "US";

    (async () => {
      try {
        const { data, error } = await supabase.functions.invoke<VisaResponse>(
          "visa-requirements",
          { body: { destinationCountryCode, destination, userNationality } },
        );
        if (cancelled) return;
        setResp(error ? null : (data ?? null));
      } catch {
        if (!cancelled) setResp(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [placeDetails, passport]);

  const visa = resp?.data ?? null;
  const official = resp?.officialSource ?? null;

  // Headline answers "do I need a visa?" in plain words; details stay ≤3 rows.
  const domestic =
    !!placeDetails?.country_code &&
    toCountryCode(passport || "US") === placeDetails.country_code.toUpperCase();
  const verdict = entryVerdict(domestic ? { status: "green", statusLabel: "Domestic trip" } : visa);
  const applyLink = verdict.actionNeeded ? visa?.evisaLink ?? null : null;

  const country = placeDetails?.formatted_address?.split(",").pop()?.trim() || "This country";
  const check =
    !domestic && !loading && dates?.checkin && dates?.checkout ? (
      <PassportCheck
        rule={visa?.passportValidity ?? null}
        start={dates.checkin}
        end={dates.checkout}
        country={country}
        passport={passport}
      />
    ) : null;

  return (
    <>
    <MustKnowCard
      kind={loading ? "note" : verdict.kind}
      label="Entry"
      headline={loading ? null : verdict.headline}
      sub={loading ? undefined : verdict.sub || undefined}
      details={[
        {
          label: "Apply",
          value: applyLink ? <ExtLink href={applyLink}>Apply online ↗</ExtLink> : undefined,
        },
        { label: "Passport", value: domestic ? undefined : shortPassportRule(visa?.passportValidity) ?? undefined },
        { label: "Arrival form", value: domestic ? undefined : visa?.registrationNote ?? undefined },
        {
          label: "Official",
          value:
            !domestic && !applyLink && official ? (
              <ExtLink href={official.url} title={official.notes ?? official.label}>
                Verify ↗
              </ExtLink>
            ) : undefined,
        },
      ]}
      footnote={domestic ? undefined : deriveFootnote(visa)}
      isLast={isLast}
    />
    {check}
    </>
  );
}

/**
 * Passport expiry vs this trip's validity rule. Known expiry: says whether it's
 * long enough. Unknown: states the date it must last until and offers to save it.
 */
function PassportCheck({
  rule: ruleText,
  start,
  end,
  country,
  passport,
}: {
  rule: string | null;
  start: string;
  end: string;
  country: string;
  passport?: string;
}) {
  const { user, userProfile, updateProfile } = useAuth();
  const rule = parseValidity(ruleText);
  if (!rule) return null;
  const until = validUntil(rule, start, end);
  // The saved expiry belongs to the profile passport; skip it if the traveler
  // switched this search to a different passport.
  const profilePassport = (userProfile?.passport_country as string | null) ?? null;
  const samePassport = !profilePassport || !passport || profilePassport.toLowerCase() === passport.toLowerCase();
  const expires = samePassport ? ((userProfile?.passport_expires as string | null) ?? null) : null;

  const box: React.CSSProperties = {
    margin: "12px 22px 18px",
    padding: "12px 14px",
    borderRadius: 8,
    border: "1px solid var(--hair)",
    background: "var(--bg-inset)",
    fontSize: 13,
    lineHeight: 1.45,
    color: "var(--ink-2)",
  };

  if (expires && atCutoff(expires, rule, start, end)) {
    return (
      <div style={{ ...box, borderColor: "var(--signal-warn, #f59e0b)" }}>
        <strong style={{ color: "var(--ink)" }}>Your passport expires {formatExpiry(expires)}, right at the cutoff.</strong>{" "}
        {country} needs it valid until {formatDay(until)}. Check the exact date in your passport.
      </div>
    );
  }

  if (expires) {
    const ok = passportOk(expires, rule, start, end);
    return (
      <div style={{ ...box, borderColor: ok ? "var(--hair)" : "var(--signal-warn, #f59e0b)" }}>
        {ok ? (
          <>Your passport (expires {formatExpiry(expires)}) is valid long enough for this trip.</>
        ) : (
          <>
            <strong style={{ color: "var(--ink)" }}>Your passport expires {formatExpiry(expires)}.</strong> {country} needs it
            valid until {formatDay(until)}. Renew it before you go.
          </>
        )}
      </div>
    );
  }

  return (
    <div style={box}>
      <div>Your passport needs to be valid until {formatDay(until)}.</div>
      {samePassport && user && (
        <>
          <div style={{ margin: "8px 0 10px", color: "var(--ink-3)" }}>
            Add your passport expiry and Travis will check it for every trip.
          </div>
          <PassportExpiryEditor
            initial={null}
            onSave={async (v) => updateProfile(await savePassportExpiry(user.id, v))}
          />
        </>
      )}
    </div>
  );
}

function deriveFootnote(visa: VisaData | null): React.ReactNode {
  if (!visa?.source) return null;
  // Provider is "Travel Buddy AI" by name, but this is its visa database, not
  // model output — label it plainly so it isn't mistaken for AI text.
  const name = /travel buddy/i.test(visa.source) ? "Travel Buddy visa data" : visa.source;
  const synced = visa.syncedAt ? ` · updated ${formatRelative(visa.syncedAt)}` : "";
  return `Source: ${name}${synced}`;
}

function ExtLink({
  href,
  title,
  children,
}: {
  href: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      style={{ color: "var(--ink-2)", textDecoration: "underline" }}
    >
      {children}
    </a>
  );
}

function formatRelative(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const sec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  return `${day}d ago`;
}
