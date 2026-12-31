import type { ProductionLeadTimeTier, WholesalePriceTier } from "@lapallyra/contracts";

export const MIN_FABRICATED_LEAD_TIME_DAYS = 3;
export const LEAD_TIME_PENDING_LABEL = "Prazo de produção a confirmar";

export interface ResolvedProductLeadTime {
  days: number | null; // null = a confirmar (sem faixa correspondente)
  isPending: boolean;
  label: string;
  minDays: number;
  matchedTier: ProductionLeadTimeTier | null;
  source: "tier" | "legacy" | "none";
}

export interface OrderLeadTimeBreakdownItem {
  productId?: string;
  productName: string;
  quantity: number;
  days: number | null;
  isPending: boolean;
  label: string;
  source: "tier" | "legacy" | "none";
}

export interface OrderLeadTimeResult {
  days: number | null; // max across items when all resolved, null if any pending
  minSchedulingDays: number; // max known days (for minimum pickup validation)
  isPending: boolean;
  label: string;
  items: OrderLeadTimeBreakdownItem[];
}

export function isManufacturedOrPersonalizedProduct(product: any): boolean {
  const typeNorm = String(product?.type || "fabricado").toLowerCase().trim();
  const hasPersonalization =
    (Array.isArray(product?.personalizationSettings) &&
      product.personalizationSettings.length > 0) ||
    Boolean(product?.wholesalePersonalizationEnabled);

  if (typeNorm === "fabricado" || typeNorm === "personalizado") {
    return true;
  }
  return hasPersonalization;
}

export function getMinLeadTimeDaysForProduct(product: any): number {
  return isManufacturedOrPersonalizedProduct(product)
    ? MIN_FABRICATED_LEAD_TIME_DAYS
    : 0;
}

export function formatLeadTimeLabel(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(Number(days))) {
    return LEAD_TIME_PENDING_LABEL;
  }
  const safeDays = Math.max(0, Math.floor(Number(days)));
  if (safeDays === 0) return "Pronto / sem prazo de produção";
  if (safeDays === 1) return "1 dia";
  return `${safeDays} dias`;
}

export function formatLeadTimeBusinessLabel(days: number | null | undefined): string {
  if (days === null || days === undefined || !Number.isFinite(Number(days))) {
    return LEAD_TIME_PENDING_LABEL;
  }
  const safeDays = Math.max(0, Math.floor(Number(days)));
  if (safeDays === 0) return "Pronto / sem prazo de produção";
  if (safeDays === 1) return "1 dia útil";
  return `${safeDays} dias úteis`;
}

export function formatLeadTimeTierRangeLabel(
  tier: ProductionLeadTimeTier,
  previousMaxQty: number | null
): string {
  const minVal =
    typeof tier.minQty === "number" && Number.isFinite(tier.minQty) && tier.minQty >= 1
      ? Math.floor(tier.minQty)
      : null;
  if (tier.maxQuantity === null || tier.maxQuantity === undefined) {
    if (minVal !== null) {
      return `A partir de ${minVal} un.`;
    }
    return previousMaxQty !== null
      ? `Acima de ${previousMaxQty} un.`
      : "Qualquer quantidade";
  }
  if (minVal !== null) {
    return minVal === tier.maxQuantity
      ? `${minVal} un.`
      : `${minVal} a ${tier.maxQuantity} un.`;
  }
  const paddedMax = String(tier.maxQuantity).padStart(2, "0");
  return `Até ${paddedMax} un.`;
}

/**
 * Normalizes tiers:
 * - Preserves optional `minQty` when provided (unified table ranges)
 * - Keeps distinct non-overlapping ranges sorted ascending (by minQty when present, else maxQuantity)
 * - At most one unlimited tier (maxQuantity === null) placed last
 * - Drops malformed rows
 */
