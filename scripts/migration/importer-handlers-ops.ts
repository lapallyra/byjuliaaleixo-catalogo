import { eq } from "drizzle-orm";
import * as schema from "../../apps/api/src/db/schema.js";
import {
  asArray,
  asBoolean,
  asFiniteNumber,
  asInteger,
  asNullableString,
  asRecord,
  asString,
  deterministicUuid,
  normalizeEmail,
  sha256Hex,
  toCost6,
  toDateStr,
  toMoney,
  toNullableCost6,
  toNullablePgDate,
  toPgDate,
} from "./helpers.js";
import {
  addChildCount,
  createEmptyResult,
  type AnyMigrationDb,
  type MigrationRuntimeContext,
  type SourceHandlerResult,
} from "./importer-context.js";

const VALID_UNIT_GENDERS = new Set(["feminino", "masculino", "unclassified"]);
const VALID_PERS_SCOPES = new Set(["individual", "collective", "selected_units"]);
const VALID_LOSS_KINDS = new Set([
  "material_loss",
  "component_loss",
  "additional_time",
  "equipment_usage",
  "rework",
  "machine_damage",
]);
const VALID_BATCH_STATUS = new Set(["aberto", "em_producao", "em_separacao", "concluido"]);
const VALID_PO_STATUS = new Set(["pendente", "comprado", "recebido", "cancelado"]);
const VALID_STOCK_MV_TYPES = new Set(["entrada", "saida", "ajuste"]);
const VALID_STOCK_MV_CATS = new Set([
  "entrada",
  "saida",
  "ajuste",
  "reserva",
  "liberacao_reserva",
  "consumo",
  "recuperacao",
  "perda",
]);
const VALID_FINANCE_TYPES = new Set(["revenue", "expense", "receivable", "discount", "refund"]);
const VALID_FINANCE_STATUS = new Set(["paid", "pending", "partial", "cancelled"]);
const VALID_RECON_STATUS = new Set(["pending_review", "resolved", "dismissed"]);
const VALID_TG_DEDUP_STATUS = new Set(["sending", "sent", "error"]);

