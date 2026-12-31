import crypto from "node:crypto";
import { and, desc, eq, or } from "drizzle-orm";
import {
  calculateEquipmentMetrics,
  calculateLossLineTotal,
  decodeLossNotesMeta,
  encodeLossNotesMeta,
  getProductionLossTypeMeta,
  mapLossTypeToDbRecordKind,
  normalizeLossRecordForClient,
  normalizeLossUnitForDb,
  resolveLossUnitConversion,
  roundDecimalPrecision,
  type LossNotesMeta,
  type MachineDamageCategory,
  type ProductionLossEntryView,
  type ProductionLossType,
} from "@lapallyra/domain-rules";
import { getPostgresDb, type PostgresDatabase } from "../db/index.js";
import {
  equipmentMaintenances,
  equipments,
  insumos,
  orderCostSnapshots,
  orderItemUnits,
  orderItems,
  orders,
  productionLossesReworks,
  stockMovements,
} from "../db/schema.js";
import {
  getActiveDataSourceMode,
  getActiveDb,
} from "../repositories/dataSourceContext.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_REGEX.test(v.trim());
}

function toCost6(val: number): string {
  return roundDecimalPrecision(Math.max(0, Number.isFinite(val) ? val : 0), 6).toFixed(6);
}

function toMoney2(val: number): string {
  return roundDecimalPrecision(Math.max(0, Number.isFinite(val) ? val : 0), 2).toFixed(2);
}

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.trim().slice(0, maxLen);
}

export interface RegisterLossEntryInput {
  idempotencyKey?: string;
  lossType: ProductionLossType;
  itemId?: string | null;
  itemName?: string;
  itemCode?: string;
  orderItemId?: string | null;
  orderItemUnitId?: string | null;
  productLabel?: string;
  unitLabel?: string;
  quantity: number;
  unit: string;
  packageMultiplier?: number;
  stockUnit?: string;
  unitCost?: number;
  totalCost?: number;
  additionalMinutes?: number;
  reason: string;
  occurredDate?: string; // yyyy-MM-dd
  notes?: string;
  damageCategory?: MachineDamageCategory;
  setEquipmentStatus?: "em_manutencao" | "inoperante" | null;
  linkExistingMovementId?: string | null;
  laborRatePerMinute?: number;
}

export interface RegisterLossBatchParams {
  orderId: string;
  companyId?: string;
  entries: RegisterLossEntryInput[];
  actorName: string;
  actorUserId?: string;
  batchIdempotencyKey?: string;
}

export interface RegisterLossBatchResult {
  success: boolean;
  records: ProductionLossEntryView[];
  alreadyAccountedCount: number;
  createdCount: number;
  stockMovementsCreated: number;
  maintenanceRecordsCreated: number;
  totalAddedCost: number;
}

export interface ReverseLossParams {
  lossId: string;
  reason: string;
  actorName: string;
  actorUserId?: string;
  restoreStock?: boolean;
  idempotencyKey?: string;
}

export interface ReverseLossResult {
  success: boolean;
  originalRecord: ProductionLossEntryView;
  reversalRecord: ProductionLossEntryView;
  stockRestored: boolean;
  alreadyReversed: boolean;
}

function resolveOccurredIso(occurredDate?: string): { iso: string; dateKey: string } {
  const cleanDate =
    typeof occurredDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(occurredDate.trim())
      ? occurredDate.trim()
      : new Date().toISOString().slice(0, 10);
  const nowTime = new Date().toISOString().slice(11);
  return {
    dateKey: cleanDate,
    iso: `${cleanDate}T${nowTime}`,
  };
}

function buildEntryIdempotencyKey(
  orderId: string,
  entry: RegisterLossEntryInput,
  index: number,
  batchKey?: string
): string {
  const explicit = sanitizeText(entry.idempotencyKey, 160);
  if (explicit) return explicit;
  if (batchKey) return `${sanitizeText(batchKey, 120)}:${index}`;
  const hash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        orderId,
        lossType: entry.lossType,
        itemId: entry.itemId || "",
        qty: entry.quantity,
        unit: entry.unit,
        reason: entry.reason,
        occurredDate: entry.occurredDate || new Date().toISOString().slice(0, 10),
        index,
      })
    )
    .digest("hex")
    .slice(0, 24);
  return `loss:${orderId}:${hash}`;
}

function validateLossEntry(entry: RegisterLossEntryInput, idx: number): void {
  const validTypes: ProductionLossType[] = [
    "material_loss",
    "component_loss",
    "additional_time",
    "equipment_usage",
    "rework",
    "machine_damage",
    "other_cost",
  ];
  if (!validTypes.includes(entry.lossType)) {
    const err = new Error(`Item #${idx + 1}: tipo de perda inválido (${entry.lossType}).`) as any;
    err.statusCode = 400;
    throw err;
  }
  const qty = Number(entry.quantity);
  if (!Number.isFinite(qty) || qty <= 0) {
    const err = new Error(`Item #${idx + 1}: quantidade deve ser maior que zero.`) as any;
    err.statusCode = 400;
    throw err;
  }
  if (entry.unitCost !== undefined && (!Number.isFinite(Number(entry.unitCost)) || Number(entry.unitCost) < 0)) {
    const err = new Error(`Item #${idx + 1}: custo unitário inválido.`) as any;
    err.statusCode = 400;
    throw err;
  }
  if (!sanitizeText(entry.reason, 400)) {
    const err = new Error(`Item #${idx + 1}: motivo é obrigatório.`) as any;
    err.statusCode = 400;
    throw err;
  }
}

async function resolveLaborRatePerMinuteFirebase(db: any): Promise<number> {
  try {
    const snap = await db.collection("settings").doc("global").get();
    if (snap?.exists) {
      const data = snap.data() || {};
      const perMin = Number(data.laborRatePerMinute ?? data.custoMaoDeObraMinuto ?? 0);
      if (Number.isFinite(perMin) && perMin > 0) return roundDecimalPrecision(perMin, 6);
      const perHour = Number(data.laborHourlyRate ?? data.custoHoraMaoDeObra ?? 0);
      if (Number.isFinite(perHour) && perHour > 0) return roundDecimalPrecision(perHour / 60, 6);
    }
  } catch {
    // non-fatal fallback
  }
  return 0;
}