export function normalizeProductionLeadTimeTiers(
  rawTiers: unknown
): ProductionLeadTimeTier[] {
  if (!Array.isArray(rawTiers)) return [];

  const hasExplicitRanges = rawTiers.some(
    (r) => r && typeof r === "object" && Number.isFinite(Number((r as any).minQty)) && Number((r as any).minQty) >= 1
  );

  if (hasExplicitRanges) {
    const cleaned: ProductionLeadTimeTier[] = [];
    for (const raw of rawTiers) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as any;
      const rawDays = Number(entry.days);
      if (!Number.isFinite(rawDays) || rawDays < 0) continue;
      const days = Math.floor(rawDays);

      const isUnlimited =
        entry.maxQuantity === null ||
        entry.maxQuantity === "" ||
        entry.maxQuantity === undefined;

      const rawMin = Number(entry.minQty);
      const minQty =
        Number.isFinite(rawMin) && rawMin >= 1 ? Math.floor(rawMin) : undefined;

      if (isUnlimited) {
        cleaned.push({
          ...(entry.id ? { id: String(entry.id) } : {}),
          ...(minQty !== undefined ? { minQty } : {}),
          maxQuantity: null,
          days,
        });
        continue;
      }

      const rawMax = Number(entry.maxQuantity);
      if (!Number.isFinite(rawMax) || rawMax < 1) continue;
      const maxQuantity = Math.floor(rawMax);
      cleaned.push({
        ...(entry.id ? { id: String(entry.id) } : {}),
        ...(minQty !== undefined ? { minQty } : {}),
        maxQuantity,
        days,
      });
    }

    return cleaned.sort((a, b) => {
      const aMin = a.minQty ?? 0;
      const bMin = b.minQty ?? 0;
      if (aMin !== bMin) return aMin - bMin;
      return (a.maxQuantity ?? Infinity) - (b.maxQuantity ?? Infinity);
    });
  }

  const finiteMap = new Map<number, ProductionLeadTimeTier>();
  let unlimitedTier: ProductionLeadTimeTier | null = null;

  for (const raw of rawTiers) {
    if (!raw || typeof raw !== "object") continue;
    const entry = raw as any;
    const rawDays = Number(entry.days);
    if (!Number.isFinite(rawDays) || rawDays < 0) continue;
    const days = Math.floor(rawDays);

    const isUnlimited =
      entry.maxQuantity === null ||
      entry.maxQuantity === "" ||
      entry.maxQuantity === undefined;

    if (isUnlimited) {
      unlimitedTier = {
        ...(entry.id ? { id: String(entry.id) } : {}),
        maxQuantity: null,
        days,
      };
      continue;
    }

    const rawMax = Number(entry.maxQuantity);
    if (!Number.isFinite(rawMax) || rawMax < 1) continue;
    const maxQuantity = Math.floor(rawMax);
    finiteMap.set(maxQuantity, {
      ...(entry.id ? { id: String(entry.id) } : {}),
      maxQuantity,
      days,
    });
  }

  const sortedFinite = Array.from(finiteMap.values()).sort(
    (a, b) => (a.maxQuantity ?? Infinity) - (b.maxQuantity ?? Infinity)
  );

  if (unlimitedTier) {
    sortedFinite.push(unlimitedTier);
  }

  return sortedFinite;
}

