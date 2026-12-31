import type {
  CanonicalProductionStage,
  CartItem,
  CheckoutAddon,
  Componente,
  InsumoUnit,
  Order,
  OrderDeliveryStatus,
  OrderProductionStage,
  OrderProductionStatusEvent,
  OrderStockMaterialRecord,
  Product,
  PurchaseOrder,
} from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "./safeData.js";
import {
  convertUnitQuantity,
  expandStockRequirementsDetailedForItem,
  formatMeasureQuantity,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getUnitShortLabel,
  isManufacturedComponent,
  normalizeInsumoUnit,
  roundDecimalPrecision,
} from "./insumoPricing.js";
import {
  expandAddonStockRequirements,
  normalizeSelectedAddonsForItem,
} from "./addons.js";

/* ============================================================================
 * CANONICAL PRODUCTION STAGES & SEPARATED STATUS RESOLVERS
 * ========================================================================== */

export interface ProductionStageDefinition {
  id: CanonicalProductionStage;
  label: string;
  shortLabel: string;
  orderStatusMapping: Order["status"];
  badgeClass: string;
  dotClass: string;
}

export const PRODUCTION_STAGES: ProductionStageDefinition[] = [
  {
    id: "aguardando_producao",
    label: "Aguardando produção",
    shortLabel: "Aguardando",
    orderStatusMapping: "waiting_production",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500",
  },
  {
    id: "em_producao",
    label: "Em produção",
    shortLabel: "Em produção",
    orderStatusMapping: "production",
    badgeClass: "bg-[#0F2C59]/10 text-[#0F2C59] border-[#0F2C59]/25",
    dotClass: "bg-[#0F2C59]",
  },
  {
    id: "em_acabamento",
    label: "Em acabamento",
    shortLabel: "Acabamento",
    orderStatusMapping: "assembly",
    badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200",
    dotClass: "bg-indigo-500",
  },
  {
    id: "pronto",
    label: "Pronto",
    shortLabel: "Pronto",
    orderStatusMapping: "ready",
    badgeClass: "bg-[#D4AF37]/15 text-[#7A5D12] border-[#D4AF37]/50",
    dotClass: "bg-[#D4AF37]",
  },
  {
    id: "aguardando_retirada_envio",
    label: "Aguardando retirada ou envio",
    shortLabel: "Aguard. entrega",
    orderStatusMapping: "waiting_delivery_release",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
    dotClass: "bg-sky-500",
  },
  {
    id: "entregue",
    label: "Entregue",
    shortLabel: "Entregue",
    orderStatusMapping: "delivered",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    dotClass: "bg-emerald-500",
  },
];

export function normalizeProductionStage(
  rawStage: OrderProductionStage | string | undefined | null,
  fallbackOrderStatus?: string | null
): CanonicalProductionStage {
  const s = asString(rawStage).trim().toLowerCase();
  if (s === "aguardando_producao" || s === "nao_iniciado" || s === "waiting_production") {
    return "aguardando_producao";
  }
  if (s === "em_producao" || s === "production") {
    return "em_producao";
  }
  if (s === "em_acabamento" || s === "assembly" || s === "conferencing" || s === "packaging") {
    return "em_acabamento";
  }
  if (s === "pronto" || s === "concluido" || s === "ready") {
    return "pronto";
  }
  if (s === "aguardando_retirada_envio" || s === "waiting_delivery_release") {
    return "aguardando_retirada_envio";
  }
  if (s === "entregue" || s === "delivered" || s === "finalized") {
    return "entregue";
  }

  // Fallback derived from order.status for legacy orders without explicit productionStage
  const os = asString(fallbackOrderStatus).trim().toLowerCase();
  if (["delivered", "recebido", "entregue", "finalized", "finalizado"].includes(os)) {
    return "entregue";
  }
  if (["waiting_delivery_release", "delivery", "enviado", "à caminho", "a_caminho"].includes(os)) {
    return "aguardando_retirada_envio";
  }
  if (["ready", "pronto", "pronto para entregar", "pronto para retirada"].includes(os)) {
    return "pronto";
  }
  if (["assembly", "montagem", "conferencing", "conferência", "packaging", "embalagem"].includes(os)) {
    return "em_acabamento";
  }
  if (["production", "em produção", "em_producao"].includes(os)) {
    return "em_producao";
  }
  return "aguardando_producao";
}

export function getProductionStageDefinition(
  stage: OrderProductionStage | string | undefined | null,
  fallbackOrderStatus?: string | null
): ProductionStageDefinition {
  const canonical = normalizeProductionStage(stage, fallbackOrderStatus);
  return PRODUCTION_STAGES.find((s) => s.id === canonical) || PRODUCTION_STAGES[0];
}

export function createProductionStatusEvent(
  stage: CanonicalProductionStage,
  user?: string,
  notes?: string,
  nowDate?: Date
): OrderProductionStatusEvent {
  const now = nowDate || new Date();
  const def = getProductionStageDefinition(stage);
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return {
    stage,
    label: def.label,
    date: `${year}-${month}-${day}`,
    time: `${hours}:${minutes}`,
    timestamp: now.getTime(),
    isoTimestamp: now.toISOString(),
    ...(user ? { user } : {}),
    ...(notes ? { notes } : {}),
  };
}

export interface StatusBadgeDescriptor {
  code: string;
  label: string;
  badgeClass: string;
  dotClass: string;
}

export function resolveFinancialStatus(order: Partial<Order> | null | undefined): StatusBadgeDescriptor {
  const status = asString(order?.status).toLowerCase();
  const payStatus = asString(order?.paymentStatus).toLowerCase();

  if (status === "cancelled" || status === "cancelado" || payStatus === "cancelled") {
    return {
      code: "cancelled",
      label: "Cancelado",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
      dotClass: "bg-rose-500",
    };
  }
  if (payStatus === "refunded") {
    return {
      code: "refunded",
      label: "Estornado",
      badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
      dotClass: "bg-slate-500",
    };
  }
  if (payStatus === "paid" || status === "paid" || status === "fully_paid") {
    return {
      code: "paid",
      label: "Pago integral",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      dotClass: "bg-emerald-500",
    };
  }
  const hasPartialPaid =
    payStatus === "partial" ||
    (order?.hasSignal === true && asNumber(order?.signalValue, 0) > 0) ||
    asNumber(order?.paidAmount, 0) > 0 ||
    asArray(order?.payments).length > 0;
  if (hasPartialPaid) {
    return {
      code: "partial",
      label: "Sinal / Parcial",
      badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      dotClass: "bg-amber-500",
    };
  }
  return {
    code: "pending",
    label: "Aguardando pagamento",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
    dotClass: "bg-slate-400",
  };
}

export function resolveDeliveryStatus(order: Partial<Order> | null | undefined): StatusBadgeDescriptor {
  const orderStatus = asString(order?.status).toLowerCase();
  const explicit = asString(order?.deliveryStatus).toLowerCase() as OrderDeliveryStatus | "";
  const isPickup = order?.deliveryType === "retirada";

  if (orderStatus === "cancelled" || explicit === "cancelado") {
    return {
      code: "cancelado",
      label: "Cancelado",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
      dotClass: "bg-rose-500",
    };
  }
  if (explicit === "retirado" || (isPickup && ["delivered", "finalized"].includes(orderStatus))) {
    return {
      code: "retirado",
      label: "Retirado",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      dotClass: "bg-emerald-500",
    };
  }
  if (explicit === "entregue" || ["delivered", "finalized"].includes(orderStatus)) {
    return {
      code: "entregue",
      label: "Entregue",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      dotClass: "bg-emerald-500",
    };
  }
  if (explicit === "em_transito" || orderStatus === "delivery") {
    return {
      code: "em_transito",
      label: "Em trânsito",
      badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
      dotClass: "bg-sky-500",
    };
  }
  if (
    explicit === "aguardando_retirada" ||
    (isPickup && ["ready", "waiting_delivery_release"].includes(orderStatus))
  ) {
    return {
      code: "aguardando_retirada",
      label: "Aguardando retirada",
      badgeClass: "bg-[#D4AF37]/15 text-[#7A5D12] border-[#D4AF37]/50",
      dotClass: "bg-[#D4AF37]",
    };
  }
  if (
    explicit === "aguardando_envio" ||
    (!isPickup && ["ready", "waiting_delivery_release", "packaging"].includes(orderStatus))
  ) {
    return {
      code: "aguardando_envio",
      label: "Aguardando envio",
      badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
      dotClass: "bg-sky-500",
    };
  }
  return {
    code: "pendente",
    label: isPickup ? "Retirada pendente" : "Entrega pendente",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    dotClass: "bg-slate-400",
  };
}

