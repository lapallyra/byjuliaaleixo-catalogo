import type {
  CartItem,
  Product,
  ServiceGroupMode,
  ServicePersonalizationGroup,
  ServiceVariationAllocation,
} from "@lapallyra/contracts";
import {
  formatVariationSelectionLabel,
  normalizeProductVariations,
  resolveVariationSelectionContext,
  type VariationResolutionResult,
} from "./productVariations.js";

export const SERVICE_HIGHLIGHT_HEADLINE =
  "ESSA OPÇÃO É PARA QUANDO VOCÊ TEM O PRODUTO";
export const SERVICE_HIGHLIGHT_SUBTEXT =
  "O valor corresponde somente ao serviço de personalização. O produto deverá ser fornecido pelo cliente.";

const roundCurrency2 = (n: number): number =>
  Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

export function createServiceEntryId(prefix = "srv"): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Automatic rule: whenever "Forma de produção e venda" (`type`) is `"servico"`,
 * the physical item is automatically treated as customer-supplied.
 * On historical order snapshots where `type` may not have been persisted, falls back to `isCustomerSuppliedService`.
 */
export function isServiceProduct(
  itemOrProduct:
    | Pick<Product, "type">
    | Pick<CartItem, "type" | "isCustomerSuppliedService">
    | Record<string, any>
    | null
    | undefined,
  catalogProduct?: Pick<Product, "type"> | Record<string, any> | null
): boolean {
  if (catalogProduct && typeof catalogProduct.type === "string") {
    return catalogProduct.type === "servico";
  }
  if (!itemOrProduct) return false;
  if (typeof (itemOrProduct as any).type === "string") {
    return (itemOrProduct as any).type === "servico";
  }
  return Boolean((itemOrProduct as any).isCustomerSuppliedService);
}

/**
 * Splits a multiline text pasted by the user/admin into individual clean lines.
 * Preserves intentional entries and avoids altering numbers that belong to the label.
 */
export function parseBulkServiceNames(rawText: string, maxLength = 160): string[] {
  if (!rawText) return [];
  return String(rawText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => (maxLength > 0 ? line.slice(0, maxLength) : line));
}

export function normalizeServiceNamesList(
  names: unknown,
  maxLength = 160
): string[] {
  if (!Array.isArray(names)) return [];
  return names
    .map((entry) => String(entry ?? "").trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => (maxLength > 0 ? entry.slice(0, maxLength) : entry));
}

export function getServiceVariationAllocationQuantity(
  alloc: Partial<ServiceVariationAllocation> | null | undefined
): number {
  if (!alloc) return 0;
  const explicitQty = Math.max(0, Math.floor(Number(alloc.quantity) || 0));
  if (explicitQty > 0) return explicitQty;
  if (Array.isArray(alloc.names) && alloc.names.length > 0) {
    return alloc.names.filter((n) => String(n ?? "").trim().length > 0).length;
  }
  return 0;
}

export function getServiceGroupQuantity(
  group: Partial<ServicePersonalizationGroup> | null | undefined
): number {
  if (!group) return 0;
  const allocations = Array.isArray(group.allocations) ? group.allocations : [];
  if (allocations.length > 0) {
    return allocations.reduce(
      (sum, alloc) => sum + getServiceVariationAllocationQuantity(alloc),
      0
    );
  }
  const explicitQty = Math.max(0, Math.floor(Number(group.quantity) || 0));
  if (explicitQty > 0) return explicitQty;
  if (Array.isArray(group.names) && group.names.length > 0) {
    return group.names.filter((n) => String(n ?? "").trim().length > 0).length;
  }
  return 0;
}

export function normalizeServiceVariationAllocation(
  raw: any,
  idx = 0
): ServiceVariationAllocation {
  const selectedVariations: Record<string, string> = {};
  if (raw?.selectedVariations && typeof raw.selectedVariations === "object") {
    for (const [k, v] of Object.entries(raw.selectedVariations)) {
      const sk = String(k || "").trim().slice(0, 80);
      const sv = String(v ?? "").trim().slice(0, 120);
      if (sk && sv) selectedVariations[sk] = sv;
    }
  }
  const names = normalizeServiceNamesList(raw?.names);
  const rawQty = Math.max(0, Math.floor(Number(raw?.quantity) || 0));
  const quantity =
    rawQty > 0 ? rawQty : names.length > 0 ? names.length : 0;

  const computedLabel =
    String(raw?.variationLabel || "").trim().slice(0, 160) ||
    (Object.keys(selectedVariations).length > 0
      ? formatVariationSelectionLabel(selectedVariations)
      : "");

  return {
    id: String(raw?.id || `alloc-${idx + 1}`).trim().slice(0, 80),
    ...(Object.keys(selectedVariations).length > 0 ? { selectedVariations } : {}),
    ...(computedLabel ? { variationLabel: computedLabel } : {}),
    quantity,
    ...(names.length > 0 ? { names } : {}),
  };
}

