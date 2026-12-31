import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { FieldValue } from "firebase-admin/firestore";
import type {
  CanonicalProductionStage,
  Equipment,
  Order,
  OrderEquipmentUsageControl,
  OrderEquipmentUsageItem,
  OrderStockControl,
  OrderStockMaterialRecord,
  Product,
} from "@lapallyra/contracts";
import {
  buildRecoveryPlan,
  buildStockDeltaForOrderEdit,
  calculateOrderMaterialRequirements,
  createProductionStatusEvent,
  deriveDeliveryStatusForStage,
  getProductionStageDefinition,
  normalizeProductionStage,
  toStockMaterialSnapshotRecords,
} from "@lapallyra/domain-rules";
import {
  calculateEquipmentMetrics,
  calculateOrderEstimatedEquipmentUsage,
  normalizeEquipmentUsageUnit,
} from "@lapallyra/domain-rules";
import { roundDecimalPrecision } from "@lapallyra/domain-rules";
import {
  computeOrderVariationRequirements,
  getVariationRequirementKey,
  normalizeProductVariations,
  normalizeVariationCombinations,
  validateAggregateVariationStock,
  type OrderVariationStockRequirement,
} from "@lapallyra/domain-rules";

export interface StockOperationResult {
  success: boolean;
  alreadyProcessed?: boolean;
  message: string;
  state: OrderStockControl["state"];
  lowStockAlerts: Array<{ name: string; qty: number; minQty: number }>;
  stockControl?: OrderStockControl;
  warnings?: string[];
  recoveredCount?: number;
  releasedCount?: number;
}

const asSafeNum = (val: unknown, fallback = 0): number => {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Helper to load products, insumos, and addons catalogs inside a transaction
 * so every calculation uses consistent, authoritative Firestore state.
 */
async function loadCatalogsInTransaction(transaction: FirebaseFirestore.Transaction) {
  const [insumosSnap, productsSnap, addonsSnap] = await Promise.all([
    transaction.get(dbAdmin.collection("insumos")),
    transaction.get(dbAdmin.collection("products")),
    transaction.get(dbAdmin.collection("addons")),
  ]);

  const insumos = insumosSnap.docs.map((d) => ({ id: d.id, ...((d.data() || {}) as Record<string, any>) })) as any[];
  const products = productsSnap.docs.map((d) => ({ id: d.id, ...((d.data() || {}) as Record<string, any>) })) as any[];
  const addons = addonsSnap.docs.map((d) => ({ id: d.id, ...((d.data() || {}) as Record<string, any>) })) as any[];

  return { insumos, products, addons, insumosSnap, productsSnap, addonsSnap };
}

/**
 * Reads mirrored `componentes/{id}` docs safely inside a transaction BEFORE writes.
 */
async function readComponentSnaps(
  transaction: FirebaseFirestore.Transaction,
  ids: string[]
): Promise<Map<string, FirebaseFirestore.DocumentSnapshot>> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  const map = new Map<string, FirebaseFirestore.DocumentSnapshot>();
  if (uniqueIds.length === 0) return map;
  const refs = uniqueIds.map((id) => dbAdmin.collection("componentes").doc(id));
  const snaps = await transaction.getAll(...refs);
  uniqueIds.forEach((id, idx) => {
    map.set(id, snaps[idx]);
  });
  return map;
}

interface VariationMutationEntry {
  req: OrderVariationStockRequirement;
  reservedDelta: number;
  stockDelta: number;
}