export function deriveDeliveryStatusForStage(
  stage: CanonicalProductionStage,
  deliveryType?: Order["deliveryType"]
): OrderDeliveryStatus {
  const isPickup = deliveryType === "retirada";
  if (stage === "entregue") {
    return isPickup ? "retirado" : "entregue";
  }
  if (stage === "pronto" || stage === "aguardando_retirada_envio") {
    return isPickup ? "aguardando_retirada" : "aguardando_envio";
  }
  return "pendente";
}

/* ============================================================================
 * ORDER MATERIAL REQUIREMENTS & AVAILABILITY ENGINE
 * ========================================================================== */

export type MaterialRequirementSourceType =
  | "insumo"
  | "componente_estoque"
  | "componente_sob_encomenda"
  | "adicional_fisico"
  | "kit_insumo";

export interface EvaluatedMaterialRequirement {
  insumoId: string;
  name: string;
  code: string;
  requiredQty: number;
  unit: InsumoUnit;
  unitCost: number;
  estimatedTotalCost: number;
  stockQty: number;
  reservedQty: number;
  /** Stock available after subtracting reservations held by other orders */
  effectiveAvailableQty: number;
  /** Positive quantity missing to produce the current order */
  shortageQty: number;
  /** Projected free stock remaining after this order consumes requiredQty (can be negative if shortage) */
  remainingAfterOrder: number;
  /** Recommended purchase/replenishment quantity (covers shortage and restores minStock if configured) */
  replenishmentQty: number;
  /** True when stock is missing for the order OR post-order free stock hits/drops below minStock */
  needsReplenishment: boolean;
  minStock: number;
  status: "disponivel" | "baixo" | "falta";
  /** Concise production impact explanation (available units, missing qty, or low-stock warning) */
  impactText: string;
  sourceTypes: MaterialRequirementSourceType[];
  sourceLabel: string;
  productNames: string[];
  /** Made-to-order component chains expanded recursively to reach this leaf material */
  expandedFrom: string[];
  existsInCatalog: boolean;
}

export interface ProductionImpactAlert {
  insumoId: string;
  name: string;
  severity: "falta" | "baixo";
  shortageLine: string;
  impactMessage: string;
}

export interface ExcludedServiceAddon {
  addonId: string;
  name: string;
  quantity: number;
  chargeMode: "per_unit" | "per_item";
  productName: string;
}

export interface OrderProductRequirement {
  productId: string;
  name: string;
  quantity: number;
  stockQty: number;
  shortageQty: number;
  existsInCatalog: boolean;
}

export interface CapacityBottleneckMaterial {
  insumoId: string;
  name: string;
  code: string;
  unit: InsumoUnit;
  requiredPerUnit: number;
  availableQty: number;
  maxUnits: number;
}

export interface ItemProductionCapacity {
  itemKey: string;
  productId: string;
  productName: string;
  requestedQty: number;
  /** Maximum whole units producible from current free stock after recursive sob_encomenda expansion */
  maxProducibleQty: number;
  canFulfillItemAlone: boolean;
  deficitQty: number;
  isStockControlledProduct: boolean;
  hasRecipe: boolean;
  bottlenecks: CapacityBottleneckMaterial[];
}

export interface OrderProductionCapacitySummary {
  canProduceOrder: boolean;
  /** Number of complete identical orders producible with current free stock (no double counting) */
  maxCompleteOrders: number;
  totalRequestedUnits: number;
  fulfillableUnitsAtBest: number;
  materialCoveragePercent: number;
  orderBottlenecks: Array<{
    insumoId: string;
    name: string;
    code: string;
    unit: InsumoUnit;
    requiredForOrder: number;
    availableQty: number;
    shortageQty: number;
    maxOrderMultiplier: number;
  }>;
  items: ItemProductionCapacity[];
  hasSharedMaterialContention: boolean;
}

export interface OrderMaterialEvaluation {
  materials: EvaluatedMaterialRequirement[];
  productStocks: OrderProductRequirement[];
  kitAddons: Array<{ addonId: string; name: string; quantity: number }>;
  serviceAddons: ExcludedServiceAddon[];
  shortageCount: number;
  lowStockCount: number;
  replenishmentCount: number;
  hasShortage: boolean;
  totalEstimatedMaterialCost: number;
  /** Unique names of made-to-order components expanded recursively during calculation */
  expandedComponentNames: string[];
  productionCapacity: OrderProductionCapacitySummary;
  productionImpactAlerts: ProductionImpactAlert[];
}

const SOURCE_TYPE_LABELS: Record<MaterialRequirementSourceType, string> = {
  insumo: "Insumo",
  componente_estoque: "Componente (estoque)",
  componente_sob_encomenda: "Componente (sob encomenda)",
  adicional_fisico: "Adicional físico",
  kit_insumo: "Item de kit",
};

export function formatMaterialSourceLabel(types: MaterialRequirementSourceType[]): string {
  const unique = Array.from(new Set(types));
  if (unique.length === 0) return "Insumo";
  return unique.map((t) => SOURCE_TYPE_LABELS[t] || t).join(" + ");
}

/**
 * Resolves the effective stock recipe for a single order item:
 * - Prefers `item.insumos` snapshot if non-empty (preserves historical order composition).
 * - Falls back to `productsCatalog` lookup when `item.insumos` is missing/empty.
 */
function resolveItemRecipeInsumos(
  item: Partial<CartItem> | any,
  productsMap: Map<string, Partial<Product>>
): Array<{ insumoId: string; quantity: number; unit?: InsumoUnit }> {
  const direct = asArray<any>(item?.insumos).filter((r) => r && r.insumoId && asNumber(r.quantity, 0) > 0);
  if (direct.length > 0) {
    return direct.map((r) => ({
      insumoId: asString(r.insumoId).trim(),
      quantity: asNumber(r.quantity, 0),
      unit: r.unit ? normalizeInsumoUnit(r.unit) : undefined,
    }));
  }

  const productId = asString(item?.productId || item?.id).trim();
  const product = productId ? productsMap.get(productId) : undefined;
  const prodInsumos = asArray<any>(product?.insumos).filter(
    (r) => r && r.insumoId && asNumber(r.quantity, 0) > 0
  );
  return prodInsumos.map((r) => ({
    insumoId: asString(r.insumoId).trim(),
    quantity: asNumber(r.quantity, 0),
    unit: r.unit ? normalizeInsumoUnit(r.unit) : undefined,
  }));
}

function classifySourceTypeForRootItem(
  insumoId: string,
  catalogMap: Map<string, Partial<Componente>>,
  baseTag: MaterialRequirementSourceType
): MaterialRequirementSourceType {
  if (baseTag === "adicional_fisico" || baseTag === "kit_insumo") return baseTag;
  const doc = catalogMap.get(insumoId);
  if (!doc) return "insumo";
  if (isManufacturedComponent(doc)) {
    return getComponentProductionMode(doc) === "sob_encomenda"
      ? "componente_sob_encomenda"
      : "componente_estoque";
  }
  return "insumo";
}

function extractRootComponentNamesFromTrails(trails: string[] | undefined): string[] {
  const names: string[] = [];
  for (const trail of trails || []) {
    for (const segment of String(trail).split("›")) {
      const clean = segment.trim();
      if (clean) names.push(clean);
    }
  }
  return names;
}

