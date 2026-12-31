import type { Product, ProductSaleMode, WholesalePriceTier } from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "./safeData.js";
import { roundCurrency } from "./addons.js";

/**
 * Resolves the effective sale mode of a product while remaining fully backward-compatible
 * with legacy products that only have `isWholesaleEnabled`.
 */
export function resolveProductSaleMode(
  product?: Partial<Product> | null
): ProductSaleMode {
  if (!product) return "varejo";
  if (
    product.saleMode === "varejo" ||
    product.saleMode === "atacado" ||
    product.saleMode === "ambos"
  ) {
    return product.saleMode;
  }
  const hasLegacyWholesale =
    Boolean(product.isWholesaleEnabled) &&
    (asNumber(product.wholesale_price, 0) > 0 ||
      asArray(product.wholesaleTiers).length > 0);
  return hasLegacyWholesale ? "ambos" : "varejo";
}

export function isWholesaleEnabledForProduct(
  product?: Partial<Product> | null
): boolean {
  const mode = resolveProductSaleMode(product);
  return mode === "atacado" || mode === "ambos";
}

export function isWholesaleOnlyProduct(
  product?: Partial<Product> | null
): boolean {
  return resolveProductSaleMode(product) === "atacado";
}

/**
 * Sanitizes and sorts progressive wholesale tiers ascending by `minQty`.
 */
export function normalizeWholesaleTiers(
  rawTiers: unknown
): WholesalePriceTier[] {
  if (!Array.isArray(rawTiers)) return [];
  const cleaned: WholesalePriceTier[] = [];
  for (let i = 0; i < rawTiers.length; i++) {
    const entry = rawTiers[i] as Record<string, unknown> | null;
    if (!entry || typeof entry !== "object") continue;
    const minQty = Math.max(1, Math.floor(asNumber(entry.minQty, 0)));
    const hasMax =
      entry.maxQty !== undefined &&
      entry.maxQty !== null &&
      String(entry.maxQty).trim() !== "";
    const rawMax = hasMax ? Math.floor(asNumber(entry.maxQty, 0)) : null;
    const maxQty = rawMax !== null && rawMax > 0 ? rawMax : null;
    const unitPrice = roundCurrency(Math.max(0, asNumber(entry.unitPrice, 0)));
    const hasProductionDaysField = Object.prototype.hasOwnProperty.call(
      entry,
      "productionDays"
    );
    let normalizedProductionDays: number | null | undefined = undefined;
    if (hasProductionDaysField) {
      if (
        entry.productionDays === null ||
        entry.productionDays === "" ||
        entry.productionDays === undefined
      ) {
        normalizedProductionDays = null;
      } else {
        const parsedDays = Number(entry.productionDays);
        if (Number.isFinite(parsedDays) && parsedDays >= 0) {
          normalizedProductionDays = Math.floor(parsedDays);
        } else {
          normalizedProductionDays = null;
        }
      }
    }
    cleaned.push({
      ...(typeof entry.id === "string" && entry.id.trim() ? { id: entry.id.trim() } : {}),
      minQty,
      maxQty,
      unitPrice,
      ...(normalizedProductionDays !== undefined
        ? { productionDays: normalizedProductionDays }
        : {}),
    });
  }
  return cleaned.sort((a, b) => a.minQty - b.minQty);
}

/**
 * Returns the effective progressive tiers for a product.
 * Falls back to synthesizing a single tier from legacy `wholesale_min_qty` + `wholesale_price`
 * when `wholesaleTiers` has not been configured yet.
 */
export function getEffectiveWholesaleTiers(
  product?: Partial<Product> | null
): WholesalePriceTier[] {
  if (!product || !isWholesaleEnabledForProduct(product)) return [];
  const explicit = normalizeWholesaleTiers(product.wholesaleTiers);
  if (explicit.length > 0) return explicit;

  const legacyPrice = roundCurrency(Math.max(0, asNumber(product.wholesale_price, 0)));
  if (legacyPrice <= 0) return [];
  const legacyMin = Math.max(1, Math.floor(asNumber(product.wholesale_min_qty, 5)));
  const legacyMax =
    product.wholesale_max_qty && asNumber(product.wholesale_max_qty, 0) >= legacyMin
      ? Math.floor(asNumber(product.wholesale_max_qty, 0))
      : null;

  return [{ minQty: legacyMin, maxQty: legacyMax, unitPrice: legacyPrice }];
}