export function validateProductionLeadTimeTiers(
  rawTiers: unknown,
  productLike: any
): { valid: boolean; error?: string } {
  if (!Array.isArray(rawTiers) || rawTiers.length === 0) {
    return { valid: true };
  }

  const minDays = getMinLeadTimeDaysForProduct(productLike);
  const seenMaxQty = new Set<number>();
  let unlimitedCount = 0;

  const hasExplicitMinQty = rawTiers.some(
    (row) => row && typeof row === "object" && (row as any).minQty !== undefined && (row as any).minQty !== "" && (row as any).minQty !== null
  );

  for (let i = 0; i < rawTiers.length; i++) {
    const row = rawTiers[i] as any;
    if (!row || typeof row !== "object") continue;

    let minQtyVal: number | null = null;
    if (row.minQty !== undefined && row.minQty !== null && row.minQty !== "") {
      const parsedMin = Number(row.minQty);
      if (!Number.isFinite(parsedMin) || !Number.isInteger(parsedMin) || parsedMin < 1) {
        return {
          valid: false,
          error: `Faixa ${i + 1}: a quantidade inicial deve ser um número inteiro maior ou igual a 1.`,
        };
      }
      minQtyVal = parsedMin;
    }

    const isUnlimited =
      row.maxQuantity === null ||
      row.maxQuantity === "" ||
      row.maxQuantity === undefined;

    if (isUnlimited) {
      unlimitedCount++;
      if (unlimitedCount > 1) {
        return {
          valid: false,
          error: "Configure apenas uma faixa final sem limite máximo de quantidade.",
        };
      }
    } else {
      const maxQty = Number(row.maxQuantity);
      if (!Number.isFinite(maxQty) || !Number.isInteger(maxQty) || maxQty < 1) {
        return {
          valid: false,
          error: `Faixa ${i + 1}: a quantidade final deve ser um número inteiro maior ou igual a 1.`,
        };
      }
      if (minQtyVal !== null && maxQty < minQtyVal) {
        return {
          valid: false,
          error: `Faixa ${i + 1}: a quantidade final deve ser maior ou igual à quantidade inicial (${minQtyVal}).`,
        };
      }
      if (!hasExplicitMinQty) {
        if (seenMaxQty.has(maxQty)) {
          return {
            valid: false,
            error: `Quantidade máxima duplicada (${maxQty} unidades) nas faixas de prazo.`,
          };
        }
        seenMaxQty.add(maxQty);
      }
    }

    const daysRaw = row.days;
    if (daysRaw !== null && daysRaw !== undefined && String(daysRaw).trim() !== "") {
      const days = Number(daysRaw);
      if (!Number.isFinite(days) || !Number.isInteger(days) || days < 0) {
        return {
          valid: false,
          error: `Faixa ${i + 1}: informe um número inteiro de dias úteis válido.`,
        };
      }

      if (days < minDays) {
        return {
          valid: false,
          error: `Para produtos fabricados ou personalizados, o prazo mínimo de produção é de ${minDays} dias úteis.`,
        };
      }
    }
  }

  if (hasExplicitMinQty) {
    const ranged = rawTiers
      .filter((r) => r && typeof r === "object")
      .map((r: any) => ({
        min: Math.max(1, Math.floor(Number(r.minQty) || 1)),
        max:
          r.maxQuantity === null || r.maxQuantity === "" || r.maxQuantity === undefined
            ? Infinity
            : Math.floor(Number(r.maxQuantity)),
      }))
      .sort((a, b) => a.min - b.min);

    for (let i = 1; i < ranged.length; i++) {
      if (ranged[i].min <= ranged[i - 1].max) {
        return {
          valid: false,
          error: `Conflito entre faixas de quantidade: verifique os intervalos para evitar sobreposição.`,
        };
      }
    }
  }

  return { valid: true };
}

function isWholesaleActiveLike(product: any): boolean {
  if (!product) return false;
  if (product.saleMode === "atacado" || product.saleMode === "ambos") return true;
  if (product.saleMode === "varejo") return false;
  return Boolean(product.isWholesaleEnabled);
}

/**
 * Matches a quantity against a product's legacy/separate productionLeadTimeTiers.
 * Supports both unified minQty..maxQuantity ranges and legacy maxQuantity-only tiers.
 */