function applyProductDocStockUpdates(
  transaction: FirebaseFirestore.Transaction,
  productDocMap: Map<string, FirebaseFirestore.QueryDocumentSnapshot>,
  productBaseDeltas: Map<string, number>,
  variationMutations: VariationMutationEntry[]
) {
  const touchedProductIds = new Set<string>([
    ...Array.from(productBaseDeltas.keys()),
    ...variationMutations.map((m) => m.req.productId),
  ]);

  for (const productId of touchedProductIds) {
    const pSnap = productDocMap.get(productId);
    if (!pSnap) continue;
    const pData = pSnap.data() as any;
    if (pData?.type === "servico" || pData?.type === "digital") continue;
    const patch: Record<string, any> = {
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (productBaseDeltas.has(productId) && typeof pData.stock === "number") {
      patch.stock = Math.max(0, pData.stock + (productBaseDeltas.get(productId) || 0));
    }

    const prodVarMuts = variationMutations.filter((m) => m.req.productId === productId);
    if (prodVarMuts.length > 0 && Array.isArray(pData.variations) && pData.variations.length > 0) {
      const variations = normalizeProductVariations(pData.variations);
      const combinations = normalizeVariationCombinations(pData.variationCombinations, variations);
      let variationsDirty = false;
      let combosDirty = false;

      for (const mut of prodVarMuts) {
        if (mut.reservedDelta === 0 && mut.stockDelta === 0) continue;
        const { req, reservedDelta, stockDelta } = mut;

        if (req.mode === "per_combination") {
          const combo = combinations.find(
            (c) =>
              (req.combinationKey && c.key === req.combinationKey) ||
              (req.combinationId && c.id === req.combinationId)
          );
          if (combo) {
            combo.stock = Math.max(0, Math.floor(Number(combo.stock ?? 0) + stockDelta));
            combo.reservedStock = Math.max(
              0,
              Math.floor(Number(combo.reservedStock ?? 0) + reservedDelta)
            );
            combosDirty = true;
          }
        } else {
          const group = variations.find(
            (g) => g.id === req.variationId || g.name === req.variationName
          );
          const opt = group?.options.find(
            (o) => o.id === req.optionId || o.name === req.optionName
          );
          if (opt && opt.stockControlled) {
            opt.stock = Math.max(0, Math.floor(Number(opt.stock ?? 0) + stockDelta));
            opt.reservedStock = Math.max(
              0,
              Math.floor(Number(opt.reservedStock ?? 0) + reservedDelta)
            );
            variationsDirty = true;
          }
        }
      }

      if (variationsDirty) {
        patch.variations = JSON.parse(JSON.stringify(variations));
      }
      if (combosDirty) {
        patch.variationCombinations = JSON.parse(JSON.stringify(combinations));
      }
    }

    if (Object.keys(patch).length > 1) {
      transaction.update(pSnap.ref, patch);
    }
  }
}

/**
 * Reserves required materials for a confirmed order without permanently deducting stock.
 * Idempotent: refuses to reserve twice if already reserved or already deducted.
 */
export async function reserveOrderStockTx(
  orderId: string,
  options?: { userId?: string; fallbackOrderData?: Partial<Order> }
): Promise<StockOperationResult> {
  const orderRef = dbAdmin.collection("orders").doc(orderId);
  const userId = options?.userId || "Madrinha Admin";
  let result: StockOperationResult = {
    success: true,
    message: "Materiais reservados com sucesso.",
    state: "reserved",
    lowStockAlerts: [],
  };

  await dbAdmin.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    const existingOrder = orderSnap.exists ? (orderSnap.data() as any) : null;

    if (!orderSnap.exists && !options?.fallbackOrderData) {
      const err = new Error("Pedido não encontrado.") as any;
      err.statusCode = 404;
      throw err;
    }

    const currentControl = (existingOrder?.stockControl || null) as OrderStockControl | null;
    if (existingOrder?.insumosDeducted === true || currentControl?.state === "deducted") {
      result = {
        success: true,
        alreadyProcessed: true,
        message: "Estoque deste pedido já foi baixado.",
        state: "deducted",
        lowStockAlerts: [],
        stockControl: currentControl || undefined,
      };
      return;
    }
    if (currentControl?.state === "reserved") {
      result = {
        success: true,
        alreadyProcessed: true,
        message: "Materiais deste pedido já estavam reservados.",
        state: "reserved",
        lowStockAlerts: [],
        stockControl: currentControl,
      };
      return;
    }

    const effectiveOrder = {
      ...(options?.fallbackOrderData || {}),
      ...(existingOrder || {}),
      items:
        Array.isArray(existingOrder?.items) && existingOrder.items.length > 0
          ? existingOrder.items
          : options?.fallbackOrderData?.items || [],
    };

    const { insumos, products, addons, insumosSnap, productsSnap } =
      await loadCatalogsInTransaction(transaction);
    const evaluation = calculateOrderMaterialRequirements(effectiveOrder, {
      products,
      insumos,
      addons,
    });

    const insumoDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of insumosSnap.docs) insumoDocMap.set(d.id, d);

    const productDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of productsSnap.docs) productDocMap.set(d.id, d);
    const productsById = new Map<string, any>();
    for (const p of products) if (p?.id) productsById.set(String(p.id), p);

    const variationReqs = computeOrderVariationRequirements(effectiveOrder.items || [], products);
    const variationValidation = validateAggregateVariationStock({
      requirements: variationReqs,
      productsById,
    });

    const targetIds = evaluation.materials.filter((m) => m.existsInCatalog).map((m) => m.insumoId);
    const compSnaps = await readComponentSnaps(transaction, targetIds);

    const nowIso = new Date().toISOString();
    const idempotencyKey = `reserve:${orderId}:${Date.now()}`;
    const reservedRecords = toStockMaterialSnapshotRecords(evaluation).filter((r) =>
      insumoDocMap.has(r.insumoId)
    );

    const lowStockAlerts: Array<{ name: string; qty: number; minQty: number }> = [];

    for (const mat of evaluation.materials) {
      if (!mat.existsInCatalog) continue;
      const docSnap = insumoDocMap.get(mat.insumoId)!;
      const data = docSnap.data() as any;
      const currentReserved = Math.max(0, asSafeNum(data.reservedQuantity, 0));
      const newReserved = roundDecimalPrecision(currentReserved + mat.requiredQty, 6);
      const minQty = Math.max(0, asSafeNum(data.minQuantity, 0));
      const effectiveLeft = roundDecimalPrecision(Math.max(0, asSafeNum(data.quantity, 0) - newReserved), 6);

      transaction.update(docSnap.ref, {
        reservedQuantity: newReserved,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const compSnap = compSnaps.get(mat.insumoId);
      if (compSnap?.exists) {
        transaction.update(compSnap.ref, {
          reservedQuantity: newReserved,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const moveRef = dbAdmin.collection("insumo_movements").doc();
      transaction.set(moveRef, {
        insumoId: mat.insumoId,
        componenteId: mat.insumoId,
        insumoName: mat.name,
        orderId,
        orderCode: effectiveOrder.code || orderId,
        companyId: effectiveOrder.companyId || null,
        productName: mat.productNames.join(", ") || "Reserva de Pedido",
        quantity: mat.requiredQty,
        quantityDeducted: mat.requiredQty,
        unit: mat.unit,
        previousQuantity: asSafeNum(data.quantity, 0),
        newQuantity: asSafeNum(data.quantity, 0),
        previousReservedQuantity: currentReserved,
        newReservedQuantity: newReserved,
        type: "ajuste",
        movementCategory: "reserva",
        reason: `Reserva para Pedido #${effectiveOrder.code || orderId}`,
        origin: "Madrinha Principal",
        user: userId,
        idempotencyKey: `${idempotencyKey}:${mat.insumoId}`,
        date: FieldValue.serverTimestamp(),
        timestamp: nowIso,
      });

      if (minQty > 0 && effectiveLeft <= minQty) {
        lowStockAlerts.push({ name: mat.name, qty: effectiveLeft, minQty });
      }
    }

    if (variationReqs.length > 0) {
      applyProductDocStockUpdates(
        transaction,
        productDocMap,
        new Map(),
        variationReqs.map((req) => ({ req, reservedDelta: req.quantity, stockDelta: 0 }))
      );
    }

    const nextControl: OrderStockControl = {
      state: "reserved",
      reservedAt: nowIso,
      idempotencyKey,
      reservedItems: reservedRecords,
      reservedVariations: variationReqs,
      consumedItems: currentControl?.consumedItems || [],
      consumedVariations: currentControl?.consumedVariations || [],
      recoveredItems: currentControl?.recoveredItems || [],
      lastOperationBy: userId,
      lastOperationNote: `Reserva de ${reservedRecords.length} material(is) efetuada.`,
    };

    if (orderSnap.exists) {
      transaction.update(orderRef, {
        stockControl: nextControl,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const materialWarnings = evaluation.materials
      .filter((m) => m.status === "falta")
      .map(
        (m) =>
          `Falta de ${m.name}: disponível ${m.effectiveAvailableQty} ${m.unit}, necessário ${m.requiredQty} ${m.unit} (falta ${m.shortageQty} ${m.unit}).`
      );
    const allWarnings = [...materialWarnings, ...variationValidation.warnings];

    result = {
      success: true,
      message:
        evaluation.hasShortage || !variationValidation.valid
          ? `Materiais reservados com ${evaluation.shortageCount + variationValidation.warnings.length} alerta(s) de falta para reposição.`
          : "Materiais reservados com sucesso.",
      state: "reserved",
      lowStockAlerts,
      stockControl: nextControl,
      warnings: allWarnings,
    };
  });

  return result;
}

/**
 * Consumes / permanently deducts materials for an order.
 * - Uses the centralized `calculateOrderMaterialRequirements` engine (unit conversions, kits,
 *   pre-produced vs. made-to-order components, physical addons; service addons excluded).
 * - Atomically releases any reservation previously held by this order so nothing is double-counted.
 * - Idempotent: refuses duplicate deduction if `insumosDeducted === true` or `state === 'deducted'`.
 * - Stores exact `consumedItems` snapshot so historical costs & selective recovery are accurate.
 */
export async function deductOrderStockTx(
  orderId: string,
  options?: { userId?: string; fallbackOrderData?: Partial<Order>; allowPartialStock?: boolean }
): Promise<StockOperationResult> {
  const orderRef = dbAdmin.collection("orders").doc(orderId);
  const userId = options?.userId || "Madrinha Admin";
  let result: StockOperationResult = {
    success: true,
    message: "Estoque baixado com sucesso.",
    state: "deducted",
    lowStockAlerts: [],
  };

  await dbAdmin.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    const existingOrder = orderSnap.exists ? (orderSnap.data() as any) : null;
    const currentControl = (existingOrder?.stockControl || null) as OrderStockControl | null;

    if (
      orderSnap.exists &&
      (existingOrder?.insumosDeducted === true || currentControl?.state === "deducted")
    ) {
      result = {
        success: true,
        alreadyProcessed: true,
        message: "Estoque já havia sido baixado para este pedido.",
        state: "deducted",
        lowStockAlerts: [],
        stockControl: currentControl || undefined,
      };
      return;
    }

    const effectiveOrder = {
      ...(options?.fallbackOrderData || {}),
      ...(existingOrder || {}),
      items:
        Array.isArray(existingOrder?.items) && existingOrder.items.length > 0
          ? existingOrder.items
          : options?.fallbackOrderData?.items || [],
    };

    const { insumos, products, addons, insumosSnap, productsSnap, addonsSnap } =
      await loadCatalogsInTransaction(transaction);

    const ownReserved = currentControl?.state === "reserved" ? currentControl.reservedItems || [] : [];
    const ownReservedVariations: OrderVariationStockRequirement[] =
      currentControl?.state === "reserved" ? currentControl.reservedVariations || [] : [];
    const evaluation = calculateOrderMaterialRequirements(effectiveOrder, {
      products,
      insumos,
      addons,
      excludeOwnReservedItems: ownReserved,
    });

    const productsById = new Map<string, any>();
    for (const p of products) if (p?.id) productsById.set(String(p.id), p);
    const variationReqs = computeOrderVariationRequirements(effectiveOrder.items || [], products);
    const variationCheck = validateAggregateVariationStock({
      requirements: variationReqs,
      productsById,
      ownReserved: ownReservedVariations,
    });

    const warnings: string[] = [];
    for (const p of evaluation.productStocks) {
      if (p.existsInCatalog && p.shortageQty > 0) {
        warnings.push(
          `Estoque de produto insuficiente: ${p.name}. Disponível: ${p.stockQty}, Necessário: ${p.quantity}.`
        );
      }
    }
    for (const m of evaluation.materials) {
      if (m.existsInCatalog && m.shortageQty > 0.000001) {
        warnings.push(
          `Estoque insuficiente de ${m.name}. Disponível: ${m.effectiveAvailableQty} ${m.unit}, Necessário: ${m.requiredQty} ${m.unit}.`
        );
      }
    }
    warnings.push(...variationCheck.warnings);

    const addonDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of addonsSnap.docs) addonDocMap.set(d.id, d);

    for (const ka of evaluation.kitAddons) {
      const aSnap = addonDocMap.get(ka.addonId);
      if (aSnap && typeof aSnap.data()?.stock === "number" && aSnap.data().stock < ka.quantity) {
        warnings.push(
          `Estoque de adicional de kit insuficiente: ${ka.name}. Disponível: ${aSnap.data().stock}, Necessário: ${ka.quantity}.`
        );
      }
    }

    if (warnings.length > 0 && !options?.allowPartialStock) {
      const errorObj = new Error("Estoque insuficiente para baixa/produção do pedido.") as any;
      errorObj.warnings = warnings;
      errorObj.isValidationError = true;
      throw errorObj;
    }

    const insumoDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of insumosSnap.docs) insumoDocMap.set(d.id, d);

    const productDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of productsSnap.docs) productDocMap.set(d.id, d);

    const ownReservedMap = new Map<string, number>();
    for (const r of ownReserved) {
      ownReservedMap.set(
        r.insumoId,
        roundDecimalPrecision((ownReservedMap.get(r.insumoId) || 0) + asSafeNum(r.quantity, 0), 6)
      );
    }

    const allAffectedInsumoIds = Array.from(
      new Set([
        ...evaluation.materials.filter((m) => m.existsInCatalog).map((m) => m.insumoId),
        ...Array.from(ownReservedMap.keys()).filter((id) => insumoDocMap.has(id)),
      ])
    );
    const compSnaps = await readComponentSnaps(transaction, allAffectedInsumoIds);

    const nowIso = new Date().toISOString();
    const idempotencyKey = `deduct:${orderId}:${Date.now()}`;
    const lowStockAlerts: Array<{ name: string; qty: number; minQty: number }> = [];
    const consumedProducts: Array<{ productId: string; quantity: number; name?: string }> = [];
    const consumedAddons: Array<{ addonId: string; quantity: number; name?: string }> = [];

    // 1. Merge finished product stock + variation option/combination stocks into single atomic updates
    const productBaseDeltas = new Map<string, number>();
    for (const pReq of evaluation.productStocks) {
      const pSnap = productDocMap.get(pReq.productId);
      if (!pSnap) continue;
      const pData = pSnap.data() as any;
      if (typeof pData.stock === "number") {
        productBaseDeltas.set(pReq.productId, (productBaseDeltas.get(pReq.productId) || 0) - pReq.quantity);
        consumedProducts.push({ productId: pReq.productId, quantity: pReq.quantity, name: pReq.name });
      }
    }

    const variationMutations: VariationMutationEntry[] = [
      ...ownReservedVariations.map((r) => ({ req: r, reservedDelta: -r.quantity, stockDelta: 0 })),
      ...variationReqs.map((req) => ({ req, reservedDelta: 0, stockDelta: -req.quantity })),
    ];
    applyProductDocStockUpdates(transaction, productDocMap, productBaseDeltas, variationMutations);

    // 2. Deduct insumos / components / physical addons and release own reservations atomically
    const consumedSet = new Set<string>();
    for (const mat of evaluation.materials) {
      if (!mat.existsInCatalog) continue;
      consumedSet.add(mat.insumoId);
      const docSnap = insumoDocMap.get(mat.insumoId)!;
      const data = docSnap.data() as any;
      const currentQty = Math.max(0, asSafeNum(data.quantity, 0));
      const newQty = roundDecimalPrecision(Math.max(0, currentQty - mat.requiredQty), 6);
      const currentReserved = Math.max(0, asSafeNum(data.reservedQuantity, 0));
      const ownResQty = ownReservedMap.get(mat.insumoId) || 0;
      const newReserved = roundDecimalPrecision(Math.max(0, currentReserved - ownResQty), 6);
      const minQty = Math.max(0, asSafeNum(data.minQuantity, 0));

      transaction.update(docSnap.ref, {
        quantity: newQty,
        reservedQuantity: newReserved,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const compSnap = compSnaps.get(mat.insumoId);
      if (compSnap?.exists) {
        transaction.update(compSnap.ref, {
          quantity: newQty,
          reservedQuantity: newReserved,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const moveRef = dbAdmin.collection("insumo_movements").doc();
      transaction.set(moveRef, {
        insumoId: mat.insumoId,
        componenteId: mat.insumoId,
        insumoName: mat.name,
        orderId,
        orderCode: effectiveOrder.code || orderId,
        companyId: effectiveOrder.companyId || null,
        productName: mat.productNames.join(", ") || "Produto",
        quantity: mat.requiredQty,
        quantityDeducted: mat.requiredQty,
        unit: mat.unit,
        previousQuantity: currentQty,
        newQuantity: newQty,
        cost: mat.unitCost,
        type: "out",
        movementCategory: "consumo",
        reason: `Consumo Pedido #${effectiveOrder.code || orderId} (${mat.sourceLabel})`,
        origin: "Madrinha Principal",
        user: userId,
        idempotencyKey: `${idempotencyKey}:${mat.insumoId}`,
        date: FieldValue.serverTimestamp(),
        timestamp: nowIso,
      });

      if (minQty > 0 && newQty <= minQty) {
        lowStockAlerts.push({ name: mat.name, qty: newQty, minQty });
      }
    }

    // Release any leftover reserved items that are no longer in the order recipe
    for (const [resId, resQty] of ownReservedMap.entries()) {
      if (consumedSet.has(resId) || resQty <= 0) continue;
      const docSnap = insumoDocMap.get(resId);
      if (!docSnap) continue;
      const data = docSnap.data() as any;
      const currentReserved = Math.max(0, asSafeNum(data.reservedQuantity, 0));
      const newReserved = roundDecimalPrecision(Math.max(0, currentReserved - resQty), 6);
      transaction.update(docSnap.ref, {
        reservedQuantity: newReserved,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const compSnap = compSnaps.get(resId);
      if (compSnap?.exists) {
        transaction.update(compSnap.ref, {
          reservedQuantity: newReserved,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    // 3. Deduct kit addon stocks
    for (const ka of evaluation.kitAddons) {
      const aSnap = addonDocMap.get(ka.addonId);
      if (!aSnap) continue;
      const aData = aSnap.data() as any;
      if (typeof aData.stock === "number") {
        const newStock = Math.max(0, aData.stock - ka.quantity);
        transaction.update(aSnap.ref, { stock: newStock, updatedAt: FieldValue.serverTimestamp() });
        consumedAddons.push({ addonId: ka.addonId, quantity: ka.quantity, name: ka.name });
      }
    }

    const consumedRecords = toStockMaterialSnapshotRecords(evaluation).filter((r) =>
      insumoDocMap.has(r.insumoId)
    );

    const nextControl: OrderStockControl = {
      state: "deducted",
      ...(currentControl?.reservedAt ? { reservedAt: currentControl.reservedAt } : {}),
      deductedAt: nowIso,
      idempotencyKey,
      reservedItems: [],
      reservedVariations: [],
      consumedItems: consumedRecords,
      consumedProducts,
      consumedAddons,
      consumedVariations: variationReqs,
      recoveredItems: [],
      lastOperationBy: userId,
      lastOperationNote: `Baixa efetivada para ${consumedRecords.length} material(is).`,
    };

    if (orderSnap.exists) {
      transaction.update(orderRef, {
        insumosDeducted: true,
        stockControl: nextControl,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    result = {
      success: true,
      message: "Estoque baixado com sucesso.",
      state: "deducted",
      lowStockAlerts,
      stockControl: nextControl,
      warnings: warnings.length > 0 ? warnings : undefined,
    };
  });

  return result;
}

/**
 * Adjusts stock or reservation incrementally when editing an order that already has
 * active reservations or deductions. Never double-deducts unchanged items.
 */
export async function adjustOrderStockForEditTx(
  orderId: string,
  newItems: any[],
  options?: { userId?: string }
): Promise<StockOperationResult> {
  const orderRef = dbAdmin.collection("orders").doc(orderId);
  const userId = options?.userId || "Madrinha Admin";
  let result: StockOperationResult = {
    success: true,
    message: "Nenhum ajuste de estoque necessário.",
    state: "none",
    lowStockAlerts: [],
  };

  await dbAdmin.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    if (!orderSnap.exists) return;
    const orderData = orderSnap.data() as any;
    const currentControl = (orderData.stockControl || null) as OrderStockControl | null;
    const state = currentControl?.state || (orderData.insumosDeducted ? "deducted" : "none");

    if (state !== "reserved" && state !== "deducted") {
      result.state = state;
      return;
    }

    const { insumos, products, addons, insumosSnap, productsSnap } =
      await loadCatalogsInTransaction(transaction);
    const insumoDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of insumosSnap.docs) insumoDocMap.set(d.id, d);

    const productDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of productsSnap.docs) productDocMap.set(d.id, d);

    const prevRecords: OrderStockMaterialRecord[] =
      state === "reserved"
        ? currentControl?.reservedItems || []
        : currentControl?.consumedItems ||
          toStockMaterialSnapshotRecords(
            calculateOrderMaterialRequirements(orderData, { products, insumos, addons })
          );

    const nextEval = calculateOrderMaterialRequirements(
      { ...orderData, items: newItems },
      {
        products,
        insumos,
        addons,
        excludeOwnReservedItems: state === "reserved" ? prevRecords : [],
      }
    );
    const nextRecords = toStockMaterialSnapshotRecords(nextEval).filter((r) =>
      insumoDocMap.has(r.insumoId)
    );

    const prevVars: OrderVariationStockRequirement[] =
      state === "reserved"
        ? currentControl?.reservedVariations || []
        : currentControl?.consumedVariations || [];
    const nextVars = computeOrderVariationRequirements(newItems, products);

    const prevVarMap = new Map<string, OrderVariationStockRequirement>();
    for (const v of prevVars) prevVarMap.set(getVariationRequirementKey(v), v);
    const nextVarMap = new Map<string, OrderVariationStockRequirement>();
    for (const v of nextVars) nextVarMap.set(getVariationRequirementKey(v), v);
    const allVarKeys = new Set<string>([...prevVarMap.keys(), ...nextVarMap.keys()]);
    const varMutations: VariationMutationEntry[] = [];
    for (const key of allVarKeys) {
      const pQty = prevVarMap.get(key)?.quantity || 0;
      const nQty = nextVarMap.get(key)?.quantity || 0;
      const delta = nQty - pQty;
      if (delta === 0) continue;
      const refReq = nextVarMap.get(key) || prevVarMap.get(key)!;
      varMutations.push({
        req: refReq,
        reservedDelta: state === "reserved" ? delta : 0,
        stockDelta: state === "deducted" ? -delta : 0,
      });
    }

    const deltas = buildStockDeltaForOrderEdit(prevRecords, nextRecords);
    if (deltas.length === 0 && varMutations.length === 0) {
      result = {
        success: true,
        alreadyProcessed: true,
        message: "Composição inalterada; estoque mantido sem alterações.",
        state,
        lowStockAlerts: [],
        stockControl: currentControl || undefined,
      };
      return;
    }

    if (varMutations.length > 0) {
      applyProductDocStockUpdates(transaction, productDocMap, new Map(), varMutations);
    }

    const compSnaps = await readComponentSnaps(
      transaction,
      deltas.map((d) => d.insumoId)
    );
    const nowIso = new Date().toISOString();
    const idempotencyKey = `edit:${orderId}:${Date.now()}`;
    const lowStockAlerts: Array<{ name: string; qty: number; minQty: number }> = [];

    for (const entry of deltas) {
      const docSnap = insumoDocMap.get(entry.insumoId);
      if (!docSnap) continue;
      const data = docSnap.data() as any;
      const currentQty = Math.max(0, asSafeNum(data.quantity, 0));
      const currentReserved = Math.max(0, asSafeNum(data.reservedQuantity, 0));
      const minQty = Math.max(0, asSafeNum(data.minQuantity, 0));

      if (state === "reserved") {
        const newReserved = roundDecimalPrecision(Math.max(0, currentReserved + entry.delta), 6);
        transaction.update(docSnap.ref, {
          reservedQuantity: newReserved,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const compSnap = compSnaps.get(entry.insumoId);
        if (compSnap?.exists) {
          transaction.update(compSnap.ref, {
            reservedQuantity: newReserved,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        const moveRef = dbAdmin.collection("insumo_movements").doc();
        transaction.set(moveRef, {
          insumoId: entry.insumoId,
          componenteId: entry.insumoId,
          insumoName: entry.name,
          orderId,
          orderCode: orderData.code || orderId,
          companyId: orderData.companyId || null,
          productName: "Ajuste de Reserva (Edição de Pedido)",
          quantity: Math.abs(entry.delta),
          quantityDeducted: Math.abs(entry.delta),
          unit: entry.unit,
          previousReservedQuantity: currentReserved,
          newReservedQuantity: newReserved,
          type: "ajuste",
          movementCategory: entry.delta > 0 ? "reserva" : "liberacao_reserva",
          reason: `Ajuste por edição do Pedido #${orderData.code || orderId}`,
          origin: "Madrinha Principal",
          user: userId,
          idempotencyKey: `${idempotencyKey}:${entry.insumoId}`,
          date: FieldValue.serverTimestamp(),
          timestamp: nowIso,
        });
      } else {
        const newQty = roundDecimalPrecision(Math.max(0, currentQty - entry.delta), 6);
        transaction.update(docSnap.ref, {
          quantity: newQty,
          updatedAt: FieldValue.serverTimestamp(),
        });
        const compSnap = compSnaps.get(entry.insumoId);
        if (compSnap?.exists) {
          transaction.update(compSnap.ref, {
            quantity: newQty,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        const moveRef = dbAdmin.collection("insumo_movements").doc();
        transaction.set(moveRef, {
          insumoId: entry.insumoId,
          componenteId: entry.insumoId,
          insumoName: entry.name,
          orderId,
          orderCode: orderData.code || orderId,
          companyId: orderData.companyId || null,
          productName: "Ajuste por Edição de Pedido",
          quantity: Math.abs(entry.delta),
          quantityDeducted: Math.abs(entry.delta),
          unit: entry.unit,
          previousQuantity: currentQty,
          newQuantity: newQty,
          type: entry.delta > 0 ? "out" : "in",
          movementCategory: entry.delta > 0 ? "consumo" : "recuperacao",
          reason: `Delta por edição do Pedido #${orderData.code || orderId}`,
          origin: "Madrinha Principal",
          user: userId,
          idempotencyKey: `${idempotencyKey}:${entry.insumoId}`,
          date: FieldValue.serverTimestamp(),
          timestamp: nowIso,
        });
        if (minQty > 0 && newQty <= minQty) {
          lowStockAlerts.push({ name: entry.name, qty: newQty, minQty });
        }
      }
    }

    const updatedControl: OrderStockControl = {
      ...(currentControl || { state }),
      state,
      ...(state === "reserved"
        ? { reservedItems: nextRecords, reservedVariations: nextVars }
        : { consumedItems: nextRecords, consumedVariations: nextVars }),
      lastOperationBy: userId,
      lastOperationNote: `Ajuste incremental aplicado (${deltas.length + varMutations.length} item(ns)).`,
    };

    transaction.update(orderRef, {
      stockControl: updatedControl,
      updatedAt: FieldValue.serverTimestamp(),
    });

    result = {
      success: true,
      message: "Ajuste incremental de estoque aplicado com sucesso.",
      state,
      lowStockAlerts,
      stockControl: updatedControl,
    };
  });

  return result;
}

/**
 * Releases pending reservations on cancellation AND, for already-consumed materials,
 * returns to stock ONLY those explicitly marked as recovered (never blindly restores everything).
 */
export async function cancelAndRecoverOrderStockTx(
  orderId: string,
  options?: {
    userId?: string;
    notes?: string;
    recoveredItems?: Array<{ insumoId: string; quantity: number }>;
    restoreProducts?: boolean;
    restoreAddons?: boolean;
    markOrderCancelled?: boolean;
  }
): Promise<StockOperationResult> {
  const orderRef = dbAdmin.collection("orders").doc(orderId);
  const userId = options?.userId || "Madrinha Admin";
  let result: StockOperationResult = {
    success: true,
    message: "Cancelamento processado.",
    state: "released",
    lowStockAlerts: [],
    recoveredCount: 0,
    releasedCount: 0,
  };

  await dbAdmin.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    if (!orderSnap.exists) {
      const err = new Error("Pedido não encontrado.") as any;
      err.statusCode = 404;
      throw err;
    }

    const orderData = orderSnap.data() as any;
    const currentControl = (orderData.stockControl || null) as OrderStockControl | null;
    const { insumos, products, addons, insumosSnap, productsSnap, addonsSnap } =
      await loadCatalogsInTransaction(transaction);

    const insumoDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of insumosSnap.docs) insumoDocMap.set(d.id, d);

    const productDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of productsSnap.docs) productDocMap.set(d.id, d);

    const addonDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of addonsSnap.docs) addonDocMap.set(d.id, d);

    // Determine authoritative reserved & consumed lists (backward compatible with legacy deducted orders)
    const reservedItems: OrderStockMaterialRecord[] = Array.isArray(currentControl?.reservedItems)
      ? currentControl!.reservedItems
      : [];

    let consumedItems: OrderStockMaterialRecord[] = [];
    if (Array.isArray(currentControl?.consumedItems) && currentControl!.consumedItems.length > 0) {
      consumedItems = currentControl!.consumedItems.map((c) => ({ ...c }));
    } else if (orderData.insumosDeducted === true) {
      // Legacy order deducted prior to stockControl snapshot: compute baseline from order items
      const evalLegacy = calculateOrderMaterialRequirements(orderData, {
        products,
        insumos,
        addons,
      });
      consumedItems = toStockMaterialSnapshotRecords(evalLegacy);
    }

    const recoveryPlan = buildRecoveryPlan(consumedItems, options?.recoveredItems);
    const affectedIds = Array.from(
      new Set([
        ...reservedItems.map((r) => r.insumoId),
        ...recoveryPlan.map((p) => p.insumoId),
      ])
    ).filter((id) => insumoDocMap.has(id));

    const compSnaps = await readComponentSnaps(transaction, affectedIds);
    const nowIso = new Date().toISOString();
    const idempotencyKey = `cancel:${orderId}:${Date.now()}`;

    // Track net reserved & quantity deltas per insumoId so we update each doc once
    const docDeltas = new Map<
      string,
      { releaseReserved: number; addQty: number }
    >();
    for (const r of reservedItems) {
      const cur = docDeltas.get(r.insumoId) || { releaseReserved: 0, addQty: 0 };
      cur.releaseReserved = roundDecimalPrecision(cur.releaseReserved + asSafeNum(r.quantity, 0), 6);
      docDeltas.set(r.insumoId, cur);
    }
    for (const rec of recoveryPlan) {
      const cur = docDeltas.get(rec.insumoId) || { releaseReserved: 0, addQty: 0 };
      cur.addQty = roundDecimalPrecision(cur.addQty + rec.quantity, 6);
      docDeltas.set(rec.insumoId, cur);
    }

    let releasedCount = 0;
    let recoveredCount = 0;

    for (const [insumoId, delta] of docDeltas.entries()) {
      const docSnap = insumoDocMap.get(insumoId);
      if (!docSnap) continue;
      const data = docSnap.data() as any;
      const currentQty = Math.max(0, asSafeNum(data.quantity, 0));
      const currentReserved = Math.max(0, asSafeNum(data.reservedQuantity, 0));
      const newQty = roundDecimalPrecision(currentQty + delta.addQty, 6);
      const newReserved = roundDecimalPrecision(
        Math.max(0, currentReserved - delta.releaseReserved),
        6
      );

      transaction.update(docSnap.ref, {
        quantity: newQty,
        reservedQuantity: newReserved,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const compSnap = compSnaps.get(insumoId);
      if (compSnap?.exists) {
        transaction.update(compSnap.ref, {
          quantity: newQty,
          reservedQuantity: newReserved,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      if (delta.releaseReserved > 0) {
        releasedCount += 1;
        const moveRef = dbAdmin.collection("insumo_movements").doc();
        transaction.set(moveRef, {
          insumoId,
          componenteId: insumoId,
          insumoName: data.name || "Material",
          orderId,
          orderCode: orderData.code || orderId,
          companyId: orderData.companyId || null,
          productName: "Liberação de Reserva",
          quantity: delta.releaseReserved,
          quantityDeducted: delta.releaseReserved,
          unit: data.unit || "unid",
          previousReservedQuantity: currentReserved,
          newReservedQuantity: newReserved,
          type: "ajuste",
          movementCategory: "liberacao_reserva",
          reason: `Liberação de reserva (Cancelamento Pedido #${orderData.code || orderId})`,
          origin: "Madrinha Principal",
          user: userId,
          idempotencyKey: `${idempotencyKey}:rel:${insumoId}`,
          date: FieldValue.serverTimestamp(),
          timestamp: nowIso,
        });
      }

      if (delta.addQty > 0) {
        recoveredCount += 1;
        const moveRef = dbAdmin.collection("insumo_movements").doc();
        transaction.set(moveRef, {
          insumoId,
          componenteId: insumoId,
          insumoName: data.name || "Material",
          orderId,
          orderCode: orderData.code || orderId,
          companyId: orderData.companyId || null,
          productName: "Recuperação no Cancelamento",
          quantity: delta.addQty,
          quantityDeducted: delta.addQty,
          unit: data.unit || "unid",
          previousQuantity: currentQty,
          newQuantity: newQty,
          type: "in",
          movementCategory: "recuperacao",
          recovered: true,
          reason: options?.notes
            ? `Material recuperado - Pedido #${orderData.code || orderId}: ${options.notes}`
            : `Material recuperado - Cancelamento Pedido #${orderData.code || orderId}`,
          origin: "Madrinha Principal",
          user: userId,
          idempotencyKey: `${idempotencyKey}:rec:${insumoId}`,
          date: FieldValue.serverTimestamp(),
          timestamp: nowIso,
        });
      }
    }

    // Update recoveredQuantity inside consumedItems snapshot for auditability
    const updatedRecoveredHistory = Array.isArray(currentControl?.recoveredItems)
      ? [...currentControl!.recoveredItems]
      : [];

    for (const rec of recoveryPlan) {
      const target = consumedItems.find((c) => c.insumoId === rec.insumoId);
      if (target) {
        target.recoveredQuantity = roundDecimalPrecision(
          asSafeNum(target.recoveredQuantity, 0) + rec.quantity,
          6
        );
      }
      updatedRecoveredHistory.push({
        insumoId: rec.insumoId,
        quantity: rec.quantity,
        recoveredAt: nowIso,
        user: userId,
        ...(options?.notes ? { notes: options.notes } : {}),
      });
    }

    // Release pending variation reservations & optionally restore consumed variations
    const productBaseRestoreDeltas = new Map<string, number>();
    if (options?.restoreProducts && Array.isArray(currentControl?.consumedProducts)) {
      for (const cp of currentControl!.consumedProducts) {
        productBaseRestoreDeltas.set(
          cp.productId,
          (productBaseRestoreDeltas.get(cp.productId) || 0) + cp.quantity
        );
      }
    }
    const cancelVariationMutations: VariationMutationEntry[] = [];
    const reservedVars: OrderVariationStockRequirement[] = Array.isArray(
      currentControl?.reservedVariations
    )
      ? currentControl!.reservedVariations
      : [];
    for (const rv of reservedVars) {
      cancelVariationMutations.push({ req: rv, reservedDelta: -rv.quantity, stockDelta: 0 });
    }
    if (options?.restoreProducts && Array.isArray(currentControl?.consumedVariations)) {
      for (const cv of currentControl!.consumedVariations) {
        cancelVariationMutations.push({ req: cv, reservedDelta: 0, stockDelta: cv.quantity });
      }
    }
    if (productBaseRestoreDeltas.size > 0 || cancelVariationMutations.length > 0) {
      applyProductDocStockUpdates(
        transaction,
        productDocMap,
        productBaseRestoreDeltas,
        cancelVariationMutations
      );
      if (reservedVars.length > 0) {
        releasedCount += reservedVars.length;
      }
    }
    if (options?.restoreAddons && Array.isArray(currentControl?.consumedAddons)) {
      for (const ca of currentControl!.consumedAddons) {
        const aSnap = addonDocMap.get(ca.addonId);
        if (aSnap && typeof aSnap.data()?.stock === "number") {
          transaction.update(aSnap.ref, {
            stock: aSnap.data().stock + ca.quantity,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }

    // Determine resulting stockControl state
    const hasConsumed = consumedItems.length > 0;
    const allRecovered =
      hasConsumed &&
      consumedItems.every(
        (c) => asSafeNum(c.recoveredQuantity, 0) >= asSafeNum(c.quantity, 0) - 0.000001
      );
    const anyRecovered =
      hasConsumed && consumedItems.some((c) => asSafeNum(c.recoveredQuantity, 0) > 0.000001);

    let nextState: OrderStockControl["state"] = "released";
    if (hasConsumed) {
      if (allRecovered) nextState = "recovered";
      else if (anyRecovered) nextState = "partially_recovered";
      else nextState = "deducted";
    } else if (releasedCount > 0) {
      nextState = "released";
    } else {
      nextState = currentControl?.state || "none";
    }

    const nextControl: OrderStockControl = {
      ...(currentControl || { state: nextState }),
      state: nextState,
      reservedItems: [],
      reservedVariations: [],
      consumedItems,
      recoveredItems: updatedRecoveredHistory,
      ...(releasedCount > 0 ? { releasedAt: nowIso } : {}),
      ...(recoveredCount > 0 ? { recoveredAt: nowIso } : {}),
      lastOperationBy: userId,
      lastOperationNote:
        options?.notes ||
        `Reservas liberadas: ${releasedCount}. Materiais recuperados: ${recoveredCount}.`,
    };

    const orderUpdatePayload: any = {
      stockControl: nextControl,
      insumosDeducted: hasConsumed && !allRecovered,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (options?.markOrderCancelled) {
      orderUpdatePayload.status = "cancelled";
      orderUpdatePayload.deliveryStatus = "cancelado";
    }

    transaction.update(orderRef, orderUpdatePayload);

    result = {
      success: true,
      message:
        recoveredCount > 0
          ? `Reservas liberadas (${releasedCount}) e ${recoveredCount} material(is) recuperado(s) ao estoque.`
          : releasedCount > 0
          ? `Reservas liberadas (${releasedCount}). Nenhum material consumido foi devolvido automaticamente.`
          : "Nenhum material recuperado foi devolvido ao estoque.",
      state: nextState,
      lowStockAlerts: [],
      stockControl: nextControl,
      recoveredCount,
      releasedCount,
    };
  });

  return result;
}

/**
 * Transitions an order's canonical production stage while keeping
 * `paymentStatus`, `productionStage`, and `deliveryStatus` clearly separated
 * and automatically recording date & time in both `productionStatusHistory` and `timeline`.
 */
export async function updateOrderProductionStageTx(
  orderId: string,
  rawStage: CanonicalProductionStage | string,
  options?: { userId?: string; notes?: string }
): Promise<{
  success: boolean;
  stage: CanonicalProductionStage;
  label: string;
  order: Record<string, any>;
}> {
  const orderRef = dbAdmin.collection("orders").doc(orderId);
  const stage = normalizeProductionStage(rawStage);
  const def = getProductionStageDefinition(stage);
  const userId = options?.userId || "Madrinha Admin";
  let updatedOrder: Record<string, any> = {};

  await dbAdmin.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    if (!orderSnap.exists) {
      const err = new Error("Pedido não encontrado.") as any;
      err.statusCode = 404;
      throw err;
    }

    const currentOrder = orderSnap.data() as any;
    const now = new Date();
    const event = createProductionStatusEvent(stage, userId, options?.notes, now);
    const nextDeliveryStatus = deriveDeliveryStatusForStage(stage, currentOrder.deliveryType);

    const existingProdHistory = Array.isArray(currentOrder.productionStatusHistory)
      ? [...currentOrder.productionStatusHistory]
      : [];
    existingProdHistory.push(event);

    const existingTimeline = Array.isArray(currentOrder.timeline) ? [...currentOrder.timeline] : [];
    existingTimeline.push({
      id: `prod_${event.timestamp}`,
      date: event.date,
      time: event.time,
      description: options?.notes
        ? `Produção: ${def.label} (${options.notes})`
        : `Produção atualizada para: ${def.label}`,
      user: userId,
      timestamp: event.timestamp,
    });

    const patch: any = {
      productionStage: stage,
      productionStatusUpdatedAt: event.isoTimestamp,
      productionStatusHistory: existingProdHistory,
      deliveryStatus: nextDeliveryStatus,
      timeline: existingTimeline,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: userId,
    };

    if (stage === "em_producao" && !currentOrder.productionDate) {
      patch.productionDate = event.date;
    }

    // Only advance `status` when compatible and never overwrite `paymentStatus`!
    if (currentOrder.status !== "cancelled") {
      if (stage === "entregue") {
        patch.status = "delivered";
      } else if (stage === "aguardando_retirada_envio" && currentOrder.status !== "delivery") {
        patch.status = "waiting_delivery_release";
      } else if (stage === "pronto" && !["waiting_delivery_release", "delivery", "delivered"].includes(currentOrder.status)) {
        patch.status = "ready";
      } else if (stage === "em_acabamento" && !["ready", "waiting_delivery_release", "delivery", "delivered"].includes(currentOrder.status)) {
        patch.status = "assembly";
      } else if (stage === "em_producao" && !["assembly", "ready", "waiting_delivery_release", "delivery", "delivered"].includes(currentOrder.status)) {
        patch.status = "production";
      } else if (stage === "aguardando_producao" && ["novo pedido", "pending", "approval"].includes(currentOrder.status)) {
        patch.status = "waiting_production";
      }
    }

    transaction.update(orderRef, patch);
    updatedOrder = { id: orderId, ...currentOrder, ...patch };
  });

  return {
    success: true,
    stage,
    label: def.label,
    order: updatedOrder,
  };
}

/**
 * Records or adjusts effective (actual) equipment utilization for an order inside a Firestore transaction.
 * - Separates estimated vs actual utilization (`equipmentUsageControl`).
 * - Idempotent via `appliedUsagesSnapshot` diffing: re-saving or changing order stages NEVER double-counts usage.
 * - Never deducts physical stock (`insumos` remain untouched).
 */
export async function recordOrderEquipmentUsageTx(
  orderId: string,
  actualUsagesInput: Array<{
    equipmentId: string;
    equipmentName?: string;
    equipmentCode?: string;
    usageUnit?: string;
    estimatedQuantity?: number;
    actualQuantity: number;
    notes?: string;
  }>,
  options?: { userId?: string }
): Promise<{
  success: boolean;
  alreadyProcessed: boolean;
  message: string;
  equipmentUsageControl: OrderEquipmentUsageControl;
}> {
  const orderRef = dbAdmin.collection("orders").doc(orderId);
  const userId = options?.userId || "Madrinha Admin";
  let result: {
    success: boolean;
    alreadyProcessed: boolean;
    message: string;
    equipmentUsageControl: OrderEquipmentUsageControl;
  } = {
    success: true,
    alreadyProcessed: false,
    message: "Utilização de equipamentos registrada com sucesso.",
    equipmentUsageControl: {
      estimatedUsages: [],
      actualUsages: [],
      appliedUsagesSnapshot: {},
      appliedToEquipment: false,
    },
  };

  await dbAdmin.runTransaction(async (transaction) => {
    const orderSnap = await transaction.get(orderRef);
    if (!orderSnap.exists) {
      const err = new Error("Pedido não encontrado.") as any;
      err.statusCode = 404;
      throw err;
    }

    const orderData = { id: orderSnap.id, ...(orderSnap.data() as Record<string, any>) } as Order;
    const [productsSnap, equipmentsSnap] = await Promise.all([
      transaction.get(dbAdmin.collection("products")),
      transaction.get(dbAdmin.collection("equipamentos")),
    ]);

    const products = productsSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Record<string, any>) }) as Product
    );
    const equipments = equipmentsSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Record<string, any>) }) as Equipment
    );
    const equipmentDocMap = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
    for (const d of equipmentsSnap.docs) equipmentDocMap.set(d.id, d);
    const equipmentMap = new Map<string, Equipment>();
    for (const eq of equipments) equipmentMap.set(eq.id, eq);

    const existingControl = (orderData.equipmentUsageControl || null) as OrderEquipmentUsageControl | null;
    const prevSnapshot: Record<string, number> = {
      ...(existingControl?.appliedUsagesSnapshot || {}),
    };

    const computedEstimated = calculateOrderEstimatedEquipmentUsage(orderData, products, equipments);
    const estimatedMap = new Map<string, OrderEquipmentUsageItem>();
    for (const est of existingControl?.estimatedUsages || []) {
      if (est?.equipmentId) estimatedMap.set(est.equipmentId, est);
    }
    for (const est of computedEstimated) {
      if (!estimatedMap.has(est.equipmentId)) {
        estimatedMap.set(est.equipmentId, est);
      }
    }

    const normalizedActualsMap = new Map<string, OrderEquipmentUsageItem>();
    for (const entry of Array.isArray(actualUsagesInput) ? actualUsagesInput : []) {
      const eqId = String(entry?.equipmentId || "").trim();
      if (!eqId) continue;
      const eq = equipmentMap.get(eqId);
      const estEntry = estimatedMap.get(eqId);
      const actualQty = Math.max(0, roundDecimalPrecision(Number(entry.actualQuantity) || 0, 4));
      const existingEntry = normalizedActualsMap.get(eqId);
      if (existingEntry) {
        existingEntry.actualQuantity = roundDecimalPrecision(
          existingEntry.actualQuantity + actualQty,
          4
        );
      } else {
        normalizedActualsMap.set(eqId, {
          equipmentId: eqId,
          equipmentName: eq?.name || entry.equipmentName || estEntry?.equipmentName || "Equipamento",
          equipmentCode: eq?.code || entry.equipmentCode || estEntry?.equipmentCode || "",
          usageUnit: normalizeEquipmentUsageUnit(
            eq?.usageUnit || entry.usageUnit || estEntry?.usageUnit
          ),
          estimatedQuantity:
            estEntry?.estimatedQuantity ??
            Math.max(0, roundDecimalPrecision(Number(entry.estimatedQuantity) || 0, 4)),
          actualQuantity: actualQty,
          ...(entry.notes ? { notes: String(entry.notes).trim() } : {}),
        });
      }
    }

    const allEquipmentIds = new Set<string>([
      ...Object.keys(prevSnapshot),
      ...normalizedActualsMap.keys(),
    ]);

    const nextSnapshot: Record<string, number> = {};
    let changedCount = 0;

    for (const eqId of allEquipmentIds) {
      const prevQty = Math.max(0, roundDecimalPrecision(Number(prevSnapshot[eqId]) || 0, 4));
      const nextQty = Math.max(
        0,
        roundDecimalPrecision(normalizedActualsMap.get(eqId)?.actualQuantity || 0, 4)
      );
      if (nextQty > 0) {
        nextSnapshot[eqId] = nextQty;
      }

      const delta = roundDecimalPrecision(nextQty - prevQty, 4);
      if (Math.abs(delta) < 0.0001) continue;

      changedCount += 1;
      const eqDocSnap = equipmentDocMap.get(eqId);
      if (!eqDocSnap) continue;

      const eqData = eqDocSnap.data() as Record<string, any>;
      const currentAccumulated = Math.max(0, Number(eqData.accumulatedUsage) || 0);
      const nextAccumulated = Math.max(0, roundDecimalPrecision(currentAccumulated + delta, 4));
      const metrics = calculateEquipmentMetrics({
        ...(eqData as Equipment),
        accumulatedUsage: nextAccumulated,
      });

      transaction.update(eqDocSnap.ref, {
        accumulatedUsage: nextAccumulated,
        wearRatePerUnit: metrics.wearRatePerUnit,
        maintenanceRatePerUnit: metrics.maintenanceRatePerUnit,
        ...(metrics.nextMaintenanceUsage !== null
          ? { nextMaintenanceUsage: metrics.nextMaintenanceUsage }
          : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    const nowIso = new Date().toISOString();
    const nextControl: OrderEquipmentUsageControl = {
      estimatedUsages: Array.from(estimatedMap.values()),
      actualUsages: Array.from(normalizedActualsMap.values()),
      appliedUsagesSnapshot: nextSnapshot,
      appliedToEquipment: Object.keys(nextSnapshot).length > 0,
      lastUpdatedAt: nowIso,
      lastUpdatedBy: userId,
      idempotencyKey: `eq-usage:${orderId}:${nowIso}`,
    };

    if (changedCount === 0 && existingControl?.appliedToEquipment) {
      // Update notes/metadata without re-incrementing equipment usage
      transaction.update(orderRef, {
        equipmentUsageControl: nextControl,
        updatedAt: FieldValue.serverTimestamp(),
      });
      result = {
        success: true,
        alreadyProcessed: true,
        message: "Utilização já contabilizada anteriormente; nenhuma duplicidade aplicada.",
        equipmentUsageControl: nextControl,
      };
      return;
    }

    transaction.update(orderRef, {
      equipmentUsageControl: nextControl,
      updatedAt: FieldValue.serverTimestamp(),
    });

    result = {
      success: true,
      alreadyProcessed: false,
      message:
        changedCount > 0
          ? `Utilização efetiva atualizada em ${changedCount} equipamento(s).`
          : "Registro de utilização salvo.",
      equipmentUsageControl: nextControl,
    };
  });

  return result;
}
