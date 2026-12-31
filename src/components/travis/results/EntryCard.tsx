import * as React from "react";
import { LockedEntry, PassportChangeLine } from "../EntryPassport";
import { supabase } from "@/integrations/supabase/client";
import type { StatusKind } from "../StatusPip";
import { BottomSheet } from "../native/BottomSheet";
import { entryVerdict, shortPassportRule } from "@/lib/entryVerdict";
import { toCountryCode } from "@/lib/countryCodes";
import type { SelectedPlace } from "@/types/place";
import { useAuth } from "@/contexts/AuthContext";
import { atCutoff, formatDay, formatExpiry, parseValidity, passportOk, savePassportExpiry, validUntil } from "@/lib/passportExpiry";
import { PassportExpiryEditor } from "../PassportExpiryField";
import { conditionText, spanText } from "@/lib/formWindow";

type EntryCardProps = {
  placeDetails: SelectedPlace | null;
  passport?: string | null;
  dates?: { checkin: string; checkout: string };
  /** Status for the overlay's title badge (the overlay owns the title). */
  /** null = no badge (locked: no passport to check). */
  onKind?: (kind: StatusKind | null) => void;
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
    requirement_note?: string | null;
    official_url: string;
    fee: string | null;
    scam_warning: boolean;
    air_only: boolean;
    last_verified: string | null;
    source: "curated";
  };
  direction: "entry" | "exit";
  flight: string | null;
  window: { opens_utc: string | null; opens_local?: string | null; closes_utc: string; closes_local: string | null } | null;
}

