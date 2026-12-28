// The paywall (iPhone only), opened by SubscribeGate for one trip:
// "Keep Travis watching Tokyo, Jan 27–30". Annual (with the free month) is
// selected by default; Monthly is the other choice. Prices come from Apple.
//
// After a purchase: texts already on → close and run the action (save the
// trip). First time → "One last step: turn on texts", whose button runs the
// action in that tap, so Messages opens with the opt-in text.

import * as React from "react";
import TermsModal from "@/components/TermsModal";
import PrivacyModal from "@/components/PrivacyModal";
import { buy, loadPlans, restore, type Plan } from "@/lib/billing";
import type { GateTrip } from "@/components/travis/SubscribeGate";

const range = (start: string, end: string) => {
  const d = (s: string) => new Date(`${s}T12:00:00`);
  const a = d(start), b = d(end);
  const m = (x: Date) => x.toLocaleDateString("en-US", { month: "short" });
  if (start === end) return `${m(a)} ${a.getDate()}`;
  return m(a) === m(b) ? `${m(a)} ${a.getDate()}–${b.getDate()}` : `${m(a)} ${a.getDate()} – ${m(b)} ${b.getDate()}`;
};

const POINTS = [
  "A text if entry rules or forms change before you go",
  "Flight delays, gate changes and tight connections",
  "Strikes, closures and what's happening on the ground",
];

