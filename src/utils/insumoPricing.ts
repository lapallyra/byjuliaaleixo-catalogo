import type {
  ComponentCompositionItem,
  Componente,
  ComponentProductionMode,
  InsumoCategory,
  InsumoSubcategory,
  InsumoTaxonomy,
  InsumoTaxonomyScope,
  InsumoUnit,
  PurchasePackageType,
} from "../types.js";
import { asArray, asNumber, asString } from "./safeData.js";

export const MAX_INSUMO_TAXONOMY_NAME_LENGTH = 80;

export const EMPTY_INSUMO_TAXONOMY: InsumoTaxonomy = {
  categories: [],
  subcategories: [],
};

export interface PurchasePackageOption {
  value: PurchasePackageType;
  label: string;
  defaultContentUnit: InsumoUnit;
  defaultConsumptionUnit: InsumoUnit;
}

export const PURCHASE_PACKAGE_OPTIONS: PurchasePackageOption[] = [
  { value: "pacote", label: "Pacote", defaultContentUnit: "unid", defaultConsumptionUnit: "unid" },
  { value: "caixa", label: "Caixa", defaultContentUnit: "unid", defaultConsumptionUnit: "unid" },
  { value: "rolo", label: "Rolo", defaultContentUnit: "m", defaultConsumptionUnit: "cm" },
  { value: "unidade", label: "Unidade", defaultContentUnit: "unid", defaultConsumptionUnit: "unid" },
  { value: "metro", label: "Metro", defaultContentUnit: "m", defaultConsumptionUnit: "cm" },
  { value: "frasco", label: "Frasco", defaultContentUnit: "ml", defaultConsumptionUnit: "ml" },
  { value: "folha", label: "Folha", defaultContentUnit: "folha", defaultConsumptionUnit: "folha" },
  { value: "litro", label: "Litro", defaultContentUnit: "l", defaultConsumptionUnit: "ml" },
  { value: "kg", label: "Quilo (kg)", defaultContentUnit: "kg", defaultConsumptionUnit: "g" },
  { value: "outro", label: "Outro", defaultContentUnit: "unid", defaultConsumptionUnit: "unid" },
];

export type UnitDimension = "length" | "volume" | "mass" | "count";

export interface UnitDefinition {
  value: InsumoUnit;
  label: string;
  shortLabel: string;
  dimension: UnitDimension;
  /** Factor relative to the dimension's base unit (mm for length, ml for volume, g for mass, 1 for count) */
  toBaseFactor: number;
  /** Whether shown as a primary option in consumption/content dropdowns */
  primary?: boolean;
}

export const INSUMO_UNIT_DEFINITIONS: Record<InsumoUnit, UnitDefinition> = {
  unid: { value: "unid", label: "Unidade (unid)", shortLabel: "unid", dimension: "count", toBaseFactor: 1, primary: true },
  folha: { value: "folha", label: "Folha", shortLabel: "folha", dimension: "count", toBaseFactor: 1, primary: true },
  cm: { value: "cm", label: "Centímetro (cm)", shortLabel: "cm", dimension: "length", toBaseFactor: 10, primary: true },
  m: { value: "m", label: "Metro (m)", shortLabel: "m", dimension: "length", toBaseFactor: 1000, primary: true },
  mt: { value: "mt", label: "Metro (mt)", shortLabel: "m", dimension: "length", toBaseFactor: 1000, primary: false },
  mm: { value: "mm", label: "Milímetro (mm)", shortLabel: "mm", dimension: "length", toBaseFactor: 1, primary: true },
  ml: { value: "ml", label: "Mililitro (ml)", shortLabel: "ml", dimension: "volume", toBaseFactor: 1, primary: true },
  l: { value: "l", label: "Litro (L)", shortLabel: "L", dimension: "volume", toBaseFactor: 1000, primary: true },
  lt: { value: "lt", label: "Litro (lt)", shortLabel: "L", dimension: "volume", toBaseFactor: 1000, primary: false },
  g: { value: "g", label: "Grama (g)", shortLabel: "g", dimension: "mass", toBaseFactor: 1, primary: true },
  kg: { value: "kg", label: "Quilograma (kg)", shortLabel: "kg", dimension: "mass", toBaseFactor: 1000, primary: true },
  rolo: { value: "rolo", label: "Rolo", shortLabel: "rolo", dimension: "count", toBaseFactor: 1, primary: false },
  pct: { value: "pct", label: "Pacote (pct)", shortLabel: "pct", dimension: "count", toBaseFactor: 1, primary: false },
  cx: { value: "cx", label: "Caixa (cx)", shortLabel: "cx", dimension: "count", toBaseFactor: 1, primary: false },
  frasco: { value: "frasco", label: "Frasco", shortLabel: "frasco", dimension: "count", toBaseFactor: 1, primary: false },
  impressao: { value: "impressao", label: "Impressão (imp.)", shortLabel: "imp.", dimension: "count", toBaseFactor: 1, primary: true },
  corte: { value: "corte", label: "Corte", shortLabel: "corte", dimension: "count", toBaseFactor: 1, primary: true },
  operacao: { value: "operacao", label: "Operação (op.)", shortLabel: "op.", dimension: "count", toBaseFactor: 1, primary: true },
  outro: { value: "outro", label: "Outro", shortLabel: "un", dimension: "count", toBaseFactor: 1, primary: true },
};

