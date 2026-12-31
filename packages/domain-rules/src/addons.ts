import type {
  AddonChargeMode,
  AddonSourceType,
  CartItem,
  CheckoutAddon,
  Componente,
  InsumoUnit,
  Product,
  SelectedOrderAddon,
} from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "./safeData.js";
import {
  convertUnitQuantity,
  expandStockRequirementsDetailedForItem,
  normalizeInsumoUnit,
  roundDecimalPrecision,
} from "./insumoPricing.js";

export const OFFICIAL_ADDON_COMPANY_ID = "madrinha" as const;

export function getStockAddonDocId(insumoId: string): string {
  const clean = asString(insumoId).trim();
  return clean.startsWith("stock_") ? clean : `stock_${clean}`;
}

export function normalizeAddonSourceType(
  addon: Partial<Pick<CheckoutAddon, "sourceType" | "sourceInsumoId">> | null | undefined
): AddonSourceType {
  if (addon?.sourceType === "stock") return "stock";
  if (addon?.sourceType === "service") return "service";
  if (asString(addon?.sourceInsumoId).trim()) return "stock";
  return "service";
}

export function normalizeAddonChargeMode(
  mode: unknown
): AddonChargeMode {
  return mode === "per_item" ? "per_item" : "per_unit";
}

export function getAddonChargeModeLabel(mode: unknown, short = false): string {
  const normalized = normalizeAddonChargeMode(mode);
  if (short) {
    return normalized === "per_item" ? "1x no item" : "por un.";
  }
  return normalized === "per_item"
    ? "Valor fixo por item do pedido"
    : "Por unidade do produto";
}