async function listLossesPostgres(
  pgDb: PostgresDatabase,
  params: { orderId?: string; limit?: number }
): Promise<ProductionLossEntryView[]> {
  const maxRows = Math.min(Math.max(1, Number(params.limit || 200)), 500);
  if (params.orderId) {
    const orderRow = await resolvePgOrder(pgDb, params.orderId);
    if (!orderRow) return [];
    const rows = await pgDb
      .select()
      .from(productionLossesReworks)
      .where(eq(productionLossesReworks.orderId, orderRow.id))
      .orderBy(desc(productionLossesReworks.occurredAt))
      .limit(maxRows);
    return rows.map((r) => normalizeLossRecordForClient({ ...r, orderCode: orderRow.orderCode }));
  }
  const rows = await pgDb
    .select()
    .from(productionLossesReworks)
    .orderBy(desc(productionLossesReworks.occurredAt))
    .limit(maxRows);
  return rows.map((r) => normalizeLossRecordForClient(r));
}

async function resolvePgOrder(executor: Pick<PostgresDatabase, "select">, orderIdOrCode: string) {
  const clean = sanitizeText(orderIdOrCode, 160);
  if (!clean) return null;
  if (isUuid(clean)) {
    const [byId] = await executor
      .select()
      .from(orders)
      .where(eq(orders.id, clean))
      .limit(1);
    if (byId) return byId;
  }
  const [byCodeOrLegacy] = await executor
    .select()
    .from(orders)
    .where(or(eq(orders.orderCode, clean), eq(orders.legacyFirebaseId, clean)))
    .limit(1);
  return byCodeOrLegacy || null;
}

async function resolvePgInsumo(executor: Pick<PostgresDatabase, "select">, itemIdOrCode: string) {
  const clean = sanitizeText(itemIdOrCode, 160);
  if (!clean) return null;
  if (isUuid(clean)) {
    const [byId] = await executor
      .select()
      .from(insumos)
      .where(eq(insumos.id, clean))
      .limit(1);
    if (byId) return byId;
  }
  const [byLegacyOrCode] = await executor
    .select()
    .from(insumos)
    .where(or(eq(insumos.legacyFirebaseId, clean), eq(insumos.code, clean)))
    .limit(1);
  return byLegacyOrCode || null;
}

async function resolvePgEquipment(executor: Pick<PostgresDatabase, "select">, eqIdOrCode: string) {
  const clean = sanitizeText(eqIdOrCode, 160);
  if (!clean) return null;
  if (isUuid(clean)) {
    const [byId] = await executor
      .select()
      .from(equipments)
      .where(eq(equipments.id, clean))
      .limit(1);
    if (byId) return byId;
  }
  const [byLegacyOrCode] = await executor
    .select()
    .from(equipments)
    .where(or(eq(equipments.legacyFirebaseId, clean), eq(equipments.code, clean)))
    .limit(1);
  return byLegacyOrCode || null;
}

async function recalculatePgOrderCostSnapshot(
  tx: Pick<PostgresDatabase, "select" | "update">,
  orderUuid: string
): Promise<void> {
  const [snapshot] = await tx
    .select()
    .from(orderCostSnapshots)
    .where(eq(orderCostSnapshots.orderId, orderUuid))
    .limit(1);
  if (!snapshot) return;

  const allLosses = await tx
    .select()
    .from(productionLossesReworks)
    .where(eq(productionLossesReworks.orderId, orderUuid));

  let lossesSum = 0;
  for (const row of allLosses) {
    const meta = decodeLossNotesMeta(row.notes);
    if (meta.isReversal || meta.isReversed) continue;
    lossesSum += Math.max(0, Number(row.totalCost || 0));
  }

  const actualTotal =
    Number(snapshot.actualInsumosCost) +
    Number(snapshot.actualComponentsCost) +
    Number(snapshot.actualEquipmentCost) +
    Number(snapshot.actualLaborCost) +
    lossesSum;
  const netRev = Number(snapshot.netRevenue);
  const realizedProfit = netRev - actualTotal;
  const margin = netRev > 0 ? (realizedProfit / netRev) * 100 : 0;

  await tx
    .update(orderCostSnapshots)
    .set({
      lossesReworksCost: toCost6(lossesSum),
      actualTotalCost: toCost6(actualTotal),
      realizedProfit: toMoney2(realizedProfit),
      profitMarginPercent: toMoney2(margin),
      calculatedAt: new Date(),
    })
    .where(eq(orderCostSnapshots.id, snapshot.id));
}