interface EntrySections {
  goingIn: { forms: FormItem[]; blankPages: { pages: number; consecutive: boolean; sourceUrl: string } | null };
  leaving: { forms: FormItem[] };
  comingHome: {
    home_country: string; reentry: string | null; reentry_source: string | null; customs: string | null; flight: string | null;
    ground?: { city: string; lines: string[]; sources: string[] } | null;
  } | null;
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
export function EntryCard({ placeDetails, passport, dates, onKind }: EntryCardProps) {
  const [resp, setResp] = React.useState<VisaResponse | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    // No passport (signed out): nothing to check; the card shows the locked state.
    if (!placeDetails || !passport) {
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
    const userNationality = passport;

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
    !!passport && toCountryCode(passport) === placeDetails.country_code.toUpperCase();
  const verdict = entryVerdict(domestic ? { status: "green", statusLabel: "Domestic trip" } : visa && { ...visa, countryCode: placeDetails?.country_code });
  const applyLink = verdict.actionNeeded ? visa?.evisaLink ?? null : null;

  const country = placeDetails?.formatted_address?.split(",").pop()?.trim() || "This country";
  const kind: StatusKind = loading ? "note" : verdict.kind;
  React.useEffect(() => onKind?.(passport ? kind : null), [kind, passport, onKind]);

  const sections = !domestic && !loading ? resp?.entry ?? null : null;
  const bp = sections?.goingIn.blankPages ?? null;
  const blankPages = bp ? `${bp.pages} ${bp.consecutive ? "consecutive " : ""}blank page${bp.pages === 1 ? "" : "s"}` : null;
  // Visa-free with a known stay: one headline, "No visa needed · up to 90 days".
  const stayInline = !loading && !domestic && verdict.headline === "No visa needed" && visa?.maxStayDays
    ? `up to ${visa.maxStayDays} days` : null;
  const headlineColor =
    kind === "cleared" ? "var(--ink)" : kind === "favorable" ? "var(--signal-ok)"
      : kind === "note" || kind === "attention" ? "var(--signal-warn)" : "var(--signal-stop)";

  if (!passport) {
    return (
      <div style={{ ...PAD, padding: "6px 6px 10px" }}>
        <LockedEntry size="card" />
      </div>
    );
  }

  return (
    <div style={PAD}>
      {/* ENTRY: visa line, passport line, entry forms. The overlay shows the title + badge. */}
      <div style={{ padding: "6px 0 10px" }}>
        <div className="font-travis" style={{ fontSize: 28, fontWeight: 500, letterSpacing: "-0.02em", lineHeight: 1.05, color: loading ? "var(--ink-4)" : headlineColor }}>
          {loading ? "—" : verdict.headline}
          {stayInline ? <span style={{ fontSize: 17, color: "var(--ink-3)", letterSpacing: 0 }}> · {stayInline}</span> : null}
        </div>
        {!loading && verdict.sub && !stayInline ? <div style={{ color: "var(--ink-3)", fontSize: 12.5, marginTop: 4 }}>{verdict.sub}</div> : null}
        {applyLink ? <div style={{ marginTop: 8 }}><ExtLink href={applyLink}>Apply online ↗</ExtLink></div> : null}
        <PassportChangeLine style={{ fontSize: 12.5, marginTop: 6 }} />
      </div>
      {!domestic && !loading ? (
        <PassportLine
          rule={visa?.passportValidity ?? null}
          start={dates?.checkin ?? null}
          end={dates?.checkout ?? null}
          passport={passport}
          blankPages={blankPages}
        />
      ) : null}
      {sections?.goingIn.forms.map((f, i) => <FormLine key={`in${i}`} f={f} />)}
      {sections ? <ComingHome sections={sections} passport={passport} /> : null}
      {!domestic && !loading ? <SourcesLine visa={visa} official={official} sections={sections} /> : null}
    </div>
  );
}

const PAD: React.CSSProperties = { padding: "0 6px", fontSize: 13, lineHeight: 1.45, color: "var(--ink-2)" };

/**
 * COMING HOME: exit forms first (tied to the flight out), then re-entry and
 * customs ("usually runs" + program lane), then anything on the ground at the
 * arrival city. Every line comes from data; nothing to say → section hidden.
 */
function ComingHome({ sections, passport }: { sections: EntrySections; passport?: string | null }) {
  const exit = sections.leaving.forms;
  const ch = sections.comingHome;
  // Going home on your own country's passport: no generic re-entry rule.
  const ownCountry = !!ch && !!passport && toCountryCode(passport) === ch.home_country;
  const reentry = ownCountry ? null : ch?.reentry ?? null;
  const ground = ch?.ground?.lines ?? [];
  if (!exit.length && !reentry && !ch?.customs && !ground.length) return null;
  return (
    <div style={{ marginTop: 6 }}>
      <Section title="Coming home">
        {exit.map((f, i) => <ReturnFormLine key={`out${i}`} f={f} />)}
        {reentry ? <Line>{reentry}</Line> : null}
        {ch?.customs ? <Line>{ch.customs}</Line> : null}
        {ch && !ch.customs && ch.home_country === "US" ? <Line muted>Text Travis your flight home to see customs timing.</Line> : null}
        {ground.length ? (
          <>
            <div style={{ color: "var(--ink-3)", margin: "8px 0 4px" }}>On the ground in {ch?.ground?.city}</div>
            {ground.map((g, i) => <Line key={`g${i}`}>{g}</Line>)}
          </>
        ) : null}
      </Section>
    </div>
  );
}

/** One line naming every source the overlay drew on, plus the official verify link. */
function SourcesLine({ visa, official, sections }: { visa: VisaData | null; official: OfficialSource | null; sections: EntrySections | null }) {
  const names: string[] = [];
  const add = (n: string | null | undefined) => n && !names.includes(n) && names.push(n);
  if (visa?.source) add(`${/travel buddy/i.test(visa.source) ? "Travel Buddy visa data" : visa.source}${visa.syncedAt ? ` (updated ${formatRelative(visa.syncedAt)})` : ""}`);
  for (const f of [...(sections?.goingIn.forms ?? []), ...(sections?.leaving.forms ?? [])]) {
    if (f.rule.source !== "curated") continue;
    try {
      add(new URL(f.rule.official_url).hostname.replace(/^(www|apps)\./, ""));
    } catch { /* not a URL */ }
  }
  if (sections?.goingIn.blankPages) add("US State Department");
  if (sections?.comingHome?.customs) add("CBP"); // only when a CBP line is shown
  for (const n of sections?.comingHome?.ground?.sources ?? []) add(n);
  if (!names.length && !official) return null;
  return (
    <div style={{ margin: "14px 0 4px", paddingTop: 12, borderTop: "1px solid var(--hair)", fontSize: 11.5, color: "var(--ink-3)" }}>
      Sources: {names.join(" · ")}
      {official ? (
        <>
          {names.length ? " · " : ""}
          <ExtLink href={official.url} title={official.notes ?? official.label}>Verify ↗</ExtLink>
        </>
      ) : null}
    </div>
  );
}

/**
 * One passport line. Rule + trip dates known: "Passport must be valid through
 * Dec 29, 2026 · Add expiry →" (opens a small sheet with the month/year
 * picker). A saved expiry that passes hides it; one that's too short (or right
 * at the cutoff) says so. Blank pages ride along on the same line.
 */
function PassportLine({ rule: ruleText, start, end, passport, blankPages }: {
  rule: string | null;
  start: string | null;
  end: string | null;
  passport?: string | null;
  blankPages: string | null;
}) {
  const { user, userProfile, updateProfile } = useAuth();
  const [open, setOpen] = React.useState(false);
  const rule = parseValidity(ruleText);
  // The saved expiry belongs to the profile passport; skip it if this search uses another.
  const profilePassport = (userProfile?.passport_country as string | null) ?? null;
  const samePassport = !profilePassport || !passport || profilePassport.toLowerCase() === passport.toLowerCase();
  const expires = samePassport ? ((userProfile?.passport_expires as string | null) ?? null) : null;
  const canEdit = !!user && samePassport;
  const label = <span style={{ color: "var(--ink-3)" }}>Passport</span>;
  const pages = blankPages ? ` · ${blankPages}` : "";

  let body: React.ReactNode = null;
  let warn = false;
  let action = "Add expiry";
  if (rule && start && end) {
    const until = formatDay(validUntil(rule, start, end));
    if (expires && atCutoff(expires, rule, start, end)) {
      warn = true;
      action = "Update expiry";
      body = <>Your passport expires {formatExpiry(expires)}, right at the cutoff ({until}). Check the exact date</>;
    } else if (expires && !passportOk(expires, rule, start, end)) {
      warn = true;
      action = "Update expiry";
      body = <>Your passport expires {formatExpiry(expires)}; it must be valid through {until}</>;
    } else if (!expires) {
      body = <>Passport must be valid through {until}</>;
    }
    // Saved and passes: nothing to say about validity.
  } else {
    const short = shortPassportRule(ruleText);
    if (short) body = <>{label} · {short}</>;
  }
  if (!body && !blankPages) return null;

  return (
    <>
      <Line>
        <span style={warn ? { color: "var(--signal-warn)" } : undefined}>
          {body ?? <>{label} · {blankPages}</>}
          {body ? pages : ""}
        </span>
        {body && canEdit && rule && start && end ? (
          <>
            {" · "}
            <button
              type="button"
              onClick={() => setOpen(true)}
              style={{ background: "none", border: 0, padding: 0, color: "var(--ink)", textDecoration: "underline", cursor: "pointer", font: "inherit" }}
            >
              {action} →
            </button>
          </>
        ) : null}
      </Line>
      {canEdit ? (
        <BottomSheet open={open} onOpenChange={setOpen} title="Passport expiry" description="Travis checks it against every trip.">
          <PassportExpiryEditor
            initial={expires}
            onSave={async (v) => {
              updateProfile(await savePassportExpiry(user!.id, v));
              setOpen(false);
            }}
          />
        </BottomSheet>
      ) : null}
    </>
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

/** "required · by air only · free" */
function formLabel(r: FormItem["rule"]): string {
  const free = !!r.fee && /^free$/i.test(r.fee);
  return [r.requirement === "required" ? "required" : "recommended", conditionText(r), r.requirement_note, free ? "free" : null]
    .filter(Boolean).join(" · ");
}

/** Coming home: one short line per form; the full how-to sits in ENTRY or on the official site. */
function ReturnFormLine({ f }: { f: FormItem }) {
  const w = f.window;
  const closes = w?.closes_local && Date.parse(w.closes_utc) > Date.now() ? ` · closes ${localClock(w.closes_local)}` : "";
  return (
    <Line>
      <span style={{ color: "var(--ink)" }}><strong>{f.rule.name}</strong> · {formLabel(f.rule)}</span>{closes}
    </Line>
  );
}

function FormLine({ f }: { f: FormItem }) {
  const r = f.rule;
  const to = r.anchor === "departure" ? "the flight" : "landing";
  const rule =
    r.opens_hours_before == null
      ? `any time before ${to}`
      : r.closes_hours_before
        ? `${r.opens_hours_before} h to ${r.closes_hours_before} h before ${to}`
        : `in the ${spanText(r.opens_hours_before)} before ${to}`;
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
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ color: "var(--ink)" }}>
        <strong>{r.name}</strong> · {formLabel(r)}
      </div>
      <div>File online {rule}.</div>
      {when ? <div style={{ color: "var(--ink)" }}>{when}</div> : null}
      <div><ExtLink href={r.official_url}>Official site ↗</ExtLink></div>
    </div>
  );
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
