import { Product, Componente } from "@lapallyra/contracts";
import { asArray, asNumber } from "@lapallyra/domain-rules";
import {
  convertUnitQuantity,
  getEffectiveInsumoUnitCost,
  isManufacturedComponent,
  normalizeInsumoUnit,
  roundDecimalPrecision,
} from "@lapallyra/domain-rules";

/**
 * Calculates the unit cost of a product item in its technical sheet (ficha técnica),
 * converting measurement units when needed (e.g. recipe uses cm while supply is stored in m),
 * recursively resolving multi-level manufactured component costs when `allComponentes` is supplied,
 * and preserving decimal precision across all line items.
 */
export const calculateInsumoLineCost = (
  item: { insumoId?: string; quantity?: number; unit?: string } | null | undefined,
  comp: Componente | null | undefined,
  allComponentes?: Componente[]
): number => {
  if (!item || !comp) return 0;
  const rawQty = asNumber(item.quantity, 0);
  if (rawQty <= 0) return 0;

  const unitCost = getEffectiveInsumoUnitCost(comp, allComponentes);
  if (unitCost <= 0) return 0;

  const compUnit = normalizeInsumoUnit(comp.unit);
  const itemUnit = item.unit ? normalizeInsumoUnit(item.unit) : compUnit;

  let qtyInCompUnit = rawQty;
  if (itemUnit !== compUnit) {
    const converted = convertUnitQuantity(rawQty, itemUnit, compUnit);
    if (converted !== null) {
      qtyInCompUnit = converted;
    }
  }

  return roundDecimalPrecision(unitCost * qtyInCompUnit, 6);
};

export interface ProductCompositionBreakdown {
  insumosCost: number;
  componentesCost: number;
  manufacturingCost: number;
}

export const calculateProductCompositionBreakdown = (
  product: Partial<Product> | null | undefined,
  componentes: Componente[]
): ProductCompositionBreakdown => {
  const insumos = asArray<any>(product?.insumos);
  const comps = asArray<Componente>(componentes);
  if (insumos.length === 0) {
    return { insumosCost: 0, componentesCost: 0, manufacturingCost: 0 };
  }

  let insumosTotal = 0;
  let componentesTotal = 0;

  for (const item of insumos) {
    if (!item || typeof item !== "object") continue;
    const comp = comps.find((c) => c?.id === item.insumoId);
    const lineCost = calculateInsumoLineCost(item, comp, comps);
    if (lineCost <= 0) continue;

    if (comp && (isManufacturedComponent(comp) || comp.classification === "componente")) {
      componentesTotal += lineCost;
    } else {
      insumosTotal += lineCost;
    }
  }

  const insumosCost = roundDecimalPrecision(insumosTotal, 4);
  const componentesCost = roundDecimalPrecision(componentesTotal, 4);

  return {
    insumosCost,
    componentesCost,
    manufacturingCost: roundDecimalPrecision(insumosCost + componentesCost, 4),
  };
};

export const calculateProductCost = (product: Product, componentes: Componente[]) => {
  return calculateProductCompositionBreakdown(product, componentes).manufacturingCost;
};

export const calculateSuggestedPrice = (cost: number, multiplier = 2.0) => {
  return roundDecimalPrecision(asNumber(cost, 0) * asNumber(multiplier, 2.0), 2);
};