export function normalizeServicePersonalizationGroups(
  rawGroups: unknown
): ServicePersonalizationGroup[] {
  if (!Array.isArray(rawGroups)) return [];
  return rawGroups
    .filter((g) => g && typeof g === "object")
    .map((g: any, idx: number) => {
      const mode: ServiceGroupMode =
        g.mode === "individual" ? "individual" : "coletiva";
      const allocations = Array.isArray(g.allocations)
        ? g.allocations.map((a: any, aIdx: number) =>
            normalizeServiceVariationAllocation(a, aIdx)
          )
        : [];
      const names = normalizeServiceNamesList(g.names);
      const allocSum = allocations.reduce(
        (sum, a) => sum + getServiceVariationAllocationQuantity(a),
        0
      );
      const explicitQty = Math.max(0, Math.floor(Number(g.quantity) || 0));
      const quantity =
        allocations.length > 0
          ? allocSum
          : explicitQty > 0
            ? explicitQty
            : names.length;

      return {
        id: String(g.id || `grp-${idx + 1}`).trim().slice(0, 80),
        title: String(g.title || `Grupo ${String(idx + 1).padStart(2, "0")}`)
          .trim()
          .slice(0, 120),
        mode,
        ...(g.collectiveText
          ? { collectiveText: String(g.collectiveText).trim().slice(0, 600) }
          : {}),
        ...(g.notes ? { notes: String(g.notes).trim().slice(0, 600) } : {}),
        quantity,
        ...(names.length > 0 ? { names } : {}),
        allocations,
      };
    });
}

export interface ServiceGroupQuantitySummary {
  id: string;
  title: string;
  mode: ServiceGroupMode;
  quantity: number;
  namesCount: number;
  allocationsCount: number;
}

export interface ServiceQuantityDivergenceSummary {
  contractedQuantity: number;
  totalAllocated: number;
  totalNames: number;
  difference: number; // positive = excess, negative = missing
  remaining: number;
  excess: number;
  status: "empty" | "matched" | "under" | "over";
  hasDivergence: boolean;
  message: string;
  groupSummaries: ServiceGroupQuantitySummary[];
}

export function summarizeServiceGroupQuantities(
  groups: ServicePersonalizationGroup[] | undefined,
  contractedQuantity: number
): ServiceQuantityDivergenceSummary {
  const contracted = Math.max(0, Math.floor(Number(contractedQuantity) || 0));
  const safeGroups = Array.isArray(groups) ? groups : [];

  const groupSummaries: ServiceGroupQuantitySummary[] = safeGroups.map((g, idx) => {
    const allocs = Array.isArray(g.allocations) ? g.allocations : [];
    const qty = getServiceGroupQuantity(g);
    const allocNames = allocs.reduce(
      (s, a) => s + (Array.isArray(a.names) ? a.names.length : 0),
      0
    );
    const groupLevelNames = Array.isArray(g.names) ? g.names.length : 0;
    return {
      id: g.id || `grp-${idx}`,
      title: g.title || `Grupo ${String(idx + 1).padStart(2, "0")}`,
      mode: g.mode === "individual" ? "individual" : "coletiva",
      quantity: qty,
      namesCount: allocNames + groupLevelNames,
      allocationsCount: allocs.length,
    };
  });

  const totalAllocated = groupSummaries.reduce((s, g) => s + g.quantity, 0);
  const totalNames = groupSummaries.reduce((s, g) => s + g.namesCount, 0);
  const difference = totalAllocated - contracted;
  const remaining = Math.max(0, contracted - totalAllocated);
  const excess = Math.max(0, totalAllocated - contracted);

  let status: ServiceQuantityDivergenceSummary["status"] = "matched";
  let message = `Quantidades conferidas: ${totalAllocated} de ${contracted} unidade(s).`;

  if (safeGroups.length === 0 || totalAllocated === 0) {
    status = "empty";
    message =
      contracted > 0
        ? `Nenhuma distribuição informada ainda (restam ${contracted} unidade(s) para distribuir).`
        : "Adicione grupos de personalização conforme a necessidade do pedido.";
  } else if (difference < 0) {
    status = "under";
    message = `Divergência: faltam ${remaining} unidade(s) para completar o total contratado (${totalAllocated}/${contracted}).`;
  } else if (difference > 0) {
    status = "over";
    message = `Divergência: há ${excess} unidade(s) excedente(s) além do total contratado (${totalAllocated}/${contracted}).`;
  }

  return {
    contractedQuantity: contracted,
    totalAllocated,
    totalNames,
    difference,
    remaining,
    excess,
    status,
    hasDivergence: status === "under" || status === "over",
    message,
    groupSummaries,
  };
}