export const CONSUMPTION_UNIT_OPTIONS: UnitDefinition[] = [
  INSUMO_UNIT_DEFINITIONS.unid,
  INSUMO_UNIT_DEFINITIONS.folha,
  INSUMO_UNIT_DEFINITIONS.cm,
  INSUMO_UNIT_DEFINITIONS.m,
  INSUMO_UNIT_DEFINITIONS.mm,
  INSUMO_UNIT_DEFINITIONS.ml,
  INSUMO_UNIT_DEFINITIONS.l,
  INSUMO_UNIT_DEFINITIONS.g,
  INSUMO_UNIT_DEFINITIONS.kg,
  INSUMO_UNIT_DEFINITIONS.impressao,
  INSUMO_UNIT_DEFINITIONS.corte,
  INSUMO_UNIT_DEFINITIONS.operacao,
  INSUMO_UNIT_DEFINITIONS.outro,
];

export const YIELD_CONSUMPTION_UNITS: UnitDefinition[] = [
  INSUMO_UNIT_DEFINITIONS.impressao,
  INSUMO_UNIT_DEFINITIONS.corte,
  INSUMO_UNIT_DEFINITIONS.operacao,
  INSUMO_UNIT_DEFINITIONS.folha,
  INSUMO_UNIT_DEFINITIONS.unid,
];

export function normalizeInsumoUnit(unit: unknown): InsumoUnit {
  const raw = asString(unit, "unid").trim().toLowerCase();
  if (raw === "mt" || raw === "metro" || raw === "metros") return "m";
  if (raw === "lt" || raw === "litro" || raw === "litros") return "l";
  if (raw === "unidade" || raw === "unidades" || raw === "un") return "unid";
  if (raw === "folhas") return "folha";
  if (raw === "grama" || raw === "gramas") return "g";
  if (raw === "quilo" || raw === "quilos" || raw === "quilograma") return "kg";
  if (raw === "impressoes" || raw === "impressões" || raw === "impressão" || raw === "imp" || raw === "imp.") return "impressao";
  if (raw === "cortes") return "corte";
  if (raw === "operacoes" || raw === "operações" || raw === "operação" || raw === "op" || raw === "op.") return "operacao";
  if (raw in INSUMO_UNIT_DEFINITIONS) {
    return raw as InsumoUnit;
  }
  return "unid";
}

export function getUnitDefinition(unit: unknown): UnitDefinition {
  const raw = asString(unit, "unid").trim().toLowerCase();
  if (raw in INSUMO_UNIT_DEFINITIONS) {
    return INSUMO_UNIT_DEFINITIONS[raw as InsumoUnit];
  }
  const normalized = normalizeInsumoUnit(unit);
  return INSUMO_UNIT_DEFINITIONS[normalized];
}

export function getUnitShortLabel(unit: unknown): string {
  return getUnitDefinition(unit).shortLabel;
}

export function getPurchasePackageLabel(pkg: unknown): string {
  const key = asString(pkg).trim().toLowerCase();
  const found = PURCHASE_PACKAGE_OPTIONS.find((p) => p.value === key);
  return found ? found.label : key ? key.charAt(0).toUpperCase() + key.slice(1) : "Unidade";
}

/**
 * Returns the compatible content unit options for a chosen consumption unit.
 * - Length consumption units can be purchased in mm, cm, or m.
 * - Volume consumption units can be purchased in ml or L.
 * - Mass consumption units can be purchased in g or kg.
 * - Count units match themselves (1:1).
 */
export function getCompatibleContentUnits(consumptionUnit: InsumoUnit): UnitDefinition[] {
  const def = getUnitDefinition(consumptionUnit);
  if (def.dimension === "length") {
    return [
      INSUMO_UNIT_DEFINITIONS.m,
      INSUMO_UNIT_DEFINITIONS.cm,
      INSUMO_UNIT_DEFINITIONS.mm,
    ];
  }
  if (def.dimension === "volume") {
    return [INSUMO_UNIT_DEFINITIONS.l, INSUMO_UNIT_DEFINITIONS.ml];
  }
  if (def.dimension === "mass") {
    return [INSUMO_UNIT_DEFINITIONS.kg, INSUMO_UNIT_DEFINITIONS.g];
  }
  return [def];
}

export function areUnitsCompatible(fromUnit: InsumoUnit, toUnit: InsumoUnit): boolean {
  const fromDef = getUnitDefinition(fromUnit);
  const toDef = getUnitDefinition(toUnit);
  if (fromDef.dimension !== toDef.dimension) {
    return false;
  }
  if (fromDef.dimension === "count") {
    return normalizeInsumoUnit(fromUnit) === normalizeInsumoUnit(toUnit);
  }
  return true;
}

/**
 * Converts a numeric quantity from one measurement unit to another compatible unit.
 * Returns null if units are incompatible or quantity is not finite.
 */
export function convertUnitQuantity(
  quantity: number,
  fromUnit: InsumoUnit,
  toUnit: InsumoUnit
): number | null {
  if (!Number.isFinite(quantity)) return null;
  if (!areUnitsCompatible(fromUnit, toUnit)) return null;

  const fromDef = getUnitDefinition(fromUnit);
  const toDef = getUnitDefinition(toUnit);
  if (fromDef.toBaseFactor === toDef.toBaseFactor) {
    return quantity;
  }
  const result = (quantity * fromDef.toBaseFactor) / toDef.toBaseFactor;
  return roundDecimalPrecision(result, 6);
}

