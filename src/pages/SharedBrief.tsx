import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { format } from "date-fns";

type Shared = {
  destination_name: string;
  country_name: string | null;
  start_date: string;
  end_date: string;
  brief_text: string;
  passport_label: string | null;
  checked_at: string | null;
  created_at: string;
};

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/share-brief`;
const ANON = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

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
              <h1 className="font-travis-display uppercase" style={{ fontWeight: 500, fontSize: "clamp(40px, 11vw, 72px)", letterSpacing: "-0.035em", lineHeight: 0.9, margin: "0 0 8px", color: "rgba(255,255,255,0.92)" }}>
                {data.destination_name.toUpperCase()}
              </h1>
              <div className="font-travis" style={{ fontSize: 15, color: "rgba(255,255,255,0.55)" }}>
                {[data.country_name, range].filter(Boolean).join(" · ")}
              </div>
            </header>
            <section>
              {data.brief_text.split(/\n\n+/).map((para, i) => (
                <p key={i} className="font-travis" style={{ fontSize: 17, lineHeight: 1.45, color: "rgba(255,255,255,0.86)", margin: "0 0 12px" }}>
                  {para}
                </p>
              ))}
              <div className="font-travis-mono uppercase" style={{ fontSize: 9, letterSpacing: "0.14em", color: "var(--ink-3)" }}>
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
