/**
 * Centralized PT-BR numeric parsing, sanitization, and formatting helpers.
 * Never fabricates 0 / 0,00 / 0,0001 for empty fields, while preserving
 * intentional zeros and full decimal precision.
 */

export interface PtBrSanitizeOptions {
  allowDecimals?: boolean;
  allowNegative?: boolean;
  maxDecimals?: number;
}

export interface PtBrFormatOptions {
  minDecimals?: number;
  maxDecimals?: number;
  useGrouping?: boolean;
}

/**
 * Parses a PT-BR or canonical JS numeric string (or number) into a finite number,
 * returning null for empty/blank/invalid inputs (never defaults to 0).
 */
export function parsePtBrNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value !== "string") return null;

  const trimmed = value.trim().replace(/\s+/g, "");
  if (!trimmed || trimmed === "-" || trimmed === "," || trimmed === ".") {
    return null;
  }

  let normalized = trimmed;
  const hasComma = normalized.includes(",");
  const hasDot = normalized.includes(".");

  if (hasComma) {
    // PT-BR style: dots are thousands separators, comma is decimal separator
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  } else if (hasDot) {
    const dotParts = normalized.split(".");
    if (dotParts.length > 2) {
      // Multiple dots => thousands separators (e.g. "1.000.000")
      normalized = normalized.replace(/\./g, "");
    }
    // Single dot => treat as canonical JS decimal separator (e.g. "0.0001", "12.50")
  }

  // Remove any trailing decimal separator left during typing (e.g. "10." -> "10")
  if (normalized.endsWith(".")) {
    normalized = normalized.slice(0, -1);
  }
  if (!normalized || normalized === "-") return null;

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Sanitizes raw user typing/paste into a valid editable PT-BR numeric string.
 * Allows empty string, intentional "0", intermediate trailing comma ("10,"),
 * and full decimals ("0,0001"). Converts single numpad dot to comma when decimals allowed.
 */
export function sanitizePtBrNumericInput(
  raw: string,
  options: PtBrSanitizeOptions = {}
): string {
  const { allowDecimals = true, allowNegative = false, maxDecimals } = options;
  if (!raw) return "";

  let text = String(raw).trim().replace(/\s+/g, "");
  if (!text) return "";

  // Detect negative sign at start
  const isNegative = allowNegative && text.startsWith("-");
  text = text.replace(/-/g, "");

  if (!allowDecimals) {
    const digitsOnly = text.replace(/\D/g, "");
    if (!digitsOnly) return isNegative ? "-" : "";
    return isNegative ? `-${digitsOnly}` : digitsOnly;
  }

  // Handle pasted PT-BR with thousands dots + comma (e.g. "1.234,56")
  const hasComma = text.includes(",");
  const hasDot = text.includes(".");
  if (hasComma && hasDot) {
    text = text.replace(/\./g, "");
  } else if (hasDot && !hasComma) {
    const dotParts = text.split(".");
    if (dotParts.length > 2) {
      // Multiple dots: keep all digits as integer (thousands separators pasted)
      text = text.replace(/\./g, "");
    } else {
      // Single dot: convert to PT-BR comma (numpad or canonical decimal paste)
      text = text.replace(".", ",");
    }
  }

  // Keep only digits and first comma
  let result = "";
  let seenComma = false;
  let decimalCount = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch >= "0" && ch <= "9") {
      if (seenComma) {
        if (typeof maxDecimals === "number" && decimalCount >= maxDecimals) {
          continue;
        }
        decimalCount++;
      }
      result += ch;
    } else if (ch === "," && !seenComma) {
      seenComma = true;
      result += ",";
    }
  }

  if (isNegative) {
    return `-${result}`;
  }
  return result;
}

/**
 * Converts a PT-BR editable string into a canonical JS numeric string
 * so legacy handlers calling Number(e.target.value) or parseFloat(e.target.value)
 * continue working accurately without NaN or dropped decimals.
 */
export function toCanonicalNumericString(ptBrText: string): string {
  const trimmed = String(ptBrText ?? "").trim();
  if (!trimmed || trimmed === "-" || trimmed === ",") return "";

  const parsed = parsePtBrNumber(trimmed);
  if (parsed === null) return "";

  // Preserve exact typed decimal representation (including trailing zeros if numeric)
  let normalized = trimmed;
  if (normalized.includes(",")) {
    normalized = normalized.replace(/\./g, "").replace(",", ".");
  } else if ((normalized.match(/\./g) || []).length > 1) {
    normalized = normalized.replace(/\./g, "");
  }
  if (normalized.endsWith(".")) {
    normalized = normalized.slice(0, -1);
  }
  if (normalized.startsWith(".")) {
    normalized = `0${normalized}`;
  }
  if (normalized.startsWith("-.")) {
    normalized = `-0${normalized.slice(1)}`;
  }
  // Ensure canonical result is valid numeric text
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return String(parsed);
  }
  return normalized;
}

/**
 * Formats a value into PT-BR display text.
 * Returns "" when value is empty, null, undefined, or non-finite.
 * Preserves intentional zero ("0") and required decimal precision.
 */
export function formatPtBrNumber(
  value: number | string | null | undefined,
  options: PtBrFormatOptions = {}
): string {
  if (value === null || value === undefined || value === "") return "";
  const parsed = parsePtBrNumber(value);
  if (parsed === null) return "";

  const { minDecimals = 0, maxDecimals = 6, useGrouping = true } = options;
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: Math.max(minDecimals, maxDecimals),
    useGrouping,
  }).format(parsed);
}

/**
 * Converts a stored value into an ungrouped PT-BR editable string for focused inputs.
 */
export function toEditablePtBrString(
  value: number | string | null | undefined,
  options: { allowDecimals?: boolean; maxDecimals?: number } = {}
): string {
  if (value === null || value === undefined || value === "") return "";
  const parsed = parsePtBrNumber(value);
  if (parsed === null) return "";

  const { allowDecimals = true, maxDecimals = 6 } = options;
  if (!allowDecimals) {
    return new Intl.NumberFormat("pt-BR", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
      useGrouping: false,
    }).format(parsed);
  }

  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
    useGrouping: false,
  }).format(parsed);
}

/**
 * Resolves decimal behavior from an HTML-style step attribute.
 * Never alters or forces values when empty.
 */
export function resolveStepDecimalConfig(step?: string | number): {
  allowDecimals: boolean;
  maxDecimals: number;
} {
  if (step === undefined || step === null || step === "") {
    return { allowDecimals: true, maxDecimals: 6 };
  }
  const s = String(step).trim().toLowerCase();
  if (s === "any") {
    return { allowDecimals: true, maxDecimals: 6 };
  }
  if (/^\d+$/.test(s)) {
    return { allowDecimals: false, maxDecimals: 0 };
  }
  const match = s.match(/\.(\d+)/);
  if (match && match[1]) {
    const stepDecimals = match[1].length;
    // Allow at least 2 extra precision digits for intermediate/high-precision values (e.g. step=0.01 -> up to 4, step=0.0001 -> up to 6)
    return { allowDecimals: true, maxDecimals: Math.max(stepDecimals + 2, 4) };
  }
  return { allowDecimals: true, maxDecimals: 6 };
}