/**
 * Rounds to up to `maxDecimals` places (default 6) to eliminate IEEE-754 artifacts
 * while preserving high decimal precision needed for unit pricing (e.g. R$ 0,025/ml).
 */
export function roundDecimalPrecision(value: number, maxDecimals = 6): number {
  if (!Number.isFinite(value)) return 0;
  const factor = Math.pow(10, maxDecimals);
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export interface InsumoCostCalculationInput {
  packagesPurchased: number;
  quantityPerPackage: number;
  packageContentUnit: InsumoUnit;
  consumptionUnit: InsumoUnit;
  totalPurchaseValue: number;
}

export interface InsumoCostCalculationResult {
  isValid: boolean;
  error?: string;
  conversionFactor: number;
  totalContentInPackageUnit: number;
  totalConsumptionUnits: number;
  unitCost: number;
}

/**
 * Calculates the exact cost per consumption unit from purchase packaging parameters,
 * handling cross-unit conversions (m -> cm, L -> ml, kg -> g, etc.) and guarding
 * against invalid quantities, negative values, incompatible units, and division by zero.
 */
export function calculateInsumoUnitCost(
  input: InsumoCostCalculationInput
): InsumoCostCalculationResult {
  const {
    packagesPurchased,
    quantityPerPackage,
    packageContentUnit,
    consumptionUnit,
    totalPurchaseValue,
  } = input;

  if (!Number.isFinite(packagesPurchased) || packagesPurchased <= 0) {
    return {
      isValid: false,
      error: "A quantidade de embalagens adquiridas deve ser maior que zero.",
      conversionFactor: 0,
      totalContentInPackageUnit: 0,
      totalConsumptionUnits: 0,
      unitCost: 0,
    };
  }

  if (!Number.isFinite(quantityPerPackage) || quantityPerPackage <= 0) {
    return {
      isValid: false,
      error: "A quantidade contida em cada embalagem deve ser maior que zero.",
      conversionFactor: 0,
      totalContentInPackageUnit: 0,
      totalConsumptionUnits: 0,
      unitCost: 0,
    };
  }

  if (!Number.isFinite(totalPurchaseValue) || totalPurchaseValue < 0) {
    return {
      isValid: false,
      error: "O valor total da compra não pode ser negativo.",
      conversionFactor: 0,
      totalContentInPackageUnit: 0,
      totalConsumptionUnits: 0,
      unitCost: 0,
    };
  }

  if (!areUnitsCompatible(packageContentUnit, consumptionUnit)) {
    return {
      isValid: false,
      error: `Não é possível converter "${getUnitShortLabel(packageContentUnit)}" para "${getUnitShortLabel(consumptionUnit)}". Escolha unidades compatíveis.`,
      conversionFactor: 0,
      totalContentInPackageUnit: 0,
      totalConsumptionUnits: 0,
      unitCost: 0,
    };
  }

  const totalContentInPackageUnit = roundDecimalPrecision(
    packagesPurchased * quantityPerPackage,
    6
  );

  const converted = convertUnitQuantity(
    totalContentInPackageUnit,
    packageContentUnit,
    consumptionUnit
  );

  if (converted === null || !Number.isFinite(converted) || converted <= 0) {
    return {
      isValid: false,
      error: "A quantidade total convertida deve ser maior que zero para calcular o custo.",
      conversionFactor: 0,
      totalContentInPackageUnit,
      totalConsumptionUnits: 0,
      unitCost: 0,
    };
  }

  const conversionFactor = convertUnitQuantity(1, packageContentUnit, consumptionUnit) ?? 1;
  const unitCost = roundDecimalPrecision(totalPurchaseValue / converted, 6);

  return {
    isValid: true,
    conversionFactor,
    totalContentInPackageUnit: totalContentInPackageUnit,
    totalConsumptionUnits: converted,
    unitCost,
  };
}

export interface YieldInsumoCostInput {
  totalPurchaseValue: number;
  yieldQuantity: number;
}

export interface YieldInsumoCostResult {
  isValid: boolean;
  error?: string;
  unitCost: number;
  yieldQuantity: number;
}

/**
 * Calculates unit cost for yield-based consumables (e.g. printer ink: R$ 100 / 500 prints = R$ 0.20/print).
 * Remains an Insumo cost ONLY; never doubles into equipment utilization rates.
 */
export function calculateYieldInsumoUnitCost(
  input: YieldInsumoCostInput
): YieldInsumoCostResult {
  const totalPurchaseValue = Number(input.totalPurchaseValue);
  const yieldQuantity = Number(input.yieldQuantity);

  if (!Number.isFinite(totalPurchaseValue) || totalPurchaseValue < 0) {
    return {
      isValid: false,
      error: "O valor de compra não pode ser negativo.",
      unitCost: 0,
      yieldQuantity: 0,
    };
  }

  if (!Number.isFinite(yieldQuantity) || yieldQuantity <= 0) {
    return {
      isValid: false,
      error: "O rendimento estimado deve ser maior que zero.",
      unitCost: 0,
      yieldQuantity: 0,
    };
  }

  return {
    isValid: true,
    yieldQuantity: roundDecimalPrecision(yieldQuantity, 6),
    unitCost: roundDecimalPrecision(totalPurchaseValue / yieldQuantity, 6),
  };
}

/**
 * Formats a unit cost preserving decimal precision so small values like R$ 0,025/ml
 * or R$ 0,0035/cm are never truncated to R$ 0,03 or R$ 0,00 in the UI.
 */
export function formatUnitCost(value: number, maxDecimals = 6): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const rounded = roundDecimalPrecision(safeVal, maxDecimals);
  const fixedStr = rounded.toFixed(maxDecimals);
  const trimmedFraction = fixedStr.split(".")[1]?.replace(/0+$/, "") || "";
  const decimals = Math.max(2, Math.min(maxDecimals, trimmedFraction.length));

  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(rounded);
}

