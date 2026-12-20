import type { ProductionLeadTimeTier } from "../types";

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
  if (tier.maxQuantity === null || tier.maxQuantity === undefined) {
    return previousMaxQty !== null
      ? `Acima de ${previousMaxQty} un.`
      : "Qualquer quantidade";
  }
  const paddedMax = String(tier.maxQuantity).padStart(2, "0");
  return `Até ${paddedMax} un.`;
}

/**
 * Normalizes tiers:
 * - Finite tiers sorted ascending by maxQuantity
 * - At most one unlimited tier (maxQuantity === null) placed last
 * - Drops malformed rows
 */
export function normalizeProductionLeadTimeTiers(
  rawTiers: unknown
): ProductionLeadTimeTier[] {
  if (!Array.isArray(rawTiers)) return [];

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

  for (let i = 0; i < rawTiers.length; i++) {
    const row = rawTiers[i] as any;
    if (!row || typeof row !== "object") continue;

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
          error: `Faixa ${i + 1}: a quantidade máxima deve ser um número inteiro maior ou igual a 1.`,
        };
      }
      if (seenMaxQty.has(maxQty)) {
        return {
          valid: false,
          error: `Quantidade máxima duplicada (${maxQty} unidades) nas faixas de prazo.`,
        };
      }
      seenMaxQty.add(maxQty);
    }

    const days = Number(row.days);
    if (!Number.isFinite(days) || !Number.isInteger(days) || days < 0) {
      return {
        valid: false,
        error: `Faixa ${i + 1}: informe um número inteiro de dias válido.`,
      };
    }

    if (days < minDays) {
      return {
        valid: false,
        error: `Para produtos fabricados ou personalizados, o prazo mínimo de produção é de ${minDays} dias.`,
      };
    }
  }

  return { valid: true };
}

/**
 * Resolves the production lead time for a product at a given purchase quantity.
 * Uses the smallest configured tier whose maxQuantity >= quantity (or the unlimited final tier).
 * Falls back to legacy `productionTime` ONLY when `productionLeadTimeTiers` has never been configured.
 */
export function resolveProductLeadTimeForQty(
  product: any,
  rawQty: number
): ResolvedProductLeadTime {
  const qty = Math.max(1, Math.floor(Number(rawQty) || 1));
  const minDays = getMinLeadTimeDaysForProduct(product);

  const hasExplicitTiersArray = Array.isArray(product?.productionLeadTimeTiers);
  if (hasExplicitTiersArray) {
    const normalized = normalizeProductionLeadTimeTiers(product.productionLeadTimeTiers);
    if (normalized.length > 0) {
      const finiteMatch = normalized.find(
        (t) => t.maxQuantity !== null && qty <= t.maxQuantity
      );
      const unlimitedMatch = normalized.find((t) => t.maxQuantity === null);
      const matched = finiteMatch || unlimitedMatch || null;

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

      // Configured tiers exist, but qty exceeds all finite caps and no unlimited tier exists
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

  // Legacy product compatibility: fallback to old fixed productionTime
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
