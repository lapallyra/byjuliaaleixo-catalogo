import { buildApiUrl } from "@lapallyra/api-client";
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
} from "./backendDataStore";
import { auth, db } from "../lib/firebase";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import type {
  Equipment,
  EquipmentMaintenanceRecord,
  EquipmentStatus,
  EquipmentUsageUnit,
} from "@lapallyra/contracts";
import { getAdminAuthHeaders } from "../utils/adminAuthHeader";
import {
  calculateEquipmentMetrics,
  normalizeEquipmentUsageUnit,
} from "@lapallyra/domain-rules";
import {
  formatSkuCode,
  parseMaxSkuSequence,
  roundDecimalPrecision,
} from "@lapallyra/domain-rules";
import { asArray, asNumber, asString } from "@lapallyra/domain-rules";

const EQUIPMENTS_COL = "equipamentos";

enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

function handleEquipmentFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
    },
    operationType,
    path,
  };
  console.error("Firestore Error (equipamentos): ", JSON.stringify(errInfo));
  throw new Error(
    error instanceof Error ? error.message : "Erro ao processar equipamentos no banco de dados."
  );
}

function generateEquipmentDocId(): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `eqp_${ts}_${rnd}`;
}

export function normalizeEquipmentRecord(
  id: string,
  data: Record<string, any>
): Equipment {
  const acquisitionValue = Math.max(0, asNumber(data?.acquisitionValue, 0));
  const residualValue = Math.min(
    acquisitionValue,
    Math.max(0, asNumber(data?.residualValue, 0))
  );
  const estimatedUsefulLife = Math.max(0.0001, asNumber(data?.estimatedUsefulLife, 1));
  const accumulatedUsage = Math.max(0, asNumber(data?.accumulatedUsage, 0));
  const maintenanceEstimatedCost = Math.max(0, asNumber(data?.maintenanceEstimatedCost, 0));
  const maintenanceInterval = Math.max(0, asNumber(data?.maintenanceInterval, 0));
  const lastMaintenanceUsage = Math.max(0, asNumber(data?.lastMaintenanceUsage, 0));
  const usageUnit: EquipmentUsageUnit = normalizeEquipmentUsageUnit(data?.usageUnit);
  const statusRaw = asString(data?.status, "disponivel").toLowerCase();
  const status: EquipmentStatus =
    statusRaw === "em_manutencao" || statusRaw === "inoperante"
      ? statusRaw
      : "disponivel";

  const base: Equipment = {
    id,
    code: asString(data?.code, ""),
    companyId: (data?.companyId || OFFICIAL_COMPANY_ID) as Equipment["companyId"],
    name: asString(data?.name, ""),
    brand: asString(data?.brand, ""),
    model: asString(data?.model, ""),
    category: asString(data?.category, ""),
    categoryId: asString(data?.categoryId, ""),
    subcategory: asString(data?.subcategory, ""),
    subcategoryId: asString(data?.subcategoryId, ""),
    acquisitionValue,
    residualValue,
    acquisitionDate: asString(data?.acquisitionDate, ""),
    estimatedUsefulLife,
    usageUnit,
    accumulatedUsage,
    maintenanceEstimatedCost,
    maintenanceInterval,
    lastMaintenanceAt: asString(data?.lastMaintenanceAt, ""),
    lastMaintenanceUsage,
    nextMaintenanceAt: asString(data?.nextMaintenanceAt, ""),
    maintenanceHistory: asArray<EquipmentMaintenanceRecord>(data?.maintenanceHistory),
    status,
    notes: asString(data?.notes, ""),
    isActive: data?.isActive !== false,
    createdAt: data?.createdAt,
    updatedAt: data?.updatedAt,
  };

  const metrics = calculateEquipmentMetrics(base);
  return {
    ...base,
    wearRatePerUnit: metrics.wearRatePerUnit,
    maintenanceRatePerUnit: metrics.maintenanceRatePerUnit,
    nextMaintenanceUsage:
      metrics.nextMaintenanceUsage !== null ? metrics.nextMaintenanceUsage : undefined,
  };
}

export function subscribeToEquipments(
  callback: (equipments: Equipment[]) => void
): () => void {
  const path = EQUIPMENTS_COL;
  return onSnapshot(
    query(collection(db, path), limit(300)),
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => normalizeEquipmentRecord(d.id, d.data() as Record<string, any>))
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
      callback(list);
    },
    (error) => {
      console.error("[equipmentService] Listener error:", error);
    }
  );
}