/**
 * Formats a numeric stock/measure quantity cleanly in pt-BR (e.g. 1.000 or 12,5).
 */
export function formatMeasureQuantity(value: number, maxDecimals = 4): string {
  const safeVal = Number.isFinite(value) ? roundDecimalPrecision(value, maxDecimals) : 0;
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(safeVal);
}

/**
 * Generates an automatic, collision-free sequential internal code for new supplies
 * (e.g. INS-0001, INS-0002, ...). Preserves existing codes on edit.
 */
export function generateAutomaticInsumoCode(
  existingInsumos: Array<Pick<Componente, "code">> = [],
  prefix = "INS"
): string {
  const cleanPrefix = prefix.replace(/[^A-Z0-9]/gi, "").toUpperCase() || "INS";
  const regex = new RegExp(`^${cleanPrefix}-(\\d+)$`, "i");
  let maxNumber = 0;

  for (const item of asArray<Pick<Componente, "code">>(existingInsumos)) {
    const code = asString(item?.code).trim();
    const match = code.match(regex);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }

  const nextNum = maxNumber + 1;
  return `${cleanPrefix}-${String(nextNum).padStart(4, "0")}`;
}

/* ============================================================================
 * INDEPENDENT SUPPLY TAXONOMY HELPERS (separate from Product classifications)
 * ========================================================================== */

export function normalizeInsumoTaxonomyName(value: unknown): string {
  return asString(value)
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function cleanInsumoTaxonomyName(value: unknown): string {
  return asString(value)
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, MAX_INSUMO_TAXONOMY_NAME_LENGTH);
}

export function getItemTaxonomyScope(
  item: Partial<Componente> | null | undefined
): InsumoTaxonomyScope {
  if (isManufacturedComponent(item) || item?.classification === "componente") {
    return "componente";
  }
  return "insumo";
}

export function resolveInsumoCategoryScope(
  category: Partial<InsumoCategory> | null | undefined,
  existingItems?: Partial<Componente>[]
): InsumoTaxonomyScope {
  if (
    category?.scope === "insumo" ||
    category?.scope === "componente" ||
    category?.scope === "equipamento"
  ) {
    return category.scope;
  }

  if (category && existingItems && existingItems.length > 0) {
    const catId = category.id;
    const catNorm = normalizeInsumoTaxonomyName(category.normalizedName || category.name);
    let usedInInsumo = false;
    let usedInComponente = false;

    for (const item of asArray<Partial<Componente>>(existingItems)) {
      const sameId = Boolean(catId && item.categoryId && item.categoryId === catId);
      const sameName = Boolean(
        catNorm && normalizeInsumoTaxonomyName(item.category) === catNorm
      );
      if (!sameId && !sameName) continue;
      if (getItemTaxonomyScope(item) === "componente") {
        usedInComponente = true;
      } else {
        usedInInsumo = true;
      }
    }

    if (usedInComponente && !usedInInsumo) return "componente";
  }

  return "insumo";
}

export function categoryMatchesTaxonomyScope(
  category: Partial<InsumoCategory> | null | undefined,
  targetScope: InsumoTaxonomyScope,
  existingItems?: Partial<Componente>[]
): boolean {
  if (!category) return false;
  if (
    category.scope === "insumo" ||
    category.scope === "componente" ||
    category.scope === "equipamento"
  ) {
    return category.scope === targetScope;
  }
  return resolveInsumoCategoryScope(category, existingItems) === targetScope;
}

export function isDuplicateInsumoCategoryName(
  categories: InsumoCategory[],
  name: string,
  excludeId?: string,
  scope?: InsumoTaxonomyScope
): boolean {
  const normalized = normalizeInsumoTaxonomyName(name);
  if (!normalized) return false;
  return asArray<InsumoCategory>(categories).some((c) => {
    if (c.id === excludeId) return false;
    if (scope && resolveInsumoCategoryScope(c) !== scope) return false;
    return normalizeInsumoTaxonomyName(c.normalizedName || c.name) === normalized;
  });
}

export function isDuplicateInsumoSubcategoryName(
  subcategories: InsumoSubcategory[],
  categoryId: string,
  name: string,
  excludeId?: string,
  scope?: InsumoTaxonomyScope
): boolean {
  const normalized = normalizeInsumoTaxonomyName(name);
  if (!normalized || !categoryId) return false;
  return asArray<InsumoSubcategory>(subcategories).some((s) => {
    if (s.id === excludeId) return false;
    if (s.categoryId !== categoryId) return false;
    if (scope && s.scope && s.scope !== scope) return false;
    return normalizeInsumoTaxonomyName(s.normalizedName || s.name) === normalized;
  });
}

