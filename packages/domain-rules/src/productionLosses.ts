import type {
  Componente,
  Equipment,
  Insumo,
  InsumoUnit,
} from "@lapallyra/contracts";
import {
  calculateEquipmentMetrics,
  normalizeEquipmentUsageUnit,
} from "./equipmentPricing.js";
import {
  convertUnitQuantity,
  getEffectiveInsumoUnitCost,
  normalizeInsumoUnit,
  roundDecimalPrecision,
} from "./insumoPricing.js";
import { asArray, asNumber, asString } from "./safeData.js";

export type ProductionLossType =
  | "material_loss"
  | "component_loss"
  | "additional_time"
  | "equipment_usage"
  | "rework"
  | "machine_damage"
  | "other_cost";

export type DbLossRecordKind =
  | "material_loss"
  | "component_loss"
  | "additional_time"
  | "equipment_usage"
  | "rework"
  | "machine_damage";

export type MachineDamageCategory =
  | "reparo"
  | "utilizacao"
  | "baixa_patrimonial";

export interface ProductionLossTypeOption {
  value: ProductionLossType;
  dbRecordKind: DbLossRecordKind;
  label: string;
  shortLabel: string;
  description: string;
  affectsStock: boolean;
  requiresEquipment: boolean;
  badgeClass: string;
}

