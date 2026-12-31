import type {
  CartItem,
  CheckoutAddon,
  Order,
  OrderItemPersonalizationDef,
  OrderItemPersonalizationEntryValue,
  OrderItemUnitEntry,
  PersonalizationApplicationMode,
  PersonalizationChargeMode,
  PersonalizationFieldType,
  Product,
} from "@lapallyra/contracts";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  roundCurrency,
} from "./addons.js";
import { calculateDeliveryForecastFromOrderDate } from "./dateUtils.js";
import {
  createMultiPersonalizationId,
  ensureOrderItemUnits,
  syncSelectedAddonsFromMultiPersonalizations,
} from "./multiPersonalization.js";
import { asArray, asNumber, asString } from "./safeData.js";
import { computeChecklistStats, extractOrderChecklistUnits } from "./unitChecklist.js";
import { resolveVariationSelectionContext } from "./productVariations.js";

export interface OrderPersonalizationAssetsSummary {
  hasIndividualNames: boolean;
  hasIndividualFiles: boolean;
  hasSharedFiles: boolean;
  totalNamesCount: number;
  totalFilesCount: number;
}

export interface OrderDraftPriceDiff {
  itemIndex: number;
  productId: string;
  productName: string;
  quantity: number;
  originalUnitPrice: number;
  currentUnitPrice: number;
  deltaUnit: number;
  deltaTotal: number;
  changed: boolean;
}

export interface BuildOrderDraftOptions {
  todayIso?: string; // yyyy-MM-dd
  includeIndividualNames?: boolean;
  includeIndividualFiles?: boolean;
  includeSharedFiles?: boolean;
  useCurrentCatalogPrices?: boolean;
}

export interface BuiltOrderDraftResult {
  draftOrder: Partial<Order> & {
    duplicatedFromOrderId?: string;
    duplicatedFromOrderCode?: string;
    orderDate: string;
    deliveryDate: string;
    items: CartItem[];
    subtotal: number;
    total: number;
    priceDiffs: OrderDraftPriceDiff[];
  };
  priceDiffs: OrderDraftPriceDiff[];
  assetsSummary: OrderPersonalizationAssetsSummary;
}

export interface OrderTemplateItemDef {
  productId: string;
  productName: string;
  quantity: number;
  selectedVariation?: string;
  selectedVariations?: Record<string, string>;
  addons?: Array<{
    addonId: string;
    name: string;
    quantity: number;
    chargeMode: "per_unit" | "per_item";
    applicationMode?: PersonalizationApplicationMode;
  }>;
  personalizationColumns?: Array<{
    kind: "personalization" | "addon";
    fieldKey: string;
    label: string;
    fieldType: PersonalizationFieldType;
    applicationMode: PersonalizationApplicationMode;
    isIncludedInProduct: boolean;
    chargeMode: PersonalizationChargeMode;
    unitPrice: number;
    sourceAddonId?: string;
    options?: string[];
  }>;
}

export interface OrderTemplate {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  items: OrderTemplateItemDef[];
}

export interface ConsolidatedProductionSummary {
  totalItems: number;
  totalUnits: number;
  checklistProduced: number;
  checklistTotal: number;
  checklistPercentLabel: string;
  hasChecklist: boolean;
  totalFilesCount: number;
  sharedFilesCount: number;
  individualFilesCount: number;
  addonsSummary: Array<{
    name: string;
    appliedUnits: number;
    totalUnits: number;
    sourceType: string;
    chargeMode: string;
  }>;
  incompletePersonalizations: string[];
}

function formatTodayIso(override?: string): string {
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) return override;
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Inspects an order (or item list) for reusable individual names and files
 * so duplication always prompts explicit confirmation before carrying personal data.
 */