/**
 * Single centralized calculation of material requirements for an order.
 * Handles:
 * - Unit and wholesale quantities (`item.quantity`)
 * - Product composition (`item.insumos` with fallback to `productsCatalog`)
 * - Pre-produced components (`estoque` -> deduct/reserve ready component itself)
 * - Made-to-order components (`sob_encomenda` -> recursively expand into leaf insumos with unit conversion, never requiring intermediate stock or double-counting)
 * - Kits (`product` with recipe or finished stock, `insumo` with expansion, `addon`)
 * - Physical addons (`sourceType === 'stock'` -> expand and account for stock)
 * - Service addons (`sourceType === 'service'` -> excluded from stock movements, listed separately)
 * - Reservation-aware availability (subtracts reservations belonging to OTHER orders)
 * - Replenishment needs & real production capacity (per item and complete order)
 */
export function calculateOrderMaterialRequirements(
  orderOrItems: Partial<Order> | Array<Partial<CartItem> | any>,
  options: {
    products?: Array<Partial<Product>>;
    insumos?: Array<Partial<Componente>>;
    addons?: Array<Partial<CheckoutAddon>>;
    /** When evaluating an existing order that already holds reservations, pass them so we don't double-count its own reservation against itself. */
    excludeOwnReservedItems?: OrderStockMaterialRecord[];
  } = {}
): OrderMaterialEvaluation {
  const items = Array.isArray(orderOrItems)
    ? asArray<any>(orderOrItems)
    : asArray<any>(orderOrItems?.items);

  const productsCatalog = asArray<Partial<Product>>(options.products);
  const insumosCatalog = asArray<Partial<Componente>>(options.insumos);
  const addonsCatalog = asArray<Partial<CheckoutAddon>>(options.addons);

  const productsMap = new Map<string, Partial<Product>>();
  for (const p of productsCatalog) {
    if (p?.id) productsMap.set(p.id, p);
  }

  const catalogMap = new Map<string, Partial<Componente>>();
  for (const c of insumosCatalog) {
    if (c?.id) catalogMap.set(c.id, c);
  }

  const addonsMap = new Map<string, Partial<CheckoutAddon>>();
  for (const a of addonsCatalog) {
    if (a?.id) addonsMap.set(a.id, a);
  }

  const ownReservedMap = new Map<string, number>();
  const ownReservedList = Array.isArray(orderOrItems)
    ? asArray<OrderStockMaterialRecord>(options.excludeOwnReservedItems)
    : asArray<OrderStockMaterialRecord>(
        options.excludeOwnReservedItems ?? orderOrItems?.stockControl?.reservedItems
      );
  for (const rec of ownReservedList) {
    if (rec?.insumoId) {
      ownReservedMap.set(
        rec.insumoId,
        roundDecimalPrecision((ownReservedMap.get(rec.insumoId) || 0) + asNumber(rec.quantity, 0), 6)
      );
    }
  }

  const aggregated = new Map<
    string,
    {
      insumoId: string;
      quantity: number;
      unit: InsumoUnit;
      sourceTypes: Set<MaterialRequirementSourceType>;
      productNames: Set<string>;
      expandedFromSet: Set<string>;
    }
  >();

  const productAgg = new Map<string, { quantity: number; name: string }>();
  const kitAddonAgg = new Map<string, { addonId: string; name: string; quantity: number }>();
  const serviceAddons: ExcludedServiceAddon[] = [];
  const allExpandedComponentsSet = new Set<string>();
  const itemInsumoUsageCount = new Map<string, number>();

  interface SubComponentDemandTracker {
    componentId: string;
    name: string;
    unit: InsumoUnit;
    quantityPerProductUnit: number;
    leaves: Map<string, { quantity: number; unit: InsumoUnit }>;
  }

  interface RawItemTracker {
    itemKey: string;
    productId: string;
    productName: string;
    requestedQty: number;
    perUnitLeaf: Map<string, { quantity: number; unit: InsumoUnit }>;
    fixedLeaf: Map<string, { quantity: number; unit: InsumoUnit }>;
    perUnitSubProducts: Map<string, number>;
    perUnitSubComponents: SubComponentDemandTracker[];
    isStockControlledProduct: boolean;
    hasRecipe: boolean;
  }
  const itemTrackers: RawItemTracker[] = [];

  const pushMaterial = (
    insumoId: string,
    qty: number,
    unit: InsumoUnit,
    sourceType: MaterialRequirementSourceType,
    productName: string,
    expandedFrom?: string[]
  ) => {
    if (!insumoId || !Number.isFinite(qty) || qty <= 0) return;
    const catDoc = catalogMap.get(insumoId);
    const targetUnit = catDoc?.unit ? normalizeInsumoUnit(catDoc.unit) : normalizeInsumoUnit(unit);
    const normalizedQty =
      convertUnitQuantity(qty, normalizeInsumoUnit(unit), targetUnit) ?? qty;

    for (const compName of extractRootComponentNamesFromTrails(expandedFrom)) {
      allExpandedComponentsSet.add(compName);
    }

    const existing = aggregated.get(insumoId);
    if (existing) {
      existing.quantity = roundDecimalPrecision(existing.quantity + normalizedQty, 6);
      existing.sourceTypes.add(sourceType);
      if (productName) existing.productNames.add(productName);
      for (const trail of expandedFrom || []) {
        existing.expandedFromSet.add(trail);
      }
    } else {
      aggregated.set(insumoId, {
        insumoId,
        quantity: roundDecimalPrecision(normalizedQty, 6),
        unit: targetUnit,
        sourceTypes: new Set([sourceType]),
        productNames: new Set(productName ? [productName] : []),
        expandedFromSet: new Set(expandedFrom || []),
      });
    }
  };

  const pushTrackerLeaf = (
    map: Map<string, { quantity: number; unit: InsumoUnit }>,
    insumoId: string,
    qty: number,
    unit: InsumoUnit
  ) => {
    if (!insumoId || !Number.isFinite(qty) || qty <= 0) return;
    const catDoc = catalogMap.get(insumoId);
    const targetUnit = catDoc?.unit ? normalizeInsumoUnit(catDoc.unit) : normalizeInsumoUnit(unit);
    const normalizedQty =
      convertUnitQuantity(qty, normalizeInsumoUnit(unit), targetUnit) ?? qty;
    const existing = map.get(insumoId);
    if (existing) {
      existing.quantity = roundDecimalPrecision(existing.quantity + normalizedQty, 6);
    } else {
      map.set(insumoId, { quantity: roundDecimalPrecision(normalizedQty, 6), unit: targetUnit });
    }
  };

  items.forEach((item, idx) => {
    if (!item) return;
    const itemQty = Math.max(1, asNumber(item.quantity, 1));
    const itemName = asString(item.product_name || item.name, "Produto");
    const productId = asString(item.productId || item.id).trim();
    const isKit = item.isKit === true;

    const tracker: RawItemTracker = {
      itemKey: `${productId || "item"}-${idx}`,
      productId,
      productName: itemName,
      requestedQty: itemQty,
      perUnitLeaf: new Map(),
      fixedLeaf: new Map(),
      perUnitSubProducts: new Map(),
      perUnitSubComponents: [],
      isStockControlledProduct: false,
      hasRecipe: false,
    };

    if (!isKit) {
      const prodDoc = productId ? productsMap.get(productId) : undefined;
      const recipe = resolveItemRecipeInsumos(item, productsMap);
      tracker.hasRecipe = recipe.length > 0;

      const isNonPhysicalProduct =
        prodDoc?.type === "servico" ||
        prodDoc?.type === "digital" ||
        item.type === "servico" ||
        item.type === "digital" ||
        item.isCustomerSuppliedService === true;

      const isStockControlledFinished =
        Boolean(prodDoc) &&
        !isNonPhysicalProduct &&
        (prodDoc?.type === "revenda" ||
          (typeof prodDoc?.stock === "number" &&
            !tracker.hasRecipe &&
            prodDoc?.type !== "fabricado"));

      if (isStockControlledFinished && productId && prodDoc) {
        tracker.isStockControlledProduct = true;
        tracker.perUnitSubProducts.set(productId, 1);
        const prev = productAgg.get(productId);
        productAgg.set(productId, {
          quantity: (prev?.quantity || 0) + itemQty,
          name: asString(prodDoc.product_name || itemName),
        });
      }

      for (const reqInsumo of recipe) {
        const rootSource = classifySourceTypeForRootItem(reqInsumo.insumoId, catalogMap, "insumo");
        // Expand 1 unit for per-unit capacity tracking, then scale by itemQty for order totals
        const perUnitExpanded = expandStockRequirementsDetailedForItem(
          reqInsumo.insumoId,
          reqInsumo.quantity,
          reqInsumo.unit,
          insumosCatalog
        );

        const compDoc = catalogMap.get(reqInsumo.insumoId);
        if (
          compDoc &&
          isManufacturedComponent(compDoc) &&
          getComponentProductionMode(compDoc) === "sob_encomenda" &&
          perUnitExpanded.length > 0
        ) {
          const compUnit = normalizeInsumoUnit(compDoc.unit || reqInsumo.unit || "unid");
          const compQty =
            convertUnitQuantity(
              reqInsumo.quantity,
              normalizeInsumoUnit(reqInsumo.unit || compUnit),
              compUnit
            ) ?? reqInsumo.quantity;
          const compLeaves = new Map<string, { quantity: number; unit: InsumoUnit }>();
          for (const exp of perUnitExpanded) {
            pushTrackerLeaf(compLeaves, exp.insumoId, exp.quantity, exp.unit);
          }
          tracker.perUnitSubComponents.push({
            componentId: reqInsumo.insumoId,
            name: asString(compDoc.name, reqInsumo.insumoId),
            unit: compUnit,
            quantityPerProductUnit: compQty,
            leaves: compLeaves,
          });
        }

        for (const exp of perUnitExpanded) {
          pushTrackerLeaf(tracker.perUnitLeaf, exp.insumoId, exp.quantity, exp.unit);
          pushMaterial(
            exp.insumoId,
            roundDecimalPrecision(exp.quantity * itemQty, 6),
            exp.unit,
            rootSource === "componente_sob_encomenda" ? "componente_sob_encomenda" : rootSource,
            itemName,
            exp.expandedFrom
          );
        }
      }
    } else {
      const kitItems = asArray<any>(item.kitItems);
      tracker.hasRecipe = kitItems.length > 0;
      for (const ki of kitItems) {
        if (!ki?.id) continue;
        const perKitQty = Math.max(0, asNumber(ki.quantity, 0));
        const kiQty = perKitQty * itemQty;
        if (kiQty <= 0) continue;

        if (ki.type === "product") {
          const pDoc = productsMap.get(ki.id);
          const pRecipe = asArray<any>(pDoc?.insumos).filter(
            (r) => r && r.insumoId && asNumber(r.quantity, 0) > 0
          );
          if (pRecipe.length > 0 && pDoc?.type !== "revenda") {
            for (const reqInsumo of pRecipe) {
              const rootSource = classifySourceTypeForRootItem(
                asString(reqInsumo.insumoId).trim(),
                catalogMap,
                "kit_insumo"
              );
              const perUnitExpanded = expandStockRequirementsDetailedForItem(
                asString(reqInsumo.insumoId).trim(),
                asNumber(reqInsumo.quantity, 0) * perKitQty,
                reqInsumo.unit,
                insumosCatalog
              );
              for (const exp of perUnitExpanded) {
                pushTrackerLeaf(tracker.perUnitLeaf, exp.insumoId, exp.quantity, exp.unit);
                pushMaterial(
                  exp.insumoId,
                  roundDecimalPrecision(exp.quantity * itemQty, 6),
                  exp.unit,
                  rootSource,
                  `[Kit] ${itemName}`,
                  exp.expandedFrom
                );
              }
            }
          } else if (pDoc?.type !== "servico" && pDoc?.type !== "digital") {
            tracker.perUnitSubProducts.set(
              ki.id,
              roundDecimalPrecision((tracker.perUnitSubProducts.get(ki.id) || 0) + perKitQty, 6)
            );
            const prev = productAgg.get(ki.id);
            productAgg.set(ki.id, {
              quantity: (prev?.quantity || 0) + kiQty,
              name: asString(pDoc?.product_name || ki.name, `[Kit] ${itemName}`),
            });
          }
        } else if (ki.type === "insumo") {
          const rootSource = classifySourceTypeForRootItem(ki.id, catalogMap, "kit_insumo");
          const perUnitExpanded = expandStockRequirementsDetailedForItem(
            ki.id,
            perKitQty,
            ki.unit,
            insumosCatalog
          );
          for (const exp of perUnitExpanded) {
            pushTrackerLeaf(tracker.perUnitLeaf, exp.insumoId, exp.quantity, exp.unit);
            pushMaterial(
              exp.insumoId,
              roundDecimalPrecision(exp.quantity * itemQty, 6),
              exp.unit,
              rootSource === "kit_insumo" ? "kit_insumo" : rootSource,
              `[Kit] ${itemName}`,
              exp.expandedFrom
            );
          }
        } else if (ki.type === "addon") {
          const aDoc = addonsMap.get(ki.id);
          if (aDoc?.sourceType === "stock" && aDoc?.sourceInsumoId) {
            const perUnitExpanded = expandStockRequirementsDetailedForItem(
              aDoc.sourceInsumoId,
              perKitQty,
              aDoc.unit,
              insumosCatalog
            );
            for (const exp of perUnitExpanded) {
              pushTrackerLeaf(tracker.perUnitLeaf, exp.insumoId, exp.quantity, exp.unit);
              pushMaterial(
                exp.insumoId,
                roundDecimalPrecision(exp.quantity * itemQty, 6),
                exp.unit,
                "adicional_fisico",
                `[Kit] ${itemName}`,
                exp.expandedFrom
              );
            }
          } else {
            const prev = kitAddonAgg.get(ki.id);
            kitAddonAgg.set(ki.id, {
              addonId: ki.id,
              name: asString(aDoc?.name || ki.name, "Adicional de kit"),
              quantity: (prev?.quantity || 0) + kiQty,
            });
          }
        }
      }
    }

    // Track service & physical addons explicitly for this item
    const normalizedAddons = normalizeSelectedAddonsForItem(item.selectedAddons, itemQty);
    for (const addon of normalizedAddons) {
      if (addon.sourceType !== "stock" || !addon.sourceInsumoId) {
        serviceAddons.push({
          addonId: addon.addonId,
          name: addon.name,
          quantity: addon.quantity,
          chargeMode: addon.chargeMode,
          productName: itemName,
        });
      } else if (addon.quantity > 0) {
        const perItemExpanded = expandStockRequirementsDetailedForItem(
          addon.sourceInsumoId,
          addon.quantity,
          addon.unit,
          insumosCatalog
        );
        for (const exp of perItemExpanded) {
          if (addon.chargeMode === "per_item") {
            pushTrackerLeaf(tracker.fixedLeaf, exp.insumoId, exp.quantity, exp.unit);
          } else {
            pushTrackerLeaf(tracker.perUnitLeaf, exp.insumoId, exp.quantity, exp.unit);
          }
        }
      }
    }

    // Track which leaf insumos each item touches for shared-contention detection
    const itemLeafIds = new Set<string>([
      ...tracker.perUnitLeaf.keys(),
      ...tracker.fixedLeaf.keys(),
    ]);
    for (const insId of itemLeafIds) {
      itemInsumoUsageCount.set(insId, (itemInsumoUsageCount.get(insId) || 0) + 1);
    }

    itemTrackers.push(tracker);
  });

  // Expand physical addons via centralized helper
  const addonReqs = expandAddonStockRequirements(items, insumosCatalog);
  for (const addonReq of addonReqs) {
    pushMaterial(
      addonReq.insumoId,
      addonReq.quantity,
      addonReq.unit,
      "adicional_fisico",
      `[Adicional] ${addonReq.addonName}`,
      addonReq.expandedFrom
    );
  }

  const materials: EvaluatedMaterialRequirement[] = [];
  let shortageCount = 0;
  let lowStockCount = 0;
  let replenishmentCount = 0;
  let totalEstimatedMaterialCost = 0;

  for (const entry of aggregated.values()) {
    const catDoc = catalogMap.get(entry.insumoId);
    const existsInCatalog = Boolean(catDoc);
    const stockQty = roundDecimalPrecision(Math.max(0, asNumber(catDoc?.quantity, 0)), 6);
    const totalReserved = roundDecimalPrecision(Math.max(0, asNumber(catDoc?.reservedQuantity, 0)), 6);
    const ownReserved = ownReservedMap.get(entry.insumoId) || 0;
    const reservedByOthers = Math.max(0, roundDecimalPrecision(totalReserved - ownReserved, 6));
    const effectiveAvailableQty = roundDecimalPrecision(Math.max(0, stockQty - reservedByOthers), 6);
    const shortageQty = roundDecimalPrecision(Math.max(0, entry.quantity - effectiveAvailableQty), 6);
    const remainingAfterOrder = roundDecimalPrecision(effectiveAvailableQty - entry.quantity, 6);
    const minStock = Math.max(0, asNumber(catDoc?.minQuantity, 0));
    const replenishmentTarget = roundDecimalPrecision(entry.quantity + minStock, 6);
    const replenishmentQty = !existsInCatalog
      ? entry.quantity
      : roundDecimalPrecision(Math.max(0, replenishmentTarget - effectiveAvailableQty), 6);
    const unitCost = catDoc ? getEffectiveInsumoUnitCost(catDoc, insumosCatalog) : 0;
    const estimatedTotalCost = roundDecimalPrecision(entry.quantity * unitCost, 4);
    totalEstimatedMaterialCost += estimatedTotalCost;

    let status: "disponivel" | "baixo" | "falta" = "disponivel";
    if (!existsInCatalog || shortageQty > 0.000001) {
      status = "falta";
      shortageCount += 1;
    } else if (minStock > 0 && remainingAfterOrder <= minStock) {
      status = "baixo";
      lowStockCount += 1;
    }

    const needsReplenishment =
      !existsInCatalog || shortageQty > 0.000001 || replenishmentQty > 0.000001;
    if (needsReplenishment) {
      replenishmentCount += 1;
    }

    const unitShort = getUnitShortLabel(entry.unit);
    const defaultImpactText =
      status === "falta"
        ? `Faltam ${formatMeasureQuantity(shortageQty)} ${unitShort} p/ concluir`
        : status === "baixo"
        ? `Atinge mínimo (repor +${formatMeasureQuantity(replenishmentQty)} ${unitShort})`
        : "Produção liberada";

    const sourceTypes = Array.from(entry.sourceTypes);
    materials.push({
      insumoId: entry.insumoId,
      name: asString(catDoc?.name, `Material (${entry.insumoId})`),
      code: asString(catDoc?.code),
      requiredQty: entry.quantity,
      unit: entry.unit,
      unitCost,
      estimatedTotalCost,
      stockQty,
      reservedQty: reservedByOthers,
      effectiveAvailableQty,
      shortageQty,
      remainingAfterOrder,
      replenishmentQty: needsReplenishment ? Math.max(shortageQty, replenishmentQty) : 0,
      needsReplenishment,
      minStock,
      status,
      impactText: defaultImpactText,
      sourceTypes,
      sourceLabel: formatMaterialSourceLabel(sourceTypes),
      productNames: Array.from(entry.productNames),
      expandedFrom: Array.from(entry.expandedFromSet),
      existsInCatalog,
    });
  }

  // Sort shortages first, then low stock, then available alphabetically
  const statusWeight = { falta: 0, baixo: 1, disponivel: 2 };
  materials.sort(
    (a, b) =>
      statusWeight[a.status] - statusWeight[b.status] ||
      a.name.localeCompare(b.name, "pt-BR")
  );

  const productStocks: OrderProductRequirement[] = [];
  for (const [productId, req] of productAgg.entries()) {
    const pDoc = productsMap.get(productId);
    const existsInCatalog = Boolean(pDoc);
    const stockQty = Math.max(0, asNumber(pDoc?.stock, 0));
    const shortageQty = Math.max(0, req.quantity - stockQty);
    productStocks.push({
      productId,
      name: req.name,
      quantity: req.quantity,
      stockQty,
      shortageQty,
      existsInCatalog,
    });
  }

  // Compute real production capacity per item & for the complete order
  const evaluatedMaterialMap = new Map<string, EvaluatedMaterialRequirement>();
  for (const m of materials) {
    evaluatedMaterialMap.set(m.insumoId, m);
  }
  const productStockMap = new Map<string, OrderProductRequirement>();
  for (const ps of productStocks) {
    productStockMap.set(ps.productId, ps);
  }

  const itemCapacities: ItemProductionCapacity[] = itemTrackers.map((tr) => {
    const hasLeafRequirements =
      tr.perUnitLeaf.size > 0 || tr.fixedLeaf.size > 0 || tr.perUnitSubProducts.size > 0;

    if (!hasLeafRequirements) {
      return {
        itemKey: tr.itemKey,
        productId: tr.productId,
        productName: tr.productName,
        requestedQty: tr.requestedQty,
        maxProducibleQty: tr.requestedQty,
        canFulfillItemAlone: true,
        deficitQty: 0,
        isStockControlledProduct: tr.isStockControlledProduct,
        hasRecipe: tr.hasRecipe,
        bottlenecks: [],
      };
    }

    let maxUnits = Infinity;
    const candidates: CapacityBottleneckMaterial[] = [];

    const allLeafIds = new Set<string>([...tr.perUnitLeaf.keys(), ...tr.fixedLeaf.keys()]);
    for (const insId of allLeafIds) {
      const matEval = evaluatedMaterialMap.get(insId);
      const perUnitEntry = tr.perUnitLeaf.get(insId);
      const fixedEntry = tr.fixedLeaf.get(insId);
      const perUnitQty = perUnitEntry?.quantity || 0;
      const fixedQty = fixedEntry?.quantity || 0;

      if (!matEval || !matEval.existsInCatalog) {
        maxUnits = 0;
        candidates.push({
          insumoId: insId,
          name: matEval?.name || `Material (${insId})`,
          code: matEval?.code || "",
          unit: perUnitEntry?.unit || fixedEntry?.unit || "unid",
          requiredPerUnit: perUnitQty,
          availableQty: 0,
          maxUnits: 0,
        });
        continue;
      }

      const available = matEval.effectiveAvailableQty;
      if (fixedQty > available + 1e-9) {
        maxUnits = 0;
        candidates.push({
          insumoId: insId,
          name: matEval.name,
          code: matEval.code,
          unit: matEval.unit,
          requiredPerUnit: perUnitQty,
          availableQty: available,
          maxUnits: 0,
        });
        continue;
      }

      if (perUnitQty > 0) {
        const availAfterFixed = Math.max(0, available - fixedQty);
        const possible = Math.floor((availAfterFixed + 1e-9) / perUnitQty);
        if (possible < maxUnits) maxUnits = possible;
        candidates.push({
          insumoId: insId,
          name: matEval.name,
          code: matEval.code,
          unit: matEval.unit,
          requiredPerUnit: perUnitQty,
          availableQty: availAfterFixed,
          maxUnits: possible,
        });
      }
    }

    for (const [subProdId, perKitQty] of tr.perUnitSubProducts.entries()) {
      const pStock = productStockMap.get(subProdId);
      if (!pStock || !pStock.existsInCatalog) {
        maxUnits = 0;
      } else if (perKitQty > 0) {
        const possible = Math.floor((pStock.stockQty + 1e-9) / perKitQty);
        if (possible < maxUnits) maxUnits = possible;
      }
    }

    const safeMax = Number.isFinite(maxUnits) ? Math.max(0, maxUnits) : tr.requestedQty;
    candidates.sort((a, b) => a.maxUnits - b.maxUnits || a.name.localeCompare(b.name, "pt-BR"));
    const bottlenecks = candidates
      .filter((c) => c.maxUnits === safeMax || c.maxUnits < tr.requestedQty)
      .slice(0, 3);

    return {
      itemKey: tr.itemKey,
      productId: tr.productId,
      productName: tr.productName,
      requestedQty: tr.requestedQty,
      maxProducibleQty: safeMax,
      canFulfillItemAlone: safeMax >= tr.requestedQty,
      deficitQty: Math.max(0, tr.requestedQty - safeMax),
      isStockControlledProduct: tr.isStockControlledProduct,
      hasRecipe: tr.hasRecipe,
      bottlenecks,
    };
  });

  // Whole-order complete sets capacity (without double-counting shared leaf materials)
  let maxCompleteOrders = materials.length > 0 || productStocks.length > 0 ? Infinity : items.length > 0 ? 1 : 0;
  const orderBottlenecks: OrderProductionCapacitySummary["orderBottlenecks"] = [];

  for (const m of materials) {
    const multiplier =
      !m.existsInCatalog || m.requiredQty <= 0
        ? 0
        : Math.floor((m.effectiveAvailableQty + 1e-9) / m.requiredQty);
    if (multiplier < maxCompleteOrders) {
      maxCompleteOrders = multiplier;
    }
    orderBottlenecks.push({
      insumoId: m.insumoId,
      name: m.name,
      code: m.code,
      unit: m.unit,
      requiredForOrder: m.requiredQty,
      availableQty: m.effectiveAvailableQty,
      shortageQty: m.shortageQty,
      maxOrderMultiplier: multiplier,
    });
  }

  for (const ps of productStocks) {
    const multiplier =
      !ps.existsInCatalog || ps.quantity <= 0
        ? 0
        : Math.floor((ps.stockQty + 1e-9) / ps.quantity);
    if (multiplier < maxCompleteOrders) {
      maxCompleteOrders = multiplier;
    }
  }

  if (!Number.isFinite(maxCompleteOrders)) {
    maxCompleteOrders = 0;
  }

  orderBottlenecks.sort(
    (a, b) =>
      b.shortageQty - a.shortageQty ||
      a.maxOrderMultiplier - b.maxOrderMultiplier ||
      a.name.localeCompare(b.name, "pt-BR")
  );

  const hasProductShortage = productStocks.some((p) => p.shortageQty > 0);
  const canProduceOrder = shortageCount === 0 && !hasProductShortage;

  const totalRequestedUnits = itemCapacities.reduce((sum, ic) => sum + ic.requestedQty, 0);
  const fulfillableUnitsAtBest = itemCapacities.reduce(
    (sum, ic) => sum + Math.min(ic.requestedQty, ic.maxProducibleQty),
    0
  );

  const materialCoveragePercent =
    materials.length === 0
      ? 100
      : roundDecimalPrecision(
          (materials.reduce((acc, m) => {
            if (!m.existsInCatalog || m.requiredQty <= 0) return acc;
            return acc + Math.min(1, m.effectiveAvailableQty / m.requiredQty);
          }, 0) /
            materials.length) *
            100,
          1
        );

  const hasSharedMaterialContention = Array.from(itemInsumoUsageCount.values()).some((cnt) => cnt > 1);

  // Build explicit per-material production impact messages & alerts
  const productionImpactAlerts: ProductionImpactAlert[] = [];
  for (const m of materials) {
    if (m.status !== "falta") continue;
    const u = getUnitShortLabel(m.unit);
    const shortageLine = !m.existsInCatalog
      ? `Material "${m.name}" não localizado no cadastro; faltam ${formatMeasureQuantity(m.shortageQty)} ${u} para concluir este pedido.`
      : `Faltam ${formatMeasureQuantity(m.shortageQty)} ${u} de ${m.name} para concluir este pedido.`;

    let impactMessage = "";
    let compactImpact = "";

    // 1. Check product-level capacity where > 0 complete units can be built
    for (let idx = 0; idx < itemTrackers.length; idx++) {
      const tr = itemTrackers[idx];
      const cap = itemCapacities[idx];
      const leaf = tr.perUnitLeaf.get(m.insumoId);
      const fixed = tr.fixedLeaf.get(m.insumoId);
      if (!leaf && !fixed) continue;

      const fixedQty = fixed?.quantity || 0;
      const availAfterFixed = Math.max(0, m.effectiveAvailableQty - fixedQty);
      const maxFromThisMaterial =
        !m.existsInCatalog || fixedQty > m.effectiveAvailableQty + 1e-9
          ? 0
          : leaf && leaf.quantity > 0
          ? Math.floor((availAfterFixed + 1e-9) / leaf.quantity)
          : tr.requestedQty;

      if (maxFromThisMaterial > 0 && maxFromThisMaterial < tr.requestedQty) {
        const missingUnits = Math.max(0, tr.requestedQty - maxFromThisMaterial);
        impactMessage = `Com o estoque atual de ${m.name}, será possível produzir ${maxFromThisMaterial} ${tr.productName}. Faltarão materiais para ${missingUnits} ${tr.productName}.`;
        compactImpact = `Produz ${maxFromThisMaterial} unid.; falta p/ ${missingUnits}`;
        break;
      }

      // 2. Check intermediate sob_encomenda subcomponents (e.g., 20 Flores per Buquê, stock yields 12 Flores and lacks 8)
      if (!impactMessage && tr.perUnitSubComponents.length > 0) {
        for (const sub of tr.perUnitSubComponents) {
          const leafPerProductUnit = sub.leaves.get(m.insumoId);
          if (!leafPerProductUnit || leafPerProductUnit.quantity <= 0 || sub.quantityPerProductUnit <= 0) {
            continue;
          }
          const reqSubTotal = roundDecimalPrecision(sub.quantityPerProductUnit * tr.requestedQty, 6);
          const leafPerSubUnit = leafPerProductUnit.quantity / sub.quantityPerProductUnit;
          if (leafPerSubUnit <= 0) continue;
          const producibleSub = !m.existsInCatalog
            ? 0
            : Math.floor((m.effectiveAvailableQty + 1e-9) / leafPerSubUnit);
          if (producibleSub > 0 && producibleSub < reqSubTotal) {
            const missingSub = roundDecimalPrecision(reqSubTotal - producibleSub, 4);
            impactMessage = `Com o estoque atual de ${m.name}, será possível produzir ${formatMeasureQuantity(
              producibleSub
            )} ${sub.name}. Faltarão materiais para ${formatMeasureQuantity(missingSub)} ${
              sub.name
            }.`;
            compactImpact = `Produz ${formatMeasureQuantity(producibleSub)} ${sub.name}; falta p/ ${formatMeasureQuantity(
              missingSub
            )}`;
            break;
          }
        }
      }
      if (impactMessage) break;
    }

    if (!impactMessage) {
      const targetItem =
        itemCapacities.find((_, idx) => {
          const tr = itemTrackers[idx];
          return tr.perUnitLeaf.has(m.insumoId) || tr.fixedLeaf.has(m.insumoId);
        }) || itemCapacities[0];

      if (targetItem && targetItem.requestedQty > 0) {
        impactMessage = `Estoque livre de ${m.name} (${formatMeasureQuantity(
          m.effectiveAvailableQty
        )} ${u}) insuficiente para produzir ${targetItem.requestedQty} ${
          targetItem.productName
        }. Faltam ${formatMeasureQuantity(m.shortageQty)} ${u}.`;
      } else {
        impactMessage = shortageLine;
      }
      compactImpact = `Faltam ${formatMeasureQuantity(m.shortageQty)} ${u} p/ produzir`;
    }

    m.impactText = compactImpact;
    productionImpactAlerts.push({
      insumoId: m.insumoId,
      name: m.name,
      severity: "falta",
      shortageLine,
      impactMessage,
    });
  }

  return {
    materials,
    productStocks,
    kitAddons: Array.from(kitAddonAgg.values()),
    serviceAddons,
    shortageCount,
    lowStockCount,
    replenishmentCount,
    hasShortage: shortageCount > 0 || hasProductShortage,
    totalEstimatedMaterialCost: roundDecimalPrecision(totalEstimatedMaterialCost, 2),
    expandedComponentNames: Array.from(allExpandedComponentsSet),
    productionCapacity: {
      canProduceOrder,
      maxCompleteOrders,
      totalRequestedUnits,
      fulfillableUnitsAtBest,
      materialCoveragePercent,
      orderBottlenecks: orderBottlenecks
        .filter((b) => b.shortageQty > 0 || b.maxOrderMultiplier === maxCompleteOrders)
        .slice(0, 4),
      items: itemCapacities,
      hasSharedMaterialContention,
    },
    productionImpactAlerts,
  };
}