async function registerLossesPostgres(
  pgDb: PostgresDatabase,
  params: RegisterLossBatchParams
): Promise<RegisterLossBatchResult> {
  return pgDb.transaction(async (tx) => {
    const orderRow = await resolvePgOrder(tx, params.orderId);
    if (!orderRow) {
      const err = new Error(`Pedido '${params.orderId}' não encontrado.`) as any;
      err.statusCode = 404;
      throw err;
    }
    const companyId = params.companyId || orderRow.companyId;
    const records: ProductionLossEntryView[] = [];
    let alreadyAccountedCount = 0;
    let createdCount = 0;
    let stockMovementsCreated = 0;
    let maintenanceRecordsCreated = 0;
    let totalAddedCost = 0;

    for (let idx = 0; idx < params.entries.length; idx++) {
      const entry = params.entries[idx];
      validateLossEntry(entry, idx);
      const idempotencyKey = buildEntryIdempotencyKey(
        orderRow.id,
        entry,
        idx,
        params.batchIdempotencyKey
      );

      const [existing] = await tx
        .select()
        .from(productionLossesReworks)
        .where(eq(productionLossesReworks.idempotencyKey, idempotencyKey))
        .limit(1);

      if (existing) {
        alreadyAccountedCount += 1;
        records.push(
          normalizeLossRecordForClient({ ...existing, orderCode: orderRow.orderCode })
        );
        continue;
      }

      const typeMeta = getProductionLossTypeMeta(entry.lossType);
      const dbRecordKind = mapLossTypeToDbRecordKind(entry.lossType);
      const occurred = resolveOccurredIso(entry.occurredDate);
      const entryUnit = normalizeLossUnitForDb(entry.unit);
      const qtyNum = Math.max(0, Number(entry.quantity));

      let insumoRow: typeof insumos.$inferSelect | null = null;
      let eqRow: typeof equipments.$inferSelect | null = null;
      let stockMovementId: string | null = null;
      let stockUnit: string | undefined;
      let stockDeductedQty = 0;
      let alreadyStockAccounted = false;
      let equipmentMaintenanceId: string | undefined;
      let resolvedUnitCost =
        entry.unitCost !== undefined ? Math.max(0, Number(entry.unitCost)) : 0;
      let resolvedItemName = sanitizeText(entry.itemName, 200) || typeMeta.label;
      let resolvedItemCode = sanitizeText(entry.itemCode, 80) || undefined;
      let additionalMinutes = Math.max(0, Number(entry.additionalMinutes || 0));

      const shouldLinkInsumo =
        Boolean(entry.itemId) &&
        (entry.lossType === "material_loss" ||
          entry.lossType === "component_loss" ||
          entry.lossType === "rework");

      if (shouldLinkInsumo && entry.itemId) {
        insumoRow = await resolvePgInsumo(tx, entry.itemId);
        if (!insumoRow) {
          const err = new Error(
            `Material '${entry.itemId}' não encontrado no cadastro de estoque.`
          ) as any;
          err.statusCode = 404;
          throw err;
        }
        resolvedItemName = resolvedItemName || insumoRow.name;
        resolvedItemCode = resolvedItemCode || insumoRow.code || undefined;
        stockUnit = normalizeLossUnitForDb(insumoRow.unit);

        const conv = resolveLossUnitConversion({
          lossType: entry.lossType,
          quantity: qtyNum,
          entryUnit,
          stockUnit,
          packageMultiplier: entry.packageMultiplier,
        });
        stockDeductedQty = conv.stockQty;

        if (entry.unitCost === undefined) {
          resolvedUnitCost = roundDecimalPrecision(
            Number(insumoRow.unitCost) * conv.factorToBase,
            6
          );
        }

        const linkMovId = sanitizeText(entry.linkExistingMovementId, 160);
        if (linkMovId) {
          // Link existing already-accounted movement — zero extra stock deduction!
          if (isUuid(linkMovId)) {
            const [existingMv] = await tx
              .select({ id: stockMovements.id })
              .from(stockMovements)
              .where(eq(stockMovements.id, linkMovId))
              .limit(1);
            if (existingMv) {
              stockMovementId = existingMv.id;
            }
          }
          alreadyStockAccounted = true;
        } else if (conv.stockQty > 0) {
          const prevQty = Number(insumoRow.quantity);
          const nextQty = Math.max(0, roundDecimalPrecision(prevQty - conv.stockQty, 6));
          const { totalCost: lineTotal } = calculateLossLineTotal(qtyNum, resolvedUnitCost);

          await tx
            .update(insumos)
            .set({
              quantity: toCost6(nextQty),
              updatedAt: new Date(),
            })
            .where(eq(insumos.id, insumoRow.id));

          const [mv] = await tx
            .insert(stockMovements)
            .values({
              companyId,
              insumoId: insumoRow.id,
              orderId: orderRow.id,
              type: "saida",
              movementCategory: "perda",
              quantity: toCost6(conv.stockQty),
              previousQuantity: toCost6(prevQty),
              newQuantity: toCost6(nextQty),
              unit: insumoRow.unit,
              unitCostSnapshot: toCost6(Number(insumoRow.unitCost)),
              totalCostSnapshot: toCost6(lineTotal),
              origin: `perda:${entry.lossType}`,
              description: `Perda vinculada ao pedido ${orderRow.orderCode} (${resolvedItemName})`,
              reason: sanitizeText(entry.reason, 400),
              idempotencyKey: `loss_mv:${idempotencyKey}`,
              actorUserId: params.actorUserId || params.actorName,
            })
            .returning({ id: stockMovements.id });
          stockMovementId = mv.id;
          stockMovementsCreated += 1;
        }
      } else if (
        entry.lossType === "additional_time"
      ) {
        const conv = resolveLossUnitConversion({
          lossType: "additional_time",
          quantity: qtyNum,
          entryUnit,
        });
        additionalMinutes = conv.additionalMinutes;
        if (entry.unitCost === undefined) {
          const perMin = Math.max(0, Number(entry.laborRatePerMinute || 0));
          resolvedUnitCost = entryUnit === "horas" ? roundDecimalPrecision(perMin * 60, 6) : perMin;
        }
      } else if (
        entry.itemId &&
        (entry.lossType === "equipment_usage" || entry.lossType === "machine_damage")
      ) {
        eqRow = await resolvePgEquipment(tx, entry.itemId);
        if (!eqRow) {
          const err = new Error(`Equipamento '${entry.itemId}' não encontrado.`) as any;
          err.statusCode = 404;
          throw err;
        }
        resolvedItemName = resolvedItemName || eqRow.name;
        resolvedItemCode = resolvedItemCode || eqRow.code || undefined;

        if (entry.lossType === "equipment_usage" && entry.unitCost === undefined) {
          resolvedUnitCost = roundDecimalPrecision(
            Number(eqRow.wearRatePerUnit) + Number(eqRow.maintenanceRatePerUnit),
            6
          );
        } else if (entry.lossType === "machine_damage" && entry.unitCost === undefined) {
          if (entry.damageCategory === "baixa_patrimonial") {
            const metrics = calculateEquipmentMetrics({
              acquisitionValue: Number(eqRow.acquisitionValue),
              residualValue: Number(eqRow.residualValue),
              estimatedUsefulLife: Number(eqRow.estimatedUsefulLife),
              accumulatedUsage: Number(eqRow.accumulatedUsage),
              maintenanceEstimatedCost: Number(eqRow.maintenanceEstimatedCost),
              maintenanceInterval: Number(eqRow.maintenanceInterval),
            });
            resolvedUnitCost = Math.max(
              0,
              roundDecimalPrecision(metrics.acquisitionValue - metrics.amortizedWearValue, 2)
            );
          } else if (entry.damageCategory === "utilizacao") {
            resolvedUnitCost = roundDecimalPrecision(
              Number(eqRow.wearRatePerUnit) + Number(eqRow.maintenanceRatePerUnit),
              6
            );
          } else {
            resolvedUnitCost = Number(eqRow.maintenanceEstimatedCost || 0);
          }
        }
      }

      const { totalCost, monetaryImpact } =
        entry.totalCost !== undefined && Number.isFinite(Number(entry.totalCost))
          ? {
              totalCost: roundDecimalPrecision(Math.max(0, Number(entry.totalCost)), 6),
              monetaryImpact: roundDecimalPrecision(Math.max(0, Number(entry.totalCost)), 2),
            }
          : calculateLossLineTotal(qtyNum, resolvedUnitCost);

      // Register equipment damage occurrence in equipment_maintenances (never mixes with stock!)
      if (entry.lossType === "machine_damage" && eqRow) {
        const damageCat: MachineDamageCategory = entry.damageCategory || "reparo";
        const [maint] = await tx
          .insert(equipmentMaintenances)
          .values({
            legacyRecordId: `loss_mnt:${idempotencyKey}`,
            equipmentId: eqRow.id,
            maintenanceType: damageCat === "baixa_patrimonial" ? "emergencial" : "corretiva",
            maintenanceDate: occurred.dateKey,
            usageAtMaintenance: eqRow.accumulatedUsage,
            cost: toMoney2(damageCat === "utilizacao" ? 0 : monetaryImpact),
            performedBy: sanitizeText(params.actorName, 160),
            notes: `[Pedido ${orderRow.orderCode} | ${damageCat}] ${sanitizeText(entry.reason, 350)}`,
          })
          .returning({ id: equipmentMaintenances.id });
        equipmentMaintenanceId = maint.id;
        maintenanceRecordsCreated += 1;

        const targetStatus =
          damageCat === "baixa_patrimonial"
            ? "inoperante"
            : entry.setEquipmentStatus || null;
        if (targetStatus) {
          await tx
            .update(equipments)
            .set({ status: targetStatus, updatedAt: new Date() })
            .where(eq(equipments.id, eqRow.id));
        }
      }

      let validOrderItemId: string | null = null;
      if (entry.orderItemId && isUuid(entry.orderItemId)) {
        const [oi] = await tx
          .select({ id: orderItems.id })
          .from(orderItems)
          .where(and(eq(orderItems.id, entry.orderItemId), eq(orderItems.orderId, orderRow.id)))
          .limit(1);
        validOrderItemId = oi?.id || null;
      }

      let validOrderItemUnitId: string | null = null;
      if (entry.orderItemUnitId && isUuid(entry.orderItemUnitId)) {
        const [ou] = await tx
          .select({ id: orderItemUnits.id })
          .from(orderItemUnits)
          .where(eq(orderItemUnits.id, entry.orderItemUnitId))
          .limit(1);
        validOrderItemUnitId = ou?.id || null;
      }

      const meta: LossNotesMeta = {
        lossType: entry.lossType,
        itemName: resolvedItemName,
        itemCode: resolvedItemCode,
        orderCode: orderRow.orderCode,
        productLabel: sanitizeText(entry.productLabel, 200) || undefined,
        unitLabel: sanitizeText(entry.unitLabel, 120) || undefined,
        occurredDate: occurred.dateKey,
        damageCategory: entry.damageCategory,
        packageMultiplier: entry.packageMultiplier,
        stockUnit,
        stockDeductedQty: stockDeductedQty > 0 ? stockDeductedQty : undefined,
        linkExistingMovementId: sanitizeText(entry.linkExistingMovementId, 160) || undefined,
        alreadyStockAccounted,
        equipmentMaintenanceId,
        setEquipmentStatus: entry.setEquipmentStatus ?? null,
        userNotes: sanitizeText(entry.notes, 600) || undefined,
      };

      const [inserted] = await tx
        .insert(productionLossesReworks)
        .values({
          companyId,
          orderId: orderRow.id,
          orderItemId: validOrderItemId,
          orderItemUnitId: validOrderItemUnitId,
          recordKind: dbRecordKind,
          insumoId: insumoRow?.id ?? null,
          equipmentId: eqRow?.id ?? null,
          stockMovementId,
          quantity: toCost6(qtyNum),
          unit: entryUnit,
          additionalMinutes: toCost6(additionalMinutes),
          unitCostSnapshot: toCost6(resolvedUnitCost),
          totalCost: toCost6(totalCost),
          monetaryImpact: toMoney2(monetaryImpact),
          reason: sanitizeText(entry.reason, 400),
          responsibleName: sanitizeText(params.actorName, 160) || "Equipe",
          responsibleUserId: params.actorUserId ?? null,
          occurredAt: new Date(occurred.iso),
          idempotencyKey,
          isAccounted: true,
          notes: encodeLossNotesMeta(meta),
        })
        .returning();

      createdCount += 1;
      totalAddedCost += totalCost;
      records.push(
        normalizeLossRecordForClient({ ...inserted, orderCode: orderRow.orderCode })
      );
    }

    await recalculatePgOrderCostSnapshot(tx, orderRow.id);

    return {
      success: true,
      records,
      alreadyAccountedCount,
      createdCount,
      stockMovementsCreated,
      maintenanceRecordsCreated,
      totalAddedCost: roundDecimalPrecision(totalAddedCost, 2),
    };
  });
}