export const PRODUCTION_LOSS_TYPE_OPTIONS: ProductionLossTypeOption[] = [
  {
    value: "material_loss",
    dbRecordKind: "material_loss",
    label: "Insumo",
    shortLabel: "Insumo",
    description: "Perda física de matéria-prima (papel, BOPP, tinta, etc.).",
    affectsStock: true,
    requiresEquipment: false,
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
  {
    value: "component_loss",
    dbRecordKind: "component_loss",
    label: "Componente",
    shortLabel: "Componente",
    description: "Perda de componente ou peça intermediária fabricada/comprada.",
    affectsStock: true,
    requiresEquipment: false,
    badgeClass: "bg-orange-50 text-orange-800 border-orange-200",
  },
  {
    value: "additional_time",
    dbRecordKind: "additional_time",
    label: "Mão de obra e tempo adicional",
    shortLabel: "Mão de obra",
    description: "Tempo extra de trabalho calculado conforme custo/minuto configurado.",
    affectsStock: false,
    requiresEquipment: false,
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
  },
  {
    value: "equipment_usage",
    dbRecordKind: "equipment_usage",
    label: "Utilização de equipamento",
    shortLabel: "Uso equip.",
    description: "Desgaste e manutenção proporcional por uso adicional de máquina.",
    affectsStock: false,
    requiresEquipment: true,
    badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200",
  },
  {
    value: "rework",
    dbRecordKind: "rework",
    label: "Retrabalho",
    shortLabel: "Retrabalho",
    description: "Refazimento de etapa/unidade com ou sem consumo extra de material.",
    affectsStock: true,
    requiresEquipment: false,
    badgeClass: "bg-purple-50 text-purple-800 border-purple-200",
  },
  {
    value: "machine_damage",
    dbRecordKind: "machine_damage",
    label: "Equipamento danificado",
    shortLabel: "Dano equip.",
    description: "Ocorrência de falha/dano vinculada ao histórico e manutenção da máquina.",
    affectsStock: false,
    requiresEquipment: true,
    badgeClass: "bg-red-50 text-red-800 border-red-200",
  },
  {
    value: "other_cost",
    dbRecordKind: "rework",
    label: "Outros custos",
    shortLabel: "Outros",
    description: "Frete de reposição, terceirização ou outro custo extraordinário.",
    affectsStock: false,
    requiresEquipment: false,
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  },
];

export const MACHINE_DAMAGE_CATEGORY_OPTIONS: Array<{
  value: MachineDamageCategory;
  label: string;
  description: string;
}> = [
  {
    value: "reparo",
    label: "Despesa de reparo",
    description: "Peças, assistência técnica ou conserto corretivo da máquina.",
  },
  {
    value: "utilizacao",
    label: "Utilização / desgaste",
    description: "Impacto operacional de uso extraordinário sem baixa patrimonial.",
  },
  {
    value: "baixa_patrimonial",
    label: "Baixa patrimonial",
    description: "Perda definitiva / inutilização do equipamento (marca como inoperante).",
  },
];

export function getProductionLossTypeMeta(type: unknown): ProductionLossTypeOption {
  const key = asString(type, "material_loss").trim().toLowerCase();
  return (
    PRODUCTION_LOSS_TYPE_OPTIONS.find((opt) => opt.value === key) ||
    PRODUCTION_LOSS_TYPE_OPTIONS[0]
  );
}

export function mapLossTypeToDbRecordKind(lossType: ProductionLossType): DbLossRecordKind {
  return getProductionLossTypeMeta(lossType).dbRecordKind;
}

export function normalizeLossUnitForDb(unit: unknown): string {
  const raw = asString(unit, "unid").trim().toLowerCase();
  if (raw === "pacote" || raw === "pacotes" || raw === "pct") return "pct";
  if (raw === "caixa" || raw === "cx") return "cx";
  if (raw === "rolo" || raw === "rolos") return "rolo";
  if (raw === "frasco" || raw === "frascos") return "frasco";
  if (raw === "min" || raw === "minuto" || raw === "minutos") return "minutos";
  if (raw === "h" || raw === "hora" || raw === "horas") return "horas";
  if (raw === "impressoes" || raw === "impressões" || raw === "imp" || raw === "imp.") {
    return "impressoes";
  }
  if (raw === "cortes") return "cortes";
  if (raw === "operacoes" || raw === "operações") return "operacoes";
  return normalizeInsumoUnit(raw);
}

export interface LossNotesMeta {
  lossType?: ProductionLossType;
  itemName?: string;
  itemCode?: string;
  orderCode?: string;
  productId?: string;
  productLabel?: string;
  unitLabel?: string;
  occurredDate?: string; // yyyy-MM-dd
  damageCategory?: MachineDamageCategory;
  packageMultiplier?: number;
  stockUnit?: string;
  stockDeductedQty?: number;
  linkExistingMovementId?: string;
  alreadyStockAccounted?: boolean;
  equipmentMaintenanceId?: string;
  setEquipmentStatus?: "em_manutencao" | "inoperante" | null;
  isReversal?: boolean;
  reversalOfId?: string;
  isReversed?: boolean;
  reversedById?: string;
  reversedAt?: string;
  reversalReason?: string;
  userNotes?: string;
}

const META_PREFIX = "[[LAPALLYRA_LOSS_META:";
const META_SUFFIX = "]]";

export function encodeLossNotesMeta(meta: LossNotesMeta): string {
  const cleanMeta: LossNotesMeta = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== undefined && v !== null && v !== "") {
      (cleanMeta as any)[k] = v;
    }
  }
  const json = JSON.stringify(cleanMeta);
  const noteText = asString(meta.userNotes).trim();
  return noteText ? `${noteText}\n${META_PREFIX}${json}${META_SUFFIX}` : `${META_PREFIX}${json}${META_SUFFIX}`;
}

export function decodeLossNotesMeta(notes: unknown): LossNotesMeta {
  const raw = asString(notes).trim();
  if (!raw) return {};
  const start = raw.lastIndexOf(META_PREFIX);
  const end = raw.lastIndexOf(META_SUFFIX);
  if (start >= 0 && end > start) {
    const jsonStr = raw.slice(start + META_PREFIX.length, end);
    const userNotes = raw.slice(0, start).trim();
    try {
      const parsed = JSON.parse(jsonStr) as LossNotesMeta;
      return {
        ...parsed,
        userNotes: userNotes || parsed.userNotes || undefined,
      };
    } catch {
      return { userNotes: raw };
    }
  }
  return { userNotes: raw };
}