export function isStructuredSelectedAddon(val: unknown): val is SelectedOrderAddon {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return typeof obj.addonId === "string" && obj.addonId.trim().length > 0;
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateAddonLineTotal(
  unitPrice: number,
  addonQuantity: number,
  itemQuantity: number,
  chargeMode: AddonChargeMode,
  appliedUnitCount?: number
): number {
  const safePrice = Math.max(0, asNumber(unitPrice, 0));
  const safeAddonQty = Math.max(0, asNumber(addonQuantity, 0));
  const safeItemQty = Math.max(0, asNumber(itemQuantity, 0));
  const hasAppliedOverride =
    typeof appliedUnitCount === "number" && Number.isFinite(appliedUnitCount);
  const effectiveUnits = hasAppliedOverride
    ? Math.max(0, Math.floor(appliedUnitCount))
    : safeItemQty;

  if (safePrice === 0 || safeAddonQty === 0) return 0;
  if (hasAppliedOverride && effectiveUnits === 0) return 0;

  if (chargeMode === "per_item") {
    return roundCurrency(safePrice * safeAddonQty);
  }
  return roundCurrency(safePrice * safeAddonQty * effectiveUnits);
}

/**
 * Returns ONLY the addons explicitly linked to the given product (`product.availableAddonIds`).
 * By default filters to active addons, preserving any IDs in `options.includeIds`
 * so editing a historical order does not silently drop previously recorded addons.
 */
export function getLinkedAddonsForProduct(
  product: Partial<Product> | null | undefined,
  allAddons: CheckoutAddon[] | null | undefined,
  options?: {
    onlyActive?: boolean;
    includeIds?: string[];
  }
): CheckoutAddon[] {
  const linkedIds = new Set(
    asArray<string>(product?.availableAddonIds)
      .map((id) => asString(id).trim())
      .filter(Boolean)
  );
  if (linkedIds.size === 0) return [];

  const onlyActive = options?.onlyActive !== false;
  const includeIds = new Set(
    asArray<string>(options?.includeIds)
      .map((id) => asString(id).trim())
      .filter(Boolean)
  );

  const unique = new Map<string, CheckoutAddon>();
  for (const addon of asArray<CheckoutAddon>(allAddons)) {
    const id = asString(addon?.id).trim();
    if (!id || !linkedIds.has(id)) continue;
    if (onlyActive && addon.active === false && !includeIds.has(id)) continue;
    if (!unique.has(id)) {
      unique.set(id, {
        ...addon,
        id,
        sourceType: normalizeAddonSourceType(addon),
        chargeMode: normalizeAddonChargeMode(addon.chargeMode),
        price: Math.max(0, asNumber(addon.price, 0)),
      });
    }
  }

  return Array.from(unique.values()).sort((a, b) =>
    asString(a.name).localeCompare(asString(b.name), "pt-BR")
  );
}

/**
 * Normalizes a raw `selectedAddons` array into immutable `SelectedOrderAddon[]` snapshots
 * with recalculated line totals for the provided item quantity.
 * Legacy `string[]` IDs are ignored here so old orders keep their recorded item totals.
 */
export function normalizeSelectedAddonsForItem(
  rawSelected: unknown,
  itemQuantity: number
): SelectedOrderAddon[] {
  if (!Array.isArray(rawSelected)) return [];
  const safeItemQty = Math.max(1, asNumber(itemQuantity, 1));
  const merged = new Map<string, SelectedOrderAddon>();

  for (const entry of rawSelected) {
    if (!isStructuredSelectedAddon(entry)) continue;
    const addonId = asString(entry.addonId).trim();
    const quantity = Math.max(1, Math.floor(asNumber(entry.quantity, 1)));
    const chargeMode = normalizeAddonChargeMode(entry.chargeMode);
    const sourceType = normalizeAddonSourceType(entry);
    const unitPrice = Math.max(0, roundCurrency(asNumber(entry.unitPrice, 0)));
    const sourceInsumoId =
      sourceType === "stock" ? asString(entry.sourceInsumoId).trim() || undefined : undefined;
    const sourceCode = asString(entry.sourceCode).trim() || undefined;
    const description = asString(entry.description).trim() || undefined;
    const unit = entry.unit ? normalizeInsumoUnit(entry.unit) : undefined;

    const existing = merged.get(addonId);
    const finalQty = existing ? existing.quantity + quantity : quantity;
    const rawAppliedIds = Array.isArray(entry.appliedUnitIds)
      ? Array.from(new Set(entry.appliedUnitIds.map((id) => asString(id).trim()).filter(Boolean)))
      : existing?.appliedUnitIds;
    const hasExplicitAppliedCount =
      typeof entry.appliedUnitCount === "number" && Number.isFinite(entry.appliedUnitCount);
    const appliedUnitCount = rawAppliedIds
      ? rawAppliedIds.length
      : hasExplicitAppliedCount
        ? Math.max(0, Math.floor(entry.appliedUnitCount as number))
        : existing?.appliedUnitCount;
    const applicationMode =
      entry.applicationMode === "all_units" ||
      entry.applicationMode === "selected_units" ||
      entry.applicationMode === "individual"
        ? entry.applicationMode
        : existing?.applicationMode;

    const totalPrice = calculateAddonLineTotal(
      unitPrice,
      finalQty,
      safeItemQty,
      chargeMode,
      appliedUnitCount
    );

    merged.set(addonId, {
      addonId,
      name: asString(entry.name, "Adicional"),
      ...(description ? { description } : {}),
      unitPrice,
      quantity: finalQty,
      chargeMode,
      sourceType,
      ...(sourceInsumoId ? { sourceInsumoId } : {}),
      ...(sourceCode ? { sourceCode } : {}),
      ...(unit ? { unit } : {}),
      ...(applicationMode ? { applicationMode } : {}),
      ...(rawAppliedIds ? { appliedUnitIds: rawAppliedIds } : {}),
      ...(typeof appliedUnitCount === "number" ? { appliedUnitCount } : {}),
      totalPrice,
    });
  }

  return Array.from(merged.values());
}

export function buildSelectedAddonSnapshot(
  addon: CheckoutAddon,
  addonQuantity: number,
  itemQuantity: number
): SelectedOrderAddon {
  const quantity = Math.max(1, Math.floor(asNumber(addonQuantity, 1)));
  const chargeMode = normalizeAddonChargeMode(addon.chargeMode);
  const sourceType = normalizeAddonSourceType(addon);
  const unitPrice = Math.max(0, roundCurrency(asNumber(addon.price, 0)));
  const sourceInsumoId =
    sourceType === "stock" ? asString(addon.sourceInsumoId).trim() || undefined : undefined;
  const sourceCode = asString(addon.sourceCode).trim() || undefined;
  const description = asString(addon.description).trim() || undefined;
  const unit = addon.unit ? normalizeInsumoUnit(addon.unit) : undefined;

  return {
    addonId: asString(addon.id).trim(),
    name: asString(addon.name, "Adicional"),
    ...(description ? { description } : {}),
    unitPrice,
    quantity,
    chargeMode,
    sourceType,
    ...(sourceInsumoId ? { sourceInsumoId } : {}),
    ...(sourceCode ? { sourceCode } : {}),
    ...(unit ? { unit } : {}),
    totalPrice: calculateAddonLineTotal(unitPrice, quantity, itemQuantity, chargeMode),
  };
}

export interface ComputedOrderItemTotals {
  itemQty: number;
  baseUnitPrice: number;
  addonsTotal: number;
  totalItem: number;
  selectedAddons: SelectedOrderAddon[];
}

/**
 * Single source of truth for computing an order/cart item's base price,
 * addon surcharge, and line total without ever double-charging.
 * Fully backward-compatible with legacy items that lack `baseUnitPrice` or structured `selectedAddons`.
 */
export function computeOrderItemTotals(item: Partial<CartItem> | any): ComputedOrderItemTotals {
  const itemQty = Math.max(1, asNumber(item?.quantity, 1));
  const rawBase =
    item?.baseUnitPrice !== undefined && item?.baseUnitPrice !== null && item?.baseUnitPrice !== ""
      ? asNumber(item.baseUnitPrice, NaN)
      : NaN;

  const fallbackUnit = asNumber(
    item?.current_price ?? item?.retail_price ?? item?.price ?? item?.unitPrice,
    0
  );
  const baseUnitPrice = roundCurrency(
    Number.isFinite(rawBase) && rawBase >= 0 ? rawBase : Math.max(0, fallbackUnit)
  );

  const selectedAddons = normalizeSelectedAddonsForItem(item?.selectedAddons, itemQty);
  const addonsTotal = roundCurrency(
    selectedAddons.reduce((sum, addon) => sum + addon.totalPrice, 0)
  );
  const totalItem = roundCurrency(baseUnitPrice * itemQty + addonsTotal);

  return {
    itemQty,
    baseUnitPrice,
    addonsTotal,
    totalItem,
    selectedAddons,
  };
}

export function computeOrderSubtotalFromItems(items: Array<Partial<CartItem> | any> | undefined | null): number {
  return roundCurrency(
    asArray<Partial<CartItem> | any>(items).reduce<number>(
      (sum, item) => sum + computeOrderItemTotals(item).totalItem,
      0
    )
  );
}

/**
 * Builds a deterministic deduplication key for a cart item's selected addons.
 */
export function buildCartAddonKey(selectedAddons: unknown): string {
  if (!Array.isArray(selectedAddons) || selectedAddons.length === 0) return "";
  const parts = selectedAddons
    .map((entry) => {
      if (isStructuredSelectedAddon(entry)) {
        const qty = Math.max(1, Math.floor(asNumber(entry.quantity, 1)));
        const mode = normalizeAddonChargeMode(entry.chargeMode);
        return `${entry.addonId.trim()}:${qty}:${mode}`;
      }
      if (typeof entry === "string") {
        return entry.trim();
      }
      return "";
    })
    .filter(Boolean)
    .sort();
  return parts.join("|");
}

/**
 * Builds the PUBLIC `/addons/{stock_insumoId}` document strictly from public-safe fields.
 * NEVER copies internal cost fields (`unitCost`, `costPrice`, `totalPurchaseValue`, `supplier`, etc.).
 */
export function buildStockAddonPayloadFromInsumo(
  insumo: Partial<Componente> & { id: string },
  existingAddon?: Partial<CheckoutAddon> | null
): Omit<CheckoutAddon, "id"> & { id: string } {
  const id = getStockAddonDocId(insumo.id);
  const salePrice = Math.max(0, roundCurrency(asNumber(insumo.addonSalePrice, existingAddon?.price ?? 0)));
  const isAvailable = insumo.availableAsAddon === true && insumo.isActive !== false && salePrice > 0;
  const chargeMode = normalizeAddonChargeMode(existingAddon?.chargeMode);
  const unit = insumo.unit ? normalizeInsumoUnit(insumo.unit) : existingAddon?.unit;
  const description = asString(insumo.description ?? existingAddon?.description).trim();
  const code = asString(insumo.code ?? existingAddon?.sourceCode).trim();
  const image = asString(existingAddon?.image).trim();

  const payload: Omit<CheckoutAddon, "id"> & { id: string } = {
    id,
    name: asString(insumo.name ?? existingAddon?.name, "Adicional").trim(),
    description,
    price: salePrice,
    image,
    active: isAvailable,
    companyId: OFFICIAL_ADDON_COMPANY_ID,
    sourceType: "stock",
    sourceInsumoId: insumo.id,
    ...(code ? { sourceCode: code } : {}),
    ...(unit ? { unit } : {}),
    chargeMode,
  };

  return payload;
}

/**
 * Collects and expands stock requirements for all PHYSICAL (`sourceType === 'stock'`)
 * addons selected across an order's items.
 * - `service` addons NEVER produce stock deductions.
 * - `per_unit` deducts `addon.quantity * item.quantity`.
 * - `per_item` deducts `addon.quantity`.
 * - Made-to-order manufactured component addons expand recursively via `expandStockRequirementsForItem`.
 */
export function expandAddonStockRequirements(
  items: Array<Partial<CartItem> | any> | undefined | null,
  allCatalogItems: Partial<Componente>[]
): Array<{
  insumoId: string;
  quantity: number;
  unit: InsumoUnit;
  addonName: string;
  expandedFrom?: string[];
}> {
  const aggregated = new Map<
    string,
    {
      insumoId: string;
      quantity: number;
      unit: InsumoUnit;
      addonNames: Set<string>;
      expandedFromSet: Set<string>;
    }
  >();

  for (const item of asArray<Partial<CartItem> | any>(items)) {
    const itemQty = Math.max(1, asNumber(item?.quantity, 1));
    const selectedAddons = normalizeSelectedAddonsForItem(item?.selectedAddons, itemQty);

    for (const addon of selectedAddons) {
      if (addon.sourceType !== "stock" || !addon.sourceInsumoId) {
        continue;
      }

      const hasAppliedCount =
        typeof addon.appliedUnitCount === "number" && Number.isFinite(addon.appliedUnitCount);
      const effectiveUnits = hasAppliedCount
        ? Math.max(0, Math.floor(addon.appliedUnitCount as number))
        : itemQty;
      if (hasAppliedCount && effectiveUnits === 0) continue;

      const rawDeductQty =
        addon.chargeMode === "per_item" ? addon.quantity : addon.quantity * effectiveUnits;
      if (rawDeductQty <= 0) continue;

      const expanded = expandStockRequirementsDetailedForItem(
        addon.sourceInsumoId,
        rawDeductQty,
        addon.unit,
        allCatalogItems
      );

      for (const req of expanded) {
        const existing = aggregated.get(req.insumoId);
        if (existing) {
          const convertedQty =
            req.unit === existing.unit
              ? req.quantity
              : convertUnitQuantity(req.quantity, req.unit, existing.unit) ?? req.quantity;
          existing.quantity = roundDecimalPrecision(existing.quantity + convertedQty, 6);
          if (addon.name) existing.addonNames.add(addon.name);
          for (const trail of req.expandedFrom || []) {
            existing.expandedFromSet.add(trail);
          }
        } else {
          aggregated.set(req.insumoId, {
            insumoId: req.insumoId,
            quantity: req.quantity,
            unit: req.unit,
            addonNames: new Set(addon.name ? [addon.name] : []),
            expandedFromSet: new Set(req.expandedFrom || []),
          });
        }
      }
    }
  }

  return Array.from(aggregated.values()).map((entry) => ({
    insumoId: entry.insumoId,
    quantity: entry.quantity,
    unit: entry.unit,
    addonName: Array.from(entry.addonNames).join(", ") || "Adicional",
    ...(entry.expandedFromSet.size > 0
      ? { expandedFrom: Array.from(entry.expandedFromSet) }
      : {}),
  }));
}

/**
 * Formats a concise human-readable list of selected addons for receipts, labels, or summaries.
 */
export function formatSelectedAddonLabel(
  addon: SelectedOrderAddon,
  options?: { includeChargeMode?: boolean; itemQuantity?: number }
): string {
  const qtyPrefix = addon.quantity > 1 ? `${addon.quantity}x ` : "";
  const appliedSuffix =
    typeof addon.appliedUnitCount === "number" &&
    typeof options?.itemQuantity === "number" &&
    addon.appliedUnitCount < options.itemQuantity
      ? ` — ${addon.appliedUnitCount}/${options.itemQuantity} un.`
      : "";
  const modeSuffix =
    options?.includeChargeMode !== false
      ? ` (${getAddonChargeModeLabel(addon.chargeMode, true)})`
      : "";
  return `${qtyPrefix}${addon.name}${appliedSuffix}${modeSuffix}`;
}