async function reverseLossPostgres(
  pgDb: PostgresDatabase,
  params: ReverseLossParams
): Promise<ReverseLossResult> {
  const cleanReason = sanitizeText(params.reason, 400);
  if (!cleanReason) {
    const err = new Error("Informe o motivo do estorno.") as any;
    err.statusCode = 400;
    throw err;
  }
  return pgDb.transaction(async (tx) => {
    const [orig] = await tx
      .select()
      .from(productionLossesReworks)
      .where(eq(productionLossesReworks.id, params.lossId))
      .limit(1);
    if (!orig) {
      const err = new Error("Registro de perda não encontrado.") as any;
      err.statusCode = 404;
      throw err;
    }

    const origMeta = decodeLossNotesMeta(orig.notes);
    if (origMeta.isReversal) {
      const err = new Error("Não é permitido estornar um movimento de estorno.") as any;
      err.statusCode = 400;
      throw err;
    }

    const revKey = sanitizeText(params.idempotencyKey, 160) || `rev:${orig.id}`;
    const [existingRev] = await tx
      .select()
      .from(productionLossesReworks)
      .where(eq(productionLossesReworks.idempotencyKey, revKey))
      .limit(1);
    if (existingRev || origMeta.isReversed) {
      return {
        success: true,
        originalRecord: normalizeLossRecordForClient(orig),
        reversalRecord: normalizeLossRecordForClient(existingRev || orig),
        stockRestored: false,
        alreadyReversed: true,
      };
    }

    let stockRestored = false;
    let reversalMvId: string | null = null;
    const shouldRestoreStock =
      params.restoreStock !== false &&
      Boolean(orig.insumoId) &&
      Boolean(orig.stockMovementId) &&
      !origMeta.alreadyStockAccounted;

    if (shouldRestoreStock && orig.insumoId) {
      const [insumoRow] = await tx
        .select()
        .from(insumos)
        .where(eq(insumos.id, orig.insumoId))
        .limit(1);
      if (insumoRow) {
        const qtyToRestore =
          origMeta.stockDeductedQty && origMeta.stockDeductedQty > 0
            ? origMeta.stockDeductedQty
            : Number(orig.quantity);
        const prevQty = Number(insumoRow.quantity);
        const nextQty = roundDecimalPrecision(prevQty + qtyToRestore, 6);
        await tx
          .update(insumos)
          .set({ quantity: toCost6(nextQty), updatedAt: new Date() })
          .where(eq(insumos.id, insumoRow.id));

        const reversalStockUnitCost =
          qtyToRestore > 0
            ? roundDecimalPrecision(Number(orig.totalCost) / qtyToRestore, 6)
            : Number(orig.unitCostSnapshot);
        const [mv] = await tx
          .insert(stockMovements)
          .values({
            companyId: orig.companyId,
            insumoId: insumoRow.id,
            orderId: orig.orderId,
            type: "entrada",
            movementCategory: "recuperacao",
            quantity: toCost6(qtyToRestore),
            previousQuantity: toCost6(prevQty),
            newQuantity: toCost6(nextQty),
            unit: insumoRow.unit,
            unitCostSnapshot: toCost6(reversalStockUnitCost),
            totalCostSnapshot: orig.totalCost,
            origin: "estorno_perda",
            description: `Estorno compensatório de perda (${origMeta.itemName || orig.recordKind})`,
            reason: cleanReason,
            idempotencyKey: `loss_rev_mv:${revKey}`,
            actorUserId: params.actorUserId || params.actorName,
          })
          .returning({ id: stockMovements.id });
        reversalMvId = mv.id;
        stockRestored = true;
      }
    }

    const nowIso = new Date().toISOString();
    const updatedOrigMeta: LossNotesMeta = {
      ...origMeta,
      isReversed: true,
      reversedById: revKey,
      reversedAt: nowIso,
      reversalReason: cleanReason,
    };

    const [updatedOrig] = await tx
      .update(productionLossesReworks)
      .set({
        notes: encodeLossNotesMeta(updatedOrigMeta),
        updatedAt: new Date(),
      })
      .where(eq(productionLossesReworks.id, orig.id))
      .returning();

    const revMeta: LossNotesMeta = {
      lossType: origMeta.lossType || (orig.recordKind as ProductionLossType),
      itemName: `[ESTORNO] ${origMeta.itemName || orig.recordKind}`,
      itemCode: origMeta.itemCode,
      orderCode: origMeta.orderCode,
      productLabel: origMeta.productLabel,
      unitLabel: origMeta.unitLabel,
      occurredDate: nowIso.slice(0, 10),
      stockUnit: origMeta.stockUnit,
      stockDeductedQty: stockRestored ? origMeta.stockDeductedQty : undefined,
      isReversal: true,
      reversalOfId: orig.id,
      userNotes: cleanReason,
    };

    const [revInserted] = await tx
      .insert(productionLossesReworks)
      .values({
        companyId: orig.companyId,
        orderId: orig.orderId,
        orderItemId: orig.orderItemId,
        orderItemUnitId: orig.orderItemUnitId,
        recordKind: orig.recordKind,
        insumoId: orig.insumoId,
        equipmentId: orig.equipmentId,
        stockMovementId: reversalMvId,
        quantity: orig.quantity,
        unit: orig.unit,
        additionalMinutes: orig.additionalMinutes,
        unitCostSnapshot: orig.unitCostSnapshot,
        totalCost: orig.totalCost,
        monetaryImpact: orig.monetaryImpact,
        reason: `Estorno: ${cleanReason}`,
        responsibleName: sanitizeText(params.actorName, 160) || "Equipe",
        responsibleUserId: params.actorUserId ?? null,
        occurredAt: new Date(nowIso),
        idempotencyKey: revKey,
        isAccounted: true,
        notes: encodeLossNotesMeta(revMeta),
      })
      .returning();

    await recalculatePgOrderCostSnapshot(tx, orig.orderId);

    return {
      success: true,
      originalRecord: normalizeLossRecordForClient(updatedOrig),
      reversalRecord: normalizeLossRecordForClient(revInserted),
      stockRestored,
      alreadyReversed: false,
    };
  });
}