export async function migratePersonalizationFiles(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("personalization_files");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const fileId = asString(d.fileId, doc.record.id);
    const id = deterministicUuid("personalization_files", fileId);
    const rawStoragePath = asNullableString(d.storagePath ?? d.path);
    const storageMatch = ctx.findStorageMatch(rawStoragePath, fileId);
    if (storageMatch) ctx.storageMetadataReferenced += 1;

    const storagePath = rawStoragePath ?? storageMatch?.name ?? `sales_personalization/${fileId}`;
    const storageBucket = asString(d.storageBucket, "private-personalization");
    const contentType = asString(d.contentType ?? storageMatch?.contentType, "image/png");
    const ext = asString(d.ext, contentType.includes("svg") ? "svg" : contentType.includes("pdf") ? "pdf" : "png");
    const sizeBytes = Math.max(0, asInteger(d.sizeBytes ?? d.size ?? storageMatch?.sizeBytes, 0));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.personalizationFiles)
        .values({
          id,
          fileId,
          legacyFirebaseId: doc.record.id,
          storageBucket,
          storagePath,
          contentType,
          ext,
          sizeBytes,
          preservesAlpha: asBoolean(d.preservesAlpha, true),
          sessionIdHash: asString(d.sessionIdHash, sha256Hex(`legacy-session:${fileId}`)),
          status: asString(d.status, "attached"),
          createdAt,
          updatedAt,
          expiresAt: toNullablePgDate(d.expiresAt),
        })
        .onConflictDoUpdate({
          target: schema.personalizationFiles.fileId,
          set: {
            legacyFirebaseId: doc.record.id,
            storageBucket,
            storagePath,
            contentType,
            ext,
            sizeBytes,
            status: asString(d.status, "attached"),
            updatedAt,
            expiresAt: toNullablePgDate(d.expiresAt),
          },
        });
    }

    ctx.fileIdToPersonalizationFileUuid.set(fileId, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "personalization_files",
      firebaseDocId: doc.record.id,
      postgresTable: "personalization_files",
      postgresRecordId: id,
      legacyCode: fileId,
      metadata: { storagePath, sha256: storageMatch?.sha256 ?? null },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateOrders(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("orders");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "orders",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const legacyCustomerId = asNullableString(d.customerId ?? asRecord(d.customer).id);
    const customerId = ctx.getMappedId("customers", legacyCustomerId);
    if (!customerId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "orders",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Pedido referencia customerId ausente ou quarentenado ("${legacyCustomerId ?? ""}").`,
        resolution: "Pedido quarentenado no relatório de conferência com snapshot integral preservado.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const totalNum = asFiniteNumber(d.total ?? d.totalAmount);
    if (totalNum === null || totalNum < 0) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: "orders",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Valor total do pedido inválido ou negativo ("${String(d.total)}").`,
        resolution: "Pedido quarentenado para revisão financeira manual.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const paidAmountNum = Math.max(0, asFiniteNumber(d.paidAmount) ?? 0);
    const remainingNum = Math.max(0, asFiniteNumber(d.remainingAmount) ?? Math.max(0, totalNum - paidAmountNum));
    const orderCode = asString(d.orderCode ?? d.code, `MD-${doc.record.id.slice(0, 8).toUpperCase()}`);
    const id = deterministicUuid("orders", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    const customerSnapshotRaw = asRecord(d.customerSnapshot ?? d.customer);
    const customerSnapshot =
      Object.keys(customerSnapshotRaw).length > 0
        ? customerSnapshotRaw
        : {
            id: legacyCustomerId,
            name: asString(d.customerName, "Cliente"),
            phone: asNullableString(d.customerPhone),
            email: normalizeEmail(d.customerEmail),
          };

    const idempotencyKeyHash = asNullableString(d.idempotencyKeyHash)
      ? asNullableString(d.idempotencyKeyHash)
      : d.idempotencyKey
      ? sha256Hex(asString(d.idempotencyKey))
      : null;

    if (!ctx.dryRun) {
      await tx
        .insert(schema.orders)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          orderCode,
          companyId,
          customerId,
          operationType: asString(d.operationType, "sale"),
          source: asString(d.source, "catalog"),
          status: asString(d.status, "novo pedido"),
          paymentStatus: asString(d.paymentStatus, "pending"),
          paymentMode: asNullableString(d.paymentMode),
          paymentModality: asNullableString(d.paymentModality),
          paymentMethod: asNullableString(d.paymentMethod),
          deliveryType: asString(d.deliveryType, "retirada"),
          deliveryStatus: asNullableString(d.deliveryStatus),
          approvalStatus: asNullableString(d.approvalStatus) ?? "pending",
          productionStage: asNullableString(d.productionStage),
          currentVersion: Math.max(1, asInteger(d.currentVersion, 1)),
          priority: asString(d.priority, "normal"),
          isWholesale: asBoolean(d.isWholesale, false),
          isEmergency: asBoolean(d.isEmergency, false),
          subtotal: toMoney(Math.max(0, asFiniteNumber(d.subtotal) ?? totalNum)),
          discount: toMoney(Math.max(0, asFiniteNumber(d.discount) ?? 0)),
          shippingCost: toMoney(Math.max(0, asFiniteNumber(d.shippingCost) ?? 0)),
          pickupFee: toMoney(Math.max(0, asFiniteNumber(d.pickupFee) ?? 0)),
          marketplaceTax: toMoney(Math.max(0, asFiniteNumber(d.marketplaceTax) ?? 0)),
          total: toMoney(totalNum),
          paidAmount: toMoney(paidAmountNum),
          remainingAmount: toMoney(remainingNum),
          pendingBalanceAmount: toMoney(Math.max(0, asFiniteNumber(d.pendingBalanceAmount) ?? 0)),
          consolidatedTotal: toMoney(Math.max(0, asFiniteNumber(d.consolidatedTotal) ?? totalNum)),
          deliveryDate: toDateStr(d.deliveryDate) ?? asString(d.deliveryDate, ""),
          estimatedDelivery: toDateStr(d.estimatedDelivery),
          originalDeliveryDate: toDateStr(d.originalDeliveryDate),
          isDeliveryRescheduled: asBoolean(d.isDeliveryRescheduled, false),
          deliveryRescheduledCount: Math.max(0, asInteger(d.deliveryRescheduledCount, 0)),
          retiradaDate: toDateStr(d.retiradaDate),
          retiradaTime: asNullableString(d.retiradaTime),
          productionDate: toDateStr(d.productionDate),
          estimatedProductionDays: d.estimatedProductionDays ? asInteger(d.estimatedProductionDays) : null,
          customerSnapshot,
          observations: asString(d.observations, ""),
          customerObservations: asNullableString(d.customerObservations),
          internalObservations: asNullableString(d.internalObservations),
          couponCode: asNullableString(d.couponCode),
          roulettePrize: asNullableString(d.roulettePrize),
          idempotencyKeyHash,
          reviewToken: asNullableString(d.reviewToken),
          trackingToken: asNullableString(d.trackingToken),
          remainingPaymentSlug: asNullableString(d.remainingPaymentSlug),
          mpPreferenceId: asNullableString(d.mpPreferenceId),
          mpPaymentId: asNullableString(d.mpPaymentId),
          mpCollectorId: asNullableString(d.mpCollectorId),
          mpPixPaymentId: asNullableString(d.mpPixPaymentId),
          legacyDataSnapshot: d,
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.orders.legacyFirebaseId,
          set: {
            status: asString(d.status, "novo pedido"),
            paymentStatus: asString(d.paymentStatus, "pending"),
            productionStage: asNullableString(d.productionStage),
            currentVersion: Math.max(1, asInteger(d.currentVersion, 1)),
            priority: asString(d.priority, "normal"),
            subtotal: toMoney(Math.max(0, asFiniteNumber(d.subtotal) ?? totalNum)),
            discount: toMoney(Math.max(0, asFiniteNumber(d.discount) ?? 0)),
            total: toMoney(totalNum),
            paidAmount: toMoney(paidAmountNum),
            remainingAmount: toMoney(remainingNum),
            deliveryDate: toDateStr(d.deliveryDate) ?? asString(d.deliveryDate, ""),
            isDeliveryRescheduled: asBoolean(d.isDeliveryRescheduled, false),
            deliveryRescheduledCount: Math.max(0, asInteger(d.deliveryRescheduledCount, 0)),
            legacyDataSnapshot: d,
            updatedAt,
          },
        });

      // Limpar e recriar tabelas filhas idempotentemente dentro da mesma transação
      await tx.delete(schema.productionLossesReworks).where(eq(schema.productionLossesReworks.orderId, id));
      await tx.delete(schema.orderItems).where(eq(schema.orderItems.orderId, id));
      await tx.delete(schema.orderProductionStages).where(eq(schema.orderProductionStages.orderId, id));
      await tx.delete(schema.orderDeliveryReschedules).where(eq(schema.orderDeliveryReschedules.orderId, id));
      await tx.delete(schema.orderEquipmentUsages).where(eq(schema.orderEquipmentUsages.orderId, id));
      await tx.delete(schema.orderPayments).where(eq(schema.orderPayments.orderId, id));

      const itemUuidByIndex = new Map<number, string>();
      const unitUuidByItemAndUnitIndex = new Map<string, string>();

      const items = asArray<Record<string, unknown>>(d.items);
      for (let idx = 0; idx < items.length; idx += 1) {
        const it = asRecord(items[idx]);
        const itemId = deterministicUuid("order_items", `${id}:item:${idx}`);
        itemUuidByIndex.set(idx, itemId);
        const legacyProductId = asNullableString(it.productId ?? it.id);
        const productId = ctx.getMappedId("products", legacyProductId);
        const quantity = Math.max(1, asInteger(it.quantity, 1));
        const baseUnitPrice = Math.max(0, asFiniteNumber(it.baseUnitPrice ?? it.unitPrice ?? it.price) ?? 0);
        const addonsTotal = Math.max(0, asFiniteNumber(it.addonsTotal) ?? 0);
        const totalItem = Math.max(0, asFiniteNumber(it.totalItem ?? it.total) ?? baseUnitPrice * quantity + addonsTotal);

        await tx.insert(schema.orderItems).values({
          id: itemId,
          orderId: id,
          productId,
          legacyProductId,
          lineIndex: idx,
          productCodeSnapshot: asString(it.productCode ?? it.code, ""),
          productNameSnapshot: asString(it.productName ?? it.name, `Item ${idx + 1}`),
          productTypeSnapshot: asNullableString(it.productType),
          productSnapshot: it,
          quantity,
          baseUnitPrice: toMoney(baseUnitPrice),
          addonsTotal: toMoney(addonsTotal),
          totalItem: toMoney(totalItem),
          appliedWholesaleTierLabel: asNullableString(it.appliedWholesaleTierLabel),
          variationKey: asNullableString(it.variationKey),
          selectedVariationsSnapshot: it.selectedVariations ? asArray<Record<string, unknown>>(it.selectedVariations) : null,
          selectedAddonsSnapshot: it.selectedAddons ? asArray<Record<string, unknown>>(it.selectedAddons) : null,
          isCustomerSuppliedService: asBoolean(it.isCustomerSuppliedService, false),
          customerSuppliedProductName: asNullableString(it.customerSuppliedProductName),
          observations: asNullableString(it.observations),
          productionStatus: asNullableString(it.productionStatus),
          createdAt,
          updatedAt,
        });
        addChildCount(result, "order_items");

        // Unidades granulares do item (1..quantity)
        const rawUnits = asArray<Record<string, unknown>>(it.units);
        const unitsCount = Math.max(quantity, rawUnits.length);
        for (let uIdx = 1; uIdx <= unitsCount; uIdx += 1) {
          const uRaw = asRecord(rawUnits[uIdx - 1]);
          const unitId = deterministicUuid("order_item_units", `${itemId}:u:${uIdx}`);
          unitUuidByItemAndUnitIndex.set(`${idx}:${uIdx}`, unitId);
          const rawGender = asString(uRaw.gender, "unclassified").toLowerCase();
          const gender = VALID_UNIT_GENDERS.has(rawGender) ? rawGender : "unclassified";
          const selVarRaw = uRaw.selectedVariations ? asRecord(uRaw.selectedVariations) : null;
          const selVar = selVarRaw
            ? Object.fromEntries(Object.entries(selVarRaw).map(([k, v]) => [k, asString(v)]))
            : null;

          await tx.insert(schema.orderItemUnits).values({
            id: unitId,
            orderId: id,
            orderItemId: itemId,
            unitIndex: uIdx,
            unitCode: asNullableString(uRaw.unitCode) ?? `${orderCode}-${idx + 1}-${uIdx}`,
            label: asString(uRaw.label, `Unidade ${uIdx}`),
            gender,
            genderConfirmed: asBoolean(uRaw.genderConfirmed, false),
            variationLabel: asNullableString(uRaw.variationLabel),
            selectedVariationsSnapshot: selVar,
            checklistCompleted: asBoolean(uRaw.checklistCompleted, false),
            checklistLocked: asBoolean(uRaw.checklistLocked, false),
            completedAt: toNullablePgDate(uRaw.completedAt),
            completedBy: asNullableString(uRaw.completedBy),
            productionStage: asNullableString(uRaw.productionStage),
            notes: asNullableString(uRaw.notes),
            createdAt,
            updatedAt,
          });
          addChildCount(result, "order_item_units");
        }

        // Personalizações (individual / collective / selected_units) + links com unidades
        const rawPers = asArray<Record<string, unknown>>(it.personalizations);
        for (let pIdx = 0; pIdx < rawPers.length; pIdx += 1) {
          const p = asRecord(rawPers[pIdx]);
          const persId = deterministicUuid("order_item_personalizations", `${itemId}:p:${pIdx}`);
          const rawScope = asString(p.applicationScope ?? p.scope, "collective").toLowerCase();
          const applicationScope = VALID_PERS_SCOPES.has(rawScope) ? rawScope : "collective";
          const rawFileId = asNullableString(p.fileId);
          const fileUuid =
            (rawFileId ? ctx.fileIdToPersonalizationFileUuid.get(rawFileId) : undefined) ??
            ctx.getMappedId("personalization_files", rawFileId) ??
            null;

          await tx.insert(schema.orderItemPersonalizations).values({
            id: persId,
            orderId: id,
            orderItemId: itemId,
            applicationScope,
            groupTitle: asNullableString(p.groupTitle),
            fieldKey: asString(p.fieldKey ?? p.key, `field_${pIdx + 1}`),
            fieldType: asString(p.fieldType ?? p.type, fileUuid ? "image" : "text"),
            label: asString(p.label, `Personalização ${pIdx + 1}`),
            textValue: asNullableString(p.textValue ?? p.value),
            fileId: fileUuid,
            fileUrlSnapshot: asNullableString(p.fileUrl ?? p.fileUrlSnapshot),
            notes: asNullableString(p.notes),
            displayOrder: pIdx,
            createdAt,
            updatedAt,
          });
          addChildCount(result, "order_item_personalizations");

          const unitTargets = asArray<unknown>(p.unitIndices ?? p.unitLinks);
          const linkedUnits = new Set<string>();
          for (const target of unitTargets) {
            const targetIdx =
              typeof target === "number"
                ? Math.trunc(target)
                : asInteger(asRecord(target).unitIndex, 0);
            const override =
              typeof target === "object" && target !== null
                ? asNullableString(asRecord(target).customValueOverride ?? asRecord(target).value)
                : null;
            const unitUuid = unitUuidByItemAndUnitIndex.get(`${idx}:${targetIdx}`);
            if (!unitUuid || linkedUnits.has(unitUuid)) continue;
            linkedUnits.add(unitUuid);
            await tx.insert(schema.orderPersonalizationUnitLinks).values({
              personalizationId: persId,
              orderItemUnitId: unitUuid,
              customValueOverride: override,
              createdAt,
            });
            addChildCount(result, "order_personalization_unit_links");
          }
        }
      }

      // Etapas de produção
      const stages = asArray<Record<string, unknown>>(d.productionStages ?? d.productionHistory);
      for (let sIdx = 0; sIdx < stages.length; sIdx += 1) {
        const s = asRecord(stages[sIdx]);
        await tx.insert(schema.orderProductionStages).values({
          id: deterministicUuid("order_production_stages", `${id}:stage:${sIdx}`),
          orderId: id,
          batchId: null,
          stage: asString(s.stage, "aguardando_producao"),
          label: asString(s.label ?? s.stage, "Etapa"),
          assigneeName: asNullableString(s.assigneeName ?? s.responsible),
          responsibleUserId: asNullableString(s.responsibleUserId),
          eventDate: toDateStr(s.eventDate ?? s.date),
          eventTime: asNullableString(s.eventTime ?? s.time),
          notes: asNullableString(s.notes),
          occurredAt: toPgDate(s.occurredAt ?? s.date, createdAt),
          createdAt,
        });
        addChildCount(result, "order_production_stages");
      }

      // Histórico de reagendamentos de entrega
      const reschedules = asArray<Record<string, unknown>>(d.deliveryReschedules ?? d.rescheduleHistory);
      for (let rIdx = 0; rIdx < reschedules.length; rIdx += 1) {
        const r = asRecord(reschedules[rIdx]);
        await tx.insert(schema.orderDeliveryReschedules).values({
          id: deterministicUuid("order_delivery_reschedules", `${id}:resched:${rIdx}`),
          legacyEntryId: asNullableString(r.id) ?? `${doc.record.id}:r:${rIdx}`,
          orderId: id,
          previousDate: toDateStr(r.previousDate) ?? asString(r.previousDate, ""),
          newDate: toDateStr(r.newDate) ?? asString(r.newDate, ""),
          previousPriority: asNullableString(r.previousPriority),
          newPriority: asNullableString(r.newPriority),
          reason: asString(r.reason, "Reagendamento operacional"),
          changedBy: asString(r.changedBy, "Equipe"),
          changedByEmail: normalizeEmail(r.changedByEmail),
          changedAt: toPgDate(r.changedAt, updatedAt),
          createdAt,
        });
        addChildCount(result, "order_delivery_reschedules");
      }

      // Uso de equipamentos no pedido
      const eqUsages = asArray<Record<string, unknown>>(d.equipmentUsages);
      const seenEq = new Set<string>();
      for (let eIdx = 0; eIdx < eqUsages.length; eIdx += 1) {
        const eu = asRecord(eqUsages[eIdx]);
        const equipmentId = ctx.getMappedId("equipamentos", asNullableString(eu.equipmentId));
        if (!equipmentId || seenEq.has(equipmentId)) continue;
        seenEq.add(equipmentId);
        const idemKey = asNullableString(eu.idempotencyKey) ?? `ord-eq:${doc.record.id}:${equipmentId}`;
        await tx.insert(schema.orderEquipmentUsages).values({
          id: deterministicUuid("order_equipment_usages", `${id}:${equipmentId}`),
          orderId: id,
          equipmentId,
          usageUnit: asString(eu.usageUnit, "minutos"),
          estimatedQuantity: toCost6(Math.max(0, asFiniteNumber(eu.estimatedQuantity) ?? 0)),
          actualQuantity: toCost6(Math.max(0, asFiniteNumber(eu.actualQuantity) ?? 0)),
          appliedQuantity: toCost6(Math.max(0, asFiniteNumber(eu.appliedQuantity) ?? 0)),
          wearRateSnapshot: toCost6(Math.max(0, asFiniteNumber(eu.wearRateSnapshot) ?? 0)),
          maintenanceRateSnapshot: toCost6(Math.max(0, asFiniteNumber(eu.maintenanceRateSnapshot) ?? 0)),
          totalCostSnapshot: toCost6(Math.max(0, asFiniteNumber(eu.totalCostSnapshot) ?? 0)),
          idempotencyKey: idemKey,
          notes: asNullableString(eu.notes),
          appliedAt: toNullablePgDate(eu.appliedAt),
          updatedBy: asNullableString(eu.updatedBy),
          createdAt,
          updatedAt,
        });
        addChildCount(result, "order_equipment_usages");
      }

      // Pagamentos parciais / sinal / restante embutidos no pedido
      const payments = asArray<Record<string, unknown>>(d.payments ?? d.paymentHistory);
      for (let payIdx = 0; payIdx < payments.length; payIdx += 1) {
        const p = asRecord(payments[payIdx]);
        const payAmount = Math.max(0, asFiniteNumber(p.amount) ?? 0);
        const legacyPayId = asString(p.id, `${doc.record.id}:pay:${payIdx}`);
        const payIdem = asNullableString(p.idempotencyKey) ?? `ord-pay:${doc.record.id}:${legacyPayId}`;
        await tx.insert(schema.orderPayments).values({
          id: deterministicUuid("order_payments", `${id}:${legacyPayId}`),
          legacyPaymentId: legacyPayId,
          orderId: id,
          companyId,
          paymentPhase: asString(p.paymentPhase ?? p.phase, "partial"),
          paymentMethod: asString(p.paymentMethod ?? p.method, asString(d.paymentMethod, "pix")),
          amount: toMoney(payAmount),
          discountApplied: toMoney(Math.max(0, asFiniteNumber(p.discountApplied) ?? 0)),
          feeAmount: toMoney(Math.max(0, asFiniteNumber(p.feeAmount) ?? 0)),
          status: asString(p.status, "paid"),
          paymentDate: toDateStr(p.paymentDate ?? p.date) ?? toDateStr(createdAt) ?? "2025-01-01",
          mpPaymentId: asNullableString(p.mpPaymentId),
          idempotencyKey: payIdem,
          description: asNullableString(p.description),
          notes: asNullableString(p.notes),
          createdAt: toPgDate(p.createdAt ?? p.paymentDate, createdAt),
          updatedAt,
        });
        addChildCount(result, "order_payments");
      }

      // Perdas e retrabalhos granulares (com chave de idempotência)
      const losses = asArray<Record<string, unknown>>(d.lossesReworks ?? d.productionLosses);
      for (let lIdx = 0; lIdx < losses.length; lIdx += 1) {
        const l = asRecord(losses[lIdx]);
        const rawKind = asString(l.recordKind ?? l.kind, "material_loss").toLowerCase();
        const recordKind = VALID_LOSS_KINDS.has(rawKind) ? rawKind : "material_loss";
        const itemIndex = l.itemIndex !== undefined ? asInteger(l.itemIndex, 0) : null;
        const unitIndex = l.unitIndex !== undefined ? asInteger(l.unitIndex, 1) : null;
        const orderItemId = itemIndex !== null ? itemUuidByIndex.get(itemIndex) ?? null : null;
        const orderItemUnitId =
          itemIndex !== null && unitIndex !== null
            ? unitUuidByItemAndUnitIndex.get(`${itemIndex}:${unitIndex}`) ?? null
            : null;
        const insumoId = ctx.resolveInsumoOrComponentId(asNullableString(l.insumoId));
        const equipmentId = ctx.getMappedId("equipamentos", asNullableString(l.equipmentId));
        const unitCode = ctx.ensureUnitCode(l.unit, "unid", {
          collection: "orders",
          docId: doc.record.id,
          path: doc.record.path,
          original: l,
        }).unitCode;
        const totalCostVal = Math.max(0, asFiniteNumber(l.totalCost) ?? 0);
        const idemKey = asNullableString(l.idempotencyKey) ?? `loss:${doc.record.id}:${lIdx}`;

        await tx
          .insert(schema.productionLossesReworks)
          .values({
            id: deterministicUuid("production_losses_reworks", idemKey),
            companyId,
            orderId: id,
            orderItemId,
            orderItemUnitId,
            recordKind,
            insumoId,
            equipmentId,
            stockMovementId: null,
            quantity: toCost6(Math.max(0, asFiniteNumber(l.quantity) ?? 0)),
            unit: unitCode,
            additionalMinutes: toCost6(Math.max(0, asFiniteNumber(l.additionalMinutes) ?? 0)),
            unitCostSnapshot: toCost6(Math.max(0, asFiniteNumber(l.unitCostSnapshot) ?? 0)),
            totalCost: toCost6(totalCostVal),
            monetaryImpact: toMoney(Math.max(0, asFiniteNumber(l.monetaryImpact) ?? totalCostVal)),
            reason: asString(l.reason, "Perda/retrabalho registrado"),
            responsibleName: asString(l.responsibleName, "Produção"),
            responsibleUserId: asNullableString(l.responsibleUserId),
            occurredAt: toPgDate(l.occurredAt, updatedAt),
            idempotencyKey: idemKey,
            isAccounted: asBoolean(l.isAccounted, true),
            notes: asNullableString(l.notes),
            createdAt,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: schema.productionLossesReworks.idempotencyKey,
            set: {
              totalCost: toCost6(totalCostVal),
              monetaryImpact: toMoney(Math.max(0, asFiniteNumber(l.monetaryImpact) ?? totalCostVal)),
              updatedAt,
            },
          });
        addChildCount(result, "production_losses_reworks");
      }

      // Snapshot de apuração de custo previsto vs realizado e lucro
      if (d.costSnapshot) {
        const cs = asRecord(d.costSnapshot);
        await tx
          .insert(schema.orderCostSnapshots)
          .values({
            id: deterministicUuid("order_cost_snapshots", id),
            orderId: id,
            companyId,
            estimatedInsumosCost: toCost6(Math.max(0, asFiniteNumber(cs.estimatedInsumosCost) ?? 0)),
            estimatedComponentsCost: toCost6(Math.max(0, asFiniteNumber(cs.estimatedComponentsCost) ?? 0)),
            estimatedEquipmentCost: toCost6(Math.max(0, asFiniteNumber(cs.estimatedEquipmentCost) ?? 0)),
            estimatedLaborCost: toCost6(Math.max(0, asFiniteNumber(cs.estimatedLaborCost) ?? 0)),
            estimatedOverheadCost: toCost6(Math.max(0, asFiniteNumber(cs.estimatedOverheadCost) ?? 0)),
            estimatedTotalCost: toCost6(Math.max(0, asFiniteNumber(cs.estimatedTotalCost) ?? 0)),
            actualInsumosCost: toCost6(Math.max(0, asFiniteNumber(cs.actualInsumosCost) ?? 0)),
            actualComponentsCost: toCost6(Math.max(0, asFiniteNumber(cs.actualComponentsCost) ?? 0)),
            actualEquipmentCost: toCost6(Math.max(0, asFiniteNumber(cs.actualEquipmentCost) ?? 0)),
            actualLaborCost: toCost6(Math.max(0, asFiniteNumber(cs.actualLaborCost) ?? 0)),
            lossesReworksCost: toCost6(Math.max(0, asFiniteNumber(cs.lossesReworksCost) ?? 0)),
            actualTotalCost: toCost6(Math.max(0, asFiniteNumber(cs.actualTotalCost) ?? 0)),
            grossRevenue: toMoney(asFiniteNumber(cs.grossRevenue) ?? totalNum),
            discountsTotal: toMoney(Math.max(0, asFiniteNumber(cs.discountsTotal) ?? 0)),
            marketplaceTaxesTotal: toMoney(Math.max(0, asFiniteNumber(cs.marketplaceTaxesTotal) ?? 0)),
            netRevenue: toMoney(asFiniteNumber(cs.netRevenue) ?? totalNum),
            estimatedProfit: toMoney(asFiniteNumber(cs.estimatedProfit) ?? 0),
            realizedProfit: toMoney(asFiniteNumber(cs.realizedProfit) ?? 0),
            profitMarginPercent: toMoney(asFiniteNumber(cs.profitMarginPercent) ?? 0),
            calculatedAt: toPgDate(cs.calculatedAt, updatedAt),
            updatedAt,
          })
          .onConflictDoUpdate({
            target: schema.orderCostSnapshots.orderId,
            set: {
              actualTotalCost: toCost6(Math.max(0, asFiniteNumber(cs.actualTotalCost) ?? 0)),
              lossesReworksCost: toCost6(Math.max(0, asFiniteNumber(cs.lossesReworksCost) ?? 0)),
              realizedProfit: toMoney(asFiniteNumber(cs.realizedProfit) ?? 0),
              profitMarginPercent: toMoney(asFiniteNumber(cs.profitMarginPercent) ?? 0),
              updatedAt,
            },
          });
        addChildCount(result, "order_cost_snapshots");
      }
    }

    ctx.orderCodeToOrderId.set(orderCode, id);
    await ctx.registerMapping(tx, {
      firebaseCollection: "orders",
      firebaseDocId: doc.record.id,
      postgresTable: "orders",
      postgresRecordId: id,
      companyId,
      legacyCode: orderCode,
      metadata: { total: toMoney(totalNum), paidAmount: toMoney(paidAmountNum) },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateOrderVersions(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readSubcollectionDocs("orders", "versions");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = `${doc.parentDocId ?? "unknown"}/${doc.record.id}`;
    const d = doc.data;
    const orderId = ctx.resolveOrderId(doc.parentDocId ?? asNullableString(d.orderId));
    if (!orderId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "orphan_subdocument",
        collection: "orders/versions",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Subdocumento orders/versions órfão: pedido pai "${doc.parentDocId ?? ""}" não encontrado.`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const versionNumber = Math.max(1, asInteger(d.versionNumber ?? d.version, 1));
    const compositeDocId = `${doc.parentDocId ?? orderId}/${doc.record.id}`;
    const id = deterministicUuid("order_versions", `${orderId}:v:${versionNumber}`);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.orderVersions)
        .values({
          id,
          orderId,
          legacyFirebaseId: doc.record.id,
          versionNumber,
          author: asString(d.author, "admin"),
          comment: asNullableString(d.comment),
          snapshotData: asRecord(d.snapshotData ?? d.snapshot ?? d),
          createdAt,
        })
        .onConflictDoUpdate({
          target: [schema.orderVersions.orderId, schema.orderVersions.versionNumber],
          set: {
            comment: asNullableString(d.comment),
            snapshotData: asRecord(d.snapshotData ?? d.snapshot ?? d),
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "orders/versions",
      firebaseDocId: compositeDocId,
      postgresTable: "order_versions",
      postgresRecordId: id,
      metadata: { orderId, versionNumber },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateCustomerCompletionTokens(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("customer_completion_tokens");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const id = deterministicUuid("customer_completion_tokens", doc.record.id);
    const customerId = ctx.getMappedId("customers", asNullableString(d.customerId));
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const tokenHash = asString(d.tokenHash, sha256Hex(`legacy-token:${doc.record.id}`));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const expiresAt = toPgDate(d.expiresAt, new Date(createdAt.getTime() + 72 * 3600 * 1000));

    if (!ctx.dryRun) {
      await tx
        .insert(schema.customerCompletionTokens)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          tokenHash,
          customerId,
          orderId,
          status: asString(d.status, "active"),
          expiresAt,
          usedAt: toNullablePgDate(d.usedAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.customerCompletionTokens.tokenHash,
          set: {
            status: asString(d.status, "active"),
            usedAt: toNullablePgDate(d.usedAt),
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "customer_completion_tokens",
      firebaseDocId: doc.record.id,
      postgresTable: "customer_completion_tokens",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateProductionBatches(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("productionBatches");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "productionBatches",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("production_batches", doc.record.id);
    const code = asString(d.code, `LOTE-${doc.record.id.slice(0, 8).toUpperCase()}`);
    const rawStatus = asString(d.status, "aberto").toLowerCase();
    const status = VALID_BATCH_STATUS.has(rawStatus) ? rawStatus : "aberto";
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.productionBatches)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code,
          companyId,
          status,
          totalQuantity: Math.max(0, asInteger(d.totalQuantity, 0)),
          estimatedProductionTimeMin: d.estimatedProductionTimeMin ? asInteger(d.estimatedProductionTimeMin) : null,
          consolidatedInsumos: asArray<Record<string, unknown>>(d.consolidatedInsumos),
          history: asArray<Record<string, unknown>>(d.history),
          notes: asNullableString(d.notes),
          startedAt: toNullablePgDate(d.startedAt),
          finishedAt: toNullablePgDate(d.finishedAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.productionBatches.code,
          set: {
            legacyFirebaseId: doc.record.id,
            status,
            totalQuantity: Math.max(0, asInteger(d.totalQuantity, 0)),
            finishedAt: toNullablePgDate(d.finishedAt),
            updatedAt,
          },
        });

      await tx.delete(schema.productionBatchOrders).where(eq(schema.productionBatchOrders.batchId, id));
      const orderRefs = asArray<unknown>(d.orderIds ?? d.orders);
      const seenOrders = new Set<string>();
      for (const ref of orderRefs) {
        const legacyOid = typeof ref === "string" ? ref : asNullableString(asRecord(ref).orderId ?? asRecord(ref).id);
        const orderId = ctx.resolveOrderId(legacyOid);
        if (!orderId || seenOrders.has(orderId)) continue;
        seenOrders.add(orderId);
        await tx.insert(schema.productionBatchOrders).values({
          batchId: id,
          orderId,
          createdAt,
        });
        addChildCount(result, "production_batch_orders");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "productionBatches",
      firebaseDocId: doc.record.id,
      postgresTable: "production_batches",
      postgresRecordId: id,
      companyId,
      legacyCode: code,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateChecklist(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("checklist");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "checklist",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("production_checklist_items", doc.record.id);
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.productionChecklistItems)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          orderId,
          orderItemUnitId: null,
          title: asString(d.title ?? d.text, doc.record.id),
          category: asString(d.category, "producao"),
          completed: asBoolean(d.completed ?? d.done, false),
          completedBy: asNullableString(d.completedBy),
          completedAt: toNullablePgDate(d.completedAt),
          reopenedBy: asNullableString(d.reopenedBy),
          reopenedAt: toNullablePgDate(d.reopenedAt),
          dueDate: toDateStr(d.dueDate),
          priority: asString(d.priority, "normal"),
          notes: asNullableString(d.notes),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.productionChecklistItems.legacyFirebaseId,
          set: {
            completed: asBoolean(d.completed ?? d.done, false),
            completedBy: asNullableString(d.completedBy),
            completedAt: toNullablePgDate(d.completedAt),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "checklist",
      firebaseDocId: doc.record.id,
      postgresTable: "production_checklist_items",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePurchaseOrders(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("purchase_orders");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "purchase_orders",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("purchase_orders", doc.record.id);
    const code = asString(d.code, `OC-${doc.record.id.slice(0, 8).toUpperCase()}`);
    const supplierId = ctx.getMappedId("suppliers", asNullableString(d.supplierId));
    const rawStatus = asString(d.status, "pendente").toLowerCase();
    const status = VALID_PO_STATUS.has(rawStatus) ? rawStatus : "pendente";
    const totalValue = Math.max(0, asFiniteNumber(d.totalValue ?? d.total) ?? 0);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.purchaseOrders)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code,
          companyId,
          supplierId,
          supplierName: asString(d.supplierName, "Fornecedor"),
          totalValue: toMoney(totalValue),
          status,
          notes: asNullableString(d.notes),
          orderDate: toPgDate(d.orderDate, createdAt),
          deliveryDate: toNullablePgDate(d.deliveryDate),
          receivedAt: toNullablePgDate(d.receivedAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.purchaseOrders.legacyFirebaseId,
          set: {
            totalValue: toMoney(totalValue),
            status,
            receivedAt: toNullablePgDate(d.receivedAt),
            updatedAt,
          },
        });

      await tx.delete(schema.purchaseOrderItems).where(eq(schema.purchaseOrderItems.purchaseOrderId, id));
      const items = asArray<Record<string, unknown>>(d.items);
      for (let i = 0; i < items.length; i += 1) {
        const it = asRecord(items[i]);
        const insumoId = ctx.resolveInsumoOrComponentId(asNullableString(it.insumoId));
        const qty = Math.max(0.001, asFiniteNumber(it.quantity) ?? 1);
        const unitCode = ctx.ensureUnitCode(it.unit, "unid", {
          collection: "purchase_orders",
          docId: doc.record.id,
          path: doc.record.path,
          original: it,
        }).unitCode;
        await tx.insert(schema.purchaseOrderItems).values({
          id: deterministicUuid("purchase_order_items", `${id}:${i}`),
          purchaseOrderId: id,
          insumoId,
          nameSnapshot: asString(it.name ?? it.nameSnapshot, `Insumo ${i + 1}`),
          quantity: toCost6(qty),
          unit: unitCode,
          unitPrice: toCost6(Math.max(0, asFiniteNumber(it.unitPrice) ?? 0)),
          totalPrice: toMoney(Math.max(0, asFiniteNumber(it.totalPrice) ?? 0)),
          packageType: asNullableString(it.packageType),
          packagesPurchased: toNullableCost6(it.packagesPurchased),
          quantityPerPackage: toNullableCost6(it.quantityPerPackage),
        });
        addChildCount(result, "purchase_order_items");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "purchase_orders",
      firebaseDocId: doc.record.id,
      postgresTable: "purchase_orders",
      postgresRecordId: id,
      companyId,
      legacyCode: code,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateStockMovements(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext,
  sourceCollection: "insumo_movements" | "componente_movements"
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs(sourceCollection);
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: sourceCollection,
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const legacyItemId = asNullableString(d.insumoId ?? d.componenteId ?? d.componentId);
    const insumoId = ctx.resolveInsumoOrComponentId(legacyItemId);
    if (!insumoId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: sourceCollection,
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Movimentação de estoque referencia insumo/componente ausente ("${legacyItemId ?? ""}").`,
        resolution: "Quarentenada no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const legacyUniqueKey = `${sourceCollection}:${doc.record.id}`;
    const id = deterministicUuid("stock_movements", legacyUniqueKey);
    const rawType = asString(d.type, "ajuste").toLowerCase();
    const type = VALID_STOCK_MV_TYPES.has(rawType) ? rawType : "ajuste";
    const rawCat = asString(d.movementCategory ?? d.category, type).toLowerCase();
    const movementCategory = VALID_STOCK_MV_CATS.has(rawCat) ? rawCat : type;
    const unitCode = ctx.ensureUnitCode(d.unit, "unid", {
      collection: sourceCollection,
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    }).unitCode;
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const purchaseOrderId = ctx.getMappedId("purchase_orders", asNullableString(d.purchaseOrderId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const occurredAt = toPgDate(d.occurredAt ?? d.date, createdAt);
    const idempotencyKey = asNullableString(d.idempotencyKey) ?? `mv:${legacyUniqueKey}`;

    if (!ctx.dryRun) {
      await tx
        .insert(schema.stockMovements)
        .values({
          id,
          legacyFirebaseId: legacyUniqueKey,
          legacyCollection: sourceCollection,
          companyId,
          insumoId,
          orderId,
          purchaseOrderId,
          type,
          movementCategory,
          quantity: toCost6(asFiniteNumber(d.quantity) ?? 0),
          previousQuantity: toCost6(asFiniteNumber(d.previousQuantity) ?? 0),
          newQuantity: toCost6(asFiniteNumber(d.newQuantity) ?? 0),
          unit: unitCode,
          unitCostSnapshot: toCost6(Math.max(0, asFiniteNumber(d.unitCostSnapshot ?? d.unitCost) ?? 0)),
          totalCostSnapshot: toCost6(Math.max(0, asFiniteNumber(d.totalCostSnapshot ?? d.totalCost) ?? 0)),
          origin: asNullableString(d.origin),
          description: asNullableString(d.description),
          reason: asNullableString(d.reason),
          idempotencyKey,
          recovered: asBoolean(d.recovered, false),
          actorUserId: asString(d.actorUserId ?? d.userId, "system"),
          occurredAt,
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.stockMovements.legacyFirebaseId,
          set: {
            quantity: toCost6(asFiniteNumber(d.quantity) ?? 0),
            newQuantity: toCost6(asFiniteNumber(d.newQuantity) ?? 0),
            recovered: asBoolean(d.recovered, false),
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: sourceCollection,
      firebaseDocId: doc.record.id,
      postgresTable: "stock_movements",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateFinanceEntries(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("finance");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "finance",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const amountNum = asFiniteNumber(d.amount ?? d.value);
    if (amountNum === null || amountNum < 0) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: "finance",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Lançamento financeiro com valor inválido ou negativo ("${String(d.amount ?? d.value)}").`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const rawType = asString(d.entryType ?? d.type, "revenue").toLowerCase();
    const mappedType =
      rawType === "receita" || rawType === "entrada"
        ? "revenue"
        : rawType === "despesa" || rawType === "saida"
        ? "expense"
        : VALID_FINANCE_TYPES.has(rawType)
        ? rawType
        : "revenue";

    const rawStatus = asString(d.status, "paid").toLowerCase();
    const mappedStatus =
      rawStatus === "pago"
        ? "paid"
        : rawStatus === "pendente"
        ? "pending"
        : rawStatus === "parcial"
        ? "partial"
        : rawStatus === "cancelado"
        ? "cancelled"
        : VALID_FINANCE_STATUS.has(rawStatus)
        ? rawStatus
        : "pending";

    const id = deterministicUuid("finance_entries", doc.record.id);
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const purchaseOrderId = ctx.getMappedId("purchase_orders", asNullableString(d.purchaseOrderId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);
    const idempotencyKey = asNullableString(d.idempotencyKey) ?? `fin:${doc.record.id}`;

    if (!ctx.dryRun) {
      await tx
        .insert(schema.financeEntries)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          orderId,
          purchaseOrderId,
          entryType: mappedType,
          category: asString(d.category, "Geral"),
          description: asString(d.description, doc.record.id),
          amount: toMoney(amountNum),
          discountAmount: toMoney(Math.max(0, asFiniteNumber(d.discountAmount) ?? 0)),
          paidAmount: toMoney(Math.max(0, asFiniteNumber(d.paidAmount) ?? (mappedStatus === "paid" ? amountNum : 0))),
          entryDate: toDateStr(d.entryDate ?? d.date) ?? toDateStr(createdAt) ?? "2025-01-01",
          dueDate: toDateStr(d.dueDate),
          status: mappedStatus,
          paymentMethod: asNullableString(d.paymentMethod),
          marketplace: asNullableString(d.marketplace),
          marketplaceTax: toMoney(Math.max(0, asFiniteNumber(d.marketplaceTax) ?? 0)),
          isReconciled: asBoolean(d.isReconciled, false),
          idempotencyKey,
          notes: asNullableString(d.notes),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.financeEntries.legacyFirebaseId,
          set: {
            entryType: mappedType,
            amount: toMoney(amountNum),
            status: mappedStatus,
            isReconciled: asBoolean(d.isReconciled, false),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "finance",
      firebaseDocId: doc.record.id,
      postgresTable: "finance_entries",
      postgresRecordId: id,
      companyId,
      metadata: { entryType: mappedType, amount: toMoney(amountNum) },
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateMonthlyProfitHistory(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("monthly_profit_history");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "monthly_profit_history",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const yearMonth = asString(d.yearMonth ?? d.month, doc.record.id.slice(0, 7));
    const id = deterministicUuid("monthly_profit_history", `${companyId}:${yearMonth}`);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.monthlyProfitHistory)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          yearMonth,
          totalRevenue: toMoney(asFiniteNumber(d.totalRevenue) ?? 0),
          totalExpenses: toMoney(asFiniteNumber(d.totalExpenses) ?? 0),
          totalLosses: toMoney(asFiniteNumber(d.totalLosses) ?? 0),
          netProfit: toMoney(asFiniteNumber(d.netProfit) ?? 0),
          ordersCount: Math.max(0, asInteger(d.ordersCount, 0)),
          payload: d,
          closedAt: toNullablePgDate(d.closedAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: [schema.monthlyProfitHistory.companyId, schema.monthlyProfitHistory.yearMonth],
          set: {
            legacyFirebaseId: doc.record.id,
            totalRevenue: toMoney(asFiniteNumber(d.totalRevenue) ?? 0),
            totalExpenses: toMoney(asFiniteNumber(d.totalExpenses) ?? 0),
            totalLosses: toMoney(asFiniteNumber(d.totalLosses) ?? 0),
            netProfit: toMoney(asFiniteNumber(d.netProfit) ?? 0),
            ordersCount: Math.max(0, asInteger(d.ordersCount, 0)),
            payload: d,
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "monthly_profit_history",
      firebaseDocId: doc.record.id,
      postgresTable: "monthly_profit_history",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePaymentSettlements(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("payment_settlements");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "payment_settlements",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode ?? d.code));
    if (!orderId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "payment_settlements",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Liquidação payment_settlements sem pedido correspondente ("${asString(d.orderId ?? d.orderCode)}").`,
        resolution: "Quarentenada no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const settlementKey = asString(d.settlementKey, doc.record.id);
    const mpPaymentId = asString(d.mpPaymentId, settlementKey.replace(/^mp_/, ""));
    const id = deterministicUuid("payment_settlements", settlementKey);
    const amount = Math.max(0, asFiniteNumber(d.amount) ?? 0);
    const expectedAmount = Math.max(0, asFiniteNumber(d.expectedAmount) ?? amount);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.paymentSettlements)
        .values({
          id,
          settlementKey,
          mpPaymentId,
          orderId,
          companyId,
          paymentPhase: asString(d.paymentPhase, "full"),
          status: asString(d.status, "settled"),
          code: asNullableString(d.code ?? d.orderCode),
          amount: toMoney(amount),
          expectedAmount: toMoney(expectedAmount),
          currencyId: asString(d.currencyId, "BRL"),
          collectorId: asNullableString(d.collectorId),
          sourceChannel: asString(d.sourceChannel, "Webhook"),
          settledPendingOrders: d.settledPendingOrders
            ? asArray<Record<string, unknown>>(d.settledPendingOrders)
            : null,
          reason: asNullableString(d.reason),
          settledAt: toPgDate(d.settledAt, createdAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.paymentSettlements.settlementKey,
          set: {
            status: asString(d.status, "settled"),
            amount: toMoney(amount),
            expectedAmount: toMoney(expectedAmount),
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "payment_settlements",
      firebaseDocId: doc.record.id,
      postgresTable: "payment_settlements",
      postgresRecordId: id,
      companyId,
      legacyCode: settlementKey,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePaymentReconciliationPending(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("payment_reconciliation_pending");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "payment_reconciliation_pending",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    if (!orderId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "payment_reconciliation_pending",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: "Pendência de conciliação sem pedido resolvível.",
        resolution: "Quarentenada no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const reconciliationKey = asString(d.reconciliationKey, doc.record.id);
    const mpPaymentId = asString(d.mpPaymentId, reconciliationKey.replace(/^mp_/, ""));
    const rawStatus = asString(d.status, "pending_review").toLowerCase();
    const status = VALID_RECON_STATUS.has(rawStatus) ? rawStatus : "pending_review";
    const id = deterministicUuid("payment_reconciliation_pending", reconciliationKey);
    const amountPaid = Math.max(0, asFiniteNumber(d.amountPaid) ?? 0);
    const expectedAmount = Math.max(0, asFiniteNumber(d.expectedAmount) ?? 0);
    const difference = asFiniteNumber(d.difference) ?? amountPaid - expectedAmount;
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.paymentReconciliationPending)
        .values({
          id,
          reconciliationKey,
          mpPaymentId,
          orderId,
          orderCode: asString(d.orderCode, "MD-LEGACY"),
          companyId,
          status,
          divergenceType: asString(d.divergenceType, "amount_mismatch"),
          amountPaid: toMoney(amountPaid),
          expectedAmount: toMoney(expectedAmount),
          difference: toMoney(difference),
          currencyId: asString(d.currencyId, "BRL"),
          collectorId: asNullableString(d.collectorId),
          expectedCollectorId: asNullableString(d.expectedCollectorId),
          preferenceId: asNullableString(d.preferenceId),
          paymentMethodId: asNullableString(d.paymentMethodId),
          reason: asString(d.reason, "Divergência identificada na conciliação"),
          sourceChannel: asString(d.sourceChannel, "Webhook"),
          resolvedBy: asNullableString(d.resolvedBy),
          resolutionNotes: asNullableString(d.resolutionNotes),
          resolvedAt: toNullablePgDate(d.resolvedAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.paymentReconciliationPending.reconciliationKey,
          set: {
            status,
            amountPaid: toMoney(amountPaid),
            expectedAmount: toMoney(expectedAmount),
            difference: toMoney(difference),
            resolvedBy: asNullableString(d.resolvedBy),
            resolvedAt: toNullablePgDate(d.resolvedAt),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "payment_reconciliation_pending",
      firebaseDocId: doc.record.id,
      postgresTable: "payment_reconciliation_pending",
      postgresRecordId: id,
      companyId,
      legacyCode: reconciliationKey,
    });
    result.imported += 1;
  }

  return result;
}

export async function migratePendingDebtReviewAlerts(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("pending_debt_review_alerts");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "pending_debt_review_alerts",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const rawStatus = asString(d.status, "pending_review").toLowerCase();
    const status = VALID_RECON_STATUS.has(rawStatus) ? rawStatus : "pending_review";
    const id = deterministicUuid("pending_debt_review_alerts", doc.record.id);
    const checkoutOrderId = ctx.resolveOrderId(asNullableString(d.checkoutOrderId), asNullableString(d.checkoutOrderCode));
    const matchedCustomerId = ctx.getMappedId("customers", asNullableString(d.matchedCustomerId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.pendingDebtReviewAlerts)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          status,
          checkoutOrderId,
          checkoutOrderCode: asNullableString(d.checkoutOrderCode),
          checkoutCustomerName: asString(d.checkoutCustomerName, "Cliente"),
          checkoutCustomerCpfCnpj: asString(d.checkoutCustomerCpfCnpj, ""),
          checkoutCustomerPhone: asString(d.checkoutCustomerPhone, ""),
          matchedCustomerId,
          matchedCustomerName: asString(d.matchedCustomerName, "Cliente"),
          matchedCustomerPhone: asNullableString(d.matchedCustomerPhone),
          matchedBy: asString(d.matchedBy, "cpf_cnpj"),
          reason: asString(d.reason, "Pendência identificada no checkout"),
          pendingOrders: asArray<Record<string, unknown>>(d.pendingOrders),
          pendingTotalAmount: toMoney(Math.max(0, asFiniteNumber(d.pendingTotalAmount) ?? 0)),
          reviewedBy: asNullableString(d.reviewedBy),
          reviewedAt: toNullablePgDate(d.reviewedAt),
          reviewNotes: asNullableString(d.reviewNotes),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.pendingDebtReviewAlerts.legacyFirebaseId,
          set: { status, reviewedBy: asNullableString(d.reviewedBy), updatedAt },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "pending_debt_review_alerts",
      firebaseDocId: doc.record.id,
      postgresTable: "pending_debt_review_alerts",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateGiftLists(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("giftLists");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "giftLists",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("gift_lists", doc.record.id);
    const code = asString(d.code, `GL-${doc.record.id.slice(0, 8).toUpperCase()}`);
    const ownerCustomerId = ctx.getMappedId("customers", asNullableString(d.ownerCustomerId ?? d.customerId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.giftLists)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code,
          companyId,
          ownerCustomerId,
          listName: asString(d.listName ?? d.name, doc.record.id),
          hostName: asString(d.hostName, "Anfitrião"),
          eventType: asString(d.eventType, "casamento"),
          eventDate: toDateStr(d.eventDate),
          message: asNullableString(d.message),
          bannerUrl: asNullableString(d.bannerUrl),
          status: asString(d.status, "active"),
          expiresAt: toNullablePgDate(d.expiresAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.giftLists.code,
          set: {
            legacyFirebaseId: doc.record.id,
            listName: asString(d.listName ?? d.name, doc.record.id),
            status: asString(d.status, "active"),
            updatedAt,
          },
        });

      await tx.delete(schema.giftListItems).where(eq(schema.giftListItems.giftListId, id));
      const items = asArray<Record<string, unknown>>(d.items);
      for (let i = 0; i < items.length; i += 1) {
        const it = asRecord(items[i]);
        const productId = ctx.getMappedId("products", asNullableString(it.productId));
        await tx.insert(schema.giftListItems).values({
          id: deterministicUuid("gift_list_items", `${id}:${i}`),
          giftListId: id,
          legacyItemId: asNullableString(it.id),
          productId,
          productNameSnapshot: asString(it.productName ?? it.name, `Presente ${i + 1}`),
          priceSnapshot: toMoney(Math.max(0, asFiniteNumber(it.price ?? it.priceSnapshot) ?? 0)),
          quantity: Math.max(1, asInteger(it.quantity, 1)),
          imageUrl: asNullableString(it.imageUrl),
          status: asString(it.status, "disponivel"),
          reservedBy: asNullableString(it.reservedBy),
          giftedBy: asNullableString(it.giftedBy),
          createdAt,
          updatedAt,
        });
        addChildCount(result, "gift_list_items");
      }
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "giftLists",
      firebaseDocId: doc.record.id,
      postgresTable: "gift_lists",
      postgresRecordId: id,
      companyId,
      legacyCode: code,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateReviews(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("reviews");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const productId = ctx.getMappedId("products", asNullableString(d.productId));
    if (!productId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "missing_reference",
        collection: "reviews",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Avaliação referencia productId ausente ("${asString(d.productId)}").`,
        resolution: "Quarentenada no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const rawRating = asFiniteNumber(d.rating);
    if (rawRating === null || rawRating < 1 || rawRating > 5) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: "reviews",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Nota de avaliação fora da faixa permitida 1..5 ("${String(d.rating)}").`,
        resolution: "Quarentenada no relatório de conferência com documento original preservado.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("reviews", doc.record.id);
    const customerId = ctx.getMappedId("customers", asNullableString(d.customerId));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.reviews)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          productId,
          customerId,
          authUid: asString(d.authUid ?? d.userId, `legacy-user-${doc.record.id}`),
          userName: asString(d.userName ?? d.authorName, "Cliente"),
          rating: Math.trunc(rawRating),
          comment: asString(d.comment, ""),
          adminReply: asNullableString(d.adminReply),
          isPublic: asBoolean(d.isPublic, true),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.reviews.legacyFirebaseId,
          set: {
            rating: Math.trunc(rawRating),
            comment: asString(d.comment, ""),
            adminReply: asNullableString(d.adminReply),
            isPublic: asBoolean(d.isPublic, true),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "reviews",
      firebaseDocId: doc.record.id,
      postgresTable: "reviews",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateFeedbacks(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("feedbacks");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "feedbacks",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const starsRaw = asFiniteNumber(d.stars ?? d.rating);
    if (starsRaw === null || starsRaw < 1 || starsRaw > 5) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "invalid_value",
        collection: "feedbacks",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Feedback com stars fora de 1..5 ("${String(d.stars ?? d.rating)}").`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("feedbacks", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.feedbacks)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          customerName: asString(d.customerName ?? d.name, "Cliente"),
          text: asString(d.text ?? d.message, ""),
          stars: Math.trunc(starsRaw),
          status: asString(d.status, "approved"),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.feedbacks.legacyFirebaseId,
          set: {
            stars: Math.trunc(starsRaw),
            status: asString(d.status, "approved"),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "feedbacks",
      firebaseDocId: doc.record.id,
      postgresTable: "feedbacks",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateSuggestions(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("suggestions");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "suggestions",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("suggestions", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.suggestions)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          message: asString(d.message ?? d.text, ""),
          read: asBoolean(d.read, false),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.suggestions.legacyFirebaseId,
          set: { read: asBoolean(d.read, false) },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "suggestions",
      firebaseDocId: doc.record.id,
      postgresTable: "suggestions",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateCheckoutFunnelLogs(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("checkout_funnel_logs");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "checkout_funnel_logs",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("checkout_funnel_logs", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.checkoutFunnelLogs)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          sessionIdHash: asNullableString(d.sessionIdHash),
          step: asString(d.step, "unknown"),
          status: asString(d.status, "ok"),
          payload: d.payload ? asRecord(d.payload) : d,
          occurredAt: toPgDate(d.occurredAt, createdAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.checkoutFunnelLogs.legacyFirebaseId,
          set: { status: asString(d.status, "ok") },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "checkout_funnel_logs",
      firebaseDocId: doc.record.id,
      postgresTable: "checkout_funnel_logs",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateTrackableLinks(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("trackable_links");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "trackable_links",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("trackable_links", doc.record.id);
    const code = asString(d.code, doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.trackableLinks)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          code,
          companyId,
          name: asString(d.name, code),
          destinationUrl: asString(d.destinationUrl ?? d.url, "https://www.byjuliaaleixo.online/"),
          campaign: asNullableString(d.campaign),
          channelHint: asNullableString(d.channelHint),
          active: asBoolean(d.active, true),
          totalClicks: Math.max(0, asInteger(d.totalClicks, 0)),
          uniqueVisitorsEstimate: Math.max(0, asInteger(d.uniqueVisitorsEstimate, 0)),
          lastAccessedAt: toNullablePgDate(d.lastAccessedAt),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.trackableLinks.code,
          set: {
            legacyFirebaseId: doc.record.id,
            totalClicks: Math.max(0, asInteger(d.totalClicks, 0)),
            uniqueVisitorsEstimate: Math.max(0, asInteger(d.uniqueVisitorsEstimate, 0)),
            lastAccessedAt: toNullablePgDate(d.lastAccessedAt),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "trackable_links",
      firebaseDocId: doc.record.id,
      postgresTable: "trackable_links",
      postgresRecordId: id,
      companyId,
      legacyCode: code,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateTrackableLinkEvents(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readSubcollectionDocs("trackable_links", "events");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    const compositeDocId = `${doc.parentDocId ?? "unknown"}/${doc.record.id}`;
    result.lastProcessedDocId = compositeDocId;
    const d = doc.data;
    const linkId = ctx.getMappedId("trackable_links", doc.parentDocId ?? asNullableString(d.linkId));
    if (!linkId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "orphan_subdocument",
        collection: "trackable_links/events",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Evento de link rastreável órfão (parent="${doc.parentDocId ?? ""}").`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const id = deterministicUuid("trackable_link_events", compositeDocId);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.trackableLinkEvents)
        .values({
          id,
          linkId,
          code: asString(d.code, doc.parentDocId ?? "link"),
          accessedAt: toPgDate(d.accessedAt, createdAt),
          deviceType: asString(d.deviceType, "unknown"),
          os: asString(d.os, "Desconhecido"),
          browser: asString(d.browser, "Desconhecido"),
          referrerDomain: asNullableString(d.referrerDomain),
          geo: d.geo ? asRecord(d.geo) : null,
          visitorDailyHash: asNullableString(d.visitorDailyHash),
          createdAt,
        })
        .onConflictDoNothing({ target: schema.trackableLinkEvents.id });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "trackable_links/events",
      firebaseDocId: compositeDocId,
      postgresTable: "trackable_link_events",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateTrackableLinkDailyUniques(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readSubcollectionDocs("trackable_links", "daily_uniques");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    const compositeDocId = `${doc.parentDocId ?? "unknown"}/${doc.record.id}`;
    result.lastProcessedDocId = compositeDocId;
    const d = doc.data;
    const linkId = ctx.getMappedId("trackable_links", doc.parentDocId ?? asNullableString(d.linkId));
    if (!linkId) {
      ctx.recordInconsistency({
        severity: "quarantined",
        category: "orphan_subdocument",
        collection: "trackable_links/daily_uniques",
        firebaseDocId: doc.record.id,
        firebasePath: doc.record.path,
        reason: `Daily unique órfão (parent="${doc.parentDocId ?? ""}").`,
        resolution: "Quarentenado no relatório de conferência.",
        originalDocument: d,
      });
      result.quarantined += 1;
      continue;
    }

    const visitDate = toDateStr(d.visitDate ?? d.date) ?? "2025-01-01";
    const visitorDailyHash = asString(d.visitorDailyHash, sha256Hex(compositeDocId));
    const id = deterministicUuid("trackable_link_daily_uniques", `${linkId}:${visitDate}:${visitorDailyHash}`);
    const hitsCount = Math.max(1, asInteger(d.hitsCount ?? d.hits, 1));
    const firstSeenAt = toPgDate(d.firstSeenAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.trackableLinkDailyUniques)
        .values({
          id,
          linkId,
          visitDate,
          visitorDailyHash,
          hitsCount,
          firstSeenAt,
        })
        .onConflictDoUpdate({
          target: [
            schema.trackableLinkDailyUniques.linkId,
            schema.trackableLinkDailyUniques.visitDate,
            schema.trackableLinkDailyUniques.visitorDailyHash,
          ],
          set: { hitsCount },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "trackable_links/daily_uniques",
      firebaseDocId: compositeDocId,
      postgresTable: "trackable_link_daily_uniques",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateSystemNotifications(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("system_notifications");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "system_notifications",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("system_notifications", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);
    const updatedAt = toPgDate(d.updatedAt ?? doc.record.updateTime, createdAt);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.systemNotifications)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          telegramEnabled: asBoolean(d.telegramEnabled, false),
          notifyNewOrder: asBoolean(d.notifyNewOrder, true),
          notifyPaymentConfirmed: asBoolean(d.notifyPaymentConfirmed, true),
          notifyOrderCanceled: asBoolean(d.notifyOrderCanceled, true),
          notifyOrderCompleted: asBoolean(d.notifyOrderCompleted, true),
          notifyLowStock: asBoolean(d.notifyLowStock, true),
          notifyNewClient: asBoolean(d.notifyNewClient, true),
          lastTestOk: d.lastTestOk !== undefined ? asBoolean(d.lastTestOk) : null,
          lastTestAt: toNullablePgDate(d.lastTestAt),
          lastTestError: asNullableString(d.lastTestError),
          lastTestStep: asNullableString(d.lastTestStep),
          botUsername: asNullableString(d.botUsername),
          chatTitle: asNullableString(d.chatTitle),
          createdAt,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: schema.systemNotifications.legacyFirebaseId,
          set: {
            telegramEnabled: asBoolean(d.telegramEnabled, false),
            updatedAt,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "system_notifications",
      firebaseDocId: doc.record.id,
      postgresTable: "system_notifications",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateTelegramDedup(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("telegram_dedup");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const dedupKey = asString(d.dedupKey, doc.record.id);
    const rawStatus = asString(d.status, "sent").toLowerCase();
    const status = VALID_TG_DEDUP_STATUS.has(rawStatus) ? rawStatus : "sent";
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.telegramDedup)
        .values({
          dedupKey,
          eventType: asString(d.eventType, "notification"),
          orderId,
          status,
          lockedUntil: toNullablePgDate(d.lockedUntil),
          sentAt: toNullablePgDate(d.sentAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.telegramDedup.dedupKey,
          set: { status, sentAt: toNullablePgDate(d.sentAt) },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "telegram_dedup",
      firebaseDocId: doc.record.id,
      postgresTable: "telegram_dedup",
      postgresRecordId: dedupKey,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateTelegramLogs(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("telegram_logs");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const id = deterministicUuid("telegram_logs", doc.record.id);
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.telegramLogs)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          eventType: asString(d.eventType, "notification"),
          orderId,
          dedupKey: asNullableString(d.dedupKey),
          message: asString(d.message, ""),
          status: asString(d.status, "success"),
          httpStatus: d.httpStatus ? asInteger(d.httpStatus) : null,
          errorCode: asNullableString(d.errorCode),
          errorDetails: asNullableString(d.errorDetails),
          source: asNullableString(d.source),
          telegramMessageId: d.telegramMessageId ? asInteger(d.telegramMessageId) : null,
          attemptCount: Math.max(1, asInteger(d.attemptCount, 1)),
          resentAt: toNullablePgDate(d.resentAt),
          lastResendStatus: asNullableString(d.lastResendStatus),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.telegramLogs.legacyFirebaseId,
          set: {
            status: asString(d.status, "success"),
            attemptCount: Math.max(1, asInteger(d.attemptCount, 1)),
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "telegram_logs",
      firebaseDocId: doc.record.id,
      postgresTable: "telegram_logs",
      postgresRecordId: id,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateOperationalEvents(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("events");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "events",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("operational_events", doc.record.id);
    const orderId = ctx.resolveOrderId(asNullableString(d.orderId), asNullableString(d.orderCode));
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.operationalEvents)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          companyId,
          eventType: asString(d.eventType ?? d.type, "operational"),
          title: asString(d.title, doc.record.id),
          description: asNullableString(d.description),
          orderId,
          payload: d.payload ? asRecord(d.payload) : d,
          occurredAt: toPgDate(d.occurredAt ?? d.date, createdAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.operationalEvents.legacyFirebaseId,
          set: { title: asString(d.title, doc.record.id) },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "events",
      firebaseDocId: doc.record.id,
      postgresTable: "operational_events",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}

export async function migrateAuditLogs(
  tx: AnyMigrationDb,
  ctx: MigrationRuntimeContext
): Promise<SourceHandlerResult> {
  const result = createEmptyResult();
  const { docs, totalRead, filteredOutBySince } = ctx.readRootCollectionDocs("audit_logs");
  result.sourceRead = totalRead;
  result.filteredOutBySince = filteredOutBySince;

  for (const doc of docs) {
    result.lastProcessedDocId = doc.record.id;
    const d = doc.data;
    const { companyId, warned } = ctx.ensureCompanyId(d.companyId, {
      collection: "audit_logs",
      docId: doc.record.id,
      path: doc.record.path,
      original: d,
    });
    if (warned) result.warnings += 1;

    const id = deterministicUuid("audit_logs", doc.record.id);
    const createdAt = toPgDate(d.createdAt ?? doc.record.createTime);

    if (!ctx.dryRun) {
      await tx
        .insert(schema.auditLogs)
        .values({
          id,
          legacyFirebaseId: doc.record.id,
          correlationId: asString(d.correlationId, `legacy-corr-${doc.record.id}`),
          companyId,
          actorUid: asString(d.actorUid ?? d.userId, "system"),
          actorEmail: normalizeEmail(d.actorEmail ?? d.userEmail) ?? "system@lapallyra.local",
          actorName: asNullableString(d.actorName ?? d.userName),
          actorRole: asString(d.actorRole ?? d.role, "ADMINISTRADOR"),
          module: asString(d.module, "sistema"),
          action: asString(d.action, "update"),
          resourceId: asString(d.resourceId, doc.record.id),
          resourceName: asString(d.resourceName, doc.record.id),
          oldData: d.oldData ? asRecord(d.oldData) : null,
          newData: d.newData ? asRecord(d.newData) : null,
          origin: asString(d.origin, "LEGACY_FIREBASE"),
          details: d.details ? asRecord(d.details) : null,
          occurredAt: toPgDate(d.occurredAt ?? d.timestamp, createdAt),
          createdAt,
        })
        .onConflictDoUpdate({
          target: schema.auditLogs.legacyFirebaseId,
          set: {
            details: d.details ? asRecord(d.details) : null,
          },
        });
    }

    await ctx.registerMapping(tx, {
      firebaseCollection: "audit_logs",
      firebaseDocId: doc.record.id,
      postgresTable: "audit_logs",
      postgresRecordId: id,
      companyId,
    });
    result.imported += 1;
  }

  return result;
}