export function detectOrderPersonalizationAssets(
  orderOrItems: Partial<Order> | Array<Partial<CartItem> | any> | null | undefined
): OrderPersonalizationAssetsSummary {
  const items = Array.isArray(orderOrItems)
    ? orderOrItems
    : asArray<any>(orderOrItems?.items);

  let totalNamesCount = 0;
  let totalFilesCount = 0;
  let hasSharedFiles = false;
  let hasIndividualFiles = false;

  for (const item of items) {
    if (!item || typeof item !== "object") continue;

    if (Array.isArray(item.personalizationList)) {
      totalNamesCount += item.personalizationList
        .map((n: any) => String(n ?? "").trim())
        .filter(Boolean).length;
    }

    if (Array.isArray(item.servicePersonalizationGroups)) {
      for (const grp of item.servicePersonalizationGroups) {
        if (!grp || typeof grp !== "object") continue;
        if (Array.isArray(grp.names)) {
          totalNamesCount += grp.names
            .map((n: any) => String(n ?? "").trim())
            .filter(Boolean).length;
        }
        if (Array.isArray(grp.allocations)) {
          for (const alloc of grp.allocations) {
            if (Array.isArray(alloc?.names)) {
              totalNamesCount += alloc.names
                .map((n: any) => String(n ?? "").trim())
                .filter(Boolean).length;
            }
          }
        }
      }
    }

    if (Array.isArray(item.multiPersonalizations)) {
      for (const def of item.multiPersonalizations as OrderItemPersonalizationDef[]) {
        if (!def || typeof def !== "object") continue;
        if (def.sharedFileUrl || def.sharedFileRef) {
          hasSharedFiles = true;
          totalFilesCount += 1;
        }
        if (def.unitValues && typeof def.unitValues === "object") {
          for (const val of Object.values(def.unitValues)) {
            if (!val || typeof val !== "object") continue;
            if (val.fileUrl || val.fileRef) {
              hasIndividualFiles = true;
              totalFilesCount += 1;
            }
            if (
              def.kind === "personalization" &&
              def.fieldType !== "image" &&
              def.applicationMode === "individual" &&
              asString(val.text).trim()
            ) {
              totalNamesCount += 1;
            }
          }
        }
      }
    }
  }

  return {
    hasIndividualNames: totalNamesCount > 0,
    hasIndividualFiles,
    hasSharedFiles,
    totalNamesCount,
    totalFilesCount,
  };
}

/**
 * Duplicates a single order item with brand-new line/unit/column IDs so the copy is
 * completely independent of the original row.
 */