export interface LossLineDraft {
  draftId: string;
  lossType: ProductionLossType;
  itemId?: string; // insumoId, componenteId, or equipmentId
  itemName: string;
  itemCode?: string;
  orderItemId?: string;
  orderItemUnitId?: string;
  productLabel?: string;
  unitLabel?: string;
  quantity: number;
  unit: string;
  packageMultiplier?: number; // e.g., 50 folhas per pct
  stockUnit?: string; // e.g., "folha", "m", "l"
  unitCost: number;
  totalCost: number;
  monetaryImpact: number;
  additionalMinutes: number;
  reason: string;
  occurredDate: string; // yyyy-MM-dd
  notes?: string;
  damageCategory?: MachineDamageCategory;
  setEquipmentStatus?: "em_manutencao" | "inoperante" | null;
  linkExistingMovementId?: string;
}

export interface ProductionLossEntryView {
  id: string;
  companyId: string;
  orderId: string;
  orderCode?: string;
  orderItemId?: string | null;
  orderItemUnitId?: string | null;
  productLabel?: string;
  unitLabel?: string;
  recordKind: DbLossRecordKind;
  lossType: ProductionLossType;
  itemName: string;
  itemCode?: string;
  insumoId?: string | null;
  equipmentId?: string | null;
  stockMovementId?: string | null;
  quantity: number;
  unit: string;
  additionalMinutes: number;
  unitCostSnapshot: number;
  totalCost: number;
  monetaryImpact: number;
  reason: string;
  responsibleName: string;
  responsibleUserId?: string | null;
  occurredAt: string;
  occurredDate: string;
  idempotencyKey: string;
  isAccounted: boolean;
  notes?: string;
  damageCategory?: MachineDamageCategory;
  stockUnit?: string;
  stockDeductedQty?: number;
  alreadyStockAccounted?: boolean;
  linkExistingMovementId?: string;
  equipmentMaintenanceId?: string;
  isReversal: boolean;
  reversalOfId?: string;
  isReversed: boolean;
  reversedById?: string;
  reversedAt?: string;
  reversalReason?: string;
}

export interface LossUnitConversionResult {
  factorToBase: number;
  stockQty: number;
  stockUnit: string;
  additionalMinutes: number;
  conversionLabel: string | null;
}

/**
 * Computes exact conversion between the loss entry unit and the catalog stock/base unit.
 * Examples:
 * - 2 pct (packageMultiplier=50, stockUnit='folha') -> 100 folha
 * - 150 cm (stockUnit='m') -> 1.5 m
 * - 30 ml (stockUnit='l') -> 0.03 l
 * - 1.5 horas (additional_time) -> 90 minutos
 */