async function listLossesFirebase(
  db: any,
  params: { orderId?: string; limit?: number }
): Promise<ProductionLossEntryView[]> {
  const maxRows = Math.min(Math.max(1, Number(params.limit || 200)), 500);
  const col = db.collection("production_losses_reworks");
  const snap = params.orderId
    ? await col.where("orderId", "==", params.orderId).get()
    : await col.limit(maxRows).get();

  const docs = (snap?.docs || []).map((doc: any) =>
    normalizeLossRecordForClient({ id: doc.id, ...(doc.data() || {}) })
  );
  docs.sort((a: ProductionLossEntryView, b: ProductionLossEntryView) =>
    String(b.occurredAt || "").localeCompare(String(a.occurredAt || ""))
  );
  return docs.slice(0, maxRows);
}

async function registerLossesFirebase(
  db: any,
  params: RegisterLossBatchParams
): Promise<RegisterLossBatchResult> {
  const orderRef = db.collection("orders").doc(params.orderId);
  const orderSnap = await orderRef.get();
  if (!orderSnap.exists) {
    const err = new Error(`Pedido '${params.orderId}' não encontrado.`) as any;
    err.statusCode = 404;
    throw err;
  }
  const orderData = orderSnap.data() || {};
  const companyId = params.companyId || orderData.companyId || "madrinha";
  const orderCode = String(orderData.code || params.orderId);
  const defaultLaborPerMin = await resolveLaborRatePerMinuteFirebase(db);

  const records: ProductionLossEntryView[] = [];
  let alreadyAccountedCount = 0;
  let createdCount = 0;
  let stockMovementsCreated = 0;
  let maintenanceRecordsCreated = 0;
  let totalAddedCost = 0;

  for (let idx = 0; idx < params.entries.length; idx++) {
    const entry = params.entries[idx];
    validateLossEntry(entry, idx);
    const idempotencyKey = buildEntryIdempotencyKey(
      params.orderId,
      entry,
      idx,
      params.batchIdempotencyKey
    );

    const existingSnap = await db
      .collection("production_losses_reworks")
      .where("idempotencyKey", "==", idempotencyKey)
      .limit(1)
      .get();

    if (!existingSnap.empty) {
      alreadyAccountedCount += 1;
      const d = existingSnap.docs[0];
      records.push(normalizeLossRecordForClient({ id: d.id, ...(d.data() || {}) }));
      continue;
    }

    const typeMeta = getProductionLossTypeMeta(entry.lossType);
    const dbRecordKind = mapLossTypeToDbRecordKind(entry.lossType);
    const occurred = resolveOccurredIso(entry.occurredDate);
    const entryUnit = normalizeLossUnitForDb(entry.unit);
    const qtyNum = Math.max(0, Number(entry.quantity));

    let insumoId: string | null = null;
    let insumoCollection: "insumos" | "componentes" = "insumos";
    let equipmentId: string | null = null;
    let stockMovementId: string | null = null;
    let stockUnit: string | undefined;
    let stockDeductedQty = 0;
    let alreadyStockAccounted = false;
    let equipmentMaintenanceId: string | undefined;
    let resolvedUnitCost =
      entry.unitCost !== undefined ? Math.max(0, Number(entry.unitCost)) : 0;
    let resolvedItemName = sanitizeText(entry.itemName, 200) || typeMeta.label;
    let resolvedItemCode = sanitizeText(entry.itemCode, 80) || undefined;
    let additionalMinutes = Math.max(0, Number(entry.additionalMinutes || 0));

    const shouldLinkInsumo =
      Boolean(entry.itemId) &&
      (entry.lossType === "material_loss" ||
        entry.lossType === "component_loss" ||
        entry.lossType === "rework");

    if (shouldLinkInsumo && entry.itemId) {
      let matSnap = await db.collection("insumos").doc(entry.itemId).get();
      if (!matSnap.exists) {
        matSnap = await db.collection("componentes").doc(entry.itemId).get();
        if (matSnap.exists) insumoCollection = "componentes";
      }
      if (!matSnap.exists) {
        const err = new Error(
          `Material '${entry.itemId}' não encontrado no cadastro de estoque.`
        ) as any;
        err.statusCode = 404;
        throw err;
      }
      const matData = matSnap.data() || {};
      insumoId = matSnap.id;
      resolvedItemName = resolvedItemName || String(matData.name || "Material");
      resolvedItemCode = resolvedItemCode || (matData.code ? String(matData.code) : undefined);
      stockUnit = normalizeLossUnitForDb(matData.unit || "unid");

      const pkgMult =
        entry.packageMultiplier && entry.packageMultiplier > 0
          ? entry.packageMultiplier
          : Number(matData.quantityPerPackage || matData.packageQuantity || 0) || undefined;

      const conv = resolveLossUnitConversion({
        lossType: entry.lossType,
        quantity: qtyNum,
        entryUnit,
        stockUnit,
        packageMultiplier: pkgMult,
      });
      stockDeductedQty = conv.stockQty;

      if (entry.unitCost === undefined) {
        const baseCost = Number(matData.unitCost ?? matData.costPrice ?? matData.unitValue ?? 0);
        resolvedUnitCost = roundDecimalPrecision(baseCost * conv.factorToBase, 6);
      }

      const linkMovId = sanitizeText(entry.linkExistingMovementId, 160);
      if (linkMovId) {
        stockMovementId = linkMovId;
        alreadyStockAccounted = true;
      } else if (conv.stockQty > 0) {
        const prevQty = Number(matData.quantity || 0);
        const nextQty = Math.max(0, roundDecimalPrecision(prevQty - conv.stockQty, 6));
        const { totalCost: lineTotal } = calculateLossLineTotal(qtyNum, resolvedUnitCost);
        const mvId = `loss_mv_${crypto.randomBytes(6).toString("hex")}`;
        const movCol = insumoCollection === "componentes" ? "componente_movements" : "insumo_movements";

        await db.collection(insumoCollection).doc(insumoId!).set(
          {
            quantity: nextQty,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        await db.collection(movCol).doc(mvId).set({
          companyId,
          insumoId,
          orderId: params.orderId,
          orderCode,
          type: "saida",
          movementCategory: "perda",
          quantity: conv.stockQty,
          previousQuantity: prevQty,
          newQuantity: nextQty,
          unit: stockUnit,
          unitCostSnapshot: Number(matData.unitCost ?? matData.costPrice ?? 0),
          totalCostSnapshot: lineTotal,
          origin: `perda:${entry.lossType}`,
          reason: sanitizeText(entry.reason, 400),
          idempotencyKey: `loss_mv:${idempotencyKey}`,
          actorUserId: params.actorUserId || params.actorName,
          collection: insumoCollection,
          createdAt: new Date().toISOString(),
        });
        stockMovementId = mvId;
        stockMovementsCreated += 1;
      }
    } else if (entry.lossType === "additional_time") {
      const conv = resolveLossUnitConversion({
        lossType: "additional_time",
        quantity: qtyNum,
        entryUnit,
      });
      additionalMinutes = conv.additionalMinutes;
      if (entry.unitCost === undefined) {
        const perMin =
          entry.laborRatePerMinute && entry.laborRatePerMinute > 0
            ? Number(entry.laborRatePerMinute)
            : defaultLaborPerMin;
        resolvedUnitCost = entryUnit === "horas" ? roundDecimalPrecision(perMin * 60, 6) : perMin;
      }
    } else if (
      entry.itemId &&
      (entry.lossType === "equipment_usage" || entry.lossType === "machine_damage")
    ) {
      const eqRef = db.collection("equipamentos").doc(entry.itemId);
      const eqSnap = await eqRef.get();
      if (!eqSnap.exists) {
        const err = new Error(`Equipamento '${entry.itemId}' não encontrado.`) as any;
        err.statusCode = 404;
        throw err;
      }
      const eqData = eqSnap.data() || {};
      equipmentId = eqSnap.id;
      resolvedItemName = resolvedItemName || String(eqData.name || "Equipamento");
      resolvedItemCode = resolvedItemCode || (eqData.code ? String(eqData.code) : undefined);

      const metrics = calculateEquipmentMetrics(eqData);
      if (entry.lossType === "equipment_usage" && entry.unitCost === undefined) {
        resolvedUnitCost = metrics.totalRatePerUnit;
      } else if (entry.lossType === "machine_damage" && entry.unitCost === undefined) {
        if (entry.damageCategory === "baixa_patrimonial") {
          resolvedUnitCost = Math.max(
            0,
            roundDecimalPrecision(metrics.acquisitionValue - metrics.amortizedWearValue, 2)
          );
        } else if (entry.damageCategory === "utilizacao") {
          resolvedUnitCost = metrics.totalRatePerUnit;
        } else {
          resolvedUnitCost = Number(eqData.maintenanceEstimatedCost || 0);
        }
      }

      if (entry.lossType === "machine_damage") {
        const damageCat: MachineDamageCategory = entry.damageCategory || "reparo";
        const { monetaryImpact: dmgCost } = calculateLossLineTotal(qtyNum, resolvedUnitCost);
        const maintId = `loss_mnt_${crypto.randomBytes(6).toString("hex")}`;
        const prevHistory = Array.isArray(eqData.maintenanceHistory)
          ? eqData.maintenanceHistory
          : [];
        const newMaintEntry = {
          id: maintId,
          date: occurred.dateKey,
          usageAtMaintenance: Number(eqData.accumulatedUsage || 0),
          cost: damageCat === "utilizacao" ? 0 : dmgCost,
          maintenanceType: damageCat === "baixa_patrimonial" ? "emergencial" : "corretiva",
          damageCategory: damageCat,
          orderId: params.orderId,
          orderCode,
          notes: `[Pedido ${orderCode} | ${damageCat}] ${sanitizeText(entry.reason, 350)}`,
          performedBy: sanitizeText(params.actorName, 160),
          createdAt: new Date().toISOString(),
        };
        const targetStatus =
          damageCat === "baixa_patrimonial"
            ? "inoperante"
            : entry.setEquipmentStatus || eqData.status || "disponivel";

        await eqRef.set(
          {
            maintenanceHistory: [...prevHistory, newMaintEntry].slice(-200),
            status: targetStatus,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
        equipmentMaintenanceId = maintId;
        maintenanceRecordsCreated += 1;
      }
    }

    const { totalCost, monetaryImpact } =
      entry.totalCost !== undefined && Number.isFinite(Number(entry.totalCost))
        ? {
            totalCost: roundDecimalPrecision(Math.max(0, Number(entry.totalCost)), 6),
            monetaryImpact: roundDecimalPrecision(Math.max(0, Number(entry.totalCost)), 2),
          }
        : calculateLossLineTotal(qtyNum, resolvedUnitCost);

    const lossId = `loss_${crypto.randomBytes(8).toString("hex")}`;
    const meta: LossNotesMeta = {
      lossType: entry.lossType,
      itemName: resolvedItemName,
      itemCode: resolvedItemCode,
      orderCode,
      productLabel: sanitizeText(entry.productLabel, 200) || undefined,
      unitLabel: sanitizeText(entry.unitLabel, 120) || undefined,
      occurredDate: occurred.dateKey,
      damageCategory: entry.damageCategory,
      packageMultiplier: entry.packageMultiplier,
      stockUnit,
      stockDeductedQty: stockDeductedQty > 0 ? stockDeductedQty : undefined,
      linkExistingMovementId: sanitizeText(entry.linkExistingMovementId, 160) || undefined,
      alreadyStockAccounted,
      equipmentMaintenanceId,
      setEquipmentStatus: entry.setEquipmentStatus ?? null,
      userNotes: sanitizeText(entry.notes, 600) || undefined,
    };

    const docData = {
      companyId,
      orderId: params.orderId,
      orderCode,
      orderItemId: entry.orderItemId ?? null,
      orderItemUnitId: entry.orderItemUnitId ?? null,
      recordKind: dbRecordKind,
      lossType: entry.lossType,
      itemName: resolvedItemName,
      itemCode: resolvedItemCode ?? null,
      insumoId,
      insumoCollection: insumoId ? insumoCollection : null,
      equipmentId,
      stockMovementId,
      quantity: roundDecimalPrecision(qtyNum, 6),
      unit: entryUnit,
      additionalMinutes: roundDecimalPrecision(additionalMinutes, 6),
      unitCostSnapshot: roundDecimalPrecision(resolvedUnitCost, 6),
      totalCost,
      monetaryImpact,
      reason: sanitizeText(entry.reason, 400),
      responsibleName: sanitizeText(params.actorName, 160) || "Equipe",
      responsibleUserId: params.actorUserId ?? null,
      occurredAt: occurred.iso,
      occurredDate: occurred.dateKey,
      idempotencyKey,
      isAccounted: true,
      alreadyStockAccounted,
      damageCategory: entry.damageCategory ?? null,
      stockUnit: stockUnit ?? null,
      stockDeductedQty: stockDeductedQty > 0 ? stockDeductedQty : 0,
      equipmentMaintenanceId: equipmentMaintenanceId ?? null,
      notes: encodeLossNotesMeta(meta),
      isReversal: false,
      isReversed: false,
      createdAt: new Date().toISOString(),
    };

    await db.collection("production_losses_reworks").doc(lossId).set(docData);
    createdCount += 1;
    totalAddedCost += totalCost;
    records.push(normalizeLossRecordForClient({ id: lossId, ...docData }));
  }

  return {
    success: true,
    records,
    alreadyAccountedCount,
    createdCount,
    stockMovementsCreated,
    maintenanceRecordsCreated,
    totalAddedCost: roundDecimalPrecision(totalAddedCost, 2),
  };
}

async function reverseLossFirebase(
  db: any,
  params: ReverseLossParams
): Promise<ReverseLossResult> {
  const cleanReason = sanitizeText(params.reason, 400);
  if (!cleanReason) {
    const err = new Error("Informe o motivo do estorno.") as any;
    err.statusCode = 400;
    throw err;
  }

  const origRef = db.collection("production_losses_reworks").doc(params.lossId);
  const origSnap = await origRef.get();
  if (!origSnap.exists) {
    const err = new Error("Registro de perda não encontrado.") as any;
    err.statusCode = 404;
    throw err;
  }
  const origData = origSnap.data() || {};
  const origMeta = decodeLossNotesMeta(origData.notes);

  if (origData.isReversal || origMeta.isReversal) {
    const err = new Error("Não é permitido estornar um movimento de estorno.") as any;
    err.statusCode = 400;
    throw err;
  }

  const revKey = sanitizeText(params.idempotencyKey, 160) || `rev:${params.lossId}`;
  const existingRevSnap = await db
    .collection("production_losses_reworks")
    .where("idempotencyKey", "==", revKey)
    .limit(1)
    .get();

  if (!existingRevSnap.empty || origData.isReversed || origMeta.isReversed) {
    const revDoc = !existingRevSnap.empty ? existingRevSnap.docs[0] : origSnap;
    return {
      success: true,
      originalRecord: normalizeLossRecordForClient({ id: origSnap.id, ...origData }),
      reversalRecord: normalizeLossRecordForClient({ id: revDoc.id, ...(revDoc.data() || {}) }),
      stockRestored: false,
      alreadyReversed: true,
    };
  }

  let stockRestored = false;
  let reversalMvId: string | null = null;
  const shouldRestoreStock =
    params.restoreStock !== false &&
    Boolean(origData.insumoId) &&
    Boolean(origData.stockMovementId) &&
    !origData.alreadyStockAccounted &&
    !origMeta.alreadyStockAccounted;

  if (shouldRestoreStock && origData.insumoId) {
    const colName = origData.insumoCollection === "componentes" ? "componentes" : "insumos";
    const matRef = db.collection(colName).doc(origData.insumoId);
    const matSnap = await matRef.get();
    if (matSnap.exists) {
      const matData = matSnap.data() || {};
      const qtyToRestore =
        Number(origData.stockDeductedQty || origMeta.stockDeductedQty || 0) > 0
          ? Number(origData.stockDeductedQty || origMeta.stockDeductedQty)
          : Number(origData.quantity || 0);
      const prevQty = Number(matData.quantity || 0);
      const nextQty = roundDecimalPrecision(prevQty + qtyToRestore, 6);
      await matRef.set({ quantity: nextQty, updatedAt: new Date().toISOString() }, { merge: true });

      const movCol = colName === "componentes" ? "componente_movements" : "insumo_movements";
      const mvId = `loss_rev_mv_${crypto.randomBytes(6).toString("hex")}`;
      const reversalStockUnitCost =
        qtyToRestore > 0
          ? roundDecimalPrecision(Number(origData.totalCost || 0) / qtyToRestore, 6)
          : Number(origData.unitCostSnapshot || 0);
      await db.collection(movCol).doc(mvId).set({
        companyId: origData.companyId || "madrinha",
        insumoId: origData.insumoId,
        orderId: origData.orderId,
        type: "entrada",
        movementCategory: "recuperacao",
        quantity: qtyToRestore,
        previousQuantity: prevQty,
        newQuantity: nextQty,
        unit: origData.stockUnit || matData.unit || "unid",
        unitCostSnapshot: reversalStockUnitCost,
        totalCostSnapshot: Number(origData.totalCost || 0),
        origin: "estorno_perda",
        reason: cleanReason,
        idempotencyKey: `loss_rev_mv:${revKey}`,
        actorUserId: params.actorUserId || params.actorName,
        createdAt: new Date().toISOString(),
      });
      reversalMvId = mvId;
      stockRestored = true;
    }
  }

  const nowIso = new Date().toISOString();
  const updatedOrigMeta: LossNotesMeta = {
    ...origMeta,
    isReversed: true,
    reversedById: revKey,
    reversedAt: nowIso,
    reversalReason: cleanReason,
  };
  await origRef.set(
    {
      isReversed: true,
      reversedById: revKey,
      reversedAt: nowIso,
      reversalReason: cleanReason,
      notes: encodeLossNotesMeta(updatedOrigMeta),
      updatedAt: nowIso,
    },
    { merge: true }
  );

  const revId = `loss_rev_${crypto.randomBytes(6).toString("hex")}`;
  const revMeta: LossNotesMeta = {
    lossType: origData.lossType || origMeta.lossType || origData.recordKind,
    itemName: `[ESTORNO] ${origData.itemName || origMeta.itemName || origData.recordKind}`,
    itemCode: origData.itemCode || origMeta.itemCode,
    orderCode: origData.orderCode || origMeta.orderCode,
    occurredDate: nowIso.slice(0, 10),
    stockUnit: origData.stockUnit || origMeta.stockUnit,
    stockDeductedQty: stockRestored ? Number(origData.stockDeductedQty || origMeta.stockDeductedQty || 0) : undefined,
    isReversal: true,
    reversalOfId: origSnap.id,
    userNotes: cleanReason,
  };
  const revDocData = {
    ...origData,
    stockMovementId: reversalMvId,
    reason: `Estorno: ${cleanReason}`,
    responsibleName: sanitizeText(params.actorName, 160) || "Equipe",
    responsibleUserId: params.actorUserId ?? null,
    occurredAt: nowIso,
    occurredDate: nowIso.slice(0, 10),
    idempotencyKey: revKey,
    isReversal: true,
    reversalOfId: origSnap.id,
    isReversed: false,
    notes: encodeLossNotesMeta(revMeta),
    createdAt: nowIso,
  };
  await db.collection("production_losses_reworks").doc(revId).set(revDocData);

  return {
    success: true,
    originalRecord: normalizeLossRecordForClient({
      id: origSnap.id,
      ...origData,
      isReversed: true,
      reversedById: revKey,
      reversedAt: nowIso,
      reversalReason: cleanReason,
      notes: encodeLossNotesMeta(updatedOrigMeta),
    }),
    reversalRecord: normalizeLossRecordForClient({ id: revId, ...revDocData }),
    stockRestored,
    alreadyReversed: false,
  };
}

export async function listProductionLosses(params: {
  orderId?: string;
  limit?: number;
  overridePostgresDb?: PostgresDatabase;
  overrideFirebaseDb?: any;
}): Promise<ProductionLossEntryView[]> {
  if (params.overridePostgresDb) {
    return listLossesPostgres(params.overridePostgresDb, params);
  }
  if (params.overrideFirebaseDb) {
    return listLossesFirebase(params.overrideFirebaseDb, params);
  }
  const mode = getActiveDataSourceMode();
  if (mode === "postgres") {
    const pgDb = getPostgresDb();
    if (!pgDb) throw new Error("PostgreSQL não configurado neste ambiente.");
    return listLossesPostgres(pgDb, params);
  }
  return listLossesFirebase(getActiveDb(), params);
}

export async function registerProductionLossesBatch(
  params: RegisterLossBatchParams & {
    overridePostgresDb?: PostgresDatabase;
    overrideFirebaseDb?: any;
  }
): Promise<RegisterLossBatchResult> {
  if (!Array.isArray(params.entries) || params.entries.length === 0) {
    const err = new Error("Inclua ao menos uma perda na lista antes de registrar.") as any;
    err.statusCode = 400;
    throw err;
  }
  if (params.entries.length > 50) {
    const err = new Error("Limite máximo de 50 perdas por lote.") as any;
    err.statusCode = 400;
    throw err;
  }
  if (params.overridePostgresDb) {
    return registerLossesPostgres(params.overridePostgresDb, params);
  }
  if (params.overrideFirebaseDb) {
    return registerLossesFirebase(params.overrideFirebaseDb, params);
  }
  const mode = getActiveDataSourceMode();
  if (mode === "postgres") {
    const pgDb = getPostgresDb();
    if (!pgDb) throw new Error("PostgreSQL não configurado neste ambiente.");
    return registerLossesPostgres(pgDb, params);
  }
  return registerLossesFirebase(getActiveDb(), params);
}

export async function reverseProductionLoss(
  params: ReverseLossParams & {
    overridePostgresDb?: PostgresDatabase;
    overrideFirebaseDb?: any;
  }
): Promise<ReverseLossResult> {
  if (params.overridePostgresDb) {
    return reverseLossPostgres(params.overridePostgresDb, params);
  }
  if (params.overrideFirebaseDb) {
    return reverseLossFirebase(params.overrideFirebaseDb, params);
  }
  const mode = getActiveDataSourceMode();
  if (mode === "postgres") {
    const pgDb = getPostgresDb();
    if (!pgDb) throw new Error("PostgreSQL não configurado neste ambiente.");
    return reverseLossPostgres(pgDb, params);
  }
  return reverseLossFirebase(getActiveDb(), params);
}
