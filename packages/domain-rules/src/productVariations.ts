import type {
  Product,
  SelectedVariationSnapshot,
  Variation,
  VariationCombinationStock,
  VariationOption,
  VariationPriceMode,
  VariationStockMode,
} from "@lapallyra/contracts";
import { resolveProductUnitPriceForQty } from "./wholesalePricing.js";
import { formatCurrency } from "./currencyUtils.js";

export const STANDARD_VARIATION_UNITS: Array<{ value: string; label: string }> = [
  { value: "", label: "Nenhuma" },
  { value: "cm", label: "cm" },
  { value: "m", label: "m" },
  { value: "mm", label: "mm" },
  { value: "unid", label: "unidade" },
  { value: "g", label: "g" },
  { value: "kg", label: "kg" },
  { value: "ml", label: "ml" },
  { value: "l", label: "L" },
];

export function roundCurrency(value: number): number {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function normalizeTextKey(value: string | undefined | null): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function createVariationId(prefix = "var"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeVariationUnit(unit?: string | null): string {
  const clean = String(unit || "").trim();
  if (!clean || normalizeTextKey(clean) === "nenhuma") return "";
  return clean;
}

export function getVariationDisplayName(variation: Pick<Variation, "name" | "unit">): string {
  const name = String(variation.name || "").trim();
  const unit = normalizeVariationUnit(variation.unit);
  return unit ? `${name} (${unit})` : name;
}

export function normalizeVariationOption(raw: any): VariationOption {
  const rawPrice = Number(raw?.price ?? 0);
  const hasExplicitMode =
    raw?.priceMode === "none" || raw?.priceMode === "delta" || raw?.priceMode === "override";

  let priceMode: VariationPriceMode = hasExplicitMode
    ? raw.priceMode
    : Number.isFinite(rawPrice) && rawPrice !== 0
    ? "delta"
    : "none";

  const alterPrice =
    raw?.alterPrice !== undefined ? Boolean(raw.alterPrice) : priceMode !== "none";

  if (!alterPrice) {
    priceMode = "none";
  }

  let priceDelta = 0;
  let ownPrice: number | undefined = undefined;

  if (priceMode === "delta") {
    const candidateDelta =
      raw?.priceDelta !== undefined && raw?.priceDelta !== null
        ? Number(raw.priceDelta)
        : rawPrice;
    priceDelta = Number.isFinite(candidateDelta) ? roundCurrency(candidateDelta) : 0;
  } else if (priceMode === "override") {
    const candidateOwn =
      raw?.ownPrice !== undefined && raw?.ownPrice !== null
        ? Number(raw.ownPrice)
        : rawPrice;
    ownPrice = Number.isFinite(candidateOwn) ? Math.max(0, roundCurrency(candidateOwn)) : 0;
  }

  const hasLegacyStock =
    raw?.stock !== undefined && raw?.stock !== null && raw?.stock !== "" && Number.isFinite(Number(raw.stock));
  const stockControlled =
    raw?.stockControlled !== undefined ? Boolean(raw.stockControlled) : hasLegacyStock;

  const stock = stockControlled
    ? Math.max(0, Math.floor(Number(raw?.stock ?? 0) || 0))
    : undefined;
  const reservedStock = stockControlled
    ? Math.max(0, Math.floor(Number(raw?.reservedStock ?? 0) || 0))
    : undefined;

  return {
    id: String(raw?.id || "").trim() || createVariationId("opt"),
    name: String(raw?.name || "").trim(),
    description: String(raw?.description || "").trim() || undefined,
    price:
      priceMode === "delta"
        ? priceDelta
        : priceMode === "override"
        ? ownPrice ?? 0
        : 0,
    alterPrice,
    priceMode,
    priceDelta,
    ownPrice,
    stockControlled,
    stock,
    reservedStock,
    active: raw?.active !== false,
    sku: String(raw?.sku || "").trim() || undefined,
    weight:
      raw?.weight !== undefined && raw?.weight !== null && Number.isFinite(Number(raw.weight))
        ? Number(raw.weight)
        : undefined,
    image: String(raw?.image || "").trim() || undefined,
    stockId: String(raw?.stockId || "").trim() || undefined,
  };
}

export function normalizeProductVariations(rawVariations?: any[]): Variation[] {
  if (!Array.isArray(rawVariations)) return [];
  let basePriceGroupClaimed = false;

  return rawVariations
    .filter((v) => v && typeof v === "object")
    .map((rawVar) => {
      const id = String(rawVar.id || "").trim() || createVariationId("var");
      const name = String(rawVar.name || "").trim();
      const unit = normalizeVariationUnit(rawVar.unit);
      const rawOptions = Array.isArray(rawVar.options) ? rawVar.options : [];
      let options = rawOptions.map((o: any) => normalizeVariationOption(o));

      const wantsBaseGroup =
        Boolean(rawVar.isBasePriceGroup) || options.some((o) => o.priceMode === "override");

      let isBasePriceGroup = false;
      if (wantsBaseGroup && !basePriceGroupClaimed) {
        isBasePriceGroup = true;
        basePriceGroupClaimed = true;
      } else if (wantsBaseGroup && basePriceGroupClaimed) {
        // Enforce invariant: at most 1 group can be the reference base-price group
        options = options.map((o) =>
          o.priceMode === "override"
            ? {
                ...o,
                priceMode: "delta",
                priceDelta: 0,
                ownPrice: undefined,
                price: 0,
                alterPrice: false,
              }
            : o
        );
      }

      return {
        id,
        name,
        unit: unit || undefined,
        type: rawVar.type === "multiple" ? "multiple" : "single",
        isBasePriceGroup,
        options,
      } satisfies Variation;
    });
}

export function getVariationStockMode(product?: Partial<Product> | null): VariationStockMode {
  return product?.variationStockMode === "per_combination" ? "per_combination" : "per_option";
}

export function buildVariationCombinationKey(
  variations: Variation[],
  selectionsByGroupId: Record<string, string>
): string {
  return variations
    .map((v) => {
      const optName =
        selectionsByGroupId[v.id] ??
        selectionsByGroupId[v.name] ??
        selectionsByGroupId[normalizeTextKey(v.name)] ??
        "";
      return `${v.id}=${normalizeTextKey(optName)}`;
    })
    .join("|");
}

export function buildVariationCombinationLabel(
  variations: Variation[],
  selectionsByGroupId: Record<string, string>
): string {
  return variations
    .map((v) => {
      const optName =
        selectionsByGroupId[v.id] ??
        selectionsByGroupId[v.name] ??
        selectionsByGroupId[normalizeTextKey(v.name)] ??
        "";
      return optName ? `${v.name}: ${optName}` : "";
    })
    .filter(Boolean)
    .join(" + ");
}

export function normalizeVariationCombinations(
  rawCombinations: any[] | undefined,
  variations: Variation[]
): VariationCombinationStock[] {
  if (!Array.isArray(rawCombinations) || variations.length === 0) return [];
  return rawCombinations
    .filter((c) => c && typeof c === "object")
    .map((raw) => {
      const rawSel =
        raw.selections && typeof raw.selections === "object" ? raw.selections : {};
      const mappedSelections: Record<string, string> = {};
      variations.forEach((v) => {
        const direct =
          rawSel[v.id] ?? rawSel[v.name] ?? rawSel[normalizeTextKey(v.name)];
        if (typeof direct === "string" && direct.trim()) {
          mappedSelections[v.id] = direct.trim();
        }
      });
      const key = buildVariationCombinationKey(variations, mappedSelections);
      const label =
        String(raw.label || "").trim() ||
        buildVariationCombinationLabel(variations, mappedSelections);

      return {
        id: String(raw.id || "").trim() || createVariationId("comb"),
        key,
        label,
        selections: mappedSelections,
        stock: Math.max(0, Math.floor(Number(raw.stock ?? 0) || 0)),
        reservedStock: Math.max(0, Math.floor(Number(raw.reservedStock ?? 0) || 0)),
        active: raw.active !== false,
        sku: String(raw.sku || "").trim() || undefined,
      } satisfies VariationCombinationStock;
    })
    .filter((c) => Object.keys(c.selections).length > 0);
}

/**
 * Generates/synchronizes the cartesian product of options for combination stock control,
 * preserving existing stock and active status when matching keys already exist.
 */
export function syncVariationCombinations(
  variations: Variation[],
  existingCombinations: VariationCombinationStock[] = []
): VariationCombinationStock[] {
  const validGroups = variations.filter(
    (v) => v.name.trim() && v.options.some((o) => o.name.trim())
  );
  if (validGroups.length === 0) return [];

  const existingByKey = new Map<string, VariationCombinationStock>();
  normalizeVariationCombinations(existingCombinations, validGroups).forEach((c) => {
    existingByKey.set(c.key, c);
  });

  type Acc = Record<string, string>;
  let matrix: Acc[] = [{}];

  for (const group of validGroups) {
    const groupOpts = group.options.filter((o) => o.name.trim());
    if (groupOpts.length === 0) continue;
    const nextMatrix: Acc[] = [];
    for (const prefix of matrix) {
      for (const opt of groupOpts) {
        nextMatrix.push({
          ...prefix,
          [group.id]: opt.name.trim(),
        });
      }
    }
    matrix = nextMatrix;
    // Cap runaway cartesian matrix at 250 combinations for UI/Firestore safety
    if (matrix.length >= 250) break;
  }

  return matrix.slice(0, 250).map((selections) => {
    const key = buildVariationCombinationKey(validGroups, selections);
    const label = buildVariationCombinationLabel(validGroups, selections);
    const prev = existingByKey.get(key);
    if (prev) {
      return {
        ...prev,
        key,
        label,
        selections,
      };
    }
    return {
      id: createVariationId("comb"),
      key,
      label,
      selections,
      stock: 0,
      reservedStock: 0,
      active: true,
    };
  });
}

export function validateProductVariations(variations: Variation[]): string[] {
  const errors: string[] = [];
  let baseGroupCount = 0;

  variations.forEach((group, gIdx) => {
    if (!group.name.trim()) {
      errors.push(`Informe o nome da variação #${gIdx + 1}.`);
    }
    if (group.options.length === 0) {
      errors.push(`Adicione pelo menos uma opção na variação "${group.name || `#${gIdx + 1}`}".`);
    }
    const seenNames = new Set<string>();
    let groupHasOverride = Boolean(group.isBasePriceGroup);

    group.options.forEach((opt, oIdx) => {
      if (!opt.name.trim()) {
        errors.push(
          `Informe o nome da opção #${oIdx + 1} na variação "${group.name || `#${gIdx + 1}`}".`
        );
      } else {
        const key = normalizeTextKey(opt.name);
        if (seenNames.has(key)) {
          errors.push(
            `Opção duplicada "${opt.name}" na variação "${group.name || `#${gIdx + 1}`}".`
          );
        }
        seenNames.add(key);
      }
      if (opt.stockControlled && (Number(opt.stock) < 0 || !Number.isFinite(Number(opt.stock)))) {
        errors.push(
          `Quantidade inválida na opção "${opt.name || `#${oIdx + 1}`}" de "${group.name}".`
        );
      }
      if (opt.priceMode === "override") {
        groupHasOverride = true;
        if (Number(opt.ownPrice ?? 0) < 0 || !Number.isFinite(Number(opt.ownPrice ?? 0))) {
          errors.push(
            `Preço unitário inválido na opção "${opt.name || `#${oIdx + 1}`}" de "${group.name}".`
          );
        }
      }
      if (opt.priceMode === "delta" && !Number.isFinite(Number(opt.priceDelta ?? 0))) {
        errors.push(
          `Ajuste de preço inválido na opção "${opt.name || `#${oIdx + 1}`}" de "${group.name}".`
        );
      }
    });

    if (groupHasOverride) {
      baseGroupCount += 1;
    }
  });

  if (baseGroupCount > 1) {
    errors.push(
      "Apenas um grupo de variação pode definir o preço próprio base do produto. Os demais grupos podem apenas aplicar acréscimo, desconto ou manter o preço."
    );
  }

  return errors;
}

export interface ProductVariationInconsistency {
  groupId: string;
  groupName: string;
  reason: string;
  isBasePriceGroup: boolean;
}

/**
 * Detects variation configuration inconsistencies to flag inside Admin views
 * (e.g. groups without any options or with all options inactive).
 */
export function getProductVariationInconsistencies(
  product?: Partial<Product> | null
): ProductVariationInconsistency[] {
  const variations = normalizeProductVariations(product?.variations);
  const issues: ProductVariationInconsistency[] = [];
  for (const group of variations) {
    const label = group.name.trim() || "Grupo sem nome";
    if (group.options.length === 0) {
      issues.push({
        groupId: group.id,
        groupName: label,
        reason: `O grupo "${label}" não possui opções cadastradas.`,
        isBasePriceGroup: Boolean(group.isBasePriceGroup),
      });
      continue;
    }
    const activeOptions = group.options.filter((o) => o.active !== false && o.name.trim());
    if (activeOptions.length === 0) {
      issues.push({
        groupId: group.id,
        groupName: label,
        reason: `O grupo "${label}" não possui nenhuma opção ativa.`,
        isBasePriceGroup: Boolean(group.isBasePriceGroup),
      });
    }
  }
  return issues;
}

/**
 * Returns only variation groups that have at least one active, named option
 * for storefront display.
 */
export function getActiveProductVariations(rawVariations?: any[]): Variation[] {
  return normalizeProductVariations(rawVariations)
    .map((group) => ({
      ...group,
      options: group.options.filter((o) => o.active !== false && o.name.trim()),
    }))
    .filter((group) => group.options.length > 0);
}

export function getOptionAvailableStock(option?: Partial<VariationOption> | null): number | null {
  if (!option || !option.stockControlled) return null;
  const total = Math.max(0, Math.floor(Number(option.stock ?? 0) || 0));
  const reserved = Math.max(0, Math.floor(Number(option.reservedStock ?? 0) || 0));
  return Math.max(0, total - reserved);
}

export function getCombinationAvailableStock(
  combination?: Partial<VariationCombinationStock> | null
): number {
  if (!combination) return 0;
  const total = Math.max(0, Math.floor(Number(combination.stock ?? 0) || 0));
  const reserved = Math.max(0, Math.floor(Number(combination.reservedStock ?? 0) || 0));
  return Math.max(0, total - reserved);
}

export function findSelectedOptionForGroup(
  group: Variation,
  selectedMap?: Record<string, string> | null
): VariationOption | undefined {
  if (!selectedMap) return undefined;
  const rawChoice =
    selectedMap[group.id] ??
    selectedMap[group.name] ??
    selectedMap[normalizeTextKey(group.name)];
  if (!rawChoice) return undefined;
  const normalizedChoice = normalizeTextKey(rawChoice);
  return group.options.find(
    (opt) =>
      opt.id === rawChoice ||
      normalizeTextKey(opt.name) === normalizedChoice
  );
}

/**
 * Parses either a structured map (`selectedVariations`) or a formatted string
 * (`"Cor: Verde | Tamanho: M"` or `"Cor: Verde, Tamanho: M"` or `"Verde"`)
 * against the product's normalized variations.
 */
export function parseVariationSelectionMap(
  product?: Partial<Product> | null,
  selectedVariationStr?: string | null,
  selectedVariationsMap?: Record<string, string> | null
): Record<string, string> {
  const variations = normalizeProductVariations(product?.variations);
  const result: Record<string, string> = {};

  if (selectedVariationsMap && typeof selectedVariationsMap === "object") {
    if (variations.length > 0) {
      variations.forEach((group) => {
        const matchedOpt = findSelectedOptionForGroup(group, selectedVariationsMap);
        if (matchedOpt) {
          result[group.name] = matchedOpt.name;
        }
      });
    } else {
      Object.entries(selectedVariationsMap).forEach(([k, v]) => {
        if (String(k).trim() && String(v).trim()) {
          result[String(k).trim()] = String(v).trim();
        }
      });
    }
    if (Object.keys(result).length > 0) {
      return result;
    }
  }

  const raw = String(selectedVariationStr || "").trim();
  if (!raw) return result;

  // Split primarily on " | ", fallback to ", " only if segments contain ":" or match group/option names
  const parts = raw.includes("|")
    ? raw.split("|").map((s) => s.trim()).filter(Boolean)
    : raw.split(",").map((s) => s.trim()).filter(Boolean);

  if (variations.length === 0) {
    parts.forEach((part, idx) => {
      const colonIdx = part.indexOf(":");
      if (colonIdx > 0) {
        const k = part.slice(0, colonIdx).trim();
        const v = part.slice(colonIdx + 1).trim();
        if (k && v) result[k] = v;
      } else {
        result[`Variação ${idx + 1}`] = part;
      }
    });
    return result;
  }

  for (const part of parts) {
    const colonIdx = part.indexOf(":");
    if (colonIdx > 0) {
      const groupCandidate = part.slice(0, colonIdx).trim();
      const optionCandidate = part.slice(colonIdx + 1).trim();
      const matchedGroup = variations.find(
        (g) =>
          normalizeTextKey(g.name) === normalizeTextKey(groupCandidate) ||
          normalizeTextKey(getVariationDisplayName(g)) === normalizeTextKey(groupCandidate)
      );
      if (matchedGroup) {
        const matchedOpt = matchedGroup.options.find(
          (o) => normalizeTextKey(o.name) === normalizeTextKey(optionCandidate)
        );
        if (matchedOpt) {
          result[matchedGroup.name] = matchedOpt.name;
          continue;
        }
      }
    }

    // Fallback: match raw option name against any unresolved group
    for (const group of variations) {
      if (result[group.name]) continue;
      const matchedOpt = group.options.find(
        (o) => normalizeTextKey(o.name) === normalizeTextKey(part)
      );
      if (matchedOpt) {
        result[group.name] = matchedOpt.name;
        break;
      }
    }
  }

  return result;
}

export function formatSelectedVariationString(
  productOrVariations?: Partial<Product> | Variation[] | null,
  selectedMap?: Record<string, string> | null
): string {
  if (!selectedMap) return "";
  const variations = Array.isArray(productOrVariations)
    ? normalizeProductVariations(productOrVariations)
    : normalizeProductVariations(productOrVariations?.variations);

  if (variations.length > 0) {
    const tokens: string[] = [];
    for (const group of variations) {
      const opt = findSelectedOptionForGroup(group, selectedMap);
      if (opt) {
        tokens.push(`${group.name}: ${opt.name}`);
      }
    }
    return tokens.join(" | ");
  }

  return Object.entries(selectedMap)
    .filter(([, v]) => String(v || "").trim().length > 0)
    .map(([k, v]) => `${k}: ${v}`)
    .join(" | ");
}

export function formatVariationSelectionLabel(
  selectedMap?: Record<string, string> | null,
  productOrVariations?: Partial<Product> | Variation[] | null
): string {
  return formatSelectedVariationString(productOrVariations, selectedMap);
}

export function buildCanonicalVariationKey(
  productOrVariations?: Partial<Product> | Variation[] | null,
  selectedMap?: Record<string, string> | null
): string {
  if (!selectedMap) return "";
  const variations = Array.isArray(productOrVariations)
    ? normalizeProductVariations(productOrVariations)
    : normalizeProductVariations(productOrVariations?.variations);

  if (variations.length > 0) {
    return variations
      .map((g) => {
        const opt = findSelectedOptionForGroup(g, selectedMap);
        return opt ? `${g.id}:${opt.id || normalizeTextKey(opt.name)}` : "";
      })
      .filter(Boolean)
      .join("__");
  }

  return Object.entries(selectedMap)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${normalizeTextKey(k)}:${normalizeTextKey(v)}`)
    .join("__");
}

export interface OptionAvailabilityResult {
  selectable: boolean;
  active: boolean;
  stockControlled: boolean;
  availableStock: number | null;
  reason?: string;
}

export function getOptionAvailabilityForSelection(params: {
  product: Partial<Product>;
  groupIdOrName: string;
  optionNameOrId: string;
  currentSelections?: Record<string, string> | null;
  quantity?: number;
}): OptionAvailabilityResult {
  const { product, groupIdOrName, optionNameOrId, currentSelections, quantity = 1 } = params;
  const qty = Math.max(1, Math.floor(Number(quantity) || 1));
  const variations = normalizeProductVariations(product.variations);
  const group = variations.find(
    (g) => g.id === groupIdOrName || normalizeTextKey(g.name) === normalizeTextKey(groupIdOrName)
  );
  if (!group) {
    return { selectable: false, active: false, stockControlled: false, availableStock: 0, reason: "Grupo não encontrado." };
  }

  const option = group.options.find(
    (o) => o.id === optionNameOrId || normalizeTextKey(o.name) === normalizeTextKey(optionNameOrId)
  );
  if (!option) {
    return { selectable: false, active: false, stockControlled: false, availableStock: 0, reason: "Opção não encontrada." };
  }

  if (option.active === false) {
    return {
      selectable: false,
      active: false,
      stockControlled: Boolean(option.stockControlled),
      availableStock: getOptionAvailableStock(option),
      reason: "Opção inativa",
    };
  }

  // Serviços (produto fornecido pelo cliente) e produtos digitais não consomem estoque físico do ateliê
  if (product.type === "servico" || product.type === "digital") {
    return {
      selectable: true,
      active: true,
      stockControlled: false,
      availableStock: null,
    };
  }

  const optionAvail = getOptionAvailableStock(option);
  if (option.stockControlled && optionAvail !== null && optionAvail < qty) {
    return {
      selectable: false,
      active: true,
      stockControlled: true,
      availableStock: optionAvail,
      reason:
        optionAvail <= 0
          ? "Indisponível"
          : `Apenas ${optionAvail} disponíve${optionAvail === 1 ? "l" : "is"}`,
    };
  }

  const stockMode = getVariationStockMode(product);
  const combinations = normalizeVariationCombinations(product.variationCombinations, variations);

  if (stockMode === "per_combination" && combinations.length > 0) {
    // Match active combinations compatible with this option AND other currently selected groups
    const compatibleCombos = combinations.filter((combo) => {
      if (!combo.active) return false;
      const comboOptForTarget = combo.selections[group.id];
      if (!comboOptForTarget || normalizeTextKey(comboOptForTarget) !== normalizeTextKey(option.name)) {
        return false;
      }
      for (const otherGroup of variations) {
        if (otherGroup.id === group.id) continue;
        const chosenOther = findSelectedOptionForGroup(otherGroup, currentSelections);
        if (!chosenOther) continue;
        const comboOther = combo.selections[otherGroup.id];
        if (!comboOther || normalizeTextKey(comboOther) !== normalizeTextKey(chosenOther.name)) {
          return false;
        }
      }
      return true;
    });

    if (compatibleCombos.length === 0) {
      return {
        selectable: false,
        active: true,
        stockControlled: true,
        availableStock: 0,
        reason: "Combinação indisponível",
      };
    }

    const bestAvail = Math.max(...compatibleCombos.map((c) => getCombinationAvailableStock(c)));
    const effectiveAvail =
      optionAvail !== null ? Math.min(optionAvail, bestAvail) : bestAvail;

    if (effectiveAvail < qty) {
      return {
        selectable: false,
        active: true,
        stockControlled: true,
        availableStock: effectiveAvail,
        reason:
          effectiveAvail <= 0
            ? "Combinação indisponível"
            : `Apenas ${effectiveAvail} disponíve${effectiveAvail === 1 ? "l" : "is"}`,
      };
    }

    return {
      selectable: true,
      active: true,
      stockControlled: true,
      availableStock: effectiveAvail,
    };
  }

  return {
    selectable: true,
    active: true,
    stockControlled: Boolean(option.stockControlled),
    availableStock: optionAvail,
  };
}

export function getInitialVariationSelection(
  product?: Partial<Product> | null,
  quantity = 1
): Record<string, string> {
  if (!product) return {};
  const variations = normalizeProductVariations(product.variations);
  const selections: Record<string, string> = {};

  for (const group of variations) {
    const activeOptions = group.options.filter((o) => o.active !== false && o.name.trim());
    if (activeOptions.length === 0) continue;

    const firstAvailable = activeOptions.find((opt) =>
      getOptionAvailabilityForSelection({
        product,
        groupIdOrName: group.id,
        optionNameOrId: opt.name,
        currentSelections: selections,
        quantity,
      }).selectable
    );

    if (firstAvailable) {
      selections[group.name] = firstAvailable.name;
    } else {
      // Pick first active option as fallback display (UI will show unavailable state)
      selections[group.name] = activeOptions[0].name;
    }
  }

  return selections;
}

export interface VariationResolutionResult {
  unitPrice: number;
  basePriceBeforeVariations: number;
  variationDeltaTotal: number;
  basePriceOverrideApplied: number | null;
  isWholesaleTierApplied: boolean;
  wholesaleTierLabel: string | null;
  productionDays: number | null;
  selectedVariations: Record<string, string>;
  selectedVariationText: string;
  selectedVariationDetails: SelectedVariationSnapshot[];
  variationKey: string;
  stockMode: VariationStockMode;
  matchedCombination: VariationCombinationStock | null;
  maxAvailableStock: number | null;
  isAvailable: boolean;
  unavailableReason: string | null;
  missingGroups: string[];
}

export function resolveVariationSelectionContext(params: {
  product: Partial<Product>;
  quantity?: number;
  selectedVariations?: Record<string, string> | null;
  selectedVariationText?: string | null;
  enforceSelection?: boolean;
  enforceStock?: boolean;
}): VariationResolutionResult {
  const {
    product,
    quantity = 1,
    selectedVariations,
    selectedVariationText,
    enforceSelection = true,
    enforceStock = true,
  } = params;

  const qty = Math.max(1, Math.floor(Number(quantity) || 1));
  const isNonPhysicalProduct = product.type === "servico" || product.type === "digital";
  const effectiveEnforceStock = enforceStock && !isNonPhysicalProduct;
  const variations = normalizeProductVariations(product.variations);
  const stockMode = getVariationStockMode(product);
  const combinations = normalizeVariationCombinations(product.variationCombinations, variations);

  const basePricing = resolveProductUnitPriceForQty(product as Product, qty);
  const retailBase = Math.max(0, Number(product.retail_price ?? product.price ?? 0) || 0);

  const parsedMap = parseVariationSelectionMap(product, selectedVariationText, selectedVariations);

  const resolvedMap: Record<string, string> = {};
  const details: SelectedVariationSnapshot[] = [];
  const missingGroups: string[] = [];

  let baseOverridePrice: number | null = null;
  let variationDeltaTotal = 0;
  let minOptionAvail: number | null = null;
  let unavailableReason: string | null = null;

  for (const group of variations) {
    const activeGroupOptions = group.options.filter((o) => o.active !== false && o.name.trim());
    if (group.options.length === 0) continue;

    if (activeGroupOptions.length === 0) {
      // Unconfigured / all-inactive variation group: never surface technical "Nenhuma opção ativa disponível" errors to customers.
      // Maintain commercial block only when this group is mandatory to define the product's price with no fallback base price.
      const isMandatoryWithoutFallback = Boolean(group.isBasePriceGroup) && retailBase <= 0;
      if (isMandatoryWithoutFallback) {
        missingGroups.push(group.name);
        if (!unavailableReason) {
          unavailableReason = "Este produto está temporariamente indisponível para compra.";
        }
      }
      continue;
    }

    const chosenOpt = findSelectedOptionForGroup(group, parsedMap);
    if (!chosenOpt) {
      missingGroups.push(group.name);
      if (enforceSelection && !unavailableReason) {
        unavailableReason = `Selecione uma opção para "${group.name}".`;
      }
      continue;
    }

    if (chosenOpt.active === false) {
      if (!unavailableReason) {
        unavailableReason = `A opção "${chosenOpt.name}" em "${group.name}" está inativa.`;
      }
    }

    resolvedMap[group.name] = chosenOpt.name;

    const priceMode: VariationPriceMode = chosenOpt.alterPrice
      ? chosenOpt.priceMode || "none"
      : "none";

    let adjustment = 0;
    let ownPriceSnapshot: number | undefined = undefined;

    if (priceMode === "override" && group.isBasePriceGroup) {
      ownPriceSnapshot = Math.max(0, roundCurrency(Number(chosenOpt.ownPrice ?? chosenOpt.price ?? 0)));
      baseOverridePrice = ownPriceSnapshot;
    } else if (priceMode === "delta") {
      adjustment = roundCurrency(Number(chosenOpt.priceDelta ?? chosenOpt.price ?? 0));
      variationDeltaTotal = roundCurrency(variationDeltaTotal + adjustment);
    }

    details.push({
      variationId: group.id,
      variationName: group.name,
      unit: group.unit,
      optionId: chosenOpt.id,
      optionName: chosenOpt.name,
      description: chosenOpt.description,
      priceMode,
      priceAdjustment: adjustment,
      ownPrice: ownPriceSnapshot,
      stockControlled: !isNonPhysicalProduct && Boolean(chosenOpt.stockControlled),
    });

    if (!isNonPhysicalProduct && chosenOpt.stockControlled) {
      const avail = getOptionAvailableStock(chosenOpt);
      if (avail !== null) {
        minOptionAvail = minOptionAvail === null ? avail : Math.min(minOptionAvail, avail);
        if (effectiveEnforceStock && avail < qty && !unavailableReason) {
          unavailableReason =
            avail <= 0
              ? `A opção "${chosenOpt.name}" (${group.name}) está indisponível no estoque.`
              : `Apenas ${avail} unidade(s) disponível(is) para "${group.name}: ${chosenOpt.name}".`;
        }
      }
    }
  }

  const activeVariations = variations.filter((g) =>
    g.options.some((o) => o.active !== false && o.name.trim())
  );
  let matchedCombination: VariationCombinationStock | null = null;
  if (
    !isNonPhysicalProduct &&
    stockMode === "per_combination" &&
    combinations.length > 0 &&
    activeVariations.length > 0 &&
    missingGroups.length === 0
  ) {
    const selectedByGroupId: Record<string, string> = {};
    variations.forEach((g) => {
      if (resolvedMap[g.name]) {
        selectedByGroupId[g.id] = resolvedMap[g.name];
      }
    });
    const key = buildVariationCombinationKey(variations, selectedByGroupId);
    matchedCombination = combinations.find((c) => c.key === key) || null;

    if (!matchedCombination || !matchedCombination.active) {
      if (effectiveEnforceStock && !unavailableReason) {
        unavailableReason = "A combinação de variações selecionada está indisponível.";
      }
      minOptionAvail = 0;
    } else {
      const comboAvail = getCombinationAvailableStock(matchedCombination);
      minOptionAvail = minOptionAvail === null ? comboAvail : Math.min(minOptionAvail, comboAvail);
      if (effectiveEnforceStock && comboAvail < qty && !unavailableReason) {
        unavailableReason =
          comboAvail <= 0
            ? `Combinação indisponível: ${matchedCombination.label}.`
            : `Apenas ${comboAvail} unidade(s) disponível(is) para ${matchedCombination.label}.`;
      }
    }
  }

  // Compute effective base price respecting wholesale progressive tiers + single base-price override group
  let effectiveBase = basePricing.unitPrice;
  if (baseOverridePrice !== null) {
    if (basePricing.isWholesaleTierApplied && retailBase > 0) {
      // Preserve proportional progressive wholesale tier discount on the variation's own unit price
      const ratio = basePricing.unitPrice / retailBase;
      effectiveBase = roundCurrency(baseOverridePrice * ratio);
    } else {
      effectiveBase = baseOverridePrice;
    }
  }

  const finalUnitPrice = Math.max(0, roundCurrency(effectiveBase + variationDeltaTotal));
  const formattedText = formatSelectedVariationString(variations, resolvedMap);
  const variationKey = buildCanonicalVariationKey(variations, resolvedMap);

  const isAvailable =
    unavailableReason === null &&
    (!enforceSelection || missingGroups.length === 0);

  return {
    unitPrice: finalUnitPrice,
    basePriceBeforeVariations: effectiveBase,
    variationDeltaTotal,
    basePriceOverrideApplied: baseOverridePrice,
    isWholesaleTierApplied: basePricing.isWholesaleTierApplied,
    wholesaleTierLabel: basePricing.tierLabel,
    productionDays: basePricing.productionDays,
    selectedVariations: resolvedMap,
    selectedVariationText: formattedText || String(selectedVariationText || "").trim(),
    selectedVariationDetails: details,
    variationKey,
    stockMode,
    matchedCombination,
    maxAvailableStock: minOptionAvail,
    isAvailable,
    unavailableReason,
    missingGroups,
  };
}

export function formatVariationPriceHint(
  option: VariationOption,
  groupIsBasePrice: boolean,
  product?: Partial<Product> | null,
  quantity = 1
): string | null {
  if (!option.alterPrice || option.priceMode === "none") return null;

  if (option.priceMode === "override" && groupIsBasePrice) {
    const own = Math.max(0, roundCurrency(Number(option.ownPrice ?? option.price ?? 0)));
    if (product) {
      const basePricing = resolveProductUnitPriceForQty(product as Product, Math.max(1, quantity));
      const retailBase = Math.max(0, Number(product.retail_price ?? product.price ?? 0) || 0);
      const effective =
        basePricing.isWholesaleTierApplied && retailBase > 0
          ? roundCurrency(own * (basePricing.unitPrice / retailBase))
          : own;
      return formatCurrency(effective);
    }
    return formatCurrency(own);
  }

  if (option.priceMode === "delta") {
    const delta = roundCurrency(Number(option.priceDelta ?? option.price ?? 0));
    if (delta === 0) return null;
    const sign = delta > 0 ? "+" : "-";
    return `${sign} ${formatCurrency(Math.abs(delta))}`;
  }

  return null;
}

export function formatVariationStockBadge(
  option: Pick<VariationOption, "stockControlled" | "stock" | "reservedStock" | "active">,
  availableOverride?: number | null
): { text: string; available: number | null; isOut: boolean } | null {
  if (option.active === false) {
    return { text: "Inativo", available: 0, isOut: true };
  }
  if (!option.stockControlled && availableOverride === undefined) {
    return null;
  }
  const avail =
    availableOverride !== undefined ? availableOverride : getOptionAvailableStock(option);
  if (avail === null) return null;
  if (avail <= 0) {
    return { text: "00 — Indisponível", available: 0, isOut: true };
  }
  const padded = String(avail).padStart(2, "0");
  return {
    text: `${padded} disponíve${avail === 1 ? "l" : "is"}`,
    available: avail,
    isOut: false,
  };
}

export interface OrderVariationStockRequirement {
  productId: string;
  productName?: string;
  mode: VariationStockMode;
  variationId?: string;
  variationName?: string;
  optionId?: string;
  optionName?: string;
  combinationId?: string;
  combinationKey?: string;
  combinationLabel?: string;
  quantity: number;
}

function resolveProductIdFromItem(item: any): string {
  const rawPid = String(item?.productId || "").trim();
  if (rawPid) return rawPid;
  const rawId = String(item?.id || "").trim();
  if (!rawId) return "";
  if (rawId.includes("__")) return rawId.split("__")[0];
  return rawId.split("_")[0];
}

export function getVariationRequirementKey(req: OrderVariationStockRequirement): string {
  if (req.mode === "per_combination") {
    return `${req.productId}::combo::${req.combinationKey || req.combinationId || ""}`;
  }
  return `${req.productId}::opt::${req.variationId || ""}::${req.optionId || ""}`;
}

export function computeOrderVariationRequirements(
  items: any[],
  products: Array<Partial<Product>>
): OrderVariationStockRequirement[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const productMap = new Map<string, Partial<Product>>();
  for (const p of products) {
    if (p?.id) productMap.set(String(p.id), p);
  }

  const aggregated = new Map<string, OrderVariationStockRequirement>();

  for (const item of items) {
    if (!item) continue;
    const pid = resolveProductIdFromItem(item);
    const prod = (pid ? productMap.get(pid) : undefined) || productMap.get(String(item.id || ""));
    if (!prod || !Array.isArray(prod.variations) || prod.variations.length === 0) continue;
    // Serviços realizados em produto fornecido pelo cliente (e digitais) não consomem estoque físico de variação
    if (prod.type === "servico" || prod.type === "digital" || item.type === "servico" || item.isCustomerSuppliedService) {
      continue;
    }

    const qty = Math.max(1, Math.floor(Number(item.quantity || 1) || 1));
    const ctx = resolveVariationSelectionContext({
      product: prod,
      quantity: qty,
      selectedVariations: item.selectedVariations,
      selectedVariationText: item.selectedVariation,
      enforceSelection: false,
      enforceStock: false,
    });

    if (ctx.stockMode === "per_combination" && ctx.matchedCombination) {
      const entry: OrderVariationStockRequirement = {
        productId: String(prod.id || pid),
        productName: prod.product_name || item.product_name || "Produto",
        mode: "per_combination",
        combinationId: ctx.matchedCombination.id,
        combinationKey: ctx.matchedCombination.key,
        combinationLabel: ctx.matchedCombination.label,
        quantity: qty,
      };
      const k = getVariationRequirementKey(entry);
      const existing = aggregated.get(k);
      if (existing) {
        existing.quantity += qty;
      } else {
        aggregated.set(k, entry);
      }
    }

    for (const detail of ctx.selectedVariationDetails) {
      if (!detail.stockControlled) continue;
      const entry: OrderVariationStockRequirement = {
        productId: String(prod.id || pid),
        productName: prod.product_name || item.product_name || "Produto",
        mode: "per_option",
        variationId: detail.variationId,
        variationName: detail.variationName,
        optionId: detail.optionId,
        optionName: detail.optionName,
        quantity: qty,
      };
      const k = getVariationRequirementKey(entry);
      const existing = aggregated.get(k);
      if (existing) {
        existing.quantity += qty;
      } else {
        aggregated.set(k, entry);
      }
    }
  }

  return Array.from(aggregated.values());
}

export function validateAggregateVariationStock(params: {
  requirements: OrderVariationStockRequirement[];
  productsById: Map<string, Partial<Product>>;
  ownReserved?: OrderVariationStockRequirement[];
}): { valid: boolean; error?: string; warnings: string[] } {
  const { requirements, productsById, ownReserved = [] } = params;
  const warnings: string[] = [];

  const ownMap = new Map<string, number>();
  for (const r of ownReserved) {
    const k = getVariationRequirementKey(r);
    ownMap.set(k, (ownMap.get(k) || 0) + Math.max(0, Math.floor(Number(r.quantity || 0) || 0)));
  }

  for (const req of requirements) {
    const prod = productsById.get(req.productId);
    if (!prod) continue;

    const variations = normalizeProductVariations(prod.variations);
    const k = getVariationRequirementKey(req);
    const ownQty = ownMap.get(k) || 0;
    const pName = req.productName || prod.product_name || "Produto";

    if (req.mode === "per_combination") {
      const combos = normalizeVariationCombinations(prod.variationCombinations, variations);
      const combo = combos.find(
        (c) =>
          (req.combinationKey && c.key === req.combinationKey) ||
          (req.combinationId && c.id === req.combinationId)
      );
      if (!combo || !combo.active) {
        warnings.push(`${pName}: combinação "${req.combinationLabel || ""}" está indisponível.`);
        continue;
      }
      const avail = getCombinationAvailableStock(combo) + ownQty;
      if (avail < req.quantity) {
        warnings.push(
          avail <= 0
            ? `${pName}: combinação "${combo.label}" sem estoque disponível.`
            : `${pName}: apenas ${avail} unidade(s) disponível(is) para "${combo.label}" (solicitado ${req.quantity}).`
        );
      }
    } else {
      const group = variations.find((g) => g.id === req.variationId || g.name === req.variationName);
      const opt = group?.options.find((o) => o.id === req.optionId || o.name === req.optionName);
      if (!opt) continue;
      if (opt.active === false) {
        warnings.push(`${pName}: a opção "${opt.name}" (${group?.name}) está inativa.`);
        continue;
      }
      if (opt.stockControlled) {
        const optAvail = (getOptionAvailableStock(opt) ?? 0) + ownQty;
        if (optAvail < req.quantity) {
          warnings.push(
            optAvail <= 0
              ? `${pName}: a opção "${opt.name}" (${group?.name}) está indisponível no estoque.`
              : `${pName}: apenas ${optAvail} unidade(s) disponível(is) para "${group?.name}: ${opt.name}" (solicitado ${req.quantity}).`
          );
        }
      }
    }
  }

  return {
    valid: warnings.length === 0,
    error: warnings[0],
    warnings,
  };
}