export function resolveLossUnitConversion(params: {
  lossType: ProductionLossType;
  quantity: number;
  entryUnit: string;
  stockUnit?: string;
  packageMultiplier?: number;
}): LossUnitConversionResult {
  const qty = Math.max(0, asNumber(params.quantity, 0));
  const entryUnitNorm = normalizeLossUnitForDb(params.entryUnit);

  if (params.lossType === "additional_time") {
    const minutes = entryUnitNorm === "horas" ? roundDecimalPrecision(qty * 60, 6) : roundDecimalPrecision(qty, 6);
    return {
      factorToBase: entryUnitNorm === "horas" ? 60 : 1,
      stockQty: minutes,
      stockUnit: "minutos",
      additionalMinutes: minutes,
      conversionLabel: entryUnitNorm === "horas" ? `${qty} h = ${minutes} min` : null,
    };
  }

  const targetStockUnit = params.stockUnit ? normalizeLossUnitForDb(params.stockUnit) : entryUnitNorm;

  if (
    (entryUnitNorm === "pct" || entryUnitNorm === "cx" || entryUnitNorm === "rolo" || entryUnitNorm === "frasco") &&
    targetStockUnit !== entryUnitNorm
  ) {
    const mult = Math.max(0, asNumber(params.packageMultiplier, 0));
    if (mult > 0) {
      const converted = roundDecimalPrecision(qty * mult, 6);
      return {
        factorToBase: mult,
        stockQty: converted,
        stockUnit: targetStockUnit,
        additionalMinutes: 0,
        conversionLabel: `${qty} ${entryUnitNorm} = ${converted} ${targetStockUnit} (${mult} ${targetStockUnit}/${entryUnitNorm})`,
      };
    }
  }

  if (entryUnitNorm === targetStockUnit) {
    return {
      factorToBase: 1,
      stockQty: roundDecimalPrecision(qty, 6),
      stockUnit: targetStockUnit,
      additionalMinutes: 0,
      conversionLabel: null,
    };
  }

  // Try physical dimension conversions via insumoPricing
  const converted = convertUnitQuantity(
    qty,
    normalizeInsumoUnit(entryUnitNorm),
    normalizeInsumoUnit(targetStockUnit)
  );
  if (converted !== null && qty > 0) {
    const factor = roundDecimalPrecision(converted / qty, 6);
    return {
      factorToBase: factor,
      stockQty: converted,
      stockUnit: targetStockUnit,
      additionalMinutes: 0,
      conversionLabel: `${qty} ${entryUnitNorm} = ${converted} ${targetStockUnit}`,
    };
  }

  // Equipment time conversions (horas <-> minutos)
  if (entryUnitNorm === "horas" && targetStockUnit === "minutos") {
    const mins = roundDecimalPrecision(qty * 60, 6);
    return {
      factorToBase: 60,
      stockQty: mins,
      stockUnit: "minutos",
      additionalMinutes: 0,
      conversionLabel: `${qty} h = ${mins} min`,
    };
  }
  if (entryUnitNorm === "minutos" && targetStockUnit === "horas") {
    const hrs = roundDecimalPrecision(qty / 60, 6);
    return {
      factorToBase: roundDecimalPrecision(1 / 60, 6),
      stockQty: hrs,
      stockUnit: "horas",
      additionalMinutes: 0,
      conversionLabel: `${qty} min = ${hrs} h`,
    };
  }

  return {
    factorToBase: 1,
    stockQty: roundDecimalPrecision(qty, 6),
    stockUnit: targetStockUnit,
    additionalMinutes: 0,
    conversionLabel: null,
  };
}