/**
 * Validates progressive tiers for invalid bounds, negative prices, and overlapping ranges.
 */
export function validateWholesaleTiers(
  tiers: WholesalePriceTier[],
  saleMode: ProductSaleMode,
  options?: { minLeadDays?: number }
): { isValid: boolean; errors: string[] } {
  if (saleMode === "varejo") return { isValid: true, errors: [] };
  const errors: string[] = [];
  const minLeadDays =
    typeof options?.minLeadDays === "number" && Number.isFinite(options.minLeadDays)
      ? Math.max(0, Math.floor(options.minLeadDays))
      : 0;

  if (tiers.length === 0) {
    return { isValid: true, errors: [] };
  }

  const sorted = [...tiers].sort((a, b) => a.minQty - b.minQty);

  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const rowLabel = `Faixa ${i + 1}`;
    if (!Number.isInteger(t.minQty) || t.minQty < 1) {
      errors.push(`${rowLabel}: a quantidade mínima deve ser pelo menos 1.`);
    }
    if (t.maxQty !== null && t.maxQty !== undefined) {
      if (!Number.isInteger(t.maxQty) || t.maxQty < t.minQty) {
        errors.push(
          `${rowLabel}: a quantidade máxima deve ser maior ou igual à mínima (${t.minQty}).`
        );
      }
    }
    if (!Number.isFinite(t.unitPrice) || t.unitPrice < 0) {
      errors.push(`${rowLabel}: o preço unitário não pode ser negativo.`);
    }
    if (
      t.productionDays !== undefined &&
      t.productionDays !== null &&
      String(t.productionDays).trim() !== ""
    ) {
      const daysVal = Number(t.productionDays);
      if (!Number.isFinite(daysVal) || !Number.isInteger(daysVal) || daysVal < 0) {
        errors.push(`${rowLabel}: informe um número inteiro de dias úteis válido.`);
      } else if (daysVal < minLeadDays) {
        errors.push(
          `${rowLabel}: para produtos fabricados ou personalizados, o prazo mínimo de produção é de ${minLeadDays} dias úteis.`
        );
      }
    }

    if (i > 0) {
      const prev = sorted[i - 1];
      const prevEnd =
        prev.maxQty === null || prev.maxQty === undefined ? Infinity : prev.maxQty;
      if (t.minQty <= prevEnd) {
        errors.push(
          `Conflito entre faixas: "${formatWholesaleTierLabel(prev)}" se sobrepõe a "${formatWholesaleTierLabel(t)}".`
        );
      }
    }
  }

  return { isValid: errors.length === 0, errors };
}

export function formatWholesaleTierLabel(tier: Pick<WholesalePriceTier, "minQty" | "maxQty">): string {
  const min = Math.max(1, Math.floor(asNumber(tier.minQty, 1)));
  const max =
    tier.maxQty !== null && tier.maxQty !== undefined && Number(tier.maxQty) > 0
      ? Math.floor(Number(tier.maxQty))
      : null;

  if (max === null) {
    return `A partir de ${min} un.`;
  }
  if (max === min) {
    return `${min} un.`;
  }
  return `${min} a ${max} un.`;
}

/**
 * Returns the minimum enforceable purchase quantity for a product.
 * - `atacado`: enforces `wholesale_min_qty` (or lowest tier's `minQty`, at least 1).
 * - `varejo` / `ambos`: minimum is always 1.
 */
export function getProductMinPurchaseQty(product?: Partial<Product> | null): number {
  if (!product) return 1;
  const mode = resolveProductSaleMode(product);
  if (mode !== "atacado") return 1;

  const explicitMin = Math.floor(asNumber(product.wholesale_min_qty, 0));
  if (explicitMin >= 1) return explicitMin;

  const tiers = getEffectiveWholesaleTiers(product);
  if (tiers.length > 0) return Math.max(1, tiers[0].minQty);
  return 1;
}

export interface ResolvedUnitPriceResult {
  unitPrice: number;
  saleMode: ProductSaleMode;
  isWholesaleTierApplied: boolean;
  appliedTier: WholesalePriceTier | null;
  tierLabel: string;
  minPurchaseQty: number;
  meetsMinimum: boolean;
  nextTier: WholesalePriceTier | null;
  productionDays: number | null;
}

