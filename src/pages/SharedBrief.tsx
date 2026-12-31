import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { format } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTravelContext } from "@/contexts/TravelContext";
import { entryVerdict, type VisaFacts } from "@/lib/entryVerdict";
import { toCountryCode } from "@/lib/countryCodes";
import { LockedEntry, PassportChangeLine } from "@/components/travis/EntryPassport";

type Shared = {
  destination_name: string;
  country_name: string | null;
  country_code: string | null;
  start_date: string;
  end_date: string;
  brief_text: string;
  passport_label: string | null;
  checked_at: string | null;
  created_at: string;
};

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/share-brief`;
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

/** Links made before the fix carry the sender's greeting as the first paragraph. */
const GREETING = /^(good\s+)?(morning|afternoon|evening|hi|hello|hey)\b[^.!?\n]{0,40}[.!]$/i;

const d = (iso: string) => new Date(iso.length === 10 ? iso + "T00:00:00" : iso);

/** Read-only snapshot of a brief someone shared. No sign-in needed. */
export default function SharedBrief() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<Shared | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    fetch(`${FN_URL}?id=${encodeURIComponent(id ?? "")}`, { headers: { apikey: ANON, Authorization: `Bearer ${ANON}` } })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setData)
      .catch(() => setMissing(true));
  }, [id]);

  const start = data ? d(data.start_date) : null, end = data ? d(data.end_date) : null;
  const range = start && end && data!.start_date === data!.end_date
    ? format(start, "MMM d")
    : start && end
    ? start.getMonth() === end.getMonth() ? `${format(start, "MMM d")}–${format(end, "d")}` : `${format(start, "MMM d")}–${format(end, "MMM d")}`
    : "";

  return (
    <div className="min-h-[100dvh] w-full" style={{ background: "var(--bg)", color: "var(--ink)" }}>
      <main className="w-full max-w-[560px] mx-auto px-5 flex flex-col" style={{ paddingTop: "calc(var(--sat) + 40px)", paddingBottom: "calc(var(--sab) + 32px)", rowGap: 24 }}>
        <div className="font-travis-mono uppercase" style={{ fontSize: 10, letterSpacing: "0.16em", color: "var(--ink-3)" }}>
          Shared trip brief · Travis
        </div>
        {missing && (
          <p className="font-travis" style={{ fontSize: 17, color: "rgba(255,255,255,0.7)" }}>
            This link has expired or doesn't exist.
          </p>
        )}
        {data && (
          <>
            <header>
              <h1 className="font-travis" style={{ fontWeight: 500, fontSize: "clamp(28px, 8vw, 44px)", letterSpacing: "-0.02em", lineHeight: 1.1, margin: "0 0 6px", color: "rgba(255,255,255,0.92)" }}>
                {[data.destination_name, range].filter(Boolean).join(" · ")}
              </h1>
              {data.country_name && data.country_name !== data.destination_name && (
                <div className="font-travis" style={{ fontSize: 15, color: "rgba(255,255,255,0.55)" }}>{data.country_name}</div>
              )}
            </header>
            {data.country_code && <SharedEntryTile countryCode={data.country_code} countryName={data.country_name} />}
            <section>
              {data.brief_text.split(/\n\n+/).filter((p, i) => !(i === 0 && GREETING.test(p.trim()))).map((para, i) => (
                <p key={i} className="font-travis" style={{ fontSize: 17, lineHeight: 1.45, color: "rgba(255,255,255,0.86)", margin: "0 0 12px" }}>
                  {para}
                </p>
              ))}
              <div className="font-travis" style={{ fontSize: 12, color: "var(--ink-3)" }}>
                {[data.passport_label ? `Written for a ${data.passport_label} holder` : null,
                  `Checked ${format(d(data.checked_at ?? data.created_at), "MMM d, yyyy")}`].filter(Boolean).join(" · ")}
              </div>
            </section>
          </>
        )}
        <button
          type="button"
          onClick={() => navigate("/")}
          className="w-full font-travis cursor-pointer"
          style={{ border: "1px solid var(--hair-strong)", borderRadius: 6, background: "transparent", color: "var(--ink)", padding: "12px 16px", fontSize: 15 }}
        >
          Get your own brief
        </button>
      </main>
    </div>
  );
}

/**
 * Entry for whoever is reading: their own passport when signed in, else the
 * locked tile (sign in to check). The brief above was written for the sender.
 */
function SharedEntryTile({ countryCode, countryName }: { countryCode: string; countryName: string | null }) {
  const { loading: authLoading } = useAuth();
  const { passport } = useTravelContext();
  const [visa, setVisa] = useState<VisaFacts | null | undefined>(undefined);
  const domestic = !!passport && toCountryCode(passport) === countryCode.toUpperCase();

  useEffect(() => {
    if (!passport || domestic) return;
    let cancelled = false;
    setVisa(undefined);
    supabase.functions
      .invoke("visa-requirements", { body: { destinationCountryCode: countryCode, destination: countryName ?? countryCode, userNationality: passport } })
      .then(({ data, error }) => !cancelled && setVisa(error ? null : data?.data ?? null))
      .catch(() => !cancelled && setVisa(null));
    return () => {
      cancelled = true;
    };
  }, [passport, domestic, countryCode, countryName]);

  const v = passport ? entryVerdict(domestic ? { status: "green", statusLabel: "Domestic trip" } : visa && { ...visa, countryCode }) : null;
  const loading = authLoading || (!!passport && !domestic && visa === undefined);
  return (
    <section style={{ border: "1px solid var(--hair)", borderRadius: 4, background: "var(--bg-inset)", padding: "12px 14px" }}>
      <div className="font-travis-mono uppercase" style={{ fontSize: 9, letterSpacing: "0.16em", color: "var(--ink-3)", marginBottom: 5 }}>
        Entry
      </div>
      {loading ? (
        <span aria-hidden className="travis-sweep" style={{ display: "block", height: 14, background: "var(--bg)", borderRadius: 3 }} />
      ) : !passport || !v ? (
        <LockedEntry />
      ) : (
        <>
          <div className="font-travis" style={{ fontSize: 17, fontWeight: 500, lineHeight: 1.2, color: v.actionNeeded ? "var(--signal-warn)" : "var(--signal-ok)" }}>
            {v.headline}
          </div>
          {v.sub && <div className="font-travis" style={{ fontSize: 11.5, color: "var(--ink-3)", marginTop: 3 }}>{v.sub}</div>}
          <PassportChangeLine style={{ marginTop: 3 }} />
        </>
      )}
    </section>
  );
}