async function allocateEquipmentSkuViaFirestore(existingEquipments?: Equipment[]): Promise<string> {
  const counterRef = doc(db, "sku_counters", "EQP");
  const allSnap = existingEquipments
    ? null
    : await getDocs(query(collection(db, EQUIPMENTS_COL), limit(300)));
  const existingCodes = existingEquipments
    ? existingEquipments
    : (allSnap?.docs.map((d) => d.data() as { code?: string }) ?? []);

  const maxExisting = parseMaxSkuSequence(existingCodes, "EQP");

  return runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    const currentSeq = snap.exists() ? asNumber(snap.data()?.lastSequence, 0) : 0;
    const nextSeq = Math.max(currentSeq, maxExisting) + 1;
    tx.set(counterRef, {
      prefix: "EQP",
      lastSequence: nextSeq,
      updatedAt: serverTimestamp(),
    });
    return formatSkuCode("EQP", nextSeq);
  });
}

function sanitizeEquipmentPayloadForWrite(
  raw: Partial<Equipment>,
  code: string
): Record<string, any> {
  const acquisitionValue = Math.max(0, roundDecimalPrecision(asNumber(raw.acquisitionValue, 0), 2));
  const residualValue = Math.min(
    acquisitionValue,
    Math.max(0, roundDecimalPrecision(asNumber(raw.residualValue, 0), 2))
  );
  const estimatedUsefulLife = Math.max(
    0.0001,
    roundDecimalPrecision(asNumber(raw.estimatedUsefulLife, 1), 4)
  );
  const accumulatedUsage = Math.max(0, roundDecimalPrecision(asNumber(raw.accumulatedUsage, 0), 4));
  const maintenanceEstimatedCost = Math.max(
    0,
    roundDecimalPrecision(asNumber(raw.maintenanceEstimatedCost, 0), 2)
  );
  const maintenanceInterval = Math.max(
    0,
    roundDecimalPrecision(asNumber(raw.maintenanceInterval, 0), 4)
  );
  const lastMaintenanceUsage = Math.max(
    0,
    roundDecimalPrecision(asNumber(raw.lastMaintenanceUsage, 0), 4)
  );
  const maintenanceHistory = asArray<EquipmentMaintenanceRecord>(raw.maintenanceHistory).slice(-200);

  const metrics = calculateEquipmentMetrics({
    acquisitionValue,
    residualValue,
    estimatedUsefulLife,
    accumulatedUsage,
    maintenanceEstimatedCost,
    maintenanceInterval,
    lastMaintenanceUsage,
    maintenanceHistory,
    usageUnit: normalizeEquipmentUsageUnit(raw.usageUnit),
  });

  const payload: Record<string, any> = {
    code,
    companyId: raw.companyId || OFFICIAL_COMPANY_ID,
    name: asString(raw.name).trim(),
    brand: asString(raw.brand).trim(),
    model: asString(raw.model).trim(),
    category: asString(raw.category).trim(),
    categoryId: asString(raw.categoryId).trim(),
    subcategory: asString(raw.subcategory).trim(),
    subcategoryId: asString(raw.subcategoryId).trim(),
    acquisitionValue,
    residualValue,
    acquisitionDate: asString(raw.acquisitionDate).trim(),
    estimatedUsefulLife,
    usageUnit: normalizeEquipmentUsageUnit(raw.usageUnit),
    wearRatePerUnit: metrics.wearRatePerUnit,
    accumulatedUsage,
    maintenanceEstimatedCost,
    maintenanceInterval,
    lastMaintenanceAt: asString(raw.lastMaintenanceAt).trim(),
    lastMaintenanceUsage,
    nextMaintenanceAt: asString(raw.nextMaintenanceAt).trim(),
    ...(metrics.nextMaintenanceUsage !== null
      ? { nextMaintenanceUsage: metrics.nextMaintenanceUsage }
      : {}),
    maintenanceRatePerUnit: metrics.maintenanceRatePerUnit,
    maintenanceHistory,
    status:
      raw.status === "em_manutencao" || raw.status === "inoperante"
        ? raw.status
        : "disponivel",
    notes: asString(raw.notes).trim(),
    isActive: raw.isActive !== false,
    updatedAt: serverTimestamp(),
  };

  return payload;
}