/**
 * Computes real producible capacity (in product units) for a single product in the catalog,
 * recursively expanding all made-to-order (`sob_encomenda`) sub-components and respecting
 * unit conversions and reservations by active orders without double-counting.
 */
export function calculateProductProductionCapacity(
  product: Partial<Product> | null | undefined,
  insumosCatalog: Array<Partial<Componente>>,
  allProducts?: Array<Partial<Product>>
): {
  maxUnits: number;
  hasRecipe: boolean;
  bottlenecks: CapacityBottleneckMaterial[];
  materials: EvaluatedMaterialRequirement[];
} {
  if (!product) {
    return { maxUnits: 0, hasRecipe: false, bottlenecks: [], materials: [] };
  }
  const evaluation = calculateOrderMaterialRequirements(
    [
      {
        ...product,
        productId: product.id,
        quantity: 1,
      },
    ],
    {
      products: allProducts || [product],
      insumos: insumosCatalog,
    }
  );
  const itemCap = evaluation.productionCapacity.items[0];
  return {
    maxUnits: itemCap ? itemCap.maxProducibleQty : 0,
    hasRecipe: itemCap ? itemCap.hasRecipe : false,
    bottlenecks: itemCap ? itemCap.bottlenecks : [],
    materials: evaluation.materials,
  };
}

