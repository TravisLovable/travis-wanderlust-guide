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

/** One entry/exit form (approved curated rule, else Travel Buddy's), with its window for this trip's flight. */
interface FormItem {
  rule: {
    name: string;
    short_label: string;
    anchor: "departure" | "arrival";
    opens_hours_before: number | null;
    closes_hours_before: number;
    requirement: "required" | "recommended";
    official_url: string;
    fee: string | null;
    scam_warning: boolean;
    air_only: boolean;
    last_verified: string | null;
    source: "curated" | "travel_buddy";
  };
  direction: "entry" | "exit";
  flight: string | null;
  window: { opens_utc: string | null; opens_local?: string | null; closes_utc: string; closes_local: string | null } | null;
}

interface EntrySections {
  goingIn: { forms: FormItem[]; blankPages: { pages: number; consecutive: boolean; sourceUrl: string } | null };
  leaving: { forms: FormItem[] };
  comingHome: { home_country: string; reentry: string | null; reentry_source: string | null; customs: string | null; flight: string | null } | null;
  tripMatched: boolean;
}

interface VisaResponse {
  originCountryCode?: string;
  destinationCountryCode?: string | null;
  data?: VisaData | null;
  officialSource?: OfficialSource | null;
  entry?: EntrySections | null;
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
          {
            body: {
              destinationCountryCode,
              destination,
              userNationality,
              // Signed in with a watched trip here: form windows come from its flights.
              trip: dates?.checkin && dates?.checkout
                ? { checkin: dates.checkin, checkout: dates.checkout, lat: placeDetails.latitude, lng: placeDetails.longitude }
                : undefined,
            },
          },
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
  }, [placeDetails, passport, dates?.checkin, dates?.checkout]);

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
    {!domestic && !loading && resp?.entry ? (
      <EntryDetails sections={resp.entry} visa={visa} country={country.split(",")[0]} />
    ) : null}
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

/**
 * Going in / Leaving / Coming home. Every line comes from data (Travel Buddy,
 * State Department, approved official-site rules, CBP); a section with
 * nothing to say says so plainly instead of guessing.
 */
function EntryDetails({ sections, visa, country }: { sections: EntrySections; visa: VisaData | null; country: string }) {
  const { goingIn, leaving, comingHome } = sections;
  const passportRule = shortPassportRule(visa?.passportValidity);
  const bp = goingIn.blankPages;
  return (
    <div style={{ margin: "4px 22px 18px", fontSize: 13, lineHeight: 1.45, color: "var(--ink-2)" }}>
      <Section title="Going in">
        {visa?.statusLabel ? <Line>{visa.statusLabel}{visa.maxStayDays ? ` · up to ${visa.maxStayDays} days` : ""}</Line> : null}
        {passportRule ? <Line>Passport: {passportRule}</Line> : null}
        {bp ? (
          <Line>
            {bp.pages} {bp.consecutive ? "consecutive " : ""}blank passport page{bp.pages === 1 ? "" : "s"}{" "}
            <ExtLink href={bp.sourceUrl}>State Dept ↗</ExtLink>
          </Line>
        ) : null}
        {goingIn.forms.map((f, i) => <FormLine key={`in${i}`} f={f} />)}
        {!goingIn.forms.length ? <Line muted>No arrival form listed for {country}.</Line> : null}
      </Section>
      <Section title="Leaving">
        {leaving.forms.map((f, i) => <FormLine key={`out${i}`} f={f} />)}
        {!leaving.forms.length ? <Line muted>No exit form listed for {country}.</Line> : null}
      </Section>
      {comingHome && (comingHome.reentry || comingHome.customs) ? (
        <Section title="Coming home">
          {comingHome.reentry ? (
            <Line>
              {comingHome.reentry}{" "}
              {comingHome.reentry_source?.startsWith("https://") ? <ExtLink href={comingHome.reentry_source}>CBP ↗</ExtLink> : null}
            </Line>
          ) : null}
          {comingHome.customs ? <Line>{comingHome.customs}</Line> : null}
          {!comingHome.customs ? <Line muted>Add your flight home to see typical customs times.</Line> : null}
        </Section>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ paddingTop: 12, marginTop: 12, borderTop: "1px solid var(--hair)" }}>
      <div style={{ fontSize: 11, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--ink-3)", marginBottom: 6 }}>{title}</div>
      {children}
    </div>
  );
}

function Line({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <div style={{ marginBottom: 6, color: muted ? "var(--ink-3)" : undefined }}>{children}</div>;
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "2026-12-14 13:36-05:00" → "Mon Dec 14, 1:36 PM" (the airport's local clock). */
function localClock(local: string): string {
  const d = new Date(local.slice(0, 10) + "T12:00:00Z");
  const h = Number(local.slice(11, 13)), m = local.slice(14, 16);
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  return `${DAYS[d.getUTCDay()]} ${mon} ${d.getUTCDate()}, ${h % 12 || 12}:${m} ${h < 12 ? "AM" : "PM"}`;
}

function FormLine({ f }: { f: FormItem }) {
  const r = f.rule;
  const to = r.anchor === "departure" ? "the flight" : "landing";
  const rule =
    r.opens_hours_before == null
      ? `any time before ${to}`
      : r.closes_hours_before
        ? `${r.opens_hours_before} h to ${r.closes_hours_before} h before ${to}`
        : `in the ${r.opens_hours_before} h before ${to}`;
  const now = Date.now();
  const w = f.window;
  let when: string | null = null;
  if (w?.closes_local) {
    const closed = Date.parse(w.closes_utc) <= now;
    const open = !closed && (!w.opens_utc || Date.parse(w.opens_utc) <= now);
    when = closed
      ? `Closed for ${f.flight}`
      : open
        ? `Open now for ${f.flight} · closes ${localClock(w.closes_local)}`
        : `For ${f.flight}: opens ${w.opens_local ? localClock(w.opens_local) : ""} · closes ${localClock(w.closes_local)}`;
  }
  const free = r.fee && /^free$/i.test(r.fee);
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ color: "var(--ink)" }}>
        <strong>{r.name}</strong> · {r.requirement === "required" ? "required" : "recommended"}
        {free ? " · free" : ""}
      </div>
      <div>File online {rule}.{r.air_only ? " Air travel only." : ""}</div>
      {when ? <div style={{ color: "var(--ink)" }}>{when}</div> : null}
      <div>
        <ExtLink href={r.official_url}>Official site ↗</ExtLink>
        {r.scam_warning ? <span style={{ color: "var(--ink-3)" }}> · Use only the official site; look-alike sites may charge you.</span> : null}
      </div>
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