/**
 * Single source of truth for resolving a product's base unit price for a given quantity.
 * Shared across Product Page, Product Modal, Checkout, Admin Orders, and Backend validation.
 */
export function resolveProductUnitPriceForQty(
  product: Partial<Product> | null | undefined,
  quantity: number
): ResolvedUnitPriceResult {
  const qty = Math.max(1, Math.floor(asNumber(quantity, 1)));
  const saleMode = resolveProductSaleMode(product);
  const retailBase = roundCurrency(
    Math.max(0, asNumber(product?.retail_price ?? product?.current_price ?? product?.price, 0))
  );
  const minPurchaseQty = getProductMinPurchaseQty(product);
  const meetsMinimum = qty >= minPurchaseQty;

  const extractTierDays = (tier?: WholesalePriceTier | null): number | null => {
    if (!tier || tier.productionDays === null || tier.productionDays === undefined) {
      return null;
    }
    const d = Number(tier.productionDays);
    return Number.isFinite(d) && d >= 0 ? Math.floor(d) : null;
  };

  if (!product || saleMode === "varejo") {
    return {
      unitPrice: retailBase,
      saleMode: "varejo",
      isWholesaleTierApplied: false,
      appliedTier: null,
      tierLabel: "",
      minPurchaseQty: 1,
      meetsMinimum: true,
      nextTier: null,
      productionDays: null,
    };
  }

  const tiers = getEffectiveWholesaleTiers(product);
  const matchingTier =
    tiers.find((t) => {
      const upper = t.maxQty === null || t.maxQty === undefined ? Infinity : t.maxQty;
      return qty >= t.minQty && qty <= upper;
    }) || null;

  const nextTier = tiers.find((t) => t.minQty > qty) || null;

  if (matchingTier) {
    return {
      unitPrice: roundCurrency(matchingTier.unitPrice),
      saleMode,
      isWholesaleTierApplied: true,
      appliedTier: matchingTier,
      tierLabel: formatWholesaleTierLabel(matchingTier),
      minPurchaseQty,
      meetsMinimum,
      nextTier,
      productionDays: extractTierDays(matchingTier),
    };
  }

  // No exact tier match
  if (saleMode === "atacado") {
    // If quantity is above the highest bounded tier, keep the last tier's price;
    // if below the first tier (only when validation hasn't blocked it yet), show first tier or retail base.
    const legacyWholesale = roundCurrency(Math.max(0, asNumber(product.wholesale_price, 0)));
    const highestTier = tiers.length > 0 ? tiers[tiers.length - 1] : null;
    const lowestTier = tiers.length > 0 ? tiers[0] : null;
    const fallbackTier =
      highestTier && qty > highestTier.minQty
        ? highestTier
        : lowestTier && qty < lowestTier.minQty
        ? lowestTier
        : null;
    const fallbackPrice = fallbackTier
      ? roundCurrency(fallbackTier.unitPrice)
      : legacyWholesale > 0
      ? legacyWholesale
      : retailBase;

    return {
      unitPrice: fallbackPrice,
      saleMode,
      isWholesaleTierApplied: Boolean(fallbackTier || legacyWholesale > 0),
      appliedTier: fallbackTier,
      tierLabel: fallbackTier ? formatWholesaleTierLabel(fallbackTier) : "",
      minPurchaseQty,
      meetsMinimum,
      nextTier,
      productionDays: extractTierDays(fallbackTier),
    };
  }

  // saleMode === "ambos" without matching tier: check if qty exceeds highest bounded tier
  const highestTier = tiers.length > 0 ? tiers[tiers.length - 1] : null;
  if (highestTier && highestTier.maxQty !== null && highestTier.maxQty !== undefined && qty > highestTier.maxQty) {
    return {
      unitPrice: roundCurrency(highestTier.unitPrice),
      saleMode,
      isWholesaleTierApplied: true,
      appliedTier: highestTier,
      tierLabel: formatWholesaleTierLabel(highestTier),
      minPurchaseQty,
      meetsMinimum,
      nextTier: null,
      productionDays: extractTierDays(highestTier),
    };
  }

  return {
    unitPrice: retailBase,
    saleMode,
    isWholesaleTierApplied: false,
    appliedTier: null,
    tierLabel: "",
    minPurchaseQty: 1,
    meetsMinimum: true,
    nextTier,
    productionDays: null,
  };
}