/**
 * Converts evaluated materials into compact serializable snapshot records for `order.stockControl`.
 */
export function toStockMaterialSnapshotRecords(
  evaluation: OrderMaterialEvaluation
): OrderStockMaterialRecord[] {
  return evaluation.materials.map((m) => ({
    insumoId: m.insumoId,
    name: m.name,
    ...(m.code ? { code: m.code } : {}),
    quantity: m.requiredQty,
    unit: m.unit,
    unitCost: m.unitCost,
    sourceType: m.sourceTypes[0] || "insumo",
    productNames: m.productNames,
  }));
}

/**
 * Computes the incremental delta between previously saved stock records and newly required records.
 * Positive delta => need to reserve/deduct more.
 * Negative delta => need to release/return excess.
 */
export function buildStockDeltaForOrderEdit(
  previousRecords: OrderStockMaterialRecord[] | undefined | null,
  nextRecords: OrderStockMaterialRecord[] | undefined | null
): Array<{ insumoId: string; delta: number; name: string; unit: InsumoUnit; unitCost: number }> {
  const prevMap = new Map<string, OrderStockMaterialRecord>();
  for (const r of asArray<OrderStockMaterialRecord>(previousRecords)) {
    if (!r?.insumoId) continue;
    const existing = prevMap.get(r.insumoId);
    if (existing) {
      existing.quantity = roundDecimalPrecision(existing.quantity + asNumber(r.quantity, 0), 6);
    } else {
      prevMap.set(r.insumoId, { ...r });
    }
  }

  const nextMap = new Map<string, OrderStockMaterialRecord>();
  for (const r of asArray<OrderStockMaterialRecord>(nextRecords)) {
    if (!r?.insumoId) continue;
    const existing = nextMap.get(r.insumoId);
    if (existing) {
      existing.quantity = roundDecimalPrecision(existing.quantity + asNumber(r.quantity, 0), 6);
    } else {
      nextMap.set(r.insumoId, { ...r });
    }
  }

  const allIds = new Set([...prevMap.keys(), ...nextMap.keys()]);
  const deltas: Array<{ insumoId: string; delta: number; name: string; unit: InsumoUnit; unitCost: number }> = [];

  for (const insumoId of allIds) {
    const prev = prevMap.get(insumoId);
    const next = nextMap.get(insumoId);
    const prevQty = asNumber(prev?.quantity, 0);
    const nextQty = asNumber(next?.quantity, 0);
    const delta = roundDecimalPrecision(nextQty - prevQty, 6);
    if (Math.abs(delta) > 0.000001) {
      deltas.push({
        insumoId,
        delta,
        name: asString(next?.name || prev?.name, "Material"),
        unit: normalizeInsumoUnit(next?.unit || prev?.unit || "unid"),
        unitCost: asNumber(next?.unitCost ?? prev?.unitCost, 0),
      });
    }
  }

  return deltas;
}