export function duplicateOrderItemDraft(
  item: CartItem | any,
  options?: {
    includeIndividualNames?: boolean;
    includeIndividualFiles?: boolean;
    includeSharedFiles?: boolean;
    newVariationLabel?: string;
    newSelectedVariations?: Record<string, string>;
  }
): CartItem {
  const includeNames = Boolean(options?.includeIndividualNames);
  const includeIndFiles = Boolean(options?.includeIndividualFiles);
  const includeSharedFiles = options?.includeSharedFiles !== false;
  const qty = Math.max(1, Math.floor(asNumber(item?.quantity, 1)));
  const productId = asString(item?.productId || item?.id).trim();
  const newLineId = `${productId || "item"}__dup_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  const oldUnits = Array.isArray(item?.personalizationUnits)
    ? (item.personalizationUnits as OrderItemUnitEntry[])
    : [];
  const freshUnits = ensureOrderItemUnits(
    oldUnits.map((u, idx) => ({
      id: `u${idx + 1}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      unitIndex: idx + 1,
      unitCode: `UN-${String(idx + 1).padStart(2, "0")}`,
      label: includeNames ? u.label || `Unidade ${idx + 1}` : `Unidade ${idx + 1}`,
      variationLabel: options?.newVariationLabel ?? u.variationLabel,
      selectedVariations: options?.newSelectedVariations ?? u.selectedVariations,
      color: u.color,
      model: u.model,
    })),
    qty,
    {
      selectedVariation: options?.newVariationLabel ?? item?.selectedVariation,
      selectedVariations: options?.newSelectedVariations ?? item?.selectedVariations,
    }
  );

  const unitIdMap = new Map<string, string>();
  oldUnits.forEach((oldU, idx) => {
    if (oldU?.id && freshUnits[idx]?.id) {
      unitIdMap.set(oldU.id, freshUnits[idx].id);
    }
  });

  const oldDefs = Array.isArray(item?.multiPersonalizations)
    ? (item.multiPersonalizations as OrderItemPersonalizationDef[])
    : [];

  const clonedDefs: OrderItemPersonalizationDef[] = oldDefs.map((def, dIdx) => {
    const mappedSelected = Array.isArray(def.selectedUnitIds)
      ? def.selectedUnitIds
          .map((oldId) => unitIdMap.get(oldId))
          .filter((nid): nid is string => Boolean(nid))
      : [];

    const mappedUnitValues: Record<string, OrderItemPersonalizationEntryValue> = {};
    if (def.unitValues && typeof def.unitValues === "object") {
      for (const [oldUnitId, oldVal] of Object.entries(def.unitValues)) {
        const newUnitId = unitIdMap.get(oldUnitId);
        if (!newUnitId || !oldVal) continue;
        if (def.kind === "addon") {
          if (oldVal.enabled !== undefined) {
            mappedUnitValues[newUnitId] = { enabled: oldVal.enabled };
          }
        } else if (def.fieldType === "image") {
          if (includeIndFiles && (oldVal.fileUrl || oldVal.fileRef)) {
            mappedUnitValues[newUnitId] = { ...oldVal };
          }
        } else if (includeNames && (oldVal.text || oldVal.notes)) {
          mappedUnitValues[newUnitId] = { ...oldVal };
        }
      }
    }

    return {
      ...def,
      id: createMultiPersonalizationId(def.kind === "addon" ? "add" : "pers"),
      sharedTextValue:
        def.kind === "personalization" && def.fieldType !== "image"
          ? def.sharedTextValue
          : undefined,
      sharedFileUrl: includeSharedFiles ? def.sharedFileUrl : undefined,
      sharedFileRef: includeSharedFiles ? def.sharedFileRef : undefined,
      sharedFileName: includeSharedFiles ? def.sharedFileName : undefined,
      sharedHasAlpha: includeSharedFiles ? def.sharedHasAlpha : undefined,
      selectedUnitIds: mappedSelected,
      unitValues: mappedUnitValues,
      displayOrder: def.displayOrder ?? dIdx,
    };
  });

  const hasMulti = clonedDefs.length > 0;
  const syncedAddons = hasMulti
    ? syncSelectedAddonsFromMultiPersonalizations(
        item?.selectedAddons,
        clonedDefs,
        freshUnits,
        qty
      )
    : asArray(item?.selectedAddons).map((a: any) => ({ ...a }));

  const nextItem: CartItem = {
    ...item,
    id: newLineId,
    productId: productId || newLineId,
    quantity: qty,
    ...(options?.newVariationLabel !== undefined ? { selectedVariation: options.newVariationLabel } : {}),
    ...(options?.newSelectedVariations !== undefined
      ? { selectedVariations: options.newSelectedVariations }
      : {}),
    personalizationList: includeNames ? asArray<string>(item?.personalizationList).slice() : [],
    ...(hasMulti
      ? {
          personalizationUnits: freshUnits,
          multiPersonalizations: clonedDefs,
        }
      : {
          personalizationUnits: undefined,
          multiPersonalizations: undefined,
        }),
    selectedAddons: syncedAddons,
    productionStatus: undefined,
    productionStartedAt: undefined,
    productionFinishedAt: undefined,
  };

  const totals = computeOrderItemTotals(nextItem);
  return {
    ...nextItem,
    baseUnitPrice: totals.baseUnitPrice,
    retail_price: totals.baseUnitPrice,
    current_price: totals.baseUnitPrice,
    addonsTotal: totals.addonsTotal,
    totalItem: totals.totalItem,
    selectedAddons: totals.selectedAddons,
  };
}

/**
 * Builds a clean, isolated DRAFT order from an existing PF/PJ order.
 * - Never mutates `sourceOrder`.
 * - Drops payments, stock movements, MP IDs/links, tokens, audit/reschedule history, and checklist state.
 * - Applies today's date + standard 15-calendar-day delivery forecast.
 * - Returns price diffs comparing historical vs current catalog prices for review before saving.
 */