export function resolveUnitCostForLossItem(params: {
  lossType: ProductionLossType;
  entryUnit: string;
  insumo?: Partial<Insumo | Componente> | null;
  equipment?: Partial<Equipment> | null;
  laborRatePerMinute?: number;
  damageCategory?: MachineDamageCategory;
  packageMultiplierOverride?: number;
}): {
  unitCost: number;
  stockUnit: string;
  packageMultiplier?: number;
  sourceLabel: string;
} {
  const entryUnitNorm = normalizeLossUnitForDb(params.entryUnit);

  if (params.lossType === "additional_time") {
    const perMin = Math.max(0, roundDecimalPrecision(asNumber(params.laborRatePerMinute, 0), 6));
    const unitCost = entryUnitNorm === "horas" ? roundDecimalPrecision(perMin * 60, 6) : perMin;
    return {
      unitCost,
      stockUnit: "minutos",
      sourceLabel:
        perMin > 0
          ? `Mão de obra configurada (R$ ${perMin.toFixed(4)}/min)`
          : "Taxa de mão de obra não configurada",
    };
  }

  if (params.lossType === "equipment_usage" && params.equipment) {
    const metrics = calculateEquipmentMetrics(params.equipment);
    const eqUnit = normalizeEquipmentUsageUnit(params.equipment.usageUnit);
    const conv = resolveLossUnitConversion({
      lossType: "equipment_usage",
      quantity: 1,
      entryUnit: entryUnitNorm,
      stockUnit: eqUnit,
    });
    const unitCost = roundDecimalPrecision(metrics.totalRatePerUnit * conv.factorToBase, 6);
    return {
      unitCost,
      stockUnit: eqUnit,
      sourceLabel: `Desgaste + manutenção (${eqUnit})`,
    };
  }

  if (params.lossType === "machine_damage" && params.equipment) {
    const metrics = calculateEquipmentMetrics(params.equipment);
    if (params.damageCategory === "baixa_patrimonial") {
      const bookValue = Math.max(
        0,
        roundDecimalPrecision(metrics.acquisitionValue - metrics.amortizedWearValue, 2)
      );
      return {
        unitCost: bookValue,
        stockUnit: "unid",
        sourceLabel: "Valor líquido contábil (baixa patrimonial)",
      };
    }
    if (params.damageCategory === "utilizacao") {
      return {
        unitCost: roundDecimalPrecision(metrics.totalRatePerUnit, 6),
        stockUnit: normalizeEquipmentUsageUnit(params.equipment.usageUnit),
        sourceLabel: "Taxa de desgaste + manutenção",
      };
    }
    return {
      unitCost: roundDecimalPrecision(Math.max(0, asNumber(params.equipment.maintenanceEstimatedCost, 0)), 2),
      stockUnit: "unid",
      sourceLabel: "Estimativa de reparo (ajustável)",
    };
  }

  if (params.insumo) {
    const baseUnit = normalizeLossUnitForDb(params.insumo.unit || "unid");
    const baseCost = getEffectiveInsumoUnitCost(params.insumo as Insumo);
    const pkgQty =
      params.packageMultiplierOverride && params.packageMultiplierOverride > 0
        ? params.packageMultiplierOverride
        : asNumber((params.insumo as any).quantityPerPackage, 0) ||
          asNumber((params.insumo as any).packageQuantity, 0);

    const conv = resolveLossUnitConversion({
      lossType: params.lossType,
      quantity: 1,
      entryUnit: entryUnitNorm,
      stockUnit: baseUnit,
      packageMultiplier: pkgQty > 0 ? pkgQty : undefined,
    });
    const unitCost = roundDecimalPrecision(baseCost * conv.factorToBase, 6);
    return {
      unitCost,
      stockUnit: baseUnit,
      ...(pkgQty > 0 ? { packageMultiplier: pkgQty } : {}),
      sourceLabel: `Cadastro (${baseUnit})`,
    };
  }

  return {
    unitCost: 0,
    stockUnit: entryUnitNorm,
    sourceLabel: "Custo manual",
  };
}

export function calculateLossLineTotal(
  quantity: number,
  unitCost: number
): { totalCost: number; monetaryImpact: number } {
  const safeQty = Math.max(0, asNumber(quantity, 0));
  const safeCost = Math.max(0, asNumber(unitCost, 0));
  const totalCost = roundDecimalPrecision(safeQty * safeCost, 6);
  const monetaryImpact = roundDecimalPrecision(totalCost, 2);
  return { totalCost, monetaryImpact };
}

export function resolveAllowedUnitsForLoss(
  lossType: ProductionLossType,
  baseUnit?: string,
  hasPackageQty?: boolean
): Array<{ code: string; label: string }> {
  if (lossType === "additional_time") {
    return [
      { code: "minutos", label: "Minutos (min)" },
      { code: "horas", label: "Horas (h)" },
    ];
  }
  if (lossType === "equipment_usage") {
    const u = normalizeLossUnitForDb(baseUnit || "minutos");
    if (u === "minutos" || u === "horas") {
      return [
        { code: "minutos", label: "Minutos (min)" },
        { code: "horas", label: "Horas (h)" },
      ];
    }
    return [
      { code: u, label: u },
      { code: "operacoes", label: "Operações" },
    ];
  }
  if (lossType === "machine_damage" || lossType === "other_cost") {
    return [{ code: "unid", label: "Ocorrência / un." }];
  }

  const normalized = normalizeLossUnitForDb(baseUnit || "unid");
  const options: Array<{ code: string; label: string }> = [];
  const add = (code: string, label: string) => {
    if (!options.some((o) => o.code === code)) options.push({ code, label });
  };

  if (hasPackageQty) {
    add("pct", "Pacote (pct)");
  }
  if (normalized === "m" || normalized === "cm" || normalized === "mm") {
    add("m", "Metro (m)");
    add("cm", "Centímetro (cm)");
    add("mm", "Milímetro (mm)");
  } else if (normalized === "l" || normalized === "ml") {
    add("ml", "Mililitro (ml)");
    add("l", "Litro (L)");
  } else if (normalized === "kg" || normalized === "g") {
    add("g", "Grama (g)");
    add("kg", "Quilograma (kg)");
  } else if (normalized === "folha") {
    add("folha", "Folha");
    add("pct", "Pacote (pct)");
  } else {
    add(normalized, normalized);
  }
  add("unid", "Unidade (unid)");
  return options;
}

