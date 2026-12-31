import type {
  CartItem,
  Equipment,
  EquipmentStatus,
  EquipmentUsageUnit,
  Order,
  OrderEquipmentUsageItem,
  Product,
  ProductLinkedEquipment,
} from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "./safeData.js";
import { roundDecimalPrecision } from "./insumoPricing.js";

export interface EquipmentUsageUnitOption {
  value: EquipmentUsageUnit;
  label: string;
  shortLabel: string;
  singularLabel: string;
}

export const EQUIPMENT_USAGE_UNIT_OPTIONS: EquipmentUsageUnitOption[] = [
  { value: "minutos", label: "Minutos", shortLabel: "min", singularLabel: "minuto" },
  { value: "horas", label: "Horas", shortLabel: "h", singularLabel: "hora" },
  { value: "impressoes", label: "Impressões", shortLabel: "imp.", singularLabel: "impressão" },
  { value: "cortes", label: "Cortes", shortLabel: "cortes", singularLabel: "corte" },
  { value: "operacoes", label: "Operações", shortLabel: "op.", singularLabel: "operação" },
];

export const EQUIPMENT_STATUS_OPTIONS: Array<{
  value: EquipmentStatus;
  label: string;
  badgeClass: string;
  dotClass: string;
}> = [
  {
    value: "disponivel",
    label: "Disponível",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dotClass: "bg-emerald-500",
  },
  {
    value: "em_manutencao",
    label: "Em manutenção",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500",
  },
  {
    value: "inoperante",
    label: "Inoperante",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
    dotClass: "bg-rose-500",
  },
];

export function normalizeEquipmentUsageUnit(raw: unknown): EquipmentUsageUnit {
  const s = asString(raw, "minutos").trim().toLowerCase();
  if (s === "hora" || s === "horas" || s === "h") return "horas";
  if (s === "impressao" || s === "impressão" || s === "impressoes" || s === "impressões" || s === "imp" || s === "imp.") {
    return "impressoes";
  }
  if (s === "corte" || s === "cortes") return "cortes";
  if (s === "operacao" || s === "operação" || s === "operacoes" || s === "operações" || s === "op" || s === "op.") {
    return "operacoes";
  }
  return "minutos";
}

export function getEquipmentUsageUnitMeta(unit: unknown): EquipmentUsageUnitOption {
  const normalized = normalizeEquipmentUsageUnit(unit);
  return (
    EQUIPMENT_USAGE_UNIT_OPTIONS.find((opt) => opt.value === normalized) ||
    EQUIPMENT_USAGE_UNIT_OPTIONS[0]
  );
}

export function getEquipmentStatusMeta(status: unknown) {
  const normalized = asString(status, "disponivel").trim().toLowerCase() as EquipmentStatus;
  return (
    EQUIPMENT_STATUS_OPTIONS.find((opt) => opt.value === normalized) ||
    EQUIPMENT_STATUS_OPTIONS[0]
  );
}

export type MaintenanceAlertLevel = "ok" | "upcoming" | "overdue";
export type MaintenanceRateSource = "estimada" | "historico" | "nenhuma";

export interface EquipmentMetrics {
  acquisitionValue: number;
  residualValue: number;
  depreciableBase: number;
  wearRatePerUnit: number;
  amortizedWearValue: number;
  maintenanceRatePerUnit: number;
  maintenanceRateSource: MaintenanceRateSource;
  registeredMaintenanceTotal: number;
  registeredMaintenanceCount: number;
  averageRegisteredMaintenanceCost: number;
  totalRatePerUnit: number;
  estimatedUsefulLife: number;
  accumulatedUsage: number;
  remainingUsefulLife: number;
  usefulLifeUsedPercent: number;
  lastMaintenanceUsage: number;
  maintenanceInterval: number;
  usageSinceLastMaintenance: number;
  nextMaintenanceUsage: number | null;
  remainingBeforeMaintenance: number | null;
  maintenanceProgressPercent: number;
  maintenanceAlertLevel: MaintenanceAlertLevel;
  maintenanceAlertMessage: string | null;
}