export function buildOrderDraftFromSource(
  sourceOrder: Partial<Order> | any,
  catalogProducts: Partial<Product>[],
  catalogAddons: CheckoutAddon[] = [],
  options?: BuildOrderDraftOptions
): BuiltOrderDraftResult {
  const todayIso = formatTodayIso(options?.todayIso);
  const deliveryDate = calculateDeliveryForecastFromOrderDate(todayIso);
  const useCurrentPrices = options?.useCurrentCatalogPrices !== false;
  const includeNames = Boolean(options?.includeIndividualNames);
  const includeIndFiles = Boolean(options?.includeIndividualFiles);
  const includeSharedFiles = options?.includeSharedFiles !== false;

  const assetsSummary = detectOrderPersonalizationAssets(sourceOrder);
  const catalogProdMap = new Map<string, Partial<Product>>();
  for (const p of asArray<Partial<Product>>(catalogProducts)) {
    if (p?.id) catalogProdMap.set(p.id, p);
  }
  const catalogAddonMap = new Map<string, CheckoutAddon>();
  for (const a of asArray<CheckoutAddon>(catalogAddons)) {
    if (a?.id) catalogAddonMap.set(a.id, a);
  }

  const priceDiffs: OrderDraftPriceDiff[] = [];
  const sourceItems = asArray<any>(sourceOrder?.items);

  const draftItems: CartItem[] = sourceItems.map((rawItem, idx) => {
    const productId = asString(rawItem?.productId || rawItem?.id).trim();
    const catalogProd = catalogProdMap.get(productId);
    const qty = Math.max(1, Math.floor(asNumber(rawItem?.quantity, 1)));
    const originalTotals = computeOrderItemTotals(rawItem);
    const originalUnitPrice = originalTotals.baseUnitPrice;

    let currentUnitPrice = originalUnitPrice;
    if (catalogProd) {
      const ctx = resolveVariationSelectionContext({
        product: catalogProd as Product,
        quantity: qty,
        selectedVariations: rawItem?.selectedVariations,
        selectedVariationText: rawItem?.selectedVariation,
        enforceSelection: false,
        enforceStock: false,
      });
      if (Number.isFinite(ctx.unitPrice) && ctx.unitPrice > 0) {
        currentUnitPrice = roundCurrency(ctx.unitPrice);
      }
    }

    const deltaUnit = roundCurrency(currentUnitPrice - originalUnitPrice);
    priceDiffs.push({
      itemIndex: idx,
      productId,
      productName: asString(
        rawItem?.customerSuppliedProductName || rawItem?.product_name || rawItem?.name,
        `Item ${idx + 1}`
      ),
      quantity: qty,
      originalUnitPrice,
      currentUnitPrice,
      deltaUnit,
      deltaTotal: roundCurrency(deltaUnit * qty),
      changed: Math.abs(deltaUnit) >= 0.01,
    });

    const cloned = duplicateOrderItemDraft(rawItem, {
      includeIndividualNames: includeNames,
      includeIndividualFiles: includeIndFiles,
      includeSharedFiles,
    });

    // Update addon prices when using current catalog prices
    if (useCurrentPrices && Array.isArray(cloned.multiPersonalizations)) {
      cloned.multiPersonalizations = cloned.multiPersonalizations.map((def) => {
        if (def.kind !== "addon" || !def.sourceAddonId) return def;
        const catAddon = catalogAddonMap.get(def.sourceAddonId);
        if (!catAddon) return def;
        return {
          ...def,
          unitPrice: Math.max(0, roundCurrency(asNumber(catAddon.price, def.unitPrice))),
        };
      });
      if (cloned.personalizationUnits) {
        cloned.selectedAddons = syncSelectedAddonsFromMultiPersonalizations(
          cloned.selectedAddons,
          cloned.multiPersonalizations,
          cloned.personalizationUnits,
          qty
        );
      }
    } else if (useCurrentPrices && Array.isArray(cloned.selectedAddons)) {
      cloned.selectedAddons = cloned.selectedAddons.map((addon: any) => {
        const catAddon = addon?.addonId ? catalogAddonMap.get(addon.addonId) : undefined;
        if (!catAddon) return addon;
        return {
          ...addon,
          unitPrice: Math.max(0, roundCurrency(asNumber(catAddon.price, addon.unitPrice))),
        };
      });
    }

    const appliedUnitPrice = useCurrentPrices ? currentUnitPrice : originalUnitPrice;
    const finalTotals = computeOrderItemTotals({
      ...cloned,
      baseUnitPrice: appliedUnitPrice,
      retail_price: appliedUnitPrice,
      current_price: appliedUnitPrice,
    });

    return {
      ...cloned,
      baseUnitPrice: finalTotals.baseUnitPrice,
      retail_price: finalTotals.baseUnitPrice,
      current_price: finalTotals.baseUnitPrice,
      addonsTotal: finalTotals.addonsTotal,
      totalItem: finalTotals.totalItem,
      selectedAddons: finalTotals.selectedAddons,
    };
  });

  const subtotal = computeOrderSubtotalFromItems(draftItems);
  const discount = 0;
  const shippingCost =
    sourceOrder?.deliveryType === "retirada"
      ? 0
      : Math.max(0, roundCurrency(asNumber(sourceOrder?.shippingCost, 0)));
  const total = roundCurrency(Math.max(0, subtotal - discount + shippingCost));

  const draftOrder: BuiltOrderDraftResult["draftOrder"] = {
    duplicatedFromOrderId: asString(sourceOrder?.id).trim() || undefined,
    duplicatedFromOrderCode: asString(sourceOrder?.code).trim() || undefined,
    companyId: sourceOrder?.companyId || "madrinha",
    operationType: sourceOrder?.operationType || "sale",
    investmentPurpose: sourceOrder?.investmentPurpose,
    customerId: sourceOrder?.customerId,
    customerName: asString(sourceOrder?.customerName),
    customerCpfCnpj: asString(sourceOrder?.customerCpfCnpj),
    customerPersonType: sourceOrder?.customerPersonType,
    customerLegalName: sourceOrder?.customerLegalName,
    customerTradeName: sourceOrder?.customerTradeName,
    customerResponsibleName: sourceOrder?.customerResponsibleName,
    customerResponsibleContact: sourceOrder?.customerResponsibleContact,
    contact: asString(sourceOrder?.contact),
    customerEmail: sourceOrder?.customerEmail,
    customerCep: sourceOrder?.customerCep,
    customerStreet: sourceOrder?.customerStreet,
    customerNumber: sourceOrder?.customerNumber,
    customerComplement: sourceOrder?.customerComplement,
    customerNeighborhood: sourceOrder?.customerNeighborhood,
    customerCity: sourceOrder?.customerCity,
    customerState: sourceOrder?.customerState,
    address: sourceOrder?.address,
    customerAddress: sourceOrder?.customerAddress,
    responsible: sourceOrder?.responsible,
    deliveryType: sourceOrder?.deliveryType || "retirada",
    shippingCost,
    discount,
    isEmergency: false,
    priority: sourceOrder?.priority || "normal",
    isWholesale: Boolean(sourceOrder?.isWholesale),
    observations: asString(sourceOrder?.observations),
    customerObservations: sourceOrder?.customerObservations,
    internalObservations: sourceOrder?.internalObservations,
    // Fresh draft lifecycle fields — zero inherited financial/stock/tracking/history links!
    status: "quote",
    paymentStatus: "pending",
    paidAmount: 0,
    remainingAmount: total,
    payments: [],
    insumosDeducted: false,
    orderDate: todayIso,
    deliveryDate,
    estimatedDelivery: deliveryDate,
    originalDeliveryDate: deliveryDate,
    isDeliveryRescheduled: false,
    deliveryRescheduledCount: 0,
    items: draftItems,
    subtotal,
    total,
    priceDiffs,
  };

  return { draftOrder, priceDiffs, assetsSummary };
}