export function normalizeLossRecordForClient(raw: any): ProductionLossEntryView {
  const meta = decodeLossNotesMeta(raw?.notes);
  const rawRecordKind = asString(raw?.recordKind || raw?.record_kind, "material_loss") as DbLossRecordKind;
  const lossType: ProductionLossType =
    (raw?.lossType as ProductionLossType) ||
    meta.lossType ||
    rawRecordKind;

  const occurredAtRaw = raw?.occurredAt || raw?.occurred_at || raw?.createdAt || new Date().toISOString();
  const occurredAtIso =
    typeof occurredAtRaw === "string"
      ? occurredAtRaw
      : occurredAtRaw?.toDate
        ? occurredAtRaw.toDate().toISOString()
        : occurredAtRaw instanceof Date
          ? occurredAtRaw.toISOString()
          : new Date().toISOString();

  const quantity = roundDecimalPrecision(Math.max(0, asNumber(raw?.quantity, 0)), 6);
  const unitCostSnapshot = roundDecimalPrecision(
    Math.max(0, asNumber(raw?.unitCostSnapshot ?? raw?.unit_cost_snapshot, 0)),
    6
  );
  const totalCost = roundDecimalPrecision(
    Math.max(0, asNumber(raw?.totalCost ?? raw?.total_cost, quantity * unitCostSnapshot)),
    6
  );
  const monetaryImpact = roundDecimalPrecision(
    Math.max(0, asNumber(raw?.monetaryImpact ?? raw?.monetary_impact, totalCost)),
    2
  );

  return {
    id: asString(raw?.id),
    companyId: asString(raw?.companyId || raw?.company_id, "madrinha"),
    orderId: asString(raw?.orderId || raw?.order_id),
    orderCode: raw?.orderCode || meta.orderCode,
    orderItemId: raw?.orderItemId ?? raw?.order_item_id ?? null,
    orderItemUnitId: raw?.orderItemUnitId ?? raw?.order_item_unit_id ?? null,
    productLabel: raw?.productLabel || meta.productLabel,
    unitLabel: raw?.unitLabel || meta.unitLabel,
    recordKind: rawRecordKind,
    lossType,
    itemName:
      asString(raw?.itemName || meta.itemName).trim() ||
      getProductionLossTypeMeta(lossType).label,
    itemCode: raw?.itemCode || meta.itemCode,
    insumoId: raw?.insumoId ?? raw?.insumo_id ?? null,
    equipmentId: raw?.equipmentId ?? raw?.equipment_id ?? null,
    stockMovementId: raw?.stockMovementId ?? raw?.stock_movement_id ?? null,
    quantity,
    unit: asString(raw?.unit, "unid"),
    additionalMinutes: roundDecimalPrecision(
      Math.max(0, asNumber(raw?.additionalMinutes ?? raw?.additional_minutes, 0)),
      6
    ),
    unitCostSnapshot,
    totalCost,
    monetaryImpact,
    reason: asString(raw?.reason),
    responsibleName: asString(raw?.responsibleName ?? raw?.responsible_name, "Equipe"),
    responsibleUserId: raw?.responsibleUserId ?? raw?.responsible_user_id ?? null,
    occurredAt: occurredAtIso,
    occurredDate: raw?.occurredDate || meta.occurredDate || occurredAtIso.slice(0, 10),
    idempotencyKey: asString(raw?.idempotencyKey ?? raw?.idempotency_key),
    isAccounted: raw?.isAccounted !== false && raw?.is_accounted !== false,
    notes: meta.userNotes || undefined,
    damageCategory: raw?.damageCategory || meta.damageCategory,
    stockUnit: raw?.stockUnit || meta.stockUnit,
    stockDeductedQty: raw?.stockDeductedQty ?? meta.stockDeductedQty,
    alreadyStockAccounted: Boolean(raw?.alreadyStockAccounted || meta.alreadyStockAccounted),
    linkExistingMovementId: raw?.linkExistingMovementId || meta.linkExistingMovementId,
    equipmentMaintenanceId: raw?.equipmentMaintenanceId || meta.equipmentMaintenanceId,
    isReversal: Boolean(raw?.isReversal || meta.isReversal),
    reversalOfId: raw?.reversalOfId || meta.reversalOfId,
    isReversed: Boolean(raw?.isReversed || meta.isReversed),
    reversedById: raw?.reversedById || meta.reversedById,
    reversedAt: raw?.reversedAt || meta.reversedAt,
    reversalReason: raw?.reversalReason || meta.reversalReason,
  };
}

