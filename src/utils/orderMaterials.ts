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
} from "../types.js";
import { asArray, asNumber, asString } from "./safeData.js";
import {
  convertUnitQuantity,
  expandStockRequirementsForItem,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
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
  /** Positive quantity that needs replenishment */
  shortageQty: number;
  minStock: number;
  status: "disponivel" | "baixo" | "falta";
  sourceTypes: MaterialRequirementSourceType[];
  sourceLabel: string;
  productNames: string[];
  existsInCatalog: boolean;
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

export interface OrderMaterialEvaluation {
  materials: EvaluatedMaterialRequirement[];
  productStocks: OrderProductRequirement[];
  kitAddons: Array<{ addonId: string; name: string; quantity: number }>;
  serviceAddons: ExcludedServiceAddon[];
  shortageCount: number;
  lowStockCount: number;
  hasShortage: boolean;
  totalEstimatedMaterialCost: number;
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

/**
 * Single centralized calculation of material requirements for an order.
 * Handles:
 * - Unit and wholesale quantities (`item.quantity`)
 * - Product composition (`item.insumos` with fallback to `productsCatalog`)
 * - Pre-produced components (`estoque` -> deduct/reserve ready component itself)
 * - Made-to-order components (`sob_encomenda` -> recursively expand into leaf insumos with unit conversion)
 * - Kits (`product`, `insumo` with expansion, `addon`)
 * - Physical addons (`sourceType === 'stock'` -> expand and account for stock)
 * - Service addons (`sourceType === 'service'` -> excluded from stock movements, listed separately)
 * - Reservation-aware availability (subtracts reservations belonging to OTHER orders)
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
    }
  >();

  const productAgg = new Map<string, { quantity: number; name: string }>();
  const kitAddonAgg = new Map<string, { addonId: string; name: string; quantity: number }>();
  const serviceAddons: ExcludedServiceAddon[] = [];

  const pushMaterial = (
    insumoId: string,
    qty: number,
    unit: InsumoUnit,
    sourceType: MaterialRequirementSourceType,
    productName: string
  ) => {
    if (!insumoId || !Number.isFinite(qty) || qty <= 0) return;
    const catDoc = catalogMap.get(insumoId);
    const targetUnit = catDoc?.unit ? normalizeInsumoUnit(catDoc.unit) : normalizeInsumoUnit(unit);
    const normalizedQty =
      convertUnitQuantity(qty, normalizeInsumoUnit(unit), targetUnit) ?? qty;

    const existing = aggregated.get(insumoId);
    if (existing) {
      existing.quantity = roundDecimalPrecision(existing.quantity + normalizedQty, 6);
      existing.sourceTypes.add(sourceType);
      if (productName) existing.productNames.add(productName);
    } else {
      aggregated.set(insumoId, {
        insumoId,
        quantity: roundDecimalPrecision(normalizedQty, 6),
        unit: targetUnit,
        sourceTypes: new Set([sourceType]),
        productNames: new Set(productName ? [productName] : []),
      });
    }
  };

  for (const item of items) {
    if (!item) continue;
    const itemQty = Math.max(1, asNumber(item.quantity, 1));
    const itemName = asString(item.product_name || item.name, "Produto");
    const productId = asString(item.productId || item.id).trim();
    const isKit = item.isKit === true;

    if (!isKit) {
      if (productId && productsMap.has(productId)) {
        const prodDoc = productsMap.get(productId);
        // Only track finished-good stock if product actually uses stock control (numeric stock > 0 or revenda)
        if (typeof prodDoc?.stock === "number") {
          const prev = productAgg.get(productId);
          productAgg.set(productId, {
            quantity: (prev?.quantity || 0) + itemQty,
            name: asString(prodDoc.product_name || itemName),
          });
        }
      }

      const recipe = resolveItemRecipeInsumos(item, productsMap);
      for (const reqInsumo of recipe) {
        const rootSource = classifySourceTypeForRootItem(reqInsumo.insumoId, catalogMap, "insumo");
        const expanded = expandStockRequirementsForItem(
          reqInsumo.insumoId,
          reqInsumo.quantity * itemQty,
          reqInsumo.unit,
          insumosCatalog
        );
        for (const exp of expanded) {
          pushMaterial(
            exp.insumoId,
            exp.quantity,
            exp.unit,
            rootSource === "componente_sob_encomenda" ? "componente_sob_encomenda" : rootSource,
            itemName
          );
        }
      }
    } else {
      const kitItems = asArray<any>(item.kitItems);
      for (const ki of kitItems) {
        if (!ki?.id) continue;
        const kiQty = Math.max(0, asNumber(ki.quantity, 0)) * itemQty;
        if (kiQty <= 0) continue;

        if (ki.type === "product") {
          const pDoc = productsMap.get(ki.id);
          const prev = productAgg.get(ki.id);
          productAgg.set(ki.id, {
            quantity: (prev?.quantity || 0) + kiQty,
            name: asString(pDoc?.product_name || ki.name, `[Kit] ${itemName}`),
          });
        } else if (ki.type === "insumo") {
          const rootSource = classifySourceTypeForRootItem(ki.id, catalogMap, "kit_insumo");
          const expanded = expandStockRequirementsForItem(ki.id, kiQty, ki.unit, insumosCatalog);
          for (const exp of expanded) {
            pushMaterial(
              exp.insumoId,
              exp.quantity,
              exp.unit,
              rootSource === "kit_insumo" ? "kit_insumo" : rootSource,
              `[Kit] ${itemName}`
            );
          }
        } else if (ki.type === "addon") {
          const aDoc = addonsMap.get(ki.id);
          const prev = kitAddonAgg.get(ki.id);
          kitAddonAgg.set(ki.id, {
            addonId: ki.id,
            name: asString(aDoc?.name || ki.name, "Adicional de kit"),
            quantity: (prev?.quantity || 0) + kiQty,
          });
        }
      }
    }

    // Track service addons explicitly (never touch stock)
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
      }
    }
  }

  // Expand physical addons via centralized helper
  const addonReqs = expandAddonStockRequirements(items, insumosCatalog);
  for (const addonReq of addonReqs) {
    pushMaterial(
      addonReq.insumoId,
      addonReq.quantity,
      addonReq.unit,
      "adicional_fisico",
      `[Adicional] ${addonReq.addonName}`
    );
  }

  const materials: EvaluatedMaterialRequirement[] = [];
  let shortageCount = 0;
  let lowStockCount = 0;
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
    const minStock = Math.max(0, asNumber(catDoc?.minQuantity, 0));
    const unitCost = catDoc ? getEffectiveInsumoUnitCost(catDoc, insumosCatalog) : 0;
    const estimatedTotalCost = roundDecimalPrecision(entry.quantity * unitCost, 4);
    totalEstimatedMaterialCost += estimatedTotalCost;

    let status: "disponivel" | "baixo" | "falta" = "disponivel";
    if (!existsInCatalog || shortageQty > 0.000001) {
      status = "falta";
      shortageCount += 1;
    } else if (minStock > 0 && effectiveAvailableQty - entry.quantity <= minStock) {
      status = "baixo";
      lowStockCount += 1;
    }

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
      minStock,
      status,
      sourceTypes,
      sourceLabel: formatMaterialSourceLabel(sourceTypes),
      productNames: Array.from(entry.productNames),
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

  return {
    materials,
    productStocks,
    kitAddons: Array.from(kitAddonAgg.values()),
    serviceAddons,
    shortageCount,
    lowStockCount,
    hasShortage: shortageCount > 0,
    totalEstimatedMaterialCost: roundDecimalPrecision(totalEstimatedMaterialCost, 2),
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