/**
 * Computes wear rate, maintenance rate, remaining useful life, and maintenance alert state.
 * - Wear rate uses depreciable base: max(0, acquisitionValue - residualValue) / estimatedUsefulLife.
 * - Maintenance rate uses preventive estimate (maintenanceEstimatedCost / maintenanceInterval) when
 *   both are configured; otherwise falls back to registered maintenanceHistory costs without double-counting.
 * - Preserves 6-decimal internal precision for unit rates; UI formats values to 2 decimal places.
 * - Never deducts stock — tracks purely operational wear & maintenance intervals.
 */
export function calculateEquipmentMetrics(
  eq: Partial<Equipment> | null | undefined,
  referenceDateIso?: string
): EquipmentMetrics {
  const acquisitionValue = Math.max(0, asNumber(eq?.acquisitionValue, 0));
  const rawResidualValue = Math.max(0, asNumber(eq?.residualValue, 0));
  const residualValue = roundDecimalPrecision(Math.min(acquisitionValue, rawResidualValue), 2);
  const depreciableBase = Math.max(0, roundDecimalPrecision(acquisitionValue - residualValue, 2));

  const estimatedUsefulLife = Math.max(0, asNumber(eq?.estimatedUsefulLife, 0));
  const accumulatedUsage = Math.max(0, asNumber(eq?.accumulatedUsage, 0));

  const maintenanceEstimatedCost = Math.max(0, asNumber(eq?.maintenanceEstimatedCost, 0));
  const maintenanceInterval = Math.max(0, asNumber(eq?.maintenanceInterval, 0));
  const lastMaintenanceUsage = Math.max(0, asNumber(eq?.lastMaintenanceUsage, 0));

  const historyRecords = asArray(eq?.maintenanceHistory).filter(
    (rec) => rec && typeof rec === "object"
  );
  let registeredMaintenanceTotalRaw = 0;
  let registeredMaintenanceCount = 0;
  for (const rec of historyRecords) {
    const recCost = Math.max(0, asNumber((rec as { cost?: unknown }).cost, 0));
    registeredMaintenanceTotalRaw += recCost;
    if (recCost > 0) {
      registeredMaintenanceCount += 1;
    }
  }
  const registeredMaintenanceTotal = roundDecimalPrecision(registeredMaintenanceTotalRaw, 2);
  const averageRegisteredMaintenanceCost =
    registeredMaintenanceCount > 0
      ? roundDecimalPrecision(registeredMaintenanceTotal / registeredMaintenanceCount, 2)
      : 0;

  const wearRatePerUnit =
    estimatedUsefulLife > 0
      ? roundDecimalPrecision(depreciableBase / estimatedUsefulLife, 6)
      : 0;

  const amortizedWearValue = Math.min(
    depreciableBase,
    roundDecimalPrecision(accumulatedUsage * wearRatePerUnit, 2)
  );

  let maintenanceRatePerUnit = 0;
  let maintenanceRateSource: MaintenanceRateSource = "nenhuma";
  if (maintenanceInterval > 0 && maintenanceEstimatedCost > 0) {
    maintenanceRatePerUnit = roundDecimalPrecision(
      maintenanceEstimatedCost / maintenanceInterval,
      6
    );
    maintenanceRateSource = "estimada";
  } else if (registeredMaintenanceTotal > 0) {
    if (maintenanceInterval > 0 && averageRegisteredMaintenanceCost > 0) {
      maintenanceRatePerUnit = roundDecimalPrecision(
        averageRegisteredMaintenanceCost / maintenanceInterval,
        6
      );
      maintenanceRateSource = "historico";
    } else if (estimatedUsefulLife > 0) {
      maintenanceRatePerUnit = roundDecimalPrecision(
        registeredMaintenanceTotal / estimatedUsefulLife,
        6
      );
      maintenanceRateSource = "historico";
    }
  }

  const totalRatePerUnit = roundDecimalPrecision(
    wearRatePerUnit + maintenanceRatePerUnit,
    6
  );

  const remainingUsefulLife = Math.max(
    0,
    roundDecimalPrecision(estimatedUsefulLife - accumulatedUsage, 4)
  );
  const usefulLifeUsedPercent =
    estimatedUsefulLife > 0
      ? Math.min(100, roundDecimalPrecision((accumulatedUsage / estimatedUsefulLife) * 100, 1))
      : 0;

  const usageSinceLastMaintenance = Math.max(
    0,
    roundDecimalPrecision(accumulatedUsage - lastMaintenanceUsage, 4)
  );
  const nextMaintenanceUsage =
    maintenanceInterval > 0
      ? roundDecimalPrecision(lastMaintenanceUsage + maintenanceInterval, 4)
      : null;
  const remainingBeforeMaintenance =
    nextMaintenanceUsage !== null
      ? roundDecimalPrecision(nextMaintenanceUsage - accumulatedUsage, 4)
      : null;

  const maintenanceProgressPercent =
    maintenanceInterval > 0
      ? Math.min(
          100,
          roundDecimalPrecision((usageSinceLastMaintenance / maintenanceInterval) * 100, 1)
        )
      : 0;

  const unitMeta = getEquipmentUsageUnitMeta(eq?.usageUnit);

  let maintenanceAlertLevel: MaintenanceAlertLevel = "ok";
  let maintenanceAlertMessage: string | null = null;

  const todayIso = (referenceDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const nextDateStr = asString(eq?.nextMaintenanceAt).trim().slice(0, 10);
  const isDateOverdue = Boolean(nextDateStr && /^\d{4}-\d{2}-\d{2}$/.test(nextDateStr) && nextDateStr <= todayIso);

  if (remainingBeforeMaintenance !== null && remainingBeforeMaintenance <= 0) {
    maintenanceAlertLevel = "overdue";
    const overdueAmt = Math.abs(remainingBeforeMaintenance);
    maintenanceAlertMessage =
      overdueAmt > 0
        ? `Manutenção vencida há ${overdueAmt} ${unitMeta.shortLabel}`
        : `Manutenção preventiva atingida (${maintenanceInterval} ${unitMeta.shortLabel})`;
  } else if (isDateOverdue) {
    maintenanceAlertLevel = "overdue";
    const [y, m, d] = nextDateStr.split("-");
    const formattedDateBR = y && m && d ? `${d}/${m}/${y}` : nextDateStr;
    maintenanceAlertMessage = `Manutenção prevista em ${formattedDateBR} vencida`;
  } else if (
    remainingBeforeMaintenance !== null &&
    maintenanceInterval > 0 &&
    remainingBeforeMaintenance <= maintenanceInterval * 0.15
  ) {
    maintenanceAlertLevel = "upcoming";
    maintenanceAlertMessage = `Manutenção próxima: faltam ${remainingBeforeMaintenance} ${unitMeta.shortLabel}`;
  }

  return {
    acquisitionValue,
    residualValue,
    depreciableBase,
    wearRatePerUnit,
    amortizedWearValue,
    maintenanceRatePerUnit,
    maintenanceRateSource,
    registeredMaintenanceTotal,
    registeredMaintenanceCount,
    averageRegisteredMaintenanceCost,
    totalRatePerUnit,
    estimatedUsefulLife,
    accumulatedUsage,
    remainingUsefulLife,
    usefulLifeUsedPercent,
    lastMaintenanceUsage,
    maintenanceInterval,
    usageSinceLastMaintenance,
    nextMaintenanceUsage,
    remainingBeforeMaintenance,
    maintenanceProgressPercent,
    maintenanceAlertLevel,
    maintenanceAlertMessage,
  };
}

export interface ProductEquipmentBreakdownLine {
  equipmentId: string;
  equipmentName: string;
  equipmentCode: string;
  usageUnit: EquipmentUsageUnit;
  usageQuantity: number;
  usageMode: "per_unit" | "per_batch";
  batchSize: number;
  effectiveUsagePerUnit: number;
  wearRatePerUnit: number;
  maintenanceRatePerUnit: number;
  wearCostPerProductUnit: number;
  maintenanceCostPerProductUnit: number;
  totalCostPerProductUnit: number;
}

export interface ProductEquipmentCostsResult {
  wearCost: number;
  maintenanceCost: number;
  totalEquipmentCost: number;
  lines: ProductEquipmentBreakdownLine[];
}

/**
 * Calculates ONLY wear and maintenance costs for equipment EXPLICITLY linked to the product.
 * Never applies global equipment overhead to unlinked products.
 * Never charges consumable inks/materials here (those are accounted solely in the product composition).
 */
export function calculateProductEquipmentCosts(
  linkedEquipments: ProductLinkedEquipment[] | undefined | null,
  equipmentsCatalog: Partial<Equipment>[] | undefined | null
): ProductEquipmentCostsResult {
  const links = asArray<ProductLinkedEquipment>(linkedEquipments).filter(
    (entry) => entry && asString(entry.equipmentId).trim().length > 0
  );
  if (links.length === 0) {
    return {
      wearCost: 0,
      maintenanceCost: 0,
      totalEquipmentCost: 0,
      lines: [],
    };
  }

  const eqMap = new Map<string, Partial<Equipment>>();
  for (const eq of asArray<Partial<Equipment>>(equipmentsCatalog)) {
    if (eq?.id) {
      eqMap.set(eq.id, eq);
    }
  }

  let totalWear = 0;
  let totalMaintenance = 0;
  const lines: ProductEquipmentBreakdownLine[] = [];

  for (const link of links) {
    const eq = eqMap.get(link.equipmentId);
    const usageQuantity = Math.max(0, asNumber(link.usageQuantity, 0));
    const usageMode = link.usageMode === "per_batch" ? "per_batch" : "per_unit";
    const batchSize =
      usageMode === "per_batch"
        ? Math.max(1, asNumber(link.batchSize, 1))
        : 1;
    const effectiveUsagePerUnit =
      usageQuantity > 0
        ? roundDecimalPrecision(usageQuantity / batchSize, 6)
        : 0;

    const metrics = eq ? calculateEquipmentMetrics(eq) : null;
    const wearRatePerUnit = metrics ? metrics.wearRatePerUnit : 0;
    const maintenanceRatePerUnit = metrics ? metrics.maintenanceRatePerUnit : 0;

    const wearCostPerProductUnit = roundDecimalPrecision(
      effectiveUsagePerUnit * wearRatePerUnit,
      6
    );
    const maintenanceCostPerProductUnit = roundDecimalPrecision(
      effectiveUsagePerUnit * maintenanceRatePerUnit,
      6
    );
    const totalCostPerProductUnit = roundDecimalPrecision(
      wearCostPerProductUnit + maintenanceCostPerProductUnit,
      6
    );

    totalWear += wearCostPerProductUnit;
    totalMaintenance += maintenanceCostPerProductUnit;

    lines.push({
      equipmentId: link.equipmentId,
      equipmentName: eq?.name || link.equipmentName || "Equipamento",
      equipmentCode: eq?.code || link.equipmentCode || "",
      usageUnit: normalizeEquipmentUsageUnit(eq?.usageUnit || link.usageUnit),
      usageQuantity,
      usageMode,
      batchSize,
      effectiveUsagePerUnit,
      wearRatePerUnit,
      maintenanceRatePerUnit,
      wearCostPerProductUnit,
      maintenanceCostPerProductUnit,
      totalCostPerProductUnit,
    });
  }

  const wearCost = roundDecimalPrecision(totalWear, 4);
  const maintenanceCost = roundDecimalPrecision(totalMaintenance, 4);

  return {
    wearCost,
    maintenanceCost,
    totalEquipmentCost: roundDecimalPrecision(wearCost + maintenanceCost, 4),
    lines,
  };
}

export interface LaborPerMinuteInput {
  laborMinutes?: number | null;
  laborMode?: "per_unit" | "per_batch" | null;
  laborBatchSize?: number | null;
  ratePerMinute?: number | null;
  /** Used ONLY when laborMinutes is not configured on legacy products */
  legacyLaborCost?: number | null;
}

export interface LaborPerMinuteResult {
  effectiveMinutesPerUnit: number;
  ratePerMinute: number;
  laborCost: number;
  isFromMinutes: boolean;
}

/**
 * Calculates labor cost strictly from minutes spent × global per-minute rate.
 * Does NOT require fixed daily work hours or monthly schedules.
 */
export function calculateLaborPerMinuteCost(
  input: LaborPerMinuteInput
): LaborPerMinuteResult {
  const ratePerMinute = Math.max(0, roundDecimalPrecision(asNumber(input.ratePerMinute, 0), 6));
  const rawMinutes = asNumber(input.laborMinutes, NaN);
  const hasExplicitMinutes = Number.isFinite(rawMinutes) && rawMinutes > 0;

  if (hasExplicitMinutes) {
    const mode = input.laborMode === "per_batch" ? "per_batch" : "per_unit";
    const batchSize =
      mode === "per_batch"
        ? Math.max(1, asNumber(input.laborBatchSize, 1))
        : 1;
    const effectiveMinutesPerUnit = roundDecimalPrecision(rawMinutes / batchSize, 4);
    const laborCost = roundDecimalPrecision(effectiveMinutesPerUnit * ratePerMinute, 4);
    return {
      effectiveMinutesPerUnit,
      ratePerMinute,
      laborCost,
      isFromMinutes: true,
    };
  }

  const legacyCost = Math.max(0, roundDecimalPrecision(asNumber(input.legacyLaborCost, 0), 4));
  return {
    effectiveMinutesPerUnit: 0,
    ratePerMinute,
    laborCost: legacyCost,
    isFromMinutes: false,
  };
}

/**
 * Resolves the active per-minute labor rate from settings (supporting array + direct scalar).
 * Falls back to legacy `global_labor_cost_per_hour / 60` only if `global_labor_cost_per_minute` is unset.
 */
export function resolveGlobalLaborRatePerMinute(
  settings: Record<string, any> | null | undefined
): number {
  if (!settings) return 0;
  const list = asArray<{ value?: number }>(settings.labor_minute_list);
  const listSum = list.reduce((sum, item) => sum + Math.max(0, asNumber(item?.value, 0)), 0);
  if (listSum > 0) {
    return roundDecimalPrecision(listSum, 6);
  }
  const direct = asNumber(settings.global_labor_cost_per_minute, NaN);
  if (Number.isFinite(direct) && direct >= 0) {
    return roundDecimalPrecision(direct, 6);
  }
  const legacyHourly = asNumber(settings.global_labor_cost_per_hour, 0);
  if (legacyHourly > 0) {
    return roundDecimalPrecision(legacyHourly / 60, 6);
  }
  return 0;
}

/**
 * Computes estimated equipment usage across all items in an order based on each product/service's
 * explicitly linked equipment list (`product.linkedEquipments`).
 */
export function calculateOrderEstimatedEquipmentUsage(
  order: Partial<Order> | null | undefined,
  products: Partial<Product>[] | undefined | null,
  equipmentsCatalog: Partial<Equipment>[] | undefined | null
): OrderEquipmentUsageItem[] {
  const items = asArray<CartItem>(order?.items).filter(Boolean);
  if (items.length === 0) return [];

  const prodMap = new Map<string, Partial<Product>>();
  for (const p of asArray<Partial<Product>>(products)) {
    if (p?.id) prodMap.set(p.id, p);
  }

  const eqMap = new Map<string, Partial<Equipment>>();
  for (const eq of asArray<Partial<Equipment>>(equipmentsCatalog)) {
    if (eq?.id) eqMap.set(eq.id, eq);
  }

  const aggregated = new Map<string, OrderEquipmentUsageItem>();

  for (const item of items) {
    const prodId = asString(item.productId || item.id).trim();
    const product = prodMap.get(prodId) || item;
    const links = asArray<ProductLinkedEquipment>(
      product?.linkedEquipments ?? item?.linkedEquipments
    );
    if (links.length === 0) continue;

    const itemQty = Math.max(1, asNumber(item.quantity, 1));
    const breakdown = calculateProductEquipmentCosts(links, equipmentsCatalog);

    for (const line of breakdown.lines) {
      if (line.effectiveUsagePerUnit <= 0) continue;
      const estimatedForItem = roundDecimalPrecision(
        line.effectiveUsagePerUnit * itemQty,
        4
      );
      const eq = eqMap.get(line.equipmentId);
      const existing = aggregated.get(line.equipmentId);
      if (existing) {
        existing.estimatedQuantity = roundDecimalPrecision(
          existing.estimatedQuantity + estimatedForItem,
          4
        );
        existing.actualQuantity = existing.estimatedQuantity;
      } else {
        aggregated.set(line.equipmentId, {
          equipmentId: line.equipmentId,
          equipmentName: eq?.name || line.equipmentName,
          equipmentCode: eq?.code || line.equipmentCode,
          usageUnit: normalizeEquipmentUsageUnit(eq?.usageUnit || line.usageUnit),
          estimatedQuantity: estimatedForItem,
          actualQuantity: estimatedForItem,
        });
      }
    }
  }

  return Array.from(aggregated.values());
}