function findLeadTimeTierMatch(
  normalized: ProductionLeadTimeTier[],
  qty: number
): ProductionLeadTimeTier | null {
  const withMin = normalized.filter(
    (t) => typeof t.minQty === "number" && Number.isFinite(t.minQty) && t.minQty >= 1
  );
  if (withMin.length > 0) {
    const exactMatch = withMin.find((t) => {
      const upper = t.maxQuantity === null || t.maxQuantity === undefined ? Infinity : t.maxQuantity;
      return qty >= (t.minQty as number) && qty <= upper;
    });
    if (exactMatch) return exactMatch;
  }

  const legacyOnly = normalized.filter(
    (t) => typeof t.minQty !== "number" || !Number.isFinite(t.minQty)
  );
  if (legacyOnly.length > 0) {
    const finiteMatch = legacyOnly.find(
      (t) => t.maxQuantity !== null && qty <= t.maxQuantity
    );
    const unlimitedMatch = legacyOnly.find((t) => t.maxQuantity === null);
    return finiteMatch || unlimitedMatch || null;
  }

  return null;
}

/**
 * Helper used during product edit hydration to map a previously saved separate
 * productionLeadTimeTiers table onto an existing wholesale tier without inventing values.
 */
export function matchLegacyLeadTimeDaysForWholesaleTier(
  tier: Pick<WholesalePriceTier, "minQty" | "maxQty" | "productionDays">,
  rawLeadTimeTiers: unknown,
  legacyProductionTime?: number | null
): number | null {
  if (tier.productionDays !== undefined) {
    if (tier.productionDays === null) return null;
    const d = Number(tier.productionDays);
    return Number.isFinite(d) && d >= 0 ? Math.floor(d) : null;
  }

  if (Array.isArray(rawLeadTimeTiers) && rawLeadTimeTiers.length > 0) {
    const normalized = normalizeProductionLeadTimeTiers(rawLeadTimeTiers);
    const targetQty =
      tier.maxQty !== null && tier.maxQty !== undefined && Number(tier.maxQty) > 0
        ? Math.floor(Number(tier.maxQty))
        : Math.floor(Number(tier.minQty) || 1);
    const match = findLeadTimeTierMatch(normalized, targetQty);
    if (match) {
      return Math.max(0, Math.floor(match.days));
    }
    const minMatch = findLeadTimeTierMatch(normalized, Math.max(1, Math.floor(Number(tier.minQty) || 1)));
    if (minMatch) {
      return Math.max(0, Math.floor(minMatch.days));
    }
    return null;
  }

  const legacyRaw = Number(legacyProductionTime);
  if (!Array.isArray(rawLeadTimeTiers) && Number.isFinite(legacyRaw) && legacyRaw > 0) {
    return Math.floor(legacyRaw);
  }

  return null;
}

/**
 * Resolves the production lead time for a product at a given purchase quantity.
 * Priority:
 * 1. Unified `wholesaleTiers` rows when wholesale is active and at least one tier defines `productionDays`.
 * 2. `productionLeadTimeTiers` (supports both ranged `minQty..maxQuantity` and legacy `maxQuantity`-only tiers).
 * 3. Legacy `productionTime` ONLY when neither table has been configured.
 */