export function Paywall({
  trip,
  textsOn,
  onClose,
  onSubscribed,
}: {
  trip: GateTrip;
  /** Texts already connected: no "turn on texts" step. */
  textsOn: boolean;
  onClose: () => void;
  /** Runs the action that was asked for (save / turn on). Called in a tap on the last step. */
  onSubscribed: () => void;
}) {
  const [plans, setPlans] = React.useState<Plan[] | null>(null);
  const [pick, setPick] = React.useState<Plan["id"]>("annual");
  const [busy, setBusy] = React.useState<null | "buy" | "restore">(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const [legal, setLegal] = React.useState<null | "terms" | "privacy">(null);
  const label = `${trip.city}, ${range(trip.start, trip.end)}`;

  React.useEffect(() => {
    let off = false;
    loadPlans()
      .then((p) => {
        if (off) return;
        setPlans(p);
        if (p.length && !p.some((x) => x.id === "annual")) setPick(p[0].id);
      })
      .catch(() => !off && setPlans([]));
    return () => {
      off = true;
    };
  }, []);

  const finish = () => {
    if (textsOn) {
      onClose();
      onSubscribed();
    } else setDone(true);
  };

  const plan = plans?.find((p) => p.id === pick) ?? null;
  const onBuy = async () => {
    if (!plan) return;
    setBusy("buy");
    setNote(null);
    const r = await buy(plan);
    setBusy(null);
    if (r === "ok") finish();
    else if (r === "pending") setNote("Apple is still confirming the purchase. Try again in a minute.");
    else if (r !== "cancelled") setNote(r.error);
  };
  const onRestore = async () => {
    setBusy("restore");
    setNote(null);
    const ok = await restore().catch(() => false);
    setBusy(null);
    if (ok) finish();
    else setNote("No subscription to restore for this Apple ID.");
  };

  const annual = plans?.find((p) => p.id === "annual");
  const monthly = plans?.find((p) => p.id === "monthly");
  const perMonth = (p: Plan) => {
    const { price, currencyCode } = p.pkg.product;
    try {
      return `${new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode }).format(Math.floor((price / 12) * 100) / 100)} a month, billed yearly`;
    } catch {
      return "Billed yearly";
    }
  };
  const trialLen = plan?.trial?.replace(/ free$/, "") ?? null; // "1 month"
  const cta = !plan ? "Subscribe"
    : trialLen === "1 month" ? "Start free month"
    : trialLen ? `Start ${trialLen} free`
    : `Subscribe for ${plan.price} a ${plan.period}`;
  const fine = !plan ? "" : plan.trial
    ? `Free for ${trialLen}, then ${plan.price} a ${plan.period}. Renews automatically unless cancelled at least 24 hours before. Cancel in Settings.`
    : `${plan.price} a ${plan.period}. Renews automatically unless cancelled at least 24 hours before. Cancel in Settings.`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Subscribe to Travis"
      className="font-travis"
      style={{
        position: "fixed", inset: 0, zIndex: 80, background: "var(--bg)", color: "var(--ink)", overflowY: "auto",
        padding: "calc(env(safe-area-inset-top, 0px) + 8px) 20px calc(env(safe-area-inset-bottom, 0px) + 20px)",
      }}
    >
      <div style={{ maxWidth: 420, margin: "0 auto", position: "relative" }}>
        {done ? (
          <div style={{ paddingTop: 110 }}>
            <div aria-hidden style={{ width: 44, height: 44, borderRadius: 999, border: "1px solid var(--signal-ok)", color: "var(--signal-ok)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>✓</div>
            <div style={micro({ marginTop: 22 })}>You're subscribed</div>
            <h1 style={h1}>One last step: turn on texts</h1>
            <p style={{ fontSize: 14, lineHeight: "20px", color: "var(--ink-2)", margin: "12px 0 0" }}>
              Send the text that's ready in Messages. Then Travis starts watching {label}.
            </p>
            <button type="button" onClick={() => { onClose(); onSubscribed(); }} style={{ ...btn, marginTop: 28 }}>
              Open Messages
            </button>
            <p style={fineStyle}>Msg &amp; data rates may apply. Reply STOP anytime.</p>
          </div>
        ) : (
          <>
            <button type="button" onClick={onClose} aria-label="Close" style={closeBtn}>✕</button>
            <div style={micro({ paddingTop: 36 })}>Travis</div>
            <h1 style={{ ...h1, paddingRight: 44 }}>Keep Travis watching {label}</h1>
            <div style={{ marginTop: 20, borderTop: "1px solid var(--hair)" }}>
              {POINTS.map((p) => (
                <div key={p} style={{ display: "flex", gap: 10, alignItems: "baseline", padding: "11px 0", borderBottom: "1px solid var(--hair)", fontSize: 14, lineHeight: "19px", color: "var(--ink-2)" }}>
                  <span aria-hidden style={{ width: 5, height: 5, borderRadius: 9, background: "var(--signal-ok)", flex: "none", transform: "translateY(-2px)" }} />
                  {p}
                </div>
              ))}
            </div>

            <div role="radiogroup" aria-label="Plan" style={{ marginTop: 18 }}>
              {plans === null && <div style={{ ...planBox(false), color: "var(--ink-3)", fontSize: 14 }}>Loading plans…</div>}
              {plans && !plans.length && <div style={{ ...planBox(false), color: "var(--ink-3)", fontSize: 14 }}>Couldn't load plans from Apple. Close and try again.</div>}
              {annual && (
                <PlanRow on={pick === "annual"} onPick={() => setPick("annual")} name="Annual" tag={annual.trial} sub={perMonth(annual)} price={annual.price} per="year" />
              )}
              {monthly && (
                <PlanRow on={pick === "monthly"} onPick={() => setPick("monthly")} name="Monthly" sub="Cancel anytime" price={monthly.price} per="month" />
              )}
            </div>

            <button type="button" onClick={onBuy} disabled={!plan || !!busy} style={{ ...btn, marginTop: 16, opacity: !plan || busy ? 0.6 : 1 }}>
              {busy === "buy" ? "Opening Apple…" : cta}
            </button>
            {note ? <p style={{ ...fineStyle, color: "var(--ink-2)", fontSize: 13 }}>{note}</p> : fine && <p style={fineStyle}>{fine}</p>}
            <div style={{ display: "flex", justifyContent: "center", gap: 18, marginTop: 12, fontSize: 12 }}>
              <button type="button" onClick={onRestore} disabled={!!busy} style={linkBtn}>{busy === "restore" ? "Restoring…" : "Restore purchases"}</button>
              <button type="button" onClick={() => setLegal("terms")} style={linkBtn}>Terms</button>
              <button type="button" onClick={() => setLegal("privacy")} style={linkBtn}>Privacy</button>
            </div>
          </>
        )}
      </div>
      <TermsModal isOpen={legal === "terms"} onClose={() => setLegal(null)} />
      <PrivacyModal isOpen={legal === "privacy"} onClose={() => setLegal(null)} />
    </div>
  );
}

function PlanRow({ on, onPick, name, tag, sub, price, per }: { on: boolean; onPick: () => void; name: string; tag?: string | null; sub: string; price: string; per: string }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={onPick} style={{ ...planBox(on), width: "100%", textAlign: "left", cursor: "pointer" }}>
      <div>
        <div style={{ fontSize: 15, fontWeight: 600, color: "var(--ink)" }}>
          {name}
          {tag && (
            <span style={{ font: "10px var(--mono)", letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--signal-ok)", border: "1px solid color-mix(in oklab, var(--signal-ok) 50%, transparent)", borderRadius: 4, padding: "2px 5px", marginLeft: 8, verticalAlign: 2 }}>
              {tag}
            </span>
          )}
        </div>
        <div style={{ fontSize: 12, color: "var(--ink-3)", marginTop: 2 }}>{sub}</div>
      </div>
      <div style={{ fontSize: 15, color: "var(--ink)", whiteSpace: "nowrap" }}>
        {price}
        <span style={{ fontSize: 12, color: "var(--ink-3)" }}>/{per}</span>
      </div>
    </button>
  );
}

const micro = (x: React.CSSProperties = {}): React.CSSProperties => ({ font: "11px var(--mono)", letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--ink-3)", ...x });
const h1: React.CSSProperties = { font: "600 30px/1.08 var(--display)", letterSpacing: "-0.01em", margin: "10px 0 0", textWrap: "balance" };
const btn: React.CSSProperties = { width: "100%", border: 0, background: "var(--ink)", color: "var(--bg)", borderRadius: 8, padding: "15px", fontSize: 15, fontWeight: 500, lineHeight: "20px", cursor: "pointer", fontFamily: "var(--sans)" };
const fineStyle: React.CSSProperties = { fontSize: 11, lineHeight: "15px", color: "var(--ink-4)", textAlign: "center", marginTop: 10, textWrap: "balance" };
const linkBtn: React.CSSProperties = { background: "none", border: 0, padding: 0, color: "var(--ink-3)", textDecoration: "underline", textUnderlineOffset: 3, cursor: "pointer", fontSize: 12, fontFamily: "var(--sans)" };
const closeBtn: React.CSSProperties = { position: "absolute", right: 0, top: 8, width: 32, height: 32, borderRadius: 999, border: "1px solid var(--hair-strong)", background: "transparent", color: "var(--ink-2)", fontSize: 15, cursor: "pointer" };
const planBox = (on: boolean): React.CSSProperties => ({ border: `1px solid ${on ? "var(--ink)" : "var(--hair)"}`, borderRadius: 10, padding: "12px 14px", display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 10, background: "transparent", fontFamily: "var(--sans)" });
