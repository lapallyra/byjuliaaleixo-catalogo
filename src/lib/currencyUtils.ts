const BRL_FORMATTER = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const MISSING_MONETARY_PLACEHOLDER = "—";

function parseMonetaryValue(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const cleaned = trimmed.replace(/^R\$\s*/i, "").trim();
    if (!cleaned) return null;
    const normalized = cleaned.includes(",")
      ? cleaned.replace(/\./g, "").replace(",", ".")
      : cleaned;
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return Number.isFinite(value) ? value : null;
}

/**
 * Formats a monetary value strictly for pt-BR BRL display with 2 decimal places
 * (e.g. "R$ 1.250,00").
 * - Missing, empty, or non-finite values return "—".
 * - Values effectively equal to zero (|v| < 0.005) return "R$ 0,00".
 * - Rounding occurs exclusively on display; internal precision is never modified.
 */
export const formatCurrency = (
  value: number | string | null | undefined,
  options?: { fallback?: string }
): string => {
  const fallback = options?.fallback ?? MISSING_MONETARY_PLACEHOLDER;
  const amount = parseMonetaryValue(value);
  if (amount === null) return fallback;
  const safeAmount = Math.abs(amount) < 0.005 ? 0 : amount;
  return BRL_FORMATTER.format(safeAmount);
};

/**
 * Normalizes unit suffix for compact Brazilian monetary unit display
 * (e.g. "unid" -> "unid.", "h" -> "h", "cm" -> "cm").
 */
export const formatCurrencyUnitSuffix = (unitLabel?: string | null): string => {
  const cleanUnit = typeof unitLabel === "string" ? unitLabel.trim().replace(/^\/+/, "") : "";
  if (!cleanUnit) return "";
  const lower = cleanUnit.toLowerCase();
  if (lower === "unid" || lower === "un" || lower === "un.") return "unid.";
  if (lower === "hora" || lower === "horas") return "h";
  if (lower === "minuto" || lower === "minutos") return "min";
  return cleanUnit;
};

/**
 * Formats a monetary value per unit strictly for display in pt-BR BRL with
 * 2 decimal places and compact slash unit notation:
 * - "R$ 0,51/h"
 * - "R$ 0,17/unid."
 * - "R$ 0,03/cm"
 * Missing or non-finite values return "—" (never "—/h").
 */
export const formatCurrencyPerUnit = (
  value: number | string | null | undefined,
  unitLabel?: string | null,
  options?: { fallback?: string }
): string => {
  const fallback = options?.fallback ?? MISSING_MONETARY_PLACEHOLDER;
  const formatted = formatCurrency(value, { fallback });
  if (formatted === fallback) return fallback;
  const suffix = formatCurrencyUnitSuffix(unitLabel);
  return suffix ? `${formatted}/${suffix}` : formatted;
};