export async function saveEquipmentRecord(
  data: Partial<Equipment>,
  existingEquipments?: Equipment[]
): Promise<string> {
  const isEditing = Boolean(data.id);
  const id = isEditing ? String(data.id) : generateEquipmentDocId();
  const path = `${EQUIPMENTS_COL}/${id}`;

  try {
    let code = asString(data.code).trim();
    if (!code) {
      code = await allocateEquipmentSkuViaFirestore(existingEquipments);
    }

    const payload = sanitizeEquipmentPayloadForWrite(data, code);
    const ref = doc(db, EQUIPMENTS_COL, id);

    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists()) {
        const existingData = snap.data() as Record<string, any>;
        tx.set(ref, {
          ...payload,
          id,
          createdAt: existingData.createdAt || serverTimestamp(),
        });
      } else {
        tx.set(ref, {
          ...payload,
          id,
          createdAt: serverTimestamp(),
        });
      }
    });

    return id;
  } catch (error) {
    handleEquipmentFirestoreError(
      error,
      isEditing ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

export async function deleteEquipmentRecord(id: string): Promise<void> {
  const path = `${EQUIPMENTS_COL}/${id}`;
  try {
    await deleteDoc(doc(db, EQUIPMENTS_COL, id));
  } catch (error) {
    handleEquipmentFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function registerEquipmentMaintenance(params: {
  equipmentId: string;
  date: string;
  cost: number;
  notes?: string;
  performedBy?: string;
  nextMaintenanceAt?: string;
  setAvailable?: boolean;
}): Promise<void> {
  const {
    equipmentId,
    date,
    cost,
    notes,
    performedBy,
    nextMaintenanceAt,
    setAvailable = true,
  } = params;
  const path = `${EQUIPMENTS_COL}/${equipmentId}`;

  try {
    const ref = doc(db, EQUIPMENTS_COL, equipmentId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        throw new Error("Equipamento não encontrado.");
      }
      const existing = normalizeEquipmentRecord(snap.id, snap.data() as Record<string, any>);
      const record: EquipmentMaintenanceRecord = {
        id: `mnt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        date: date || new Date().toISOString().slice(0, 10),
        usageAtMaintenance: existing.accumulatedUsage,
        cost: Math.max(0, roundDecimalPrecision(cost, 2)),
        notes: asString(notes).trim(),
        performedBy: asString(performedBy).trim() || "Administrador",
        createdAt: new Date().toISOString(),
      };

      const nextHistory = [
        ...asArray<EquipmentMaintenanceRecord>(existing.maintenanceHistory),
        record,
      ].slice(-200);
      const updatedMetrics = calculateEquipmentMetrics({
        ...existing,
        lastMaintenanceAt: record.date,
        lastMaintenanceUsage: existing.accumulatedUsage,
        maintenanceHistory: nextHistory,
      });

      tx.update(ref, {
        lastMaintenanceAt: record.date,
        lastMaintenanceUsage: existing.accumulatedUsage,
        nextMaintenanceAt: asString(nextMaintenanceAt).trim(),
        ...(updatedMetrics.nextMaintenanceUsage !== null
          ? { nextMaintenanceUsage: updatedMetrics.nextMaintenanceUsage }
          : {}),
        wearRatePerUnit: updatedMetrics.wearRatePerUnit,
        maintenanceRatePerUnit: updatedMetrics.maintenanceRatePerUnit,
        maintenanceHistory: nextHistory,
        status: setAvailable ? "disponivel" : existing.status,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleEquipmentFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function recordManualEquipmentUsage(params: {
  equipmentId: string;
  usageDelta: number;
}): Promise<void> {
  const path = `${EQUIPMENTS_COL}/${params.equipmentId}`;
  try {
    const ref = doc(db, EQUIPMENTS_COL, params.equipmentId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        throw new Error("Equipamento não encontrado.");
      }
      const existing = normalizeEquipmentRecord(snap.id, snap.data() as Record<string, any>);
      const nextAccumulated = Math.max(
        0,
        roundDecimalPrecision(existing.accumulatedUsage + params.usageDelta, 4)
      );
      tx.update(ref, {
        accumulatedUsage: nextAccumulated,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleEquipmentFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Records or adjusts actual equipment usage for an order via backend transaction
 * (strictly idempotent — never double-counts across edits or stage transitions,
 * and never deducts physical insumo stock).
 */
export async function recordOrderEquipmentUsageAPI(payload: {
  orderId: string;
  actualUsages: Array<{
    equipmentId: string;
    equipmentName?: string;
    equipmentCode?: string;
    usageUnit?: EquipmentUsageUnit;
    estimatedQuantity?: number;
    actualQuantity: number;
    notes?: string;
  }>;
  userId: string;
}) {
  const res = await fetch(buildApiUrl("/api/production/equipment-usage"), {
    method: "POST",
    headers: await getAdminAuthHeaders(true),
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Erro ao registrar utilização dos equipamentos.");
  }
  return data;
}