/**
 * Computes ONLY the materials explicitly marked as recovered during cancellation.
 * Never returns more than was effectively consumed (minus any previously recovered amount).
 */
export function buildRecoveryPlan(
  consumedItems: OrderStockMaterialRecord[] | undefined | null,
  recoveredOverrides: Array<{ insumoId: string; quantity: number }> | undefined | null
): Array<{ insumoId: string; name: string; quantity: number; maxRecoverable: number; unit: InsumoUnit }> {
  const consumedMap = new Map<string, OrderStockMaterialRecord>();
  for (const item of asArray<OrderStockMaterialRecord>(consumedItems)) {
    if (!item?.insumoId) continue;
    consumedMap.set(item.insumoId, item);
  }

  const plan: Array<{ insumoId: string; name: string; quantity: number; maxRecoverable: number; unit: InsumoUnit }> = [];
  for (const override of asArray<{ insumoId: string; quantity: number }>(recoveredOverrides)) {
    if (!override?.insumoId) continue;
    const consumed = consumedMap.get(override.insumoId);
    if (!consumed) continue;
    const alreadyRecovered = Math.max(0, asNumber(consumed.recoveredQuantity, 0));
    const maxRecoverable = roundDecimalPrecision(Math.max(0, asNumber(consumed.quantity, 0) - alreadyRecovered), 6);
    const requested = roundDecimalPrecision(Math.max(0, asNumber(override.quantity, 0)), 6);
    const clamped = roundDecimalPrecision(Math.min(requested, maxRecoverable), 6);
    if (clamped > 0.000001) {
      plan.push({
        insumoId: override.insumoId,
        name: consumed.name,
        quantity: clamped,
        maxRecoverable,
        unit: normalizeInsumoUnit(consumed.unit),
      });
    }
  }

  return plan;
}