export function resolveProductLeadTimeForQty(
  product: any,
  rawQty: number
): ResolvedProductLeadTime {
  const qty = Math.max(1, Math.floor(Number(rawQty) || 1));
  const minDays = getMinLeadTimeDaysForProduct(product);

  // 1. Unified wholesaleTiers with embedded productionDays
  if (isWholesaleActiveLike(product) && Array.isArray(product?.wholesaleTiers)) {
    const wholesaleTiers = product.wholesaleTiers as WholesalePriceTier[];
    const hasUnifiedDays = wholesaleTiers.some(
      (t) => t && typeof t === "object" && Object.prototype.hasOwnProperty.call(t, "productionDays")
    );

    if (hasUnifiedDays) {
      const sorted = [...wholesaleTiers]
        .filter((t) => t && typeof t === "object")
        .sort((a, b) => (Number(a.minQty) || 1) - (Number(b.minQty) || 1));
      const matchedWholesale = sorted.find((t) => {
        const min = Math.max(1, Math.floor(Number(t.minQty) || 1));
        const max =
          t.maxQty !== null && t.maxQty !== undefined && Number(t.maxQty) > 0
            ? Math.floor(Number(t.maxQty))
            : Infinity;
        return qty >= min && qty <= max;
      });

      if (matchedWholesale) {
        if (
          matchedWholesale.productionDays !== null &&
          matchedWholesale.productionDays !== undefined &&
          String(matchedWholesale.productionDays).trim() !== ""
        ) {
          const parsedDays = Number(matchedWholesale.productionDays);
          if (Number.isFinite(parsedDays) && parsedDays >= 0) {
            const effectiveDays = Math.max(minDays, Math.floor(parsedDays));
            return {
              days: effectiveDays,
              isPending: false,
              label: formatLeadTimeBusinessLabel(effectiveDays),
              minDays,
              matchedTier: {
                ...(matchedWholesale.id ? { id: matchedWholesale.id } : {}),
                minQty: Math.max(1, Math.floor(Number(matchedWholesale.minQty) || 1)),
                maxQuantity:
                  matchedWholesale.maxQty !== null && matchedWholesale.maxQty !== undefined
                    ? Math.floor(Number(matchedWholesale.maxQty))
                    : null,
                days: effectiveDays,
              },
              source: "tier",
            };
          }
        }
        // Matched a unified tier with blank/null productionDays -> explicitly pending
        return {
          days: null,
          isPending: true,
          label: LEAD_TIME_PENDING_LABEL,
          minDays,
          matchedTier: null,
          source: "none",
        };
      }
      // If qty didn't match a wholesale tier (e.g. retail range in `ambos` mode),
      // continue to check `productionLeadTimeTiers` below before returning pending.
    }
  }

  // 2. Separate / retail `productionLeadTimeTiers`
  const hasExplicitTiersArray = Array.isArray(product?.productionLeadTimeTiers);
  if (hasExplicitTiersArray) {
    const normalized = normalizeProductionLeadTimeTiers(product.productionLeadTimeTiers);
    if (normalized.length > 0) {
      const matched = findLeadTimeTierMatch(normalized, qty);

      if (matched) {
        const effectiveDays = Math.max(minDays, Math.floor(matched.days));
        return {
          days: effectiveDays,
          isPending: false,
          label: formatLeadTimeBusinessLabel(effectiveDays),
          minDays,
          matchedTier: matched,
          source: "tier",
        };
      }

      // Configured tiers exist, but qty doesn't fall in any tier
      return {
        days: null,
        isPending: true,
        label: LEAD_TIME_PENDING_LABEL,
        minDays,
        matchedTier: null,
        source: "none",
      };
    }

    // Explicitly empty tiers array -> "Prazo de produção a confirmar"
    return {
      days: null,
      isPending: true,
      label: LEAD_TIME_PENDING_LABEL,
      minDays,
      matchedTier: null,
      source: "none",
    };
  }

  // 3. Legacy product compatibility: fallback to old fixed productionTime
  const legacyRaw = Number(product?.productionTime);
  if (Number.isFinite(legacyRaw) && legacyRaw > 0) {
    const effectiveDays = Math.max(minDays, Math.floor(legacyRaw));
    return {
      days: effectiveDays,
      isPending: false,
      label: formatLeadTimeBusinessLabel(effectiveDays),
      minDays,
      matchedTier: null,
      source: "legacy",
    };
  }

  return {
    days: null,
    isPending: true,
    label: LEAD_TIME_PENDING_LABEL,
    minDays,
    matchedTier: null,
    source: "none",
  };
}

function resolveCatalogProductForOrderItem(item: any, catalogProducts?: any[]): any {
  if (!Array.isArray(catalogProducts) || catalogProducts.length === 0) return item;
  const itemPid = String(item?.productId || item?.id || "").trim();
  const baseId = itemPid.includes("_") ? itemPid.split("_")[0] : itemPid;
  const matched = catalogProducts.find(
    (p) =>
      p &&
      (p.id === itemPid ||
        p.id === baseId ||
        (item?.code && p.code === item.code))
  );
  return matched || item;
}