export interface TierEconomics {
  unitPrice: number;
  totalCost: number;
  profit: number;
  marginPercent: number;
  isBelowCost: boolean;
}

export function calculateWholesaleTierEconomics(
  unitPrice: number,
  totalCost: number
): TierEconomics {
  const safePrice = roundCurrency(Math.max(0, asNumber(unitPrice, 0)));
  const safeCost = Math.max(0, asNumber(totalCost, 0));
  const profit = roundCurrency(safePrice - safeCost);
  const marginPercent =
    safePrice > 0 ? Math.round(((profit / safePrice) * 100) * 100) / 100 : 0;
  return {
    unitPrice: safePrice,
    totalCost: safeCost,
    profit,
    marginPercent,
    isBelowCost: safePrice > 0 && profit < 0,
  };
}

/**
 * Sanitizes a personalization text list while PRESERVING duplicate texts and original order.
 */
export function normalizePersonalizationList(
  raw: unknown,
  charLimit?: number
): string[] {
  if (!Array.isArray(raw)) return [];
  const limit =
    typeof charLimit === "number" && Number.isFinite(charLimit) && charLimit > 0
      ? Math.floor(charLimit)
      : 0;
  return raw
    .map((entry) => {
      const text = asString(entry).trim();
      if (!text) return "";
      return limit > 0 ? text.slice(0, limit) : text;
    })
    .filter((text) => text.length > 0);
}

/**
 * Determines whether the individual per-unit personalization list should be displayed
 * for a given product and order item.
 */
export function shouldShowWholesalePersonalization(
  product?: Partial<Product> | null,
  existingList?: unknown
): boolean {
  if (Array.isArray(existingList) && existingList.length > 0) return true;
  if (!product) return false;
  if (product.wholesalePersonalizationEnabled === true) return true;
  if (product.wholesalePersonalizationEnabled === false) return false;
  // Backward compatibility: if legacy wholesale product has text personalization field configured, allow list
  if (isWholesaleEnabledForProduct(product)) {
    const settings = asArray<any>(product.personalizationSettings);
    return settings.some((s) => s && s.type === "text");
  }
  return false;
}

export function isWholesalePersonalizationRequiredForItem(
  product?: Partial<Product> | null
): boolean {
  if (!product) return false;
  return (
    product.wholesalePersonalizationEnabled === true &&
    product.wholesalePersonalizationRequired === true
  );
}

export function getWholesalePersonalizationConfig(product?: Partial<Product> | null): {
  enabled: boolean;
  required: boolean;
  label: string;
  charLimit: number;
} {
  const label =
    asString(product?.wholesalePersonalizationLabel).trim() ||
    "Personalização da unidade (ex: nome)";
  const charLimit = Math.max(0, Math.floor(asNumber(product?.wholesalePersonalizationCharLimit, 0)));
  return {
    enabled: Boolean(product?.wholesalePersonalizationEnabled),
    required: isWholesalePersonalizationRequiredForItem(product),
    label,
    charLimit,
  };
}

export function validateItemPersonalizationList(
  product: Partial<Product> | null | undefined,
  itemQuantity: number,
  rawList: unknown
): { isValid: boolean; error: string | null; list: string[] } {
  const cfg = getWholesalePersonalizationConfig(product);
  const list = normalizePersonalizationList(rawList, cfg.charLimit || undefined);
  const qty = Math.max(1, Math.floor(asNumber(itemQuantity, 1)));

  if (cfg.required && list.length < qty) {
    const missing = qty - list.length;
    const prodName = asString(product?.product_name, "este produto");
    return {
      isValid: false,
      error: `Preencha todas as ${qty} personalizações de "${prodName}" (faltam ${missing}).`,
      list,
    };
  }

  return { isValid: true, error: null, list };
}

/**
 * Deterministic key for cart deduplication that keeps items with different personalization lists separate.
 */
export function buildCartPersonalizationListKey(rawList: unknown): string {
  const list = normalizePersonalizationList(rawList);
  if (list.length === 0) return "";
  return list.join("\u241F");
}