export interface ServicePricingResult {
  unitPrice: number;
  totalServicePrice: number;
  baseContext: VariationResolutionResult;
  hasMixedVariationPrices: boolean;
}

/**
 * Calculates authoritative unit & total pricing for a customer-supplied service item.
 * - Uses total contracted quantity against wholesale tiers.
 * - Supports weighted pricing when personalization groups split quantities across variation options with different prices.
 * - Never blocks on physical variation stock (since physical items belong to the customer).
 */
export function resolveServiceItemPricing(params: {
  product: Partial<Product> & Record<string, any>;
  quantity: number;
  servicePersonalizationGroups?: ServicePersonalizationGroup[];
  selectedVariations?: Record<string, string>;
  selectedVariationText?: string;
  enforceSelection?: boolean;
}): ServicePricingResult {
  const qty = Math.max(1, Math.floor(Number(params.quantity) || 1));
  const groups = Array.isArray(params.servicePersonalizationGroups)
    ? params.servicePersonalizationGroups
    : [];
  const productVariations = normalizeProductVariations(params.product?.variations);

  // Collect allocations that specify at least one variation selection
  const varAllocations: Array<{
    selectedVariations: Record<string, string>;
    quantity: number;
  }> = [];

  for (const g of groups) {
    for (const alloc of g.allocations || []) {
      const allocQty = getServiceVariationAllocationQuantity(alloc);
      if (
        allocQty > 0 &&
        alloc.selectedVariations &&
        Object.keys(alloc.selectedVariations).length > 0
      ) {
        varAllocations.push({
          selectedVariations: alloc.selectedVariations,
          quantity: allocQty,
        });
      }
    }
  }

  const baseContext = resolveVariationSelectionContext({
    product: params.product,
    quantity: qty,
    selectedVariations:
      params.selectedVariations && Object.keys(params.selectedVariations).length > 0
        ? params.selectedVariations
        : varAllocations[0]?.selectedVariations,
    selectedVariationText: params.selectedVariationText,
    enforceSelection:
      Boolean(params.enforceSelection) &&
      productVariations.length > 0 &&
      varAllocations.length === 0,
    enforceStock: false,
  });

  if (varAllocations.length === 0 || productVariations.length === 0) {
    const unitPrice = roundCurrency2(baseContext.unitPrice);
    return {
      unitPrice,
      totalServicePrice: roundCurrency2(unitPrice * qty),
      baseContext,
      hasMixedVariationPrices: false,
    };
  }

  let allocatedQtySum = 0;
  let allocatedPriceSum = 0;
  const distinctUnitPrices = new Set<number>();

  for (const alloc of varAllocations) {
    const allocCtx = resolveVariationSelectionContext({
      product: params.product,
      quantity: qty,
      selectedVariations: alloc.selectedVariations,
      enforceSelection: false,
      enforceStock: false,
    });
    const allocUnit = roundCurrency2(allocCtx.unitPrice);
    distinctUnitPrices.add(allocUnit);
    allocatedQtySum += alloc.quantity;
    allocatedPriceSum += allocUnit * alloc.quantity;
  }

  if (allocatedQtySum <= 0) {
    const unitPrice = roundCurrency2(baseContext.unitPrice);
    return {
      unitPrice,
      totalServicePrice: roundCurrency2(unitPrice * qty),
      baseContext,
      hasMixedVariationPrices: false,
    };
  }

  let weightedTotal: number;
  if (allocatedQtySum <= qty) {
    const unallocatedQty = qty - allocatedQtySum;
    weightedTotal =
      allocatedPriceSum + unallocatedQty * roundCurrency2(baseContext.unitPrice);
  } else {
    // If groups currently exceed contracted qty, compute weighted average unit price applied to contracted qty
    weightedTotal = (allocatedPriceSum / allocatedQtySum) * qty;
  }

  const unitPrice = roundCurrency2(weightedTotal / qty);
  const totalServicePrice =
    distinctUnitPrices.size === 1 && allocatedQtySum === qty
      ? roundCurrency2(unitPrice * qty)
      : roundCurrency2(weightedTotal);

  return {
    unitPrice,
    totalServicePrice,
    baseContext,
    hasMixedVariationPrices: distinctUnitPrices.size > 1,
  };
}

/**
 * Formats a concise multi-line text summary of a service item's customer-supplied product
 * and personalization groups (for PDFs, production sheets, thermal receipts, and order history).
 */
