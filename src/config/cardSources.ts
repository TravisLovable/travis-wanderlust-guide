/**
 * Product rule: cards show data from trusted sources only — AI is limited to the
 * AI brief. A card stays hidden while it has no trusted source.
 *
 *   health    — CDC Travelers' Health pages → src/data/cdcHealth.json
 *   transit   — Google Maps Platform (Places + Routes) via `airport-transfer`
 *   pharmacy  — RxNorm (NLM) brand → ingredient → src/data/otcIngredients.json
 *   emergency — national numbers list (versioned) → src/data/emergencyNumbers.json
 *   insider   — HIDDEN: model-written opinion content; belongs in the brief
 *   culture   — HIDDEN: hard-coded, unsourced tips for 12 countries with
 *               substring matching (Phuket→UK, Venice→France). Needs a sourced
 *               replacement before it returns.
 *
 * Build scripts for the datasets live in /scripts.
 */
export const SHOW_CARD = {
  health: true,
  transit: true,
  pharmacy: true,
  emergency: true,
  insider: false,
  culture: false,
} as const;