/* ============================================================================
 * INTEGRATED SUGGESTED REPLENISHMENT ENGINE (ACTIVE CONFIRMED ORDERS)
 * ========================================================================== */

export interface SuggestedReplenishmentItem {
  insumo: Partial<Componente> & { id: string; name: string };
  insumoId: string;
  name: string;
  code: string;
  category: string;
  unit: InsumoUnit;
  stockQty: number;
  reservedQty: number;
  confirmedOrderDemandQty: number;
  effectiveDemandQty: number;
  projectedFreeAfterOrders: number;
  orderShortageQty: number;
  minStock: number;
  needToBuyQty: number;
  inTransitPurchaseQty: number;
  remainingAfterOpenPurchases: number;
  priority: 1 | 2 | 3;
  statusLabel: "Crítico" | "Falta p/ pedidos" | "Abaixo do mínimo";
  contributingOrderCount: number;
  contributingOrderCodes: string[];
}

export interface SuggestedReplenishmentSummary {
  items: SuggestedReplenishmentItem[];
  confirmedOrderCount: number;
  orderShortageItemCount: number;
  criticalCount: number;
  belowMinCount: number;
}

/**
 * Determines whether an order represents active confirmed production demand
 * whose materials have not yet been physically deducted or cancelled.
 */
export function isOrderConfirmedForReplenishment(
  order: Partial<Order> | null | undefined
): boolean {
  if (!order) return false;
  const status = asString(order.status).trim().toLowerCase();
  const payStatus = asString(order.paymentStatus).trim().toLowerCase();
  const delivStatus = asString(order.deliveryStatus).trim().toLowerCase();
  const prodStage = asString(order.productionStage).trim().toLowerCase();

  if (["cancelled", "cancelado"].includes(status) || payStatus === "cancelled") return false;
  if (["quote", "orçamento", "orcamento", "adjustments_requested"].includes(status)) return false;
  if (
    ["delivered", "entregue", "recebido", "finalized", "finalizado", "fully_paid"].includes(
      status
    )
  ) {
    return false;
  }
  if (["entregue", "retirado", "cancelado"].includes(delivStatus)) return false;
  if (prodStage === "entregue") return false;

  if (order.insumosDeducted === true || order.stockControl?.state === "deducted") {
    return false;
  }

  const confirmedPayment =
    ["paid", "partial"].includes(payStatus) ||
    asNumber(order.paidAmount, 0) > 0 ||
    Boolean(order.hasSignal);

  const confirmedStatus = [
    "paid",
    "waiting_production",
    "production",
    "conferencing",
    "assembly",
    "packaging",
    "ready",
    "waiting_delivery_release",
    "waiting_remaining",
    "planned_active",
    "approved",
  ].includes(status);

  return confirmedPayment || confirmedStatus;
}

