import * as React from "react";
import { useHome } from "@/lib/home";
import { getCurrencyFromCountryCode } from "@/utils/currencyMapping";
import { SubcardFrame } from "./SubcardFrame";
import { ArrowIcon } from "../IconSet";
import { useCurrencyExchange } from "@/hooks/useCurrencyExchange";
import type { SelectedPlace } from "@/types/place";

type CurrencyCardProps = {
  placeDetails: SelectedPlace | null;
  /** Source currency. Defaults to USD. */
  baseCurrency?: string;
};

const asString = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length > 0 ? t : undefined;
};

const fmt = (n: number): string => {
  if (!Number.isFinite(n)) return "—";
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

export function CurrencyCard({
  placeDetails,
  baseCurrency: baseProp,
}: CurrencyCardProps) {
  // Home currency from the profile's home city; USD when unknown.
  const { cc: homeCc } = useHome();
  const baseCurrency = baseProp ?? (homeCc ? getCurrencyFromCountryCode(homeCc).code : "USD");
  const place = placeDetails
    ? {
        country_code: placeDetails.country_code,
        formatted_address: placeDetails.formatted_address,
        name: placeDetails.name,
      }
    : undefined;

  const { currencyData, targetCurrency, isLoading, error } = useCurrencyExchange(
    baseCurrency,
    place,
  );

  const rate = currencyData?.rate;
  const targetSymbol = asString(currencyData?.symbol);
  const targetName = asString(currencyData?.name);
  const lastUpdated = asString(currencyData?.lastUpdated);

  const [amount, setAmount] = React.useState<number>(100);
  const converted =
    typeof rate === "number" && Number.isFinite(rate)
      ? amount * rate
      : null;

  const sameCurrency = baseCurrency === targetCurrency;
  const headerLabel = sameCurrency
    ? `Currency · ${baseCurrency}`
    : `Currency · ${baseCurrency} → ${targetCurrency ?? "—"}`;

  // "Live" only on real, error-free data. With the fallback mock removed, a
  // failure leaves rate undefined + error set → show "Unavailable", never "Live".
  const meta = isLoading ? (
    <span style={{ color: "var(--ink-3)" }}>Loading…</span>
  ) : rate && !error ? (
    <span
      className="inline-flex items-center gap-1.5 font-travis-mono uppercase"
      style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--signal-ok)" }}
    >
      <span
        aria-hidden
        className="travis-pulse"
        style={{
          width: 6,
          height: 6,
          background: "var(--signal-ok)",
          display: "inline-block",
        }}
      />
      Live
    </span>
  ) : error ? (
    <span
      className="font-travis-mono uppercase"
      style={{ fontSize: 10, letterSpacing: "0.12em", color: "var(--ink-4)" }}
    >
      Unavailable
    </span>
  ) : undefined;

  const footnote = lastUpdated
    ? `Mid-market · updated ${lastUpdated}`
    : undefined;

  // Same currency as home (e.g. a domestic trip): nothing to convert.
  if (sameCurrency && !isLoading) return null;

  // Large amounts read better without cents (Rs14,891 rather than Rs14,890.83).
  const receivedText =
    converted === null
      ? "—"
      : `${targetSymbol ?? ""}${
          converted >= 1000
            ? Math.round(converted).toLocaleString("en-US")
            : fmt(converted)
        }`;

  return (
    <SubcardFrame label={headerLabel} meta={meta} footnote={footnote}>
      <div style={{ padding: "18px 20px", borderBottom: "1px solid var(--hair)" }}>
        <div
          className="grid items-baseline"
          style={{ gridTemplateColumns: "minmax(4.5em, 1fr) auto minmax(0, 1.4fr)", gap: 12 }}
        >
          <div>
            <div
              className="font-travis-mono uppercase"
              style={{
                fontSize: 9.5,
                letterSpacing: "0.16em",
                color: "var(--ink-4)",
                marginBottom: 6,
              }}
            >
              You pay
            </div>
            <div className="flex items-baseline gap-1.5">
              <span
                className="font-travis-mono"
                style={{ fontSize: 22, color: "var(--ink-3)" }}
              >
                {symbolFor(baseCurrency)}
              </span>
              <input
                type="number"
                inputMode="decimal"
                value={Number.isFinite(amount) ? amount : ""}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setAmount(Number.isFinite(v) ? v : 0);
                }}
                className="font-travis-mono tabular-nums bg-transparent border-0 outline-none"
                style={{
                  fontSize: 28,
                  fontWeight: 300,
                  color: "var(--ink)",
                  width: "100%",
                  minWidth: 0,
                  padding: 0,
                  letterSpacing: "-0.01em",
                }}
              />
            </div>
          </div>

          <ArrowIcon style={{ color: "var(--ink-4)", alignSelf: "center" }} />

          <div style={{ textAlign: "right" }}>
            <div
              className="font-travis-mono uppercase"
              style={{
                fontSize: 9.5,
                letterSpacing: "0.16em",
                color: "var(--ink-4)",
                marginBottom: 6,
              }}
            >
              You receive
            </div>
            <div
              className="font-travis-mono tabular-nums"
              style={{
                // Shrink long amounts (e.g. Rs14,891 or ₫2,540,000) so the
                // "You pay" side never gets squeezed.
                fontSize: receivedText.length > 11 ? 19 : receivedText.length > 8 ? 23 : 28,
                fontWeight: 300,
                whiteSpace: "nowrap",
                color: converted !== null ? "var(--ink)" : "var(--ink-4)",
                letterSpacing: "-0.01em",
              }}
            >
              {receivedText}
            </div>
          </div>
        </div>

        <div
          className="font-travis-mono"
          style={{
            marginTop: 14,
            fontSize: 11,
            color: "var(--ink-3)",
            letterSpacing: "0.04em",
          }}
        >
          {rate
            ? `1 ${baseCurrency} = ${rate.toFixed(4)} ${targetCurrency ?? ""}${targetName ? ` · ${targetName}` : ""}`
            : "Rate unavailable"}
        </div>
      </div>
    </SubcardFrame>
  );
}

function symbolFor(code: string): string {
  const map: Record<string, string> = {
    USD: "$",
    EUR: "€",
    GBP: "£",
    JPY: "¥",
    CAD: "C$",
    AUD: "A$",
    CHF: "CHF",
    CNY: "¥",
    INR: "₹",
    KRW: "₩",
    MXN: "$",
    BRL: "R$",
    SGD: "S$",
    THB: "฿",
  };
  return map[code] ?? code;
}
