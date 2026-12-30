import type { StatusKind } from "@/components/travis/StatusPip";
import { isTravelAuth, travelAuthHeadline } from "@/lib/entryAuth";

/**
 * One plain-language answer to "do I need a visa?", derived from the Travel
 * Buddy cache row (status colour + rule label). Shared by the Entry card and
 * the results header so they can never disagree.
 */
export type VisaFacts = {
  status?: string | null; // green | blue | yellow | red
  statusLabel?: string | null;
  maxStayDays?: number | null;
  /** Destination (ISO alpha-2): names its travel authorization (ESTA, eTA, ETA…). */
  countryCode?: string | null;
};

export type EntryVerdict = {
  headline: string;
  sub: string;
  kind: StatusKind;
  /** True when the traveler must do something before flying. */
  actionNeeded: boolean;
  /** Short badge text for the page header. */
  badge: string;
};

export function entryVerdict(v: VisaFacts | null | undefined): EntryVerdict {
  if (!v || (!v.statusLabel && !v.status)) {
    return {
      headline: "Not verified",
      sub: "Check the official government site before booking",
      kind: "note",
      actionNeeded: true,
      badge: "Entry not verified",
    };
  }
  const label = (v.statusLabel ?? "").toLowerCase();
  const color = (v.status ?? "").toLowerCase();
  const stay = v.maxStayDays ? `Stay up to ${v.maxStayDays} days` : null;
  const join = (...xs: (string | null)[]) => xs.filter(Boolean).join(" · ");

  if (/domestic/.test(label)) {
    return { headline: "No visa needed", sub: "Domestic trip", kind: "cleared", actionNeeded: false, badge: "Domestic trip" };
  }
  if (/not required|visa[- ]free|freedom of movement/.test(label) || (!label && color === "green")) {
    return { headline: "No visa needed", sub: stay ?? "Visa-free entry", kind: "cleared", actionNeeded: false, badge: "No visa needed" };
  }
  if (isTravelAuth(label)) {
    const name = travelAuthHeadline(v.statusLabel, v.countryCode);
    return { headline: name, sub: "Quick online permit, not a visa", kind: "attention", actionNeeded: true, badge: name };
  }
  if (/e-?visa/.test(label)) {
    return { headline: "eVisa required", sub: "Apply online before you fly", kind: "attention", actionNeeded: true, badge: "eVisa required" };
  }
  if (/on arrival/.test(label)) {
    return { headline: "Visa on arrival", sub: join("Get it at the airport", stay), kind: "note", actionNeeded: false, badge: "Visa on arrival" };
  }
  if (/visa required|required/.test(label) || color === "red") {
    return { headline: "Visa required", sub: "Apply through an embassy before you fly", kind: "attention", actionNeeded: true, badge: "Visa required" };
  }
  // Unrecognised label: show it verbatim rather than guess.
  return { headline: v.statusLabel ?? "Check entry rules", sub: stay ?? "", kind: "note", actionNeeded: true, badge: v.statusLabel ?? "Check entry rules" };
}

/** "3 months longer than the duration of stay" → "3+ months beyond your stay". */
export function shortPassportRule(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = s.trim();
  let m = t.match(/^(\d+)\s*months?\s*(longer than|beyond|after)/i);
  if (m) return `${m[1]}+ months beyond your stay`;
  m = t.match(/^(\d+)\s*months?$/i);
  if (m) return `Valid ${m[1]}+ months`;
  if (/period of stay|duration of stay/i.test(t)) return "Valid for your whole stay";
  if (/valid on arrival/i.test(t)) return "Valid on arrival";
  return t;
}