export interface ProductCardPricingSummary {
  saleMode: ProductSaleMode;
  hasWholesale: boolean;
  isWholesaleOnly: boolean;
  displayPrice: number;
  originalPrice: number;
  minQtyForBestPrice: number;
  isStartingFromPrice: boolean;
  wholesaleBadgeLabel: string | null;
  minPurchaseQty: number;
}

/**
 * Computes canonical pricing display info for storefront product cards.
 * - Progressive wholesale products show "A partir de R$ ..." using the lowest tier unit price
 *   and the exact quantity required to obtain it.
 * - Standard retail products show their unit retail price.
 */
export function getProductCardPricingSummary(
  product?: Partial<Product> | null
): ProductCardPricingSummary {
  const saleMode = resolveProductSaleMode(product);
  const hasWholesale = isWholesaleEnabledForProduct(product);
  const isWholesaleOnly = isWholesaleOnlyProduct(product);
  const minPurchaseQty = getProductMinPurchaseQty(product);
  const retailBase = roundCurrency(
    Math.max(0, asNumber(product?.retail_price ?? product?.current_price ?? product?.price, 0))
  );
  const originalPrice = roundCurrency(Math.max(0, asNumber(product?.original_price, 0)));

  if (hasWholesale) {
    const tiers = getEffectiveWholesaleTiers(product).filter((t) => t.unitPrice > 0);
    if (tiers.length > 0) {
      const lowestTier = tiers.reduce((best, curr) => {
        if (curr.unitPrice < best.unitPrice) return curr;
        if (curr.unitPrice === best.unitPrice && curr.minQty < best.minQty) return curr;
        return best;
      }, tiers[0]);

      const shouldShowStartingFrom =
        tiers.length > 1 ||
        lowestTier.minQty > 1 ||
        (saleMode === "ambos" && retailBase > lowestTier.unitPrice);

      return {
        saleMode,
        hasWholesale: true,
        isWholesaleOnly,
        displayPrice: roundCurrency(lowestTier.unitPrice),
        originalPrice: saleMode === "ambos" && retailBase > lowestTier.unitPrice ? retailBase : originalPrice,
        minQtyForBestPrice: lowestTier.minQty,
        isStartingFromPrice: shouldShowStartingFrom,
        wholesaleBadgeLabel: isWholesaleOnly ? "Atacado" : "Varejo & Atacado",
        minPurchaseQty,
      };
    }

    return {
      saleMode,
      hasWholesale: true,
      isWholesaleOnly,
      displayPrice: retailBase,
      originalPrice,
      minQtyForBestPrice: minPurchaseQty,
      isStartingFromPrice: false,
      wholesaleBadgeLabel: isWholesaleOnly ? "Atacado" : "Varejo & Atacado",
      minPurchaseQty,
    };
  }

  return {
    saleMode: "varejo",
    hasWholesale: false,
    isWholesaleOnly: false,
    displayPrice: retailBase,
    originalPrice,
    minQtyForBestPrice: 1,
    isStartingFromPrice: false,
    wholesaleBadgeLabel: null,
    minPurchaseQty: 1,
  };
}

/**
 * Parses a localized currency/decimal input (accepting both "," and "." as decimal separators)
 * into a non-negative rounded number, or null when empty/unparseable.
 */