/**
 * Computes the combined production lead time for an entire order.
 * Multi-product orders use the MAXIMUM lead time across items.
 * If ANY item lacks a matching tier, marks the order as pending ("Prazo de produção a confirmar")
 * without inventing a forecast.
 */
export function calculateOrderProductionLeadTime(
  items: any[],
  catalogProducts?: any[]
): OrderLeadTimeResult {
  const safeItems = Array.isArray(items) ? items : [];
  if (safeItems.length === 0) {
    return {
      days: 0,
      minSchedulingDays: 0,
      isPending: false,
      label: formatLeadTimeBusinessLabel(0),
      items: [],
    };
  }

  let hasPending = false;
  let maxKnownDays = 0;
  const breakdown: OrderLeadTimeBreakdownItem[] = [];

  for (const item of safeItems) {
    const prod = resolveCatalogProductForOrderItem(item, catalogProducts);
    const qty = Math.max(1, Math.floor(Number(item?.quantity) || 1));
    const resolved = resolveProductLeadTimeForQty(prod, qty);

    breakdown.push({
      productId: prod?.id || item?.productId || item?.id,
      productName: String(item?.product_name || prod?.product_name || "Produto").trim(),
      quantity: qty,
      days: resolved.days,
      isPending: resolved.isPending,
      label: resolved.label,
      source: resolved.source,
    });

    if (resolved.isPending || resolved.days === null) {
      hasPending = true;
    } else if (resolved.days > maxKnownDays) {
      maxKnownDays = resolved.days;
    }
  }

  if (hasPending) {
    return {
      days: null,
      minSchedulingDays: maxKnownDays,
      isPending: true,
      label: LEAD_TIME_PENDING_LABEL,
      items: breakdown,
    };
  }

  return {
    days: maxKnownDays,
    minSchedulingDays: maxKnownDays,
    isPending: false,
    label: formatLeadTimeBusinessLabel(maxKnownDays),
    items: breakdown,
  };
}

/**
 * Pure UTC ISO business-day addition (Mon-Fri) with zero timezone drift.
 * Used to compute production completion forecast starting from payment confirmation date.
 */
export function addProductionBusinessDaysISO(
  startIsoDate: string,
  daysToAdd: number
): string {
  const clean = String(startIsoDate || "").trim().slice(0, 10);
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const baseDate = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));

  const targetDays = Math.max(0, Math.floor(Number(daysToAdd) || 0));
  let added = 0;
  while (added < targetDays) {
    baseDate.setUTCDate(baseDate.getUTCDate() + 1);
    const dow = baseDate.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      added++;
    }
  }

  const yyyy = baseDate.getUTCFullYear();
  const mm = String(baseDate.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(baseDate.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function getMinPickupDateFromLeadTime(
  todayIso: string,
  leadTimeDays: number | null | undefined
): string {
  if (leadTimeDays === null || leadTimeDays === undefined || !Number.isFinite(Number(leadTimeDays))) {
    return todayIso;
  }
  const safeDays = Math.max(0, Math.floor(Number(leadTimeDays)));
  if (safeDays === 0) return todayIso;
  return addProductionBusinessDaysISO(todayIso, safeDays);
}

/**
 * Returns the concise display string for an order's production lead time (preserving legacy orders).
 */
export function resolveOrderProductionLeadTimeLabel(order: any): string {
  if (!order) return "";
  if (order.productionLeadTimePending) {
    return LEAD_TIME_PENDING_LABEL;
  }
  if (typeof order.estimatedProductionDays === "number" && Number.isFinite(order.estimatedProductionDays)) {
    return formatLeadTimeBusinessLabel(order.estimatedProductionDays);
  }
  if (typeof order.productionLeadTimeLabel === "string" && order.productionLeadTimeLabel.trim()) {
    return order.productionLeadTimeLabel.trim();
  }
  return "";
}