/**
 * Computes real replenishment suggestions combining:
 * - Physical stock & minimum stock thresholds (excluding recipe-only `sob_encomenda` components)
 * - Recursive multi-level material demand across all active confirmed orders
 * - Open (pending / purchased) purchase orders for informational transparency
 */
export function calculateSuggestedReplenishment(params: {
  insumos: Array<Partial<Componente>>;
  orders: Array<Partial<Order>>;
  products: Array<Partial<Product>>;
  addons?: Array<Partial<CheckoutAddon>>;
  purchaseOrders?: Array<Partial<PurchaseOrder>>;
}): SuggestedReplenishmentSummary {
  const safeInsumos = asArray<Partial<Componente>>(params.insumos).filter(
    (c) => Boolean(c?.id) && c.isActive !== false
  );
  const safeOrders = asArray<Partial<Order>>(params.orders);
  const safeProducts = asArray<Partial<Product>>(params.products);
  const safeAddons = asArray<Partial<CheckoutAddon>>(params.addons);
  const safePurchases = asArray<Partial<PurchaseOrder>>(params.purchaseOrders);

  const catalogMap = new Map<string, Partial<Componente>>();
  for (const item of safeInsumos) {
    if (item.id) catalogMap.set(item.id, item);
  }

  const confirmedOrders = safeOrders.filter(isOrderConfirmedForReplenishment);
  const orderDemandByInsumo = new Map<
    string,
    { qty: number; orderIds: Set<string>; orderCodes: Set<string> }
  >();

  for (const order of confirmedOrders) {
    const evaluation = calculateOrderMaterialRequirements(order, {
      products: safeProducts,
      insumos: safeInsumos,
      addons: safeAddons,
    });
    const orderKey = asString(order.id || order.code);
    const orderCode = asString(order.code || order.id);

    for (const mat of evaluation.materials) {
      if (!mat.insumoId || mat.requiredQty <= 0) continue;
      const catDoc = catalogMap.get(mat.insumoId);
      const targetUnit = catDoc?.unit ? normalizeInsumoUnit(catDoc.unit) : mat.unit;
      const qtyInTargetUnit =
        convertUnitQuantity(mat.requiredQty, mat.unit, targetUnit) ?? mat.requiredQty;

      const existing = orderDemandByInsumo.get(mat.insumoId);
      if (existing) {
        existing.qty = roundDecimalPrecision(existing.qty + qtyInTargetUnit, 6);
        if (orderKey) existing.orderIds.add(orderKey);
        if (orderCode) existing.orderCodes.add(orderCode);
      } else {
        orderDemandByInsumo.set(mat.insumoId, {
          qty: roundDecimalPrecision(qtyInTargetUnit, 6),
          orderIds: new Set(orderKey ? [orderKey] : []),
          orderCodes: new Set(orderCode ? [orderCode] : []),
        });
      }
    }
  }

  const inTransitByInsumo = new Map<string, number>();
  for (const po of safePurchases) {
    if (!po || (po.status !== "pendente" && po.status !== "comprado")) continue;
    for (const pi of asArray<any>(po.items)) {
      const insumoId = asString(pi?.insumoId).trim();
      const qty = Math.max(0, asNumber(pi?.quantity, 0));
      if (!insumoId || qty <= 0) continue;
      const catDoc = catalogMap.get(insumoId);
      const targetUnit = catDoc?.unit ? normalizeInsumoUnit(catDoc.unit) : normalizeInsumoUnit(pi?.unit || "unid");
      const qtyConverted =
        convertUnitQuantity(qty, normalizeInsumoUnit(pi?.unit || targetUnit), targetUnit) ?? qty;
      inTransitByInsumo.set(
        insumoId,
        roundDecimalPrecision((inTransitByInsumo.get(insumoId) || 0) + qtyConverted, 6)
      );
    }
  }

  const items: SuggestedReplenishmentItem[] = [];

  for (const insumo of safeInsumos) {
    if (!insumo.id) continue;
    // Made-to-order recipe components never carry physical stock or trigger purchases themselves
    if (
      isManufacturedComponent(insumo) &&
      getComponentProductionMode(insumo) === "sob_encomenda"
    ) {
      continue;
    }

    const stockQty = roundDecimalPrecision(Math.max(0, asNumber(insumo.quantity, 0)), 6);
    const reservedQty = roundDecimalPrecision(
      Math.max(0, asNumber(insumo.reservedQuantity, 0)),
      6
    );
    const minStock = roundDecimalPrecision(Math.max(0, asNumber(insumo.minQuantity, 0)), 6);
    const demandEntry = orderDemandByInsumo.get(insumo.id);
    const confirmedOrderDemandQty = demandEntry?.qty || 0;
    const effectiveDemandQty = roundDecimalPrecision(
      Math.max(confirmedOrderDemandQty, reservedQty),
      6
    );
    const projectedFreeAfterOrders = roundDecimalPrecision(stockQty - effectiveDemandQty, 6);
    const orderShortageQty = roundDecimalPrecision(
      Math.max(0, effectiveDemandQty - stockQty),
      6
    );
    const targetWithMinStock = roundDecimalPrecision(effectiveDemandQty + minStock, 6);
    const needToBuyQty = roundDecimalPrecision(
      Math.max(0, targetWithMinStock - stockQty),
      6
    );

    const belowMinThreshold = minStock > 0 && projectedFreeAfterOrders < minStock;
    const atOrZeroPhysical = minStock > 0 && stockQty <= minStock;

    if (needToBuyQty <= 0.000001 && orderShortageQty <= 0.000001 && !belowMinThreshold && !atOrZeroPhysical) {
      continue;
    }

    const inTransitPurchaseQty = inTransitByInsumo.get(insumo.id) || 0;
    const remainingAfterOpenPurchases = roundDecimalPrecision(
      Math.max(0, needToBuyQty - inTransitPurchaseQty),
      6
    );

    let statusLabel: SuggestedReplenishmentItem["statusLabel"] = "Abaixo do mínimo";
    let priority: 1 | 2 | 3 = 3;

    if (orderShortageQty > 0.000001 && stockQty <= 0) {
      statusLabel = "Crítico";
      priority = 1;
    } else if (orderShortageQty > 0.000001) {
      statusLabel = "Falta p/ pedidos";
      priority = 1;
    } else if (minStock > 0 && stockQty <= minStock * 0.5) {
      statusLabel = "Crítico";
      priority = 2;
    } else {
      statusLabel = "Abaixo do mínimo";
      priority = 3;
    }

    items.push({
      insumo: insumo as Partial<Componente> & { id: string; name: string },
      insumoId: insumo.id,
      name: asString(insumo.name, "Insumo"),
      code: asString(insumo.code),
      category: asString(insumo.category),
      unit: normalizeInsumoUnit(insumo.unit || "unid"),
      stockQty,
      reservedQty,
      confirmedOrderDemandQty,
      effectiveDemandQty,
      projectedFreeAfterOrders,
      orderShortageQty,
      minStock,
      needToBuyQty,
      inTransitPurchaseQty,
      remainingAfterOpenPurchases,
      priority,
      statusLabel,
      contributingOrderCount: demandEntry?.orderIds.size || 0,
      contributingOrderCodes: Array.from(demandEntry?.orderCodes || []),
    });
  }

  items.sort(
    (a, b) =>
      a.priority - b.priority ||
      b.orderShortageQty - a.orderShortageQty ||
      b.needToBuyQty - a.needToBuyQty ||
      a.name.localeCompare(b.name, "pt-BR")
  );

  return {
    items,
    confirmedOrderCount: confirmedOrders.length,
    orderShortageItemCount: items.filter((i) => i.orderShortageQty > 0.000001).length,
    criticalCount: items.filter((i) => i.statusLabel === "Crítico" || i.orderShortageQty > 0.000001).length,
    belowMinCount: items.filter((i) => i.statusLabel === "Abaixo do mínimo").length,
  };
}