/**
 * Extracts a reusable template from existing order items (stripping customer-specific names/files).
 */
export function buildOrderTemplateFromItems(
  name: string,
  items: Array<Partial<CartItem> | any>,
  description?: string
): OrderTemplate {
  const cleanItems: OrderTemplateItemDef[] = asArray<any>(items).map((item) => {
    const productId = asString(item?.productId || item?.id).trim();
    const qty = Math.max(1, Math.floor(asNumber(item?.quantity, 1)));
    const multiDefs = asArray<OrderItemPersonalizationDef>(item?.multiPersonalizations);

    return {
      productId,
      productName: asString(item?.product_name || item?.name, "Produto"),
      quantity: qty,
      ...(item?.selectedVariation ? { selectedVariation: String(item.selectedVariation) } : {}),
      ...(item?.selectedVariations && typeof item.selectedVariations === "object"
        ? { selectedVariations: { ...item.selectedVariations } }
        : {}),
      ...(Array.isArray(item?.selectedAddons) && item.selectedAddons.length > 0 && multiDefs.length === 0
        ? {
            addons: item.selectedAddons
              .filter((a: any) => a && typeof a.addonId === "string")
              .map((a: any) => ({
                addonId: a.addonId,
                name: asString(a.name, "Adicional"),
                quantity: Math.max(1, Math.floor(asNumber(a.quantity, 1))),
                chargeMode: a.chargeMode === "per_item" ? "per_item" : "per_unit",
                ...(a.applicationMode ? { applicationMode: a.applicationMode } : {}),
              })),
          }
        : {}),
      ...(multiDefs.length > 0
        ? {
            personalizationColumns: multiDefs.map((d) => ({
              kind: d.kind,
              fieldKey: d.fieldKey,
              label: d.label,
              fieldType: d.fieldType,
              applicationMode: d.applicationMode,
              isIncludedInProduct: d.isIncludedInProduct,
              chargeMode: d.chargeMode,
              unitPrice: d.unitPrice,
              ...(d.sourceAddonId ? { sourceAddonId: d.sourceAddonId } : {}),
              ...(Array.isArray(d.options) && d.options.length > 0 ? { options: [...d.options] } : {}),
            })),
          }
        : {}),
    };
  });

  return {
    id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || "Modelo reutilizável",
    ...(description?.trim() ? { description: description.trim() } : {}),
    createdAt: new Date().toISOString(),
    items: cleanItems,
  };
}