export function parseLocaleDecimalPrice(raw: string): number | null {
  const cleaned = String(raw ?? "")
    .replace(/R\$/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!cleaned) return null;

  let normalized = cleaned;
  if (cleaned.includes(",") && cleaned.includes(".")) {
    // Assume last separator is the decimal separator (e.g. "1.250,50" or "1,250.50")
    const lastComma = cleaned.lastIndexOf(",");
    const lastDot = cleaned.lastIndexOf(".");
    if (lastComma > lastDot) {
      normalized = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = cleaned.replace(/,/g, "");
    }
  } else if (cleaned.includes(",")) {
    normalized = cleaned.replace(",", ".");
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return roundCurrency(parsed);
}

export function formatLocaleDecimalPrice(value: number): string {
  const safe = roundCurrency(Math.max(0, Number.isFinite(value) ? value : 0));
  return safe.toFixed(2).replace(".", ",");
}

export interface RetailLeadTimeFormRow {
  id: string;
  minQty: number;
  maxQty: number | null;
  days: number | null;
}

/**
 * Lossless transition when toggling product saleMode ("varejo" | "atacado" | "ambos").
 * - Moving into "atacado" or "ambos" promotes existing retail lead-time rows into editable
 *   wholesale tiers only when no wholesale tiers exist yet; existing wholesale tiers always
 *   keep their individual unit prices untouched.
 * - Moving to "varejo" keeps wholesaleTiers in memory (so toggling back does not lose edits)
 *   and seeds retailLeadTimeTiers if empty.
 */
export function transitionProductSaleModeTiers(params: {
  prevMode: ProductSaleMode;
  nextMode: ProductSaleMode;
  wholesaleTiers: WholesalePriceTier[];
  retailLeadTimeTiers: RetailLeadTimeFormRow[];
  currentRetailPrice: number;
}): {
  saleMode: ProductSaleMode;
  wholesaleTiers: WholesalePriceTier[];
  retailLeadTimeTiers: RetailLeadTimeFormRow[];
} {
  const { prevMode, nextMode, wholesaleTiers, retailLeadTimeTiers, currentRetailPrice } = params;
  if (prevMode === nextMode) {
    return { saleMode: nextMode, wholesaleTiers, retailLeadTimeTiers };
  }

  const safeRetailPrice = roundCurrency(Math.max(0, Number(currentRetailPrice) || 0));

  if (nextMode === "atacado" || nextMode === "ambos") {
    if (wholesaleTiers.length > 0) {
      // Preserve every edited wholesale tier unitPrice & productionDays untouched.
      // If any pre-wholesale retail rows were still separate (legacy state), merge them once.
      const existingMins = new Set(wholesaleTiers.map((t) => Math.max(1, Math.floor(Number(t.minQty) || 1))));
      const minExisting = Math.min(...wholesaleTiers.map((t) => Math.max(1, Math.floor(Number(t.minQty) || 1))));
      const extraPreWholesale =
        prevMode === "ambos"
          ? retailLeadTimeTiers
              .filter(
                (r) =>
                  r.maxQty !== null &&
                  r.maxQty < minExisting &&
                  !existingMins.has(Math.max(1, Math.floor(Number(r.minQty) || 1)))
              )
              .map((r, idx) => ({
                id: r.id || `tier-prom-${Date.now()}-${idx}`,
                minQty: Math.max(1, Math.floor(Number(r.minQty) || 1)),
                maxQty: r.maxQty ?? null,
                unitPrice: safeRetailPrice,
                productionDays: r.days ?? null,
              }))
          : [];

      const merged =
        extraPreWholesale.length > 0
          ? [...extraPreWholesale, ...wholesaleTiers].sort((a, b) => a.minQty - b.minQty)
          : wholesaleTiers;

      return {
        saleMode: nextMode,
        wholesaleTiers: merged,
        retailLeadTimeTiers,
      };
    }

    if (retailLeadTimeTiers.length > 0) {
      const promoted: WholesalePriceTier[] = retailLeadTimeTiers.map((row, idx) => ({
        id: row.id || `tier-${Date.now()}-${idx}`,
        minQty: Math.max(1, Math.floor(Number(row.minQty) || 1)),
        maxQty: row.maxQty ?? null,
        unitPrice: safeRetailPrice,
        productionDays: row.days ?? null,
      }));
      return {
        saleMode: nextMode,
        wholesaleTiers: promoted,
        retailLeadTimeTiers,
      };
    }

    return {
      saleMode: nextMode,
      wholesaleTiers: [],
      retailLeadTimeTiers,
    };
  }

  // Transitioning to "varejo"
  const nextRetailRows =
    retailLeadTimeTiers.length > 0
      ? retailLeadTimeTiers
      : wholesaleTiers.map((t, idx) => ({
          id: t.id || `rlt-${Date.now()}-${idx}`,
          minQty: Math.max(1, Math.floor(Number(t.minQty) || 1)),
          maxQty: t.maxQty ?? null,
          days: t.productionDays ?? null,
        }));

  return {
    saleMode: "varejo",
    wholesaleTiers,
    retailLeadTimeTiers: nextRetailRows,
  };
}