export function getSortedInsumoCategories(
  taxonomy: InsumoTaxonomy,
  options?: {
    onlyActive?: boolean;
    includeId?: string | null;
    scope?: InsumoTaxonomyScope;
    existingItems?: Partial<Componente>[];
  }
): InsumoCategory[] {
  const onlyActive = options?.onlyActive ?? false;
  const includeId = options?.includeId || null;
  const targetScope = options?.scope;
  const existingItems = options?.existingItems;
  return asArray<InsumoCategory>(taxonomy.categories)
    .filter((c) => {
      if (c.id === includeId) return true;
      if (onlyActive && c.active === false) return false;
      if (targetScope && !categoryMatchesTaxonomyScope(c, targetScope, existingItems)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
}

export function getInsumoSubcategoriesForCategory(
  taxonomy: InsumoTaxonomy,
  categoryId: string | null | undefined,
  options?: {
    onlyActive?: boolean;
    includeId?: string | null;
    scope?: InsumoTaxonomyScope;
  }
): InsumoSubcategory[] {
  if (!categoryId) return [];
  const onlyActive = options?.onlyActive ?? false;
  const includeId = options?.includeId || null;
  const targetScope = options?.scope;
  return asArray<InsumoSubcategory>(taxonomy.subcategories)
    .filter((s) => {
      if (s.categoryId !== categoryId) return false;
      if (s.id === includeId) return true;
      if (onlyActive && s.active === false) return false;
      if (targetScope && s.scope && s.scope !== targetScope) return false;
      return true;
    })
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "pt-BR"));
}

export interface ResolvedInsumoClassification {
  categoryId: string | null;
  categoryName: string;
  subcategoryId: string | null;
  subcategoryName: string;
  formattedPath: string;
}

export function resolveInsumoClassification(
  insumo: Partial<Componente> | null | undefined,
  taxonomy: InsumoTaxonomy = EMPTY_INSUMO_TAXONOMY
): ResolvedInsumoClassification {
  const categories = asArray<InsumoCategory>(taxonomy.categories);
  const subcategories = asArray<InsumoSubcategory>(taxonomy.subcategories);
  const itemScope = getItemTaxonomyScope(insumo);

  const rawCategory = cleanInsumoTaxonomyName(insumo?.category);
  const rawSubcategory = cleanInsumoTaxonomyName(insumo?.subcategory);
  const normCategory = normalizeInsumoTaxonomyName(rawCategory);
  const normSubcategory = normalizeInsumoTaxonomyName(rawSubcategory);

  const matchedCategory =
    (insumo?.categoryId ? categories.find((c) => c.id === insumo.categoryId) : undefined) ||
    (normCategory
      ? categories.find(
          (c) =>
            normalizeInsumoTaxonomyName(c.normalizedName || c.name) === normCategory &&
            (!c.scope || c.scope === itemScope)
        ) ||
        categories.find(
          (c) => normalizeInsumoTaxonomyName(c.normalizedName || c.name) === normCategory
        )
      : undefined);

  const matchedSubcategory =
    (insumo?.subcategoryId
      ? subcategories.find(
          (s) =>
            s.id === insumo.subcategoryId &&
            (!matchedCategory || s.categoryId === matchedCategory.id)
        )
      : undefined) ||
    (matchedCategory && normSubcategory
      ? subcategories.find(
          (s) =>
            s.categoryId === matchedCategory.id &&
            normalizeInsumoTaxonomyName(s.normalizedName || s.name) === normSubcategory &&
            (!s.scope || s.scope === itemScope)
        ) ||
        subcategories.find(
          (s) =>
            s.categoryId === matchedCategory.id &&
            normalizeInsumoTaxonomyName(s.normalizedName || s.name) === normSubcategory
        )
      : undefined);

  const categoryName = matchedCategory?.name || rawCategory;
  const subcategoryName = matchedSubcategory?.name || rawSubcategory;
  const parts = [categoryName, subcategoryName].filter(Boolean);

  return {
    categoryId: matchedCategory?.id || null,
    categoryName,
    subcategoryId: matchedSubcategory?.id || null,
    subcategoryName,
    formattedPath: parts.join(" > "),
  };
}

/* ============================================================================
 * MANUFACTURED COMPONENTS (MULTI-LEVEL COMPOSITION, CYCLES, SKUs & STOCK)
 * ========================================================================== */

export type InventorySkuPrefix = "INS" | "CMP" | "EQP";
export type SkuPrefix = InventorySkuPrefix | "PRD";

export function isManufacturedComponent(
  item: Partial<Componente> | null | undefined
): boolean {
  if (!item) return false;
  if (typeof item.isManufactured === "boolean") {
    return item.isManufactured;
  }
  return Array.isArray(item.composition) && item.composition.length > 0;
}

export function getInsumoSkuPrefix(
  item: Partial<Componente> | null | undefined
): InventorySkuPrefix {
  if (isManufacturedComponent(item)) return "CMP";
  if (item?.classification === "componente") return "CMP";
  return "INS";
}

export function formatSkuCode(prefix: SkuPrefix, sequence: number): string {
  const safeSeq = Math.max(1, Math.floor(sequence));
  return `${prefix}-${String(safeSeq).padStart(4, "0")}`;
}

export function parseMaxSkuSequence(
  items: Array<{ code?: string | null }>,
  prefix: SkuPrefix
): number {
  const regex = new RegExp(`^${prefix}-(\\d+)$`, "i");
  let maxNumber = 0;

  for (const item of asArray<{ code?: string | null }>(items)) {
    const code = asString(item?.code).trim();
    const match = code.match(regex);
    if (match) {
      const parsed = parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }
  return maxNumber;
}

export function getComponentProductionMode(
  item: Partial<Componente> | null | undefined
): ComponentProductionMode {
  return item?.productionMode === "sob_encomenda" ? "sob_encomenda" : "estoque";
}

/**
 * Checks whether adding `candidateChildId` into the composition of `parentComponentId`
 * would introduce a direct (A -> A) or indirect (A -> B -> ... -> A) circular reference.
 */
export function wouldCreateCircularComposition(
  parentComponentId: string | null | undefined,
  candidateChildId: string | null | undefined,
  allItems: Partial<Componente>[]
): boolean {
  if (!candidateChildId) return false;
  if (!parentComponentId) return false;
  if (parentComponentId === candidateChildId) return true;

  const map = new Map<string, Partial<Componente>>();
  for (const item of asArray<Partial<Componente>>(allItems)) {
    if (item?.id) {
      map.set(item.id, item);
    }
  }

  const visited = new Set<string>();
  const stack: string[] = [candidateChildId];

  while (stack.length > 0) {
    const currentId = stack.pop()!;
    if (currentId === parentComponentId) {
      return true;
    }
    if (visited.has(currentId)) continue;
    visited.add(currentId);

    const currentItem = map.get(currentId);
    if (!currentItem || !isManufacturedComponent(currentItem)) continue;

    for (const entry of asArray<ComponentCompositionItem>(currentItem.composition)) {
      if (entry?.insumoId) {
        stack.push(entry.insumoId);
      }
    }
  }

  return false;
}

export interface CompositionLineBreakdown {
  insumoId: string;
  name: string;
  code: string;
  isManufactured: boolean;
  productionMode: ComponentProductionMode;
  quantity: number;
  unit: InsumoUnit;
  targetUnit: InsumoUnit;
  convertedQuantity: number | null;
  unitCost: number;
  subtotal: number;
  error?: string;
}

export interface ComponentRecipeCostResult {
  isValid: boolean;
  error?: string;
  hasCircularReference: boolean;
  recipeYield: number;
  totalCompositionCost: number;
  unitCost: number;
  lines: CompositionLineBreakdown[];
}

/**
 * Recursively computes the total composition cost and unit cost (total / recipeYield)
 * of a manufactured component across arbitrary nesting levels (e.g. Fita -> Pétala -> Flor).
 * Handles unit conversion (m -> cm, L -> ml, kg -> g), blocks division by zero, and
 * guards against direct and indirect circular references.
 */
export function calculateComponentRecipeCost(
  composition: ComponentCompositionItem[] | undefined | null,
  recipeYield: number,
  allItems: Partial<Componente>[],
  options?: {
    rootComponentId?: string | null;
    visited?: Set<string>;
    depth?: number;
  }
): ComponentRecipeCostResult {
  const MAX_DEPTH = 20;
  const depth = options?.depth ?? 0;
  const visited = new Set<string>(options?.visited || []);
  if (options?.rootComponentId) {
    visited.add(options.rootComponentId);
  }

  const safeYield = Number(recipeYield);
  if (!Number.isFinite(safeYield) || safeYield <= 0) {
    return {
      isValid: false,
      error: "A quantidade produzida por receita deve ser maior que zero.",
      hasCircularReference: false,
      recipeYield: 0,
      totalCompositionCost: 0,
      unitCost: 0,
      lines: [],
    };
  }

  const itemsMap = new Map<string, Partial<Componente>>();
  for (const item of asArray<Partial<Componente>>(allItems)) {
    if (item?.id) {
      itemsMap.set(item.id, item);
    }
  }

  const rows = asArray<ComponentCompositionItem>(composition);
  if (rows.length === 0) {
    return {
      isValid: false,
      error: "Adicione ao menos um insumo ou componente na composição.",
      hasCircularReference: false,
      recipeYield: safeYield,
      totalCompositionCost: 0,
      unitCost: 0,
      lines: [],
    };
  }

  if (depth > MAX_DEPTH) {
    return {
      isValid: false,
      error: "Profundidade máxima de composição excedida. Verifique possíveis ciclos.",
      hasCircularReference: true,
      recipeYield: safeYield,
      totalCompositionCost: 0,
      unitCost: 0,
      lines: [],
    };
  }

  const lines: CompositionLineBreakdown[] = [];
  let totalCost = 0;
  let hasCircularReference = false;
  let firstError: string | undefined;

  for (const row of rows) {
    if (!row?.insumoId) continue;

    const child = itemsMap.get(row.insumoId);
    const qty = asNumber(row.quantity, 0);

    if (!child) {
      const msg = "Um item da composição não foi encontrado no estoque.";
      if (!firstError) firstError = msg;
      lines.push({
        insumoId: row.insumoId,
        name: "Item removido / não encontrado",
        code: "",
        isManufactured: false,
        productionMode: "estoque",
        quantity: qty,
        unit: normalizeInsumoUnit(row.unit || "unid"),
        targetUnit: normalizeInsumoUnit(row.unit || "unid"),
        convertedQuantity: null,
        unitCost: 0,
        subtotal: 0,
        error: msg,
      });
      continue;
    }

    const childIsManufactured = isManufacturedComponent(child);
    const childUnit = normalizeInsumoUnit(child.unit || "unid");
    const rowUnit = row.unit ? normalizeInsumoUnit(row.unit) : childUnit;

    if (visited.has(row.insumoId)) {
      hasCircularReference = true;
      const msg = `Referência circular detectada envolvendo "${asString(child.name, row.insumoId)}".`;
      if (!firstError) firstError = msg;
      lines.push({
        insumoId: row.insumoId,
        name: asString(child.name, row.insumoId),
        code: asString(child.code),
        isManufactured: childIsManufactured,
        productionMode: getComponentProductionMode(child),
        quantity: qty,
        unit: rowUnit,
        targetUnit: childUnit,
        convertedQuantity: null,
        unitCost: 0,
        subtotal: 0,
        error: msg,
      });
      continue;
    }

    if (!Number.isFinite(qty) || qty <= 0) {
      const msg = `Informe uma quantidade maior que zero para "${asString(child.name)}".`;
      if (!firstError) firstError = msg;
      lines.push({
        insumoId: row.insumoId,
        name: asString(child.name),
        code: asString(child.code),
        isManufactured: childIsManufactured,
        productionMode: getComponentProductionMode(child),
        quantity: qty,
        unit: rowUnit,
        targetUnit: childUnit,
        convertedQuantity: null,
        unitCost: 0,
        subtotal: 0,
        error: msg,
      });
      continue;
    }

    const convertedQty = convertUnitQuantity(qty, rowUnit, childUnit);
    if (convertedQty === null) {
      const msg = `Unidade "${getUnitShortLabel(rowUnit)}" incompatível com "${getUnitShortLabel(
        childUnit
      )}" em "${asString(child.name)}".`;
      if (!firstError) firstError = msg;
      lines.push({
        insumoId: row.insumoId,
        name: asString(child.name),
        code: asString(child.code),
        isManufactured: childIsManufactured,
        productionMode: getComponentProductionMode(child),
        quantity: qty,
        unit: rowUnit,
        targetUnit: childUnit,
        convertedQuantity: null,
        unitCost: 0,
        subtotal: 0,
        error: msg,
      });
      continue;
    }

    let childUnitCost = 0;
    if (childIsManufactured && asArray<ComponentCompositionItem>(child.composition).length > 0) {
      const childVisited = new Set(visited);
      childVisited.add(row.insumoId);
      const childCalc = calculateComponentRecipeCost(
        child.composition,
        asNumber(child.recipeYield, 1),
        allItems,
        {
          visited: childVisited,
          depth: depth + 1,
        }
      );
      if (childCalc.hasCircularReference) {
        hasCircularReference = true;
      }
      if (!childCalc.isValid && !firstError) {
        firstError = childCalc.error;
      }
      childUnitCost = childCalc.isValid
        ? childCalc.unitCost
        : getEffectiveInsumoUnitCost(child);
    } else {
      childUnitCost = getEffectiveInsumoUnitCost(child);
    }

    const subtotal = roundDecimalPrecision(childUnitCost * convertedQty, 6);
    totalCost += subtotal;

    lines.push({
      insumoId: row.insumoId,
      name: asString(child.name),
      code: asString(child.code),
      isManufactured: childIsManufactured,
      productionMode: getComponentProductionMode(child),
      quantity: qty,
      unit: rowUnit,
      targetUnit: childUnit,
      convertedQuantity: convertedQty,
      unitCost: childUnitCost,
      subtotal,
    });
  }

  const totalCompositionCost = roundDecimalPrecision(totalCost, 6);
  const unitCost = roundDecimalPrecision(totalCompositionCost / safeYield, 6);

  return {
    isValid: !hasCircularReference && !firstError,
    error: firstError,
    hasCircularReference,
    recipeYield: safeYield,
    totalCompositionCost,
    unitCost,
    lines,
  };
}

/**
 * Resolves the effective unit cost of an insumo or manufactured component in its consumption unit.
 * When `allItems` is provided and the item is a manufactured component with a composition,
 * calculates the live multi-level recursive cost so upstream price changes propagate automatically.
 */
export function getEffectiveInsumoUnitCost(
  insumo: Partial<Componente> | null | undefined,
  allItems?: Partial<Componente>[]
): number {
  if (!insumo) return 0;

  if (
    allItems &&
    allItems.length > 0 &&
    isManufacturedComponent(insumo) &&
    asArray<ComponentCompositionItem>(insumo.composition).length > 0
  ) {
    const calc = calculateComponentRecipeCost(
      insumo.composition,
      asNumber(insumo.recipeYield, 1),
      allItems,
      { rootComponentId: insumo.id || null }
    );
    if (calc.isValid) {
      return calc.unitCost;
    }
  }

  const direct = asNumber(insumo.unitCost, NaN);
  if (Number.isFinite(direct) && direct >= 0) {
    return direct;
  }
  const legacyVal = asNumber(insumo.unitValue, 0);
  return Number.isFinite(legacyVal) && legacyVal >= 0 ? legacyVal : 0;
}

export interface ExpandedStockRequirement {
  insumoId: string;
  quantity: number;
  unit: InsumoUnit;
  /** Trace of made-to-order component names expanded to reach this leaf material */
  expandedFrom?: string[];
}

function expandStockRequirementsRecursive(
  insumoId: string,
  quantity: number,
  unit: InsumoUnit | string | undefined,
  itemsMap: Map<string, Partial<Componente>>,
  visited: Set<string>,
  componentTrail: string[]
): ExpandedStockRequirement[] {
  const safeQty = asNumber(quantity, 0);
  if (!insumoId || safeQty <= 0) return [];

  const target = itemsMap.get(insumoId);
  if (!target) {
    return [
      {
        insumoId,
        quantity: roundDecimalPrecision(safeQty, 6),
        unit: normalizeInsumoUnit(unit || "unid"),
        ...(componentTrail.length > 0 ? { expandedFrom: [componentTrail.join(" › ")] } : {}),
      },
    ];
  }

  const targetUnit = normalizeInsumoUnit(target.unit || "unid");
  const requestedUnit = unit ? normalizeInsumoUnit(unit) : targetUnit;
  const convertedQty = convertUnitQuantity(safeQty, requestedUnit, targetUnit) ?? safeQty;

  const isMadeToOrder =
    isManufacturedComponent(target) &&
    getComponentProductionMode(target) === "sob_encomenda" &&
    asArray<ComponentCompositionItem>(target.composition).length > 0;

  if (!isMadeToOrder) {
    return [
      {
        insumoId,
        quantity: roundDecimalPrecision(convertedQty, 6),
        unit: targetUnit,
        ...(componentTrail.length > 0 ? { expandedFrom: [componentTrail.join(" › ")] } : {}),
      },
    ];
  }

  // Guard against circular composition without ever requiring physical stock for a made-to-order component
  if (visited.has(insumoId)) {
    return [];
  }

  const yieldQty = Math.max(0.000001, asNumber(target.recipeYield, 1));
  const multiplier = convertedQty / yieldQty;
  const nextVisited = new Set(visited);
  nextVisited.add(insumoId);
  const nextTrail = [...componentTrail, asString(target.name, insumoId)];

  const aggregated = new Map<
    string,
    { insumoId: string; quantity: number; unit: InsumoUnit; expandedFromSet: Set<string> }
  >();

  for (const compItem of asArray<ComponentCompositionItem>(target.composition)) {
    if (!compItem?.insumoId) continue;
    const childReqQty = asNumber(compItem.quantity, 0) * multiplier;
    if (childReqQty <= 0) continue;

    const expanded = expandStockRequirementsRecursive(
      compItem.insumoId,
      childReqQty,
      compItem.unit,
      itemsMap,
      nextVisited,
      nextTrail
    );

    for (const entry of expanded) {
      const existing = aggregated.get(entry.insumoId);
      if (existing) {
        const convertedEntryQty =
          entry.unit === existing.unit
            ? entry.quantity
            : convertUnitQuantity(entry.quantity, entry.unit, existing.unit) ?? entry.quantity;
        existing.quantity = roundDecimalPrecision(existing.quantity + convertedEntryQty, 6);
        for (const p of entry.expandedFrom || []) {
          existing.expandedFromSet.add(p);
        }
      } else {
        aggregated.set(entry.insumoId, {
          insumoId: entry.insumoId,
          quantity: entry.quantity,
          unit: entry.unit,
          expandedFromSet: new Set(entry.expandedFrom || []),
        });
      }
    }
  }

  return Array.from(aggregated.values()).map((row) => ({
    insumoId: row.insumoId,
    quantity: row.quantity,
    unit: row.unit,
    ...(row.expandedFromSet.size > 0
      ? { expandedFrom: Array.from(row.expandedFromSet) }
      : {}),
  }));
}

/**
 * Recursively expands a single stock requirement (including multi-level `sob_encomenda` recipes)
 * and returns leaf stock deductions with component expansion lineage (`expandedFrom`).
 */
export function expandStockRequirementsDetailedForItem(
  insumoId: string,
  quantity: number,
  unit: InsumoUnit | string | undefined,
  allItems: Partial<Componente>[],
  visited: Set<string> = new Set()
): ExpandedStockRequirement[] {
  const itemsMap = new Map<string, Partial<Componente>>();
  for (const item of asArray<Partial<Componente>>(allItems)) {
    if (item?.id) itemsMap.set(item.id, item);
  }
  return expandStockRequirementsRecursive(insumoId, quantity, unit, itemsMap, visited, []);
}

/**
 * Expands a single stock requirement (from a product technical sheet or order item)
 * into leaf stock deductions to prevent double-deducting raw materials:
 * - Raw insumo (`!isManufactured`): deduct the insumo itself.
 * - Pre-produced component (`productionMode !== 'sob_encomenda'`): deduct the component itself (do NOT deduct its recipe materials again).
 * - Made-to-order component (`productionMode === 'sob_encomenda'`): recursively expand into its composition items and deduct underlying materials instead.
 */
export function expandStockRequirementsForItem(
  insumoId: string,
  quantity: number,
  unit: InsumoUnit | string | undefined,
  allItems: Partial<Componente>[],
  visited: Set<string> = new Set()
): Array<{ insumoId: string; quantity: number; unit: InsumoUnit }> {
  return expandStockRequirementsDetailedForItem(insumoId, quantity, unit, allItems, visited).map(
    ({ insumoId: id, quantity: qty, unit: u }) => ({
      insumoId: id,
      quantity: qty,
      unit: u,
    })
  );
}