/**
 * Instantiates fresh CartItems from a saved OrderTemplate hydrated with current catalog prices.
 */
export function instantiateItemsFromTemplate(
  template: OrderTemplate,
  catalogProducts: Product[],
  catalogAddons: CheckoutAddon[] = []
): CartItem[] {
  const prodMap = new Map(catalogProducts.map((p) => [p.id, p]));
  const addonMap = new Map(catalogAddons.map((a) => [a.id, a]));
  const result: CartItem[] = [];

  for (const tplItem of asArray<OrderTemplateItemDef>(template?.items)) {
    const product = prodMap.get(tplItem.productId);
    if (!product) continue;
    const qty = Math.max(1, Math.floor(asNumber(tplItem.quantity, 1)));
    const varCtx = resolveVariationSelectionContext({
      product,
      quantity: qty,
      selectedVariations: tplItem.selectedVariations,
      selectedVariationText: tplItem.selectedVariation,
      enforceSelection: false,
      enforceStock: false,
    });

    const units = ensureOrderItemUnits([], qty, {
      selectedVariation: varCtx.selectedVariationText || tplItem.selectedVariation,
      selectedVariations: varCtx.selectedVariations || tplItem.selectedVariations,
    });

    const defs: OrderItemPersonalizationDef[] = asArray<
      NonNullable<OrderTemplateItemDef["personalizationColumns"]>[number]
    >(tplItem.personalizationColumns).map((col, cIdx) => {
      const catAddon = col.sourceAddonId ? addonMap.get(col.sourceAddonId) : undefined;
      return {
        id: createMultiPersonalizationId(col.kind === "addon" ? "add" : "pers"),
        kind: col.kind,
        fieldKey: col.fieldKey,
        label: col.label,
        fieldType: col.fieldType,
        applicationMode: col.applicationMode,
        isIncludedInProduct: col.isIncludedInProduct,
        chargeMode: col.chargeMode,
        unitPrice: col.isIncludedInProduct
          ? 0
          : Math.max(0, roundCurrency(asNumber(catAddon?.price ?? col.unitPrice, 0))),
        ...(col.sourceAddonId ? { sourceAddonId: col.sourceAddonId } : {}),
        ...(catAddon?.sourceType ? { sourceType: catAddon.sourceType } : {}),
        ...(catAddon?.sourceInsumoId ? { sourceInsumoId: catAddon.sourceInsumoId } : {}),
        ...(catAddon?.sourceCode ? { sourceCode: catAddon.sourceCode } : {}),
        ...(catAddon?.unit ? { unit: catAddon.unit } : {}),
        ...(Array.isArray(col.options) ? { options: [...col.options] } : {}),
        selectedUnitIds: [],
        unitValues: {},
        displayOrder: cIdx,
      };
    });

    const hasMulti = defs.length > 0;
    const syncedAddons = hasMulti
      ? syncSelectedAddonsFromMultiPersonalizations([], defs, units, qty)
      : asArray<NonNullable<OrderTemplateItemDef["addons"]>[number]>(tplItem.addons)
          .map((a) => {
            const cat = addonMap.get(a.addonId);
            if (!cat) return null;
            return {
              addonId: cat.id,
              name: cat.name,
              unitPrice: Math.max(0, roundCurrency(asNumber(cat.price, 0))),
              quantity: a.quantity,
              chargeMode: a.chargeMode,
              sourceType: cat.sourceType || (cat.sourceInsumoId ? "stock" : "service"),
              ...(cat.sourceInsumoId ? { sourceInsumoId: cat.sourceInsumoId } : {}),
              ...(cat.unit ? { unit: cat.unit } : {}),
              totalPrice: 0,
            };
          })
          .filter(Boolean);

    const baseItem: CartItem = {
      ...product,
      id: `${product.id}__tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      productId: product.id,
      quantity: qty,
      baseUnitPrice: varCtx.unitPrice,
      retail_price: varCtx.unitPrice,
      current_price: varCtx.unitPrice,
      selectedVariation: varCtx.selectedVariationText || tplItem.selectedVariation,
      selectedVariations:
        Object.keys(varCtx.selectedVariations).length > 0
          ? varCtx.selectedVariations
          : tplItem.selectedVariations,
      selectedVariationDetails: varCtx.selectedVariationDetails,
      variationKey: varCtx.variationKey,
      ...(hasMulti ? { personalizationUnits: units, multiPersonalizations: defs } : {}),
      selectedAddons: syncedAddons,
    };

    const totals = computeOrderItemTotals(baseItem);
    result.push({
      ...baseItem,
      baseUnitPrice: totals.baseUnitPrice,
      retail_price: totals.baseUnitPrice,
      current_price: totals.baseUnitPrice,
      addonsTotal: totals.addonsTotal,
      totalItem: totals.totalItem,
      selectedAddons: totals.selectedAddons,
    });
  }

  return result;
}

/**
 * Consolidates products, units, checklist sync, files, addons, and pending alerts
 * for the Production Sheet view.
 */
export function consolidateOrderProductionSummary(
  order: Partial<Order> | any
): ConsolidatedProductionSummary {
  const items = asArray<any>(order?.items);
  const checklistUnits = extractOrderChecklistUnits(order);
  const checklistStats = computeChecklistStats(checklistUnits);

  let totalUnits = 0;
  let sharedFilesCount = 0;
  let individualFilesCount = 0;
  const addonsMap = new Map<
    string,
    { name: string; appliedUnits: number; totalUnits: number; sourceType: string; chargeMode: string }
  >();
  const incompleteSet = new Set<string>();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const qty = Math.max(1, Math.floor(asNumber(item.quantity, 1)));
    totalUnits += qty;

    const totals = computeOrderItemTotals(item);
    for (const addon of totals.selectedAddons) {
      const key = `${addon.addonId}:${addon.sourceType}`;
      const applied =
        typeof addon.appliedUnitCount === "number" ? addon.appliedUnitCount : qty;
      const existing = addonsMap.get(key);
      if (existing) {
        existing.appliedUnits += applied;
        existing.totalUnits += qty;
      } else {
        addonsMap.set(key, {
          name: addon.name,
          appliedUnits: applied,
          totalUnits: qty,
          sourceType: addon.sourceType,
          chargeMode: addon.chargeMode,
        });
      }
    }

    if (Array.isArray(item.multiPersonalizations)) {
      const units = ensureOrderItemUnits(item.personalizationUnits, qty, item);
      for (const def of item.multiPersonalizations as OrderItemPersonalizationDef[]) {
        if (!def || typeof def !== "object") continue;
        if (def.sharedFileUrl || def.sharedFileRef) {
          sharedFilesCount += 1;
        } else if (def.kind === "personalization" && def.fieldType === "image" && def.applicationMode !== "individual") {
          incompleteSet.add(`${item.product_name || "Item"}: ${def.label}`);
        }
        if (def.unitValues && typeof def.unitValues === "object") {
          let filledInd = 0;
          for (const u of units) {
            const val = def.unitValues[u.id];
            if (val?.fileUrl || val?.fileRef) {
              individualFilesCount += 1;
              filledInd += 1;
            } else if (def.kind === "personalization" && def.fieldType !== "image" && asString(val?.text).trim()) {
              filledInd += 1;
            }
          }
          if (def.kind === "personalization" && def.applicationMode === "individual" && filledInd < units.length) {
            incompleteSet.add(`${item.product_name || "Item"}: ${def.label} (${filledInd}/${units.length})`);
          }
        }
      }
    }
  }

  return {
    totalItems: items.length,
    totalUnits,
    checklistProduced: checklistStats.produced,
    checklistTotal: checklistStats.total,
    checklistPercentLabel: checklistStats.percentLabel,
    hasChecklist: checklistUnits.length > 0,
    totalFilesCount: sharedFilesCount + individualFilesCount,
    sharedFilesCount,
    individualFilesCount,
    addonsSummary: Array.from(addonsMap.values()),
    incompletePersonalizations: Array.from(incompleteSet),
  };
}