export function formatServicePersonalizationLines(item: Partial<CartItem> | any): string[] {
  const lines: string[] = [];
  if (!isServiceProduct(item)) return lines;

  const suppliedName = String(item?.customerSuppliedProductName || "").trim();
  const suppliedDesc = String(item?.customerSuppliedProductDescription || "").trim();

  if (suppliedName) {
    lines.push(
      `Produto do cliente: ${suppliedName}${suppliedDesc ? ` — ${suppliedDesc}` : ""}`
    );
  } else if (suppliedDesc) {
    lines.push(`Produto do cliente: ${suppliedDesc}`);
  }

  const groups = normalizeServicePersonalizationGroups(item?.servicePersonalizationGroups);
  groups.forEach((group, gIdx) => {
    const gQty = getServiceGroupQuantity(group);
    const headerParts = [
      `${group.title || `Grupo ${String(gIdx + 1).padStart(2, "0")}`} (${gQty} un.)`,
    ];
    if (group.mode === "coletiva" && group.collectiveText) {
      headerParts.push(`Texto/Arte: "${group.collectiveText}"`);
    }
    if (group.notes) {
      headerParts.push(`Obs: ${group.notes}`);
    }
    lines.push(headerParts.join(" · "));

    if (group.allocations.length > 0) {
      group.allocations.forEach((alloc) => {
        const label =
          alloc.variationLabel ||
          (alloc.selectedVariations && Object.keys(alloc.selectedVariations).length > 0
            ? formatVariationSelectionLabel(alloc.selectedVariations)
            : "Sem variação específica");
        const allocQty = getServiceVariationAllocationQuantity(alloc);
        const allocNames = normalizeServiceNamesList(alloc.names);
        if (allocNames.length > 0) {
          lines.push(
            `  • ${label}: ${allocQty} un. (${allocNames
              .map((n, i) => `${i + 1}. ${n}`)
              .join(", ")})`
          );
        } else {
          lines.push(`  • ${label}: ${allocQty} un.`);
        }
      });
    }

    const groupNames = normalizeServiceNamesList(group.names);
    if (groupNames.length > 0) {
      lines.push(
        `  • Lista (${groupNames.length}): ${groupNames
          .map((n, i) => `${i + 1}. ${n}`)
          .join(", ")}`
      );
    }
  });

  const divergence = summarizeServiceGroupQuantities(
    groups,
    Math.max(1, Number(item?.quantity || 1))
  );
  if (divergence.hasDivergence) {
    lines.push(divergence.message);
  }

  return lines;
}

/**
 * Compact 1-line string representation used by order change history diffs.
 */
export function buildServiceItemDiffSummary(item: any): string {
  const parts: string[] = [];
  const name = String(item?.customerSuppliedProductName || "").trim();
  const desc = String(item?.customerSuppliedProductDescription || "").trim();
  if (name) parts.push(`Produto cliente: ${name}`);
  if (desc) parts.push(`Desc: ${desc}`);

  const groups = normalizeServicePersonalizationGroups(item?.servicePersonalizationGroups);
  if (groups.length > 0) {
    const groupTexts = groups.map((g, idx) => {
      const qty = getServiceGroupQuantity(g);
      const allocTxt = g.allocations
        .map((a) => {
          const lbl =
            a.variationLabel ||
            (a.selectedVariations ? formatVariationSelectionLabel(a.selectedVariations) : "Padrão");
          const aNames = a.names?.length ? ` [${a.names.join("; ")}]` : "";
          return `${lbl}=${getServiceVariationAllocationQuantity(a)}${aNames}`;
        })
        .join(", ");
      const namesTxt = g.names?.length ? ` Lista=[${g.names.join("; ")}]` : "";
      const colTxt = g.collectiveText ? ` Arte="${g.collectiveText}"` : "";
      return `${g.title || `Grupo ${idx + 1}`}(${qty}un)${colTxt}${allocTxt ? ` {${allocTxt}}` : ""}${namesTxt}`;
    });
    parts.push(`Grupos: ${groupTexts.join(" | ")}`);
  }

  return parts.join(" · ");
}

/**
 * Builds a deterministic cart dedup signature for service items so orders with
 * different customer-supplied products or group configurations stay separate in cart.
 */
export function buildServiceCartSignature(item: Partial<CartItem> | any): string {
  if (!isServiceProduct(item)) return "";
  const suppliedName = String(item?.customerSuppliedProductName || "").trim().toLowerCase();
  const suppliedDesc = String(item?.customerSuppliedProductDescription || "").trim().toLowerCase();
  const groups = normalizeServicePersonalizationGroups(item?.servicePersonalizationGroups);
  if (!suppliedName && !suppliedDesc && groups.length === 0) return "";
  return JSON.stringify({
    n: suppliedName,
    d: suppliedDesc,
    g: groups.map((g) => ({
      t: g.title,
      m: g.mode,
      c: g.collectiveText || "",
      q: g.quantity,
      ns: g.names || [],
      a: g.allocations.map((a) => ({
        v: a.selectedVariations || {},
        l: a.variationLabel || "",
        q: a.quantity,
        ns: a.names || [],
      })),
    })),
  });
}