export interface ProductionLossesSummary {
  totalRecords: number;
  activeRecords: number;
  reversedRecords: number;
  reversalRecords: number;
  netTotalCost: number;
  netMonetaryImpact: number;
  materialsTotal: number;
  laborAndReworkTotal: number;
  equipmentAndDamageTotal: number;
  otherTotal: number;
  byType: Record<ProductionLossType, { count: number; totalCost: number }>;
}

/**
 * Computes net losses strictly preventing double-counting:
 * - Reversal records are audit offsets; reversed originals are excluded from active totals.
 */
export function computeLossesSummary(
  records: ProductionLossEntryView[]
): ProductionLossesSummary {
  const byType: Record<ProductionLossType, { count: number; totalCost: number }> = {
    material_loss: { count: 0, totalCost: 0 },
    component_loss: { count: 0, totalCost: 0 },
    additional_time: { count: 0, totalCost: 0 },
    equipment_usage: { count: 0, totalCost: 0 },
    rework: { count: 0, totalCost: 0 },
    machine_damage: { count: 0, totalCost: 0 },
    other_cost: { count: 0, totalCost: 0 },
  };

  let activeRecords = 0;
  let reversedRecords = 0;
  let reversalRecords = 0;
  let materialsTotal = 0;
  let laborAndReworkTotal = 0;
  let equipmentAndDamageTotal = 0;
  let otherTotal = 0;

  for (const r of asArray<ProductionLossEntryView>(records)) {
    if (r.isReversal) {
      reversalRecords += 1;
      continue;
    }
    if (r.isReversed) {
      reversedRecords += 1;
      continue;
    }
    activeRecords += 1;
    const cost = Math.max(0, asNumber(r.totalCost, 0));
    const bucket = byType[r.lossType] || byType.other_cost;
    bucket.count += 1;
    bucket.totalCost = roundDecimalPrecision(bucket.totalCost + cost, 6);

    if (r.lossType === "material_loss" || r.lossType === "component_loss") {
      materialsTotal += cost;
    } else if (r.lossType === "additional_time" || r.lossType === "rework") {
      laborAndReworkTotal += cost;
    } else if (r.lossType === "equipment_usage" || r.lossType === "machine_damage") {
      equipmentAndDamageTotal += cost;
    } else {
      otherTotal += cost;
    }
  }

  const netTotalCost = roundDecimalPrecision(
    materialsTotal + laborAndReworkTotal + equipmentAndDamageTotal + otherTotal,
    6
  );

  return {
    totalRecords: records.length,
    activeRecords,
    reversedRecords,
    reversalRecords,
    netTotalCost,
    netMonetaryImpact: roundDecimalPrecision(netTotalCost, 2),
    materialsTotal: roundDecimalPrecision(materialsTotal, 2),
    laborAndReworkTotal: roundDecimalPrecision(laborAndReworkTotal, 2),
    equipmentAndDamageTotal: roundDecimalPrecision(equipmentAndDamageTotal, 2),
    otherTotal: roundDecimalPrecision(otherTotal, 2),
    byType,
  };
}
