import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Save,
  Package,
  Layers,
  Calculator,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  MapPin,
  Truck,
  Tag,
  Plus,
  Search,
  Trash2,
  Factory,
  Box,
  ShieldAlert,
  Lock,
} from "lucide-react";
import type {
  ComponentCompositionItem,
  Componente,
  ComponentProductionMode,
  CompanyId,
  Equipment,
  InsumoTaxonomy,
  InsumoTaxonomyScope,
  InsumoUnit,
  PurchasePackageType,
} from "../../types";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "../../config/company";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { TaxonomyCombobox } from "./TaxonomyCombobox";
import {
  areUnitsCompatible,
  calculateComponentRecipeCost,
  calculateInsumoUnitCost,
  calculateYieldInsumoUnitCost,
  categoryMatchesTaxonomyScope,
  CONSUMPTION_UNIT_OPTIONS,
  convertUnitQuantity,
  EMPTY_INSUMO_TAXONOMY,
  formatMeasureQuantity,
  formatUnitCost,
  getCompatibleContentUnits,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getInsumoSkuPrefix,
  getInsumoSubcategoriesForCategory,
  getPurchasePackageLabel,
  getSortedInsumoCategories,
  getUnitShortLabel,
  isManufacturedComponent,
  normalizeInsumoUnit,
  PURCHASE_PACKAGE_OPTIONS,
  resolveInsumoClassification,
  roundDecimalPrecision,
  wouldCreateCircularComposition,
  YIELD_CONSUMPTION_UNITS,
} from "../../utils/insumoPricing";
import {
  createInsumoCategory,
  createInsumoSubcategory,
  subscribeToInsumoTaxonomy,
} from "../../services/insumoTaxonomyService";
import { formatCurrency } from "../../lib/currencyUtils";
import { asArray, asNumber, asString } from "../../utils/safeData";
import { NumericInput } from "../ui/NumericInput";

interface InsumoFormModalProps {
  companyId?: CompanyId;
  editing: Partial<Componente> | null;
  isDuplicate?: boolean;
  existingInsumos?: Componente[];
  equipments?: Equipment[];
  onClose: () => void;
  onSave: (data: Partial<Componente>) => Promise<void>;
  /** Kept for backwards compatibility; forms always open full-page per Etapa 90 */
  isPage?: boolean;
}

interface EditableCompositionRow {
  insumoId: string;
  quantityStr: string;
  unit: InsumoUnit;
}

function parseLocaleDecimal(raw: string): number {
  const cleaned = String(raw || "").trim().replace(",", ".");
  if (!cleaned) return NaN;
  return Number(cleaned);
}

function toInputString(value: number | undefined | null, fallback = ""): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return fallback;
  return String(value);
}

export const InsumoFormModal: React.FC<InsumoFormModalProps> = ({
  editing,
  isDuplicate = false,
  existingInsumos = [],
  equipments = [],
  onClose,
  onSave,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);
  const isEditing = Boolean(editing?.id) && !isDuplicate;
  const safeExisting = useMemo(
    () => asArray<Componente>(existingInsumos).filter(Boolean),
    [existingInsumos]
  );

  const [taxonomy, setTaxonomy] = useState<InsumoTaxonomy>(EMPTY_INSUMO_TAXONOMY);

  useEffect(() => {
    return subscribeToInsumoTaxonomy((next) => {
      setTaxonomy(next);
    });
  }, []);

  // Derive initial normalized values safely (compatible with legacy records)
  const initialIsManufactured = isManufacturedComponent(editing);
  const initialConsumptionUnit: InsumoUnit = normalizeInsumoUnit(editing?.unit || "unid");
  const initialPackageType: PurchasePackageType =
    (editing?.purchasePackageType as PurchasePackageType) ||
    (initialConsumptionUnit === "cm" || initialConsumptionUnit === "m"
      ? "rolo"
      : initialConsumptionUnit === "ml" || initialConsumptionUnit === "l"
      ? "frasco"
      : initialConsumptionUnit === "folha"
      ? "pacote"
      : "pacote");

  const initialPackageContentUnit: InsumoUnit = editing?.packageContentUnit
    ? normalizeInsumoUnit(editing.packageContentUnit)
    : initialConsumptionUnit;

  const existingCode = isDuplicate ? "" : asString(editing?.code).trim();

  const legacyQuantity = asNumber(editing?.quantity, 0);
  const legacyUnitCost = getEffectiveInsumoUnitCost(editing, safeExisting);
  const legacyPurchaseValue =
    editing?.totalPurchaseValue !== undefined
      ? asNumber(editing.totalPurchaseValue, 0)
      : editing?.investimento !== undefined && asNumber(editing.investimento, 0) > 0
      ? asNumber(editing.investimento, 0)
      : editing?.costPrice !== undefined && asNumber(editing.costPrice, 0) > 0
      ? asNumber(editing.costPrice, 0)
      : legacyQuantity > 0 && legacyUnitCost > 0
      ? roundDecimalPrecision(legacyQuantity * legacyUnitCost, 2)
      : 0;

  const initialPackagesPurchased =
    editing?.packagesPurchased !== undefined && asNumber(editing.packagesPurchased, 0) > 0
      ? asNumber(editing.packagesPurchased, 1)
      : 1;

  const initialQtyPerPackage =
    editing?.quantityPerPackage !== undefined && asNumber(editing.quantityPerPackage, 0) > 0
      ? asNumber(editing.quantityPerPackage, 1)
      : isEditing
      ? legacyQuantity > 0
        ? legacyQuantity
        : 1
      : 1;

  // Core mode switch: Raw insumo vs Manufactured component
  const [isManufactured, setIsManufactured] = useState<boolean>(initialIsManufactured);

  // Identification state
  const [name, setName] = useState(asString(editing?.name));
  const [description, setDescription] = useState(asString(editing?.description));
  const [purchasePackageType, setPurchasePackageType] =
    useState<PurchasePackageType>(initialPackageType);
  const [categoryId, setCategoryId] = useState<string>(asString(editing?.categoryId));
  const [categoryName, setCategoryName] = useState<string>(asString(editing?.category));
  const [subcategoryId, setSubcategoryId] = useState<string>(asString(editing?.subcategoryId));
  const [subcategoryName, setSubcategoryName] = useState<string>(asString(editing?.subcategory));
  const [classification, setClassification] = useState<"insumo" | "componente">(
    initialIsManufactured || editing?.classification === "componente" ? "componente" : "insumo"
  );
  const [location, setLocation] = useState(asString(editing?.location));
  const [supplier, setSupplier] = useState(asString(editing?.supplier));

  // Manufactured component state
  const [productionMode, setProductionMode] = useState<ComponentProductionMode>(
    getComponentProductionMode(editing)
  );
  const [recipeYieldStr, setRecipeYieldStr] = useState<string>(
    editing?.recipeYield !== undefined && asNumber(editing.recipeYield, 0) > 0
      ? String(asNumber(editing.recipeYield, 1))
      : "1"
  );
  const [compositionRows, setCompositionRows] = useState<EditableCompositionRow[]>(() =>
    asArray<ComponentCompositionItem>(editing?.composition)
      .filter((row) => row && row.insumoId)
      .map((row) => {
        const matched = safeExisting.find((c) => c.id === row.insumoId);
        return {
          insumoId: row.insumoId,
          quantityStr: toInputString(asNumber(row.quantity, 1), "1"),
          unit: normalizeInsumoUnit(row.unit || matched?.unit || "unid"),
        };
      })
  );
  const [pickerSearch, setPickerSearch] = useState("");
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  // Stock & cost state (strings for clean decimal typing)
  const [packagesPurchasedStr, setPackagesPurchasedStr] = useState<string>(
    toInputString(initialPackagesPurchased, "1")
  );
  const [quantityPerPackageStr, setQuantityPerPackageStr] = useState<string>(
    toInputString(initialQtyPerPackage, "1")
  );
  const [packageContentUnit, setPackageContentUnit] =
    useState<InsumoUnit>(initialPackageContentUnit);
  const [consumptionUnit, setConsumptionUnit] =
    useState<InsumoUnit>(initialConsumptionUnit);
  const [totalPurchaseValueStr, setTotalPurchaseValueStr] = useState<string>(
    isEditing || isDuplicate || legacyPurchaseValue > 0
      ? legacyPurchaseValue > 0
        ? toInputString(legacyPurchaseValue, "")
        : isEditing
        ? toInputString(legacyPurchaseValue, "0")
        : ""
      : ""
  );
  const [availableStockStr, setAvailableStockStr] = useState<string>(
    isDuplicate
      ? ""
      : isEditing
      ? toInputString(legacyQuantity, "0")
      : initialIsManufactured
      ? ""
      : toInputString(initialPackagesPurchased * initialQtyPerPackage, "")
  );
  const [hasManualStockOverride, setHasManualStockOverride] = useState<boolean>(
    isEditing || isDuplicate || initialIsManufactured
  );
  const [minQuantityStr, setMinQuantityStr] = useState<string>(
    editing?.minQuantity !== undefined && Number.isFinite(editing.minQuantity) && editing.minQuantity > 0
      ? toInputString(editing.minQuantity, "")
      : isEditing && editing?.minQuantity === 0
      ? "0"
      : ""
  );

  // Yield pricing & optional equipment relation state (raw consumables only, zero double-counting)
  const [usesYieldPricing, setUsesYieldPricing] = useState<boolean>(
    Boolean(editing?.usesYieldPricing)
  );
  const [yieldQuantityStr, setYieldQuantityStr] = useState<string>(
    editing?.yieldQuantity !== undefined && asNumber(editing.yieldQuantity, 0) > 0
      ? toInputString(asNumber(editing.yieldQuantity, 0), "")
      : ""
  );
  const [linkedEquipmentId, setLinkedEquipmentId] = useState<string>(
    asString(editing?.linkedEquipmentId)
  );
  const [linkedEquipmentName, setLinkedEquipmentName] = useState<string>(
    asString(editing?.linkedEquipmentName)
  );

  // Add-on state (independent of acquisition/production cost)
  const [availableAsAddon, setAvailableAsAddon] = useState<boolean>(
    Boolean(editing?.availableAsAddon)
  );
  const [addonSalePriceStr, setAddonSalePriceStr] = useState<string>(
    editing?.addonSalePrice !== undefined && Number.isFinite(editing.addonSalePrice)
      ? String(editing.addonSalePrice)
      : ""
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSaving, setIsSaving] = useState(false);

  // Close searchable composition picker on outside click
  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setIsPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  // Auto-link existing supply category/subcategory IDs once taxonomy loads on edit
  const hasHydratedTaxonomyRef = useRef(false);
  useEffect(() => {
    if (hasHydratedTaxonomyRef.current) return;
    if (!isEditing && !isDuplicate) {
      hasHydratedTaxonomyRef.current = true;
      return;
    }
    if (taxonomy.categories.length === 0 && taxonomy.subcategories.length === 0) {
      return;
    }
    hasHydratedTaxonomyRef.current = true;
    const resolved = resolveInsumoClassification(editing, taxonomy);
    setCategoryId((prev) => prev || resolved.categoryId || "");
    setCategoryName((prev) => resolved.categoryName || prev);
    setSubcategoryId((prev) => prev || resolved.subcategoryId || "");
    setSubcategoryName((prev) => resolved.subcategoryName || prev);
  }, [editing, isEditing, isDuplicate, taxonomy]);

  const taxonomyScope: InsumoTaxonomyScope =
    isManufactured || classification === "componente" ? "componente" : "insumo";
  const isMadeToOrderComponent = isManufactured && productionMode === "sob_encomenda";

  const clearIncompatibleTaxonomyOnScopeChange = (nextScope: InsumoTaxonomyScope) => {
    if (!categoryId) return;
    const matchedCat = taxonomy.categories.find((c) => c.id === categoryId);
    if (matchedCat && !categoryMatchesTaxonomyScope(matchedCat, nextScope, safeExisting)) {
      setCategoryId("");
      setCategoryName("");
      setSubcategoryId("");
      setSubcategoryName("");
    }
  };

  const categoryOptions = useMemo(
    () =>
      getSortedInsumoCategories(taxonomy, {
        onlyActive: true,
        scope: taxonomyScope,
        existingItems: safeExisting,
        includeId:
          isEditing && editing?.categoryId && categoryId === editing.categoryId
            ? categoryId
            : null,
      }),
    [taxonomy, taxonomyScope, safeExisting, isEditing, editing?.categoryId, categoryId]
  );

  const subcategoryOptions = useMemo(
    () =>
      getInsumoSubcategoriesForCategory(taxonomy, categoryId || null, {
        onlyActive: true,
        scope: taxonomyScope,
        includeId:
          isEditing && editing?.subcategoryId && subcategoryId === editing.subcategoryId
            ? subcategoryId
            : null,
      }),
    [taxonomy, categoryId, taxonomyScope, isEditing, editing?.subcategoryId, subcategoryId]
  );

  const compatibleContentUnitOptions = useMemo(
    () => getCompatibleContentUnits(consumptionUnit),
    [consumptionUnit]
  );

  // Parsed numbers
  const packagesPurchasedNum = parseLocaleDecimal(packagesPurchasedStr);
  const quantityPerPackageNum = parseLocaleDecimal(quantityPerPackageStr);
  const totalPurchaseValueNum =
    totalPurchaseValueStr.trim() === "" ? 0 : parseLocaleDecimal(totalPurchaseValueStr);
  const availableStockNum =
    availableStockStr.trim() === "" ? 0 : parseLocaleDecimal(availableStockStr);
  const minQuantityNum =
    minQuantityStr.trim() === "" ? 0 : parseLocaleDecimal(minQuantityStr);
  const addonSalePriceNum = parseLocaleDecimal(addonSalePriceStr);
  const recipeYieldNum = parseLocaleDecimal(recipeYieldStr);

  const yieldQuantityNum = parseLocaleDecimal(yieldQuantityStr);
  const yieldCalc = useMemo(
    () =>
      calculateYieldInsumoUnitCost({
        totalPurchaseValue: totalPurchaseValueNum,
        yieldQuantity: yieldQuantityNum,
      }),
    [totalPurchaseValueNum, yieldQuantityNum]
  );

  // Raw insumo unit cost calculation
  const rawPackageCalc = useMemo(
    () =>
      calculateInsumoUnitCost({
        packagesPurchased: packagesPurchasedNum,
        quantityPerPackage: quantityPerPackageNum,
        packageContentUnit,
        consumptionUnit,
        totalPurchaseValue: totalPurchaseValueNum,
      }),
    [
      packagesPurchasedNum,
      quantityPerPackageNum,
      packageContentUnit,
      consumptionUnit,
      totalPurchaseValueNum,
    ]
  );

  const costCalc = useMemo(() => {
    if (usesYieldPricing) {
      return {
        isValid: yieldCalc.isValid,
        error: yieldCalc.error,
        conversionFactor: 1,
        totalContentInPackageUnit: yieldCalc.yieldQuantity,
        totalConsumptionUnits: yieldCalc.yieldQuantity,
        unitCost: yieldCalc.unitCost,
      };
    }
    return rawPackageCalc;
  }, [usesYieldPricing, yieldCalc, rawPackageCalc]);

  // Manufactured component recipe calculation (multi-level recursive)
  const parsedCompositionItems = useMemo<ComponentCompositionItem[]>(
    () =>
      compositionRows.map((row) => ({
        insumoId: row.insumoId,
        quantity: parseLocaleDecimal(row.quantityStr),
        unit: row.unit,
      })),
    [compositionRows]
  );

  const recipeCalc = useMemo(
    () =>
      calculateComponentRecipeCost(parsedCompositionItems, recipeYieldNum, safeExisting, {
        rootComponentId: editing?.id || null,
      }),
    [parsedCompositionItems, recipeYieldNum, safeExisting, editing?.id]
  );

  // Candidates for composition picker
  const pickerCandidates = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return safeExisting
      .filter((item) => {
        if (!item?.id) return false;
        if (item.isActive === false) return false;
        if (editing?.id && item.id === editing.id) return false;
        if (!q) return true;
        return (
          asString(item.name).toLowerCase().includes(q) ||
          asString(item.code).toLowerCase().includes(q) ||
          asString(item.category).toLowerCase().includes(q) ||
          asString(item.subcategory).toLowerCase().includes(q)
        );
      })
      .map((item) => ({
        item,
        wouldCycle: wouldCreateCircularComposition(editing?.id, item.id, safeExisting),
        alreadyAdded: compositionRows.some((r) => r.insumoId === item.id),
        unitCost: getEffectiveInsumoUnitCost(item, safeExisting),
        manufactured: isManufacturedComponent(item),
      }))
      .sort((a, b) => {
        if (a.wouldCycle !== b.wouldCycle) return a.wouldCycle ? 1 : -1;
        return asString(a.item.name).localeCompare(asString(b.item.name), "pt-BR");
      });
  }, [safeExisting, pickerSearch, editing?.id, compositionRows]);

  // For new raw supplies only, sync available stock to total converted acquired quantity
  // until manually overridden. Never auto-move stock for manufactured components.
  useEffect(() => {
    if (
      !isManufactured &&
      !hasManualStockOverride &&
      costCalc.isValid &&
      costCalc.totalConsumptionUnits > 0
    ) {
      setAvailableStockStr(String(costCalc.totalConsumptionUnits));
    }
  }, [isManufactured, hasManualStockOverride, costCalc.isValid, costCalc.totalConsumptionUnits]);

  const effectiveUnitCost = isManufactured
    ? recipeCalc.isValid
      ? recipeCalc.unitCost
      : isEditing
      ? legacyUnitCost
      : 0
    : costCalc.isValid
    ? costCalc.unitCost
    : isEditing && totalPurchaseValueStr.trim() === ""
    ? legacyUnitCost
    : 0;

  const totalStockValue =
    Number.isFinite(availableStockNum) && availableStockNum > 0
      ? roundDecimalPrecision(availableStockNum * effectiveUnitCost, 2)
      : 0;

  const clearError = (field: string) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleToggleManufactured = (nextValue: boolean) => {
    setIsManufactured(nextValue);
    clearError("costCalc");
    clearError("composition");
    clearError("recipeYield");
    clearError("packagesPurchased");
    clearError("quantityPerPackage");
    clearError("totalPurchaseValue");
    clearError("availableStock");
    clearError("minQuantity");
    if (nextValue) {
      setClassification("componente");
      clearIncompatibleTaxonomyOnScopeChange("componente");
      if (!isEditing && !hasManualStockOverride) {
        setAvailableStockStr("0");
        setHasManualStockOverride(true);
      }
    } else {
      const nextClassification =
        !isEditing && editing?.classification !== "componente" ? "insumo" : classification;
      if (!isEditing && editing?.classification !== "componente") {
        setClassification("insumo");
      }
      clearIncompatibleTaxonomyOnScopeChange(
        nextClassification === "componente" ? "componente" : "insumo"
      );
    }
  };

  const handlePackageTypeChange = (nextPkg: PurchasePackageType) => {
    setPurchasePackageType(nextPkg);
    if (!isEditing) {
      const preset = PURCHASE_PACKAGE_OPTIONS.find((p) => p.value === nextPkg);
      if (preset) {
        setConsumptionUnit(preset.defaultConsumptionUnit);
        setPackageContentUnit(preset.defaultContentUnit);
        clearError("consumptionUnit");
        clearError("quantityPerPackage");
      }
    }
  };

  const handleConsumptionUnitChange = (nextUnit: InsumoUnit) => {
    setConsumptionUnit(nextUnit);
    if (!areUnitsCompatible(packageContentUnit, nextUnit)) {
      const compatible = getCompatibleContentUnits(nextUnit);
      setPackageContentUnit(compatible[0]?.value || nextUnit);
    }
    clearError("consumptionUnit");
  };

  const handleAddCompositionItem = (candidate: Componente) => {
    if (wouldCreateCircularComposition(editing?.id, candidate.id, safeExisting)) {
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: `Não é possível adicionar "${candidate.name}": criaria uma referência circular na composição.`,
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Referência circular bloqueada" },
      });
      return;
    }

    const existsIdx = compositionRows.findIndex((r) => r.insumoId === candidate.id);
    if (existsIdx >= 0) {
      setIsPickerOpen(false);
      setPickerSearch("");
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: `"${candidate.name}" já está na composição. Ajuste a quantidade na linha correspondente.`,
        priority: "MEDIUM",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: true, title: "Item já adicionado" },
      });
      return;
    }

    setCompositionRows((prev) => [
      ...prev,
      {
        insumoId: candidate.id,
        quantityStr: "1",
        unit: normalizeInsumoUnit(candidate.unit || "unid"),
      },
    ]);
    clearError("composition");
    setPickerSearch("");
    setIsPickerOpen(false);
  };

  const handleUpdateCompositionRow = (
    index: number,
    patch: Partial<EditableCompositionRow>
  ) => {
    clearError("composition");
    setCompositionRows((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row))
    );
  };

  const handleRemoveCompositionRow = (index: number) => {
    clearError("composition");
    setCompositionRows((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCreateCategoryInline = async (newName: string) => {
    const created = await createInsumoCategory(newName, taxonomy, taxonomyScope);
    const scopeLabel = taxonomyScope === "componente" ? "componente" : "insumo";
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Categoria de ${scopeLabel} "${created.name}" cadastrada com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Categoria criada" },
    });
    return created;
  };

  const handleCreateSubcategoryInline = async (newName: string) => {
    if (!categoryId) {
      throw new Error("Selecione ou crie uma categoria antes de cadastrar uma subcategoria.");
    }
    const created = await createInsumoSubcategory(
      categoryId,
      newName,
      taxonomy,
      taxonomyScope
    );
    const scopeLabel = taxonomyScope === "componente" ? "componente" : "insumo";
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Subcategoria de ${scopeLabel} "${created.name}" cadastrada com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Subcategoria criada" },
    });
    return created;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nextErrors: Record<string, string> = {};

    if (!name.trim()) {
      nextErrors.name = isManufactured
        ? "Informe o nome do componente."
        : "Informe o nome do insumo.";
    }

    if (isManufactured) {
      if (!Number.isFinite(recipeYieldNum) || recipeYieldNum <= 0) {
        nextErrors.recipeYield =
          "A quantidade produzida por receita deve ser maior que zero.";
      }

      if (compositionRows.length === 0) {
        nextErrors.composition =
          "Adicione ao menos um insumo ou componente na composição.";
      } else if (!recipeCalc.isValid) {
        nextErrors.composition =
          recipeCalc.error || "Revise os itens da composição antes de salvar.";
      }

      if (recipeCalc.hasCircularReference) {
        nextErrors.composition =
          recipeCalc.error ||
          "Referência circular detectada. Remova o item que cria o ciclo.";
      }
    } else {
      if (usesYieldPricing) {
        if (!Number.isFinite(yieldQuantityNum) || yieldQuantityNum <= 0) {
          nextErrors.yieldQuantity = "Informe o rendimento estimado (maior que zero).";
        }
      } else {
        if (!Number.isFinite(packagesPurchasedNum) || packagesPurchasedNum <= 0) {
          nextErrors.packagesPurchased =
            "A quantidade de embalagens adquiridas deve ser maior que zero.";
        }

        if (!Number.isFinite(quantityPerPackageNum) || quantityPerPackageNum <= 0) {
          nextErrors.quantityPerPackage =
            "A quantidade contida em cada embalagem deve ser maior que zero.";
        }

        if (!areUnitsCompatible(packageContentUnit, consumptionUnit)) {
          nextErrors.consumptionUnit = `Unidades incompatíveis (${getUnitShortLabel(
            packageContentUnit
          )} → ${getUnitShortLabel(consumptionUnit)}).`;
        }
      }

      if (!Number.isFinite(totalPurchaseValueNum) || totalPurchaseValueNum < 0) {
        nextErrors.totalPurchaseValue =
          "Informe um valor total da compra válido (zero ou positivo).";
      }

      if (!costCalc.isValid) {
        nextErrors.costCalc =
          costCalc.error ||
          "Não foi possível calcular o custo unitário com os valores informados.";
      }
    }

    if (!isMadeToOrderComponent) {
      if (!Number.isFinite(availableStockNum) || availableStockNum < 0) {
        nextErrors.availableStock = "A quantidade disponível em estoque não pode ser negativa.";
      }

      if (!Number.isFinite(minQuantityNum) || minQuantityNum < 0) {
        nextErrors.minQuantity = "O estoque mínimo não pode ser negativo.";
      }
    }

    if (availableAsAddon) {
      if (!Number.isFinite(addonSalePriceNum) || addonSalePriceNum <= 0) {
        nextErrors.addonSalePrice =
          "Informe o valor de venda do adicional (maior que R$ 0,00).";
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: Object.values(nextErrors)[0],
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Verifique os campos" },
      });
      requestAnimationFrame(() => {
        focusFirstFormError(formRef.current);
      });
      return;
    }

    setErrors({});
    setIsSaving(true);
    try {
      const preservedBrand = asString(editing?.brand).trim();
      const baseCommon: Partial<Componente> = {
        ...(isEditing ? editing : {}),
        name: name.trim(),
        description: description.trim(),
        category: categoryName.trim(),
        categoryId: categoryId || "",
        subcategory: subcategoryName.trim(),
        subcategoryId: subcategoryId || "",
        ...(preservedBrand ? { brand: preservedBrand } : {}),
        unit: consumptionUnit,
        quantity: isMadeToOrderComponent ? 0 : roundDecimalPrecision(availableStockNum, 4),
        minQuantity: isMadeToOrderComponent ? 0 : roundDecimalPrecision(minQuantityNum, 4),
        criticalLimit: isMadeToOrderComponent ? 0 : roundDecimalPrecision(minQuantityNum, 4),
        availableAsAddon,
        addonSalePrice: availableAsAddon
          ? roundDecimalPrecision(addonSalePriceNum, 2)
          : 0,
        location: isMadeToOrderComponent ? "" : location.trim(),
        supplier: isManufactured ? "" : supplier.trim(),
        isActive: isDuplicate ? true : editing?.isActive ?? true,
        companyId: isEditing
          ? preserveOrDefaultCompanyId(editing?.companyId)
          : OFFICIAL_COMPANY_ID,
      };

      // On duplicate/create, explicitly strip identity and historical stock fields
      // so the new record receives its own ID and sequential SKU code.
      if (!isEditing) {
        delete (baseCommon as any).id;
        delete (baseCommon as any).reservedQuantity;
        delete (baseCommon as any).createdAt;
        delete (baseCommon as any).updatedAt;
      }

      // Preserve existing SKU code unconditionally on edit.
      // On create/duplicate (or legacy without code), omit `code` so the transactional counter assigns INS-xxxx / CMP-xxxx.
      if (existingCode && !isDuplicate) {
        baseCommon.code = existingCode;
      } else {
        delete baseCommon.code;
      }

      const payload: Partial<Componente> = isManufactured
        ? {
            ...baseCommon,
            isManufactured: true,
            classification: "componente",
            productionMode,
            recipeYield: roundDecimalPrecision(recipeYieldNum, 4),
            composition: parsedCompositionItems.map((row) => ({
              insumoId: row.insumoId,
              quantity: roundDecimalPrecision(row.quantity, 6),
              unit: row.unit,
            })),
            computedRecipeTotalCost: recipeCalc.totalCompositionCost,
            unitCost: recipeCalc.unitCost,
            unitValue: recipeCalc.unitCost,
            costPrice: recipeCalc.totalCompositionCost,
            investimento: recipeCalc.totalCompositionCost,
            totalPurchaseValue: 0,
            purchasePackageType: "unidade",
            packagesPurchased: 1,
            quantityPerPackage: roundDecimalPrecision(recipeYieldNum, 4),
            packageContentUnit: consumptionUnit,
            totalConsumedUnitsAcquired: roundDecimalPrecision(recipeYieldNum, 4),
            usesYieldPricing: false,
            yieldQuantity: undefined,
            linkedEquipmentId: "",
            linkedEquipmentName: "",
          }
        : {
            ...baseCommon,
            isManufactured: false,
            classification,
            purchasePackageType,
            usesYieldPricing,
            yieldQuantity: usesYieldPricing
              ? roundDecimalPrecision(yieldQuantityNum, 4)
              : undefined,
            linkedEquipmentId: linkedEquipmentId || "",
            linkedEquipmentName: linkedEquipmentId ? linkedEquipmentName.trim() : "",
            packagesPurchased: usesYieldPricing
              ? 1
              : roundDecimalPrecision(packagesPurchasedNum, 4),
            quantityPerPackage: usesYieldPricing
              ? roundDecimalPrecision(yieldQuantityNum, 4)
              : roundDecimalPrecision(quantityPerPackageNum, 4),
            packageContentUnit: usesYieldPricing ? consumptionUnit : packageContentUnit,
            totalPurchaseValue: roundDecimalPrecision(totalPurchaseValueNum, 2),
            totalConsumedUnitsAcquired: costCalc.totalConsumptionUnits,
            investimento: roundDecimalPrecision(totalPurchaseValueNum, 2),
            costPrice: roundDecimalPrecision(totalPurchaseValueNum, 2),
            unitCost: costCalc.unitCost,
            unitValue: costCalc.unitCost,
            composition: [],
            recipeYield: undefined,
            computedRecipeTotalCost: undefined,
            productionMode: undefined,
          };

      await onSave(payload);
    } finally {
      setIsSaving(false);
    }
  };

  const pkgLabel = getPurchasePackageLabel(purchasePackageType);
  const consumptionShort = getUnitShortLabel(consumptionUnit);
  const contentShort = getUnitShortLabel(packageContentUnit);
  const targetSkuPrefix = getInsumoSkuPrefix({
    isManufactured,
    classification: isManufactured ? "componente" : classification,
  });

  const pageTitle = isEditing
    ? isManufactured
      ? "Editar componente"
      : "Editar insumo"
    : isManufactured
    ? "Novo componente"
    : "Novo insumo";

  return (
    <AdminFormPageShell
      title={pageTitle}
      backLabel="Voltar"
      icon={
        isManufactured ? (
          <Factory size={18} strokeWidth={1.75} />
        ) : (
          <Package size={18} strokeWidth={1.75} />
        )
      }
      onBack={onClose}
      headerRight={
        <span className="hidden sm:inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[10px] border border-slate-200/80 bg-slate-50/80 text-[12px] font-mono font-medium text-[#475569] whitespace-nowrap">
          {existingCode ? (
            <>
              <Tag size={13} className="text-[#0F2C59]" />
              {existingCode}
            </>
          ) : (
            <>
              <Lock size={12} className="text-[#64748B]" />
              {targetSkuPrefix}-XXXX automático
            </>
          )}
        </span>
      }
    >
      <form
        ref={formRef}
        id="insumo-form-page"
        onSubmit={handleSubmit}
        noValidate
        className="w-full flex flex-col"
      >
        {/* 1. IDENTIFICAÇÃO E TIPO */}
        <AdminFormSection
          title={isManufactured ? "Identificação do componente" : "Identificação do insumo"}
          icon={
            isManufactured ? (
              <Factory size={16} strokeWidth={1.75} />
            ) : (
              <Package size={16} strokeWidth={1.75} />
            )
          }
          tint="rose"
        >
          {/* Switch principal: É um componente fabricado? */}
          <div className="mb-3 p-3 rounded-[12px] border border-slate-200/80 bg-white/90 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="min-w-0">
              <span className="text-[13px] font-semibold text-[#1B2537] block">
                É um componente fabricado?
              </span>
              <span className="text-[12px] text-[#64748B] block mt-0.5">
                {isManufactured
                  ? "Sim — composto por insumos e/ou outros componentes, com custo unitário calculado automaticamente."
                  : "Não — insumo ou item adquirido pronto com conversão de embalagem de compra."}
              </span>
            </div>

            <div
              role="group"
              aria-label="É um componente fabricado?"
              className="inline-flex items-center p-1 rounded-[10px] bg-slate-100 border border-slate-200/70 shrink-0 self-start sm:self-center"
            >
              <button
                type="button"
                aria-pressed={!isManufactured}
                data-admin-selected={!isManufactured ? "true" : undefined}
                onClick={() => handleToggleManufactured(false)}
                className={`admin-segmented-btn !min-h-[38px] !h-[38px] !px-4 text-[13px] cursor-pointer ${
                  !isManufactured ? "admin-segmented-btn-active" : ""
                }`}
              >
                Não
              </button>
              <button
                type="button"
                aria-pressed={isManufactured}
                data-admin-selected={isManufactured ? "true" : undefined}
                onClick={() => handleToggleManufactured(true)}
                className={`admin-segmented-btn !min-h-[38px] !h-[38px] !px-4 text-[13px] cursor-pointer ${
                  isManufactured ? "admin-segmented-btn-active" : ""
                }`}
              >
                Sim
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3">
            {/* Nome */}
            <div className="md:col-span-6">
              <label htmlFor="input-insumo-name" className="admin-form-label">
                {isManufactured ? "Nome do componente" : "Nome do insumo"}{" "}
                <span className="text-rose-500">*</span>
              </label>
              <input
                id="input-insumo-name"
                type="text"
                required
                maxLength={160}
                aria-invalid={Boolean(errors.name)}
                placeholder={
                  isManufactured
                    ? "Ex: Pétala de cetim, Flor de cetim, Caixa cartonada P..."
                    : "Ex: Fita de Cetim 22mm, Papel Offset 180g, Cola Silicone..."
                }
                value={name}
                onChange={(e) => {
                  clearError("name");
                  setName(e.target.value);
                }}
                className={`admin-form-input ${errors.name ? "admin-form-input-error" : ""}`}
              />
              {errors.name && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.name}</p>
              )}
            </div>

            {/* Descrição */}
            <div className="md:col-span-6">
              <label htmlFor="input-insumo-description" className="admin-form-label">
                {isManufactured
                  ? "Descrição do componente (cor, tamanho, acabamento)"
                  : "Descrição (cor, tamanho, espessura, acabamento)"}
              </label>
              <input
                id="input-insumo-description"
                type="text"
                maxLength={500}
                placeholder={
                  isManufactured
                    ? "Ex: Montagem manual, acabamento com brilho perolado"
                    : "Ex: Rosa bebê, 22mm, face simples, acabamento acetinado"
                }
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="admin-form-input"
              />
            </div>

            {/* Tipo de embalagem (somente insumo comprado) */}
            {!isManufactured && (
              <div className="md:col-span-3">
                <label htmlFor="input-insumo-package-type" className="admin-form-label">
                  Tipo de embalagem de compra <span className="text-rose-500">*</span>
                </label>
                <select
                  id="input-insumo-package-type"
                  value={purchasePackageType}
                  onChange={(e) =>
                    handlePackageTypeChange(e.target.value as PurchasePackageType)
                  }
                  className="admin-form-select"
                >
                  {PURCHASE_PACKAGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Categoria (isolada por tipo: Insumo vs Componente) */}
            <div className={isManufactured ? "md:col-span-4" : "md:col-span-3"}>
              <TaxonomyCombobox
                id="input-insumo-category"
                label="Categoria"
                options={categoryOptions}
                selectedId={categoryId || null}
                selectedName={categoryName}
                placeholder="Selecione ou crie..."
                createPlaceholder={
                  taxonomyScope === "componente"
                    ? "Ex: Flores, Caixas, Laços..."
                    : "Ex: Fitas, Papéis, Colas..."
                }
                createButtonTitle={
                  taxonomyScope === "componente"
                    ? "Nova categoria de componente"
                    : "Nova categoria de insumo"
                }
                onSelect={(opt) => {
                  if (!opt) {
                    setCategoryId("");
                    setCategoryName("");
                    setSubcategoryId("");
                    setSubcategoryName("");
                    return;
                  }
                  const changed = opt.id !== categoryId;
                  setCategoryId(opt.id);
                  setCategoryName(opt.name);
                  if (changed) {
                    setSubcategoryId("");
                    setSubcategoryName("");
                  }
                }}
                onCreate={handleCreateCategoryInline}
              />
            </div>

            {/* Subcategoria (isolada por tipo: Insumo vs Componente) */}
            <div className={isManufactured ? "md:col-span-4" : "md:col-span-3"}>
              <TaxonomyCombobox
                id="input-insumo-subcategory"
                label="Subcategoria"
                options={subcategoryOptions}
                selectedId={subcategoryId || null}
                selectedName={subcategoryName}
                placeholder="Selecione ou crie..."
                disabled={!categoryId}
                disabledHint="Selecione a categoria primeiro"
                createPlaceholder={
                  taxonomyScope === "componente"
                    ? "Ex: Cetim, Cartonada..."
                    : "Ex: Cetim, Gorgurão, Offset..."
                }
                createButtonTitle={
                  taxonomyScope === "componente"
                    ? "Nova subcategoria de componente"
                    : "Nova subcategoria de insumo"
                }
                onSelect={(opt) => {
                  if (!opt) {
                    setSubcategoryId("");
                    setSubcategoryName("");
                    return;
                  }
                  setSubcategoryId(opt.id);
                  setSubcategoryName(opt.name);
                }}
                onCreate={handleCreateSubcategoryInline}
              />
            </div>

            {/* Código interno / SKU automático (somente leitura) */}
            <div className={isManufactured ? "md:col-span-4" : "md:col-span-3"}>
              <label htmlFor="input-insumo-code" className="admin-form-label">
                Código interno / SKU automático
              </label>
              <div
                id="input-insumo-code"
                className="h-[42px] px-3.5 rounded-[12px] border border-slate-200/85 bg-slate-50/85 flex items-center justify-between gap-2 text-[13px] text-[#475569]"
              >
                {existingCode ? (
                  <span className="font-mono font-semibold text-[#1E293B]">
                    {existingCode}
                  </span>
                ) : (
                  <span className="text-[#64748B] truncate">
                    Gerado ao salvar ({targetSkuPrefix}-XXXX)
                  </span>
                )}
                <Lock size={13} className="text-[#94A3B8] shrink-0" />
              </div>
              <p className="text-[11px] text-[#64748B] mt-1">
                {existingCode
                  ? "Código preservado permanentemente."
                  : "Sequência única sem duplicidades em cadastros simultâneos."}
              </p>
            </div>
          </div>

          {/* Complementary operational metadata */}
          {!isManufactured ? (
            <div className="mt-3 pt-3 border-t border-slate-200/60 grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3">
              <div className="md:col-span-4">
                <label htmlFor="input-insumo-classification" className="admin-form-label">
                  Uso principal no estoque
                </label>
                <select
                  id="input-insumo-classification"
                  value={classification}
                  onChange={(e) => {
                    const nextVal = e.target.value as "insumo" | "componente";
                    setClassification(nextVal);
                    clearIncompatibleTaxonomyOnScopeChange(
                      nextVal === "componente" ? "componente" : "insumo"
                    );
                  }}
                  className="admin-form-select"
                >
                  <option value="insumo">Insumo / Matéria-prima</option>
                  <option value="componente">Componente de montagem (comprado)</option>
                </select>
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="input-insumo-supplier"
                  className="admin-form-label flex items-center gap-1"
                >
                  <Truck size={13} className="text-[#64748B]" />
                  Fornecedor principal
                </label>
                <input
                  id="input-insumo-supplier"
                  type="text"
                  placeholder="Ex: Distribuidora Papelaria Sul"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  className="admin-form-input"
                />
              </div>

              <div className="md:col-span-4">
                <label
                  htmlFor="input-insumo-location"
                  className="admin-form-label flex items-center gap-1"
                >
                  <MapPin size={13} className="text-[#64748B]" />
                  Localização no estoque
                </label>
                <input
                  id="input-insumo-location"
                  type="text"
                  placeholder="Ex: Prateleira B, Gaveta 4"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="admin-form-input"
                />
              </div>

              {equipments.length > 0 && (
                <div className="md:col-span-12">
                  <label htmlFor="input-insumo-linked-eq" className="admin-form-label">
                    Equipamento relacionado (opcional — referência técnica sem duplicação de custo)
                  </label>
                  <select
                    id="input-insumo-linked-eq"
                    value={linkedEquipmentId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setLinkedEquipmentId(id);
                      const found = equipments.find((eq) => eq.id === id);
                      setLinkedEquipmentName(found?.name || "");
                    }}
                    className="admin-form-select"
                  >
                    <option value="">Nenhum equipamento vinculado</option>
                    {equipments
                      .filter((eq) => eq.isActive !== false)
                      .map((eq) => (
                        <option key={eq.id} value={eq.id}>
                          {eq.name} {eq.code ? `(${eq.code})` : ""}
                        </option>
                      ))}
                  </select>
                  <p className="text-[11px] text-[#64748B] mt-1">
                    Este insumo continua sendo contabilizado exclusivamente como insumo na ficha do produto — nunca em duplicidade nas taxas do equipamento.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 pt-3 border-t border-slate-200/60">
              <span className="admin-form-label">Modo de produção e baixa no estoque</span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                <button
                  type="button"
                  aria-pressed={productionMode === "estoque"}
                  data-admin-selected={productionMode === "estoque" ? "true" : undefined}
                  onClick={() => {
                    setProductionMode("estoque");
                    clearError("availableStock");
                    clearError("minQuantity");
                  }}
                  className={`p-3 rounded-[12px] border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                    productionMode === "estoque"
                      ? "admin-select-active border-[#0F2C59]/45 bg-[#0F2C59]/5 ring-2 ring-[#0F2C59]/10"
                      : "border-slate-200/85 bg-white hover:border-slate-300"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 mt-0.5 ${
                      productionMode === "estoque"
                        ? "bg-[#0F2C59] text-white"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <Box size={16} />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[13px] font-semibold text-[#1B2537] block">
                      Produzido antecipadamente (estoque)
                    </span>
                    <span className="text-[12px] text-[#64748B] block mt-0.5 leading-snug">
                      Mantém estoque físico pronto e dá baixa apenas neste componente, sem descontar insumos duas vezes.
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  aria-pressed={productionMode === "sob_encomenda"}
                  data-admin-selected={productionMode === "sob_encomenda" ? "true" : undefined}
                  onClick={() => {
                    setProductionMode("sob_encomenda");
                    clearError("availableStock");
                    clearError("minQuantity");
                  }}
                  className={`p-3 rounded-[12px] border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                    productionMode === "sob_encomenda"
                      ? "admin-select-active border-[#A88334]/55 bg-[#D4AF37]/10 ring-2 ring-[#D4AF37]/20"
                      : "border-slate-200/85 bg-white hover:border-slate-300"
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 mt-0.5 ${
                      productionMode === "sob_encomenda"
                        ? "bg-[#A88334] text-white"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <Factory size={16} />
                  </div>
                  <div className="min-w-0">
                    <span className="text-[13px] font-semibold text-[#1B2537] block">
                      Sob encomenda
                    </span>
                    <span className="text-[12px] text-[#64748B] block mt-0.5 leading-snug">
                      Funciona apenas como receita de fabricação: sem estoque físico próprio, expandindo insumos na produção.
                    </span>
                  </div>
                </button>
              </div>
            </div>
          )}
        </AdminFormSection>

        {/* 2. RECEITA & COMPOSIÇÃO (quando componente fabricado) OU ESTOQUE E CUSTO (quando insumo) */}
        {isManufactured ? (
          <>
            <AdminFormSection
              title="Receita e composição (multinível)"
              icon={<Layers size={16} strokeWidth={1.75} />}
              tint="sky"
            >
              {/* Rendimento e unidade */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3 mb-3">
                <div className={isMadeToOrderComponent ? "lg:col-span-6" : "lg:col-span-4"}>
                  <label htmlFor="input-component-yield" className="admin-form-label">
                    Quantidade produzida por receita <span className="text-rose-500">*</span>
                  </label>
                  <NumericInput
                    id="input-component-yield"
                    step="any"
                    min="0.0001"
                    required
                    aria-invalid={Boolean(errors.recipeYield)}
                    placeholder="Ex: 1, 10, 15"
                    value={recipeYieldStr}
                    onChange={(e) => {
                      clearError("recipeYield");
                      setRecipeYieldStr(e.target.value);
                    }}
                    className={`admin-form-input tabular-nums ${
                      errors.recipeYield ? "admin-form-input-error" : ""
                    }`}
                  />
                  {errors.recipeYield && (
                    <p className="text-[12px] text-rose-600 mt-1">{errors.recipeYield}</p>
                  )}
                </div>

                <div className={isMadeToOrderComponent ? "lg:col-span-6" : "lg:col-span-4"}>
                  <label htmlFor="input-component-unit" className="admin-form-label">
                    Unidade de consumo do componente <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="input-component-unit"
                    value={consumptionUnit}
                    onChange={(e) =>
                      handleConsumptionUnitChange(e.target.value as InsumoUnit)
                    }
                    className="admin-form-select"
                  >
                    {CONSUMPTION_UNIT_OPTIONS.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </div>

                {!isMadeToOrderComponent && (
                  <div className="lg:col-span-4">
                    <label htmlFor="input-component-location" className="admin-form-label flex items-center gap-1">
                      <MapPin size={13} className="text-[#64748B]" />
                      Localização no estoque
                    </label>
                    <input
                      id="input-component-location"
                      type="text"
                      placeholder="Ex: Caixa Organizadora 2"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="admin-form-input"
                    />
                  </div>
                )}
              </div>

              {/* Searchable picker para adicionar insumos e outros componentes */}
              <div ref={pickerRef} className="relative mb-3.5">
                <label htmlFor="input-composition-search" className="admin-form-label">
                  Adicionar insumo ou componente à composição
                </label>
                <div className="relative">
                  <Search
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
                  />
                  <input
                    id="input-composition-search"
                    type="text"
                    placeholder="Pesquisar por nome, código (INS/CMP) ou categoria..."
                    value={pickerSearch}
                    onFocus={() => setIsPickerOpen(true)}
                    onChange={(e) => {
                      setPickerSearch(e.target.value);
                      setIsPickerOpen(true);
                    }}
                    className="admin-form-input pl-10"
                  />
                </div>

                {isPickerOpen && (
                  <div className="absolute z-30 mt-1.5 w-full max-h-[260px] overflow-y-auto rounded-[12px] border border-slate-200 bg-white shadow-lg">
                    {pickerCandidates.length === 0 ? (
                      <div className="px-4 py-5 text-center text-[12.5px] text-[#64748B]">
                        Nenhum insumo ou componente ativo encontrado para essa busca.
                      </div>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {pickerCandidates.map(
                          ({ item, wouldCycle, alreadyAdded, unitCost, manufactured }) => {
                            const isComponentItem =
                              manufactured || item.classification === "componente";
                            const typeLabel = manufactured
                              ? getComponentProductionMode(item) === "sob_encomenda"
                                ? "Componente • Sob enc."
                                : "Componente • Estoque"
                              : isComponentItem
                              ? "Componente"
                              : "Insumo";

                            return (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  disabled={wouldCycle}
                                  onClick={() => handleAddCompositionItem(item)}
                                  className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 transition-colors ${
                                    wouldCycle
                                      ? "bg-rose-50/40 text-slate-400 cursor-not-allowed"
                                      : alreadyAdded
                                      ? "bg-slate-50/70 hover:bg-slate-100/70 cursor-pointer"
                                      : "hover:bg-[#0F2C59]/5 cursor-pointer"
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="text-[13px] font-semibold text-[#1E293B] truncate">
                                        {item.name}
                                      </span>
                                      {item.code && (
                                        <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 text-[#475569]">
                                          {item.code}
                                        </span>
                                      )}
                                      <span
                                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                          isComponentItem
                                            ? "bg-indigo-50 text-indigo-700"
                                            : "bg-teal-50 text-teal-700"
                                        }`}
                                      >
                                        {typeLabel}
                                      </span>
                                      {wouldCycle && (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                                          <ShieldAlert size={10} />
                                          Ciclo bloqueado
                                        </span>
                                      )}
                                      {alreadyAdded && !wouldCycle && (
                                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">
                                          Já adicionado
                                        </span>
                                      )}
                                    </div>
                                    {(item.category || item.description) && (
                                      <span className="text-[11.5px] text-[#64748B] block truncate mt-0.5">
                                        {[item.category, item.subcategory, item.description]
                                          .filter(Boolean)
                                          .join(" › ")}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="text-[12.5px] font-mono font-semibold text-[#1E293B] block tabular-nums">
                                      {formatUnitCost(unitCost)}/{getUnitShortLabel(item.unit)}
                                    </span>
                                    {!wouldCycle && (
                                      <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#0F2C59]">
                                        <Plus size={11} /> Adicionar
                                      </span>
                                    )}
                                  </div>
                                </button>
                              </li>
                            );
                          }
                        )}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Tabela de itens da composição */}
              {compositionRows.length > 0 ? (
                <>
                  {/* Mobile cards */}
                  <div className="md:hidden space-y-2.5">
                    {compositionRows.map((row, idx) => {
                      const child = safeExisting.find((c) => c.id === row.insumoId);
                      const lineCalc = recipeCalc.lines[idx];
                      const targetUnit = normalizeInsumoUnit(child?.unit || row.unit);
                      const rowUnit = normalizeInsumoUnit(row.unit);
                      const compatUnits = getCompatibleContentUnits(targetUnit);
                      const needsConversionHint =
                        lineCalc?.convertedQuantity !== null &&
                        lineCalc?.convertedQuantity !== undefined &&
                        rowUnit !== targetUnit;
                      const unitFactor = needsConversionHint
                        ? convertUnitQuantity(1, rowUnit, targetUnit)
                        : null;
                      const unitCostInRowUnit =
                        unitFactor !== null && lineCalc
                          ? roundDecimalPrecision(lineCalc.unitCost * unitFactor, 6)
                          : lineCalc?.unitCost || 0;

                      return (
                        <div
                          key={`${row.insumoId}-m-${idx}`}
                          className={`p-3 rounded-[12px] border border-slate-200/80 space-y-2.5 ${
                            lineCalc?.error ? "bg-rose-50/40 border-rose-200" : "bg-white"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[13px] font-semibold text-[#1B2537]">
                                  {child?.name || lineCalc?.name || "Item não encontrado"}
                                </span>
                                {child?.code && (
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-[#475569]">
                                    {child.code}
                                  </span>
                                )}
                              </div>
                              {lineCalc?.error && (
                                <p className="text-[12px] text-rose-600 mt-0.5 flex items-center gap-1">
                                  <AlertCircle size={12} className="shrink-0" />
                                  {lineCalc.error}
                                </p>
                              )}
                              {needsConversionHint && !lineCalc?.error && (
                                <p className="text-[12px] text-[#64748B] mt-0.5 tabular-nums">
                                  Equivale a {formatMeasureQuantity(lineCalc!.convertedQuantity!)}{" "}
                                  {getUnitShortLabel(targetUnit)} (base:{" "}
                                  {formatUnitCost(lineCalc?.unitCost || 0)}/
                                  {getUnitShortLabel(targetUnit)})
                                </p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveCompositionRow(idx)}
                              aria-label="Remover item da composição"
                              className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>

                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="admin-form-label">Quantidade</label>
                              <NumericInput
                                step="any"
                                min="0.0001"
                                aria-label={`Quantidade de ${child?.name || "item"}`}
                                value={row.quantityStr}
                                onChange={(e) =>
                                  handleUpdateCompositionRow(idx, {
                                    quantityStr: e.target.value,
                                  })
                                }
                                className="admin-form-input text-center tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="admin-form-label">Unidade</label>
                              <select
                                aria-label={`Unidade de ${child?.name || "item"}`}
                                value={row.unit}
                                onChange={(e) =>
                                  handleUpdateCompositionRow(idx, {
                                    unit: e.target.value as InsumoUnit,
                                  })
                                }
                                className="admin-form-select"
                              >
                                {compatUnits.map((u) => (
                                  <option key={u.value} value={u.value}>
                                    {u.shortLabel}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[12px]">
                            <span className="text-[#64748B] font-mono tabular-nums">
                              {formatUnitCost(unitCostInRowUnit)}/{getUnitShortLabel(rowUnit)}
                            </span>
                            <span className="font-semibold text-[#0F2C59] font-mono text-[13px] tabular-nums">
                              {formatCurrency(lineCalc?.subtotal || 0)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden md:block w-full overflow-x-auto rounded-[12px] border border-slate-200/80 bg-white">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200/80 bg-slate-50/75">
                          <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B]">
                            Item da composição
                          </th>
                          <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-28 text-center">
                            Quantidade
                          </th>
                          <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-32">
                            Unidade
                          </th>
                          <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-36 text-right">
                            Custo / unid.
                          </th>
                          <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-28 text-right">
                            Subtotal
                          </th>
                          <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-12 text-right">
                            Ação
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {compositionRows.map((row, idx) => {
                          const child = safeExisting.find((c) => c.id === row.insumoId);
                          const lineCalc = recipeCalc.lines[idx];
                          const targetUnit = normalizeInsumoUnit(child?.unit || row.unit);
                          const rowUnit = normalizeInsumoUnit(row.unit);
                          const compatUnits = getCompatibleContentUnits(targetUnit);
                          const needsConversionHint =
                            lineCalc?.convertedQuantity !== null &&
                            lineCalc?.convertedQuantity !== undefined &&
                            rowUnit !== targetUnit;
                          const unitFactor = needsConversionHint
                            ? convertUnitQuantity(1, rowUnit, targetUnit)
                            : null;
                          const unitCostInRowUnit =
                            unitFactor !== null && lineCalc
                              ? roundDecimalPrecision(lineCalc.unitCost * unitFactor, 6)
                              : lineCalc?.unitCost || 0;

                          return (
                            <tr
                              key={`${row.insumoId}-${idx}`}
                              className={
                                lineCalc?.error ? "bg-rose-50/40" : "hover:bg-slate-50/50"
                              }
                            >
                              <td className="px-3.5 py-2.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[13px] font-semibold text-[#1B2537]">
                                    {child?.name || lineCalc?.name || "Item não encontrado"}
                                  </span>
                                  {child?.code && (
                                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-[#475569]">
                                      {child.code}
                                    </span>
                                  )}
                                  {child && isManufacturedComponent(child) && (
                                    <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#0F2C59]/8 text-[#0F2C59]">
                                      Fabricado
                                    </span>
                                  )}
                                </div>
                                {lineCalc?.error && (
                                  <p className="text-[12px] text-rose-600 mt-0.5 flex items-center gap-1">
                                    <AlertCircle size={12} className="shrink-0" />
                                    {lineCalc.error}
                                  </p>
                                )}
                                {needsConversionHint && !lineCalc?.error && (
                                  <p className="text-[12px] text-[#64748B] mt-0.5 tabular-nums">
                                    Equivale a{" "}
                                    {formatMeasureQuantity(lineCalc!.convertedQuantity!)}{" "}
                                    {getUnitShortLabel(targetUnit)} (base:{" "}
                                    {formatUnitCost(lineCalc?.unitCost || 0)}/
                                    {getUnitShortLabel(targetUnit)})
                                  </p>
                                )}
                              </td>

                              <td className="px-3.5 py-2.5">
                                <NumericInput
                                  step="any"
                                  min="0.0001"
                                  aria-label={`Quantidade de ${child?.name || "item"}`}
                                  value={row.quantityStr}
                                  onChange={(e) =>
                                    handleUpdateCompositionRow(idx, {
                                      quantityStr: e.target.value,
                                    })
                                  }
                                  className="admin-form-input text-center tabular-nums"
                                />
                              </td>

                              <td className="px-3.5 py-2.5">
                                <select
                                  aria-label={`Unidade de ${child?.name || "item"}`}
                                  value={row.unit}
                                  onChange={(e) =>
                                    handleUpdateCompositionRow(idx, {
                                      unit: e.target.value as InsumoUnit,
                                    })
                                  }
                                  className="admin-form-select text-[13px]"
                                >
                                  {compatUnits.map((u) => (
                                    <option key={u.value} value={u.value}>
                                      {u.shortLabel}
                                    </option>
                                  ))}
                                </select>
                              </td>

                              <td className="px-3.5 py-2.5 text-right">
                                <span className="text-[12px] font-mono text-[#64748B] tabular-nums">
                                  {formatUnitCost(unitCostInRowUnit)}/
                                  {getUnitShortLabel(rowUnit)}
                                </span>
                              </td>

                              <td className="px-3.5 py-2.5 text-right">
                                <span className="text-[13px] font-mono font-semibold text-[#1B2537] tabular-nums">
                                  {formatCurrency(lineCalc?.subtotal || 0)}
                                </span>
                              </td>

                              <td className="px-3.5 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCompositionRow(idx)}
                                  aria-label="Remover item da composição"
                                  className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                >
                                  <Trash2 size={16} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="py-6 px-4 rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/40 text-center">
                  <p className="text-[13px] text-[#64748B]">
                    Use o campo de pesquisa acima para adicionar insumos e componentes a esta receita.
                  </p>
                </div>
              )}

              {errors.composition && (
                <p className="text-[12px] text-rose-600 mt-2 flex items-center gap-1.5">
                  <AlertCircle size={13} />
                  {errors.composition}
                </p>
              )}

              {/* Resumo automático do cálculo da receita */}
              <div
                className={`mt-3 p-3 rounded-[12px] border transition-colors ${
                  recipeCalc.isValid
                    ? "border-slate-200/80 bg-white/85"
                    : compositionRows.length === 0
                    ? "border-slate-200/70 bg-slate-50/60"
                    : "border-rose-200 bg-rose-50/60"
                }`}
              >
                {recipeCalc.isValid ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1.5">
                        <CheckCircle2 size={13} className="text-emerald-600" />
                        Custo total da composição
                      </span>
                      <span className="text-[15px] font-semibold text-[#1B2537] tabular-nums">
                        {formatCurrency(recipeCalc.totalCompositionCost)}
                      </span>
                      <span className="text-[12px] text-[#64748B]">
                        Soma multinível de {recipeCalc.lines.length}{" "}
                        {recipeCalc.lines.length === 1 ? "item" : "itens"}
                      </span>
                    </div>

                    <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
                      <span className="text-[12px] font-medium text-[#64748B]">
                        Rendimento da receita
                      </span>
                      <span className="text-[15px] font-semibold text-[#1B2537] tabular-nums">
                        {formatMeasureQuantity(recipeCalc.recipeYield)} {consumptionShort}
                      </span>
                      <span className="text-[12px] text-[#64748B]">
                        Total produzido por lote
                      </span>
                    </div>

                    <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
                      <span className="text-[12px] font-medium text-[#64748B]">
                        Custo unitário calculado automaticamente
                      </span>
                      <span className="text-[16px] font-semibold text-[#0F2C59] tabular-nums">
                        {formatUnitCost(recipeCalc.unitCost)} / {consumptionShort}
                      </span>
                      <span className="text-[12px] text-[#64748B]">
                        Total ÷ quantidade produzida
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2.5 text-[#64748B]">
                    <AlertCircle
                      size={16}
                      className={`shrink-0 mt-0.5 ${
                        compositionRows.length > 0 ? "text-rose-600" : "text-[#94A3B8]"
                      }`}
                    />
                    <div className="text-[13px] leading-snug">
                      <span
                        className={`font-semibold block ${
                          compositionRows.length > 0 ? "text-rose-700" : "text-[#475569]"
                        }`}
                      >
                        {compositionRows.length > 0
                          ? "Cálculo pendente"
                          : "Aguardando itens na composição"}
                      </span>
                      <span className={compositionRows.length > 0 ? "text-rose-700" : ""}>
                        {recipeCalc.error}
                      </span>
                    </div>
                  </div>
                )}
              </div>
              {isMadeToOrderComponent && (
                <div className="mt-3 px-3 py-2.5 rounded-[10px] border border-[#D4AF37]/35 bg-[#FCF9F3] text-[12px] text-[#475569] flex items-center gap-2">
                  <Factory size={14} className="text-[#A88334] shrink-0" />
                  <span>
                    Receita sob encomenda: não mantém estoque físico próprio, estoque mínimo nem localização — o consumo dos insumos é calculado automaticamente em cada pedido.
                  </span>
                </div>
              )}
            </AdminFormSection>

            {/* Estoque do componente fabricado (oculto quando sob encomenda) */}
            {!isMadeToOrderComponent && (
              <AdminFormSection
                title="Estoque do componente"
                icon={<Calculator size={16} strokeWidth={1.75} />}
                tint="neutral"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
                  <div>
                    <label htmlFor="input-insumo-available-stock" className="admin-form-label">
                      Quantidade atual em estoque ({consumptionShort})
                    </label>
                    <NumericInput
                      id="input-insumo-available-stock"
                      step="any"
                      min="0"
                      aria-invalid={Boolean(errors.availableStock)}
                      placeholder="0"
                      value={availableStockStr}
                      onChange={(e) => {
                        clearError("availableStock");
                        setHasManualStockOverride(true);
                        setAvailableStockStr(e.target.value);
                      }}
                      className={`admin-form-input tabular-nums ${
                        errors.availableStock ? "admin-form-input-error" : ""
                      }`}
                    />
                    {errors.availableStock && (
                      <p className="text-[12px] text-rose-600 mt-1">{errors.availableStock}</p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="input-insumo-min-quantity" className="admin-form-label">
                      Estoque mínimo ({consumptionShort})
                    </label>
                    <NumericInput
                      id="input-insumo-min-quantity"
                      step="any"
                      min="0"
                      aria-invalid={Boolean(errors.minQuantity)}
                      placeholder="0"
                      value={minQuantityStr}
                      onChange={(e) => {
                        clearError("minQuantity");
                        setMinQuantityStr(e.target.value);
                      }}
                      className={`admin-form-input tabular-nums ${
                        errors.minQuantity ? "admin-form-input-error" : ""
                      }`}
                    />
                    {errors.minQuantity && (
                      <p className="text-[12px] text-rose-600 mt-1">{errors.minQuantity}</p>
                    )}
                  </div>

                  <div>
                    <span className="admin-form-label">Valor em estoque</span>
                    <div className="h-[42px] px-3 rounded-[10px] border border-slate-200/80 bg-slate-50/75 flex items-center justify-between text-[13px] font-semibold text-[#1B2537] tabular-nums">
                      <span>{formatCurrency(totalStockValue)}</span>
                      <span className="text-[12px] font-normal text-[#64748B]">
                        estimado
                      </span>
                    </div>
                  </div>
                </div>
                <p className="text-[12px] text-[#64748B] mt-2.5">
                  Salvar ou editar a composição não movimenta o estoque automaticamente. Use as ações de entrada e saída na tela de Estoque para registrar lotes produzidos.
                </p>
              </AdminFormSection>
            )}
          </>
        ) : (
          <AdminFormSection
            title="Estoque e custo"
            icon={<Calculator size={16} strokeWidth={1.75} />}
            tint="sky"
            rightSlot={
              <div
                role="group"
                aria-label="Forma de cálculo do insumo"
                className="inline-flex items-center p-1 rounded-[10px] bg-slate-100 border border-slate-200/70"
              >
                <button
                  type="button"
                  data-admin-selected={!usesYieldPricing ? "true" : undefined}
                  onClick={() => {
                    setUsesYieldPricing(false);
                    clearError("yieldQuantity");
                    clearError("costCalc");
                  }}
                  className={`admin-segmented-btn !min-h-[32px] !h-[32px] !px-2.5 text-[12px] cursor-pointer ${
                    !usesYieldPricing ? "admin-segmented-btn-active" : ""
                  }`}
                >
                  Por embalagem
                </button>
                <button
                  type="button"
                  data-admin-selected={usesYieldPricing ? "true" : undefined}
                  onClick={() => {
                    setUsesYieldPricing(true);
                    if (!["impressao", "corte", "operacao", "folha", "unid"].includes(consumptionUnit)) {
                      setConsumptionUnit("impressao");
                    }
                    clearError("packagesPurchased");
                    clearError("quantityPerPackage");
                    clearError("costCalc");
                  }}
                  className={`admin-segmented-btn !min-h-[32px] !h-[32px] !px-2.5 text-[12px] cursor-pointer ${
                    usesYieldPricing ? "admin-segmented-btn-active" : ""
                  }`}
                >
                  Por rendimento
                </button>
              </div>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 sm:gap-3">
              {usesYieldPricing ? (
                <>
                  {/* Rendimento estimado (ex: 500 impressões) */}
                  <div className="lg:col-span-4">
                    <label htmlFor="input-insumo-yield-qty" className="admin-form-label">
                      Rendimento estimado na compra <span className="text-rose-500">*</span>
                    </label>
                    <NumericInput
                      id="input-insumo-yield-qty"
                      step="any"
                      min="0.0001"
                      required
                      aria-invalid={Boolean(errors.yieldQuantity)}
                      placeholder="Ex: 500 (impressões, cortes...)"
                      value={yieldQuantityStr}
                      onChange={(e) => {
                        clearError("yieldQuantity");
                        clearError("costCalc");
                        setYieldQuantityStr(e.target.value);
                      }}
                      className={`admin-form-input tabular-nums ${
                        errors.yieldQuantity ? "admin-form-input-error" : ""
                      }`}
                    />
                    {errors.yieldQuantity && (
                      <p className="text-[12px] text-rose-600 mt-1">{errors.yieldQuantity}</p>
                    )}
                  </div>

                  {/* Unidade de rendimento */}
                  <div className="lg:col-span-4">
                    <label htmlFor="input-insumo-yield-unit" className="admin-form-label">
                      Unidade de rendimento <span className="text-rose-500">*</span>
                    </label>
                    <select
                      id="input-insumo-yield-unit"
                      value={consumptionUnit}
                      onChange={(e) =>
                        handleConsumptionUnitChange(e.target.value as InsumoUnit)
                      }
                      className="admin-form-select"
                    >
                      {(YIELD_CONSUMPTION_UNITS.some((u) => u.value === consumptionUnit)
                        ? YIELD_CONSUMPTION_UNITS
                        : CONSUMPTION_UNIT_OPTIONS
                      ).map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Valor total da compra */}
                  <div className="lg:col-span-4">
                    <label htmlFor="input-insumo-total-purchase" className="admin-form-label">
                      Valor pago (R$) <span className="text-rose-500">*</span>
                    </label>
                    <NumericInput
                      id="input-insumo-total-purchase"
                      step="0.01"
                      min="0"
                      aria-invalid={Boolean(errors.totalPurchaseValue)}
                      placeholder="Ex: 100,00"
                      value={totalPurchaseValueStr}
                      onChange={(e) => {
                        clearError("totalPurchaseValue");
                        clearError("costCalc");
                        setTotalPurchaseValueStr(e.target.value);
                      }}
                      className={`admin-form-input tabular-nums ${
                        errors.totalPurchaseValue ? "admin-form-input-error" : ""
                      }`}
                    />
                    {errors.totalPurchaseValue && (
                      <p className="text-[12px] text-rose-600 mt-1">
                        {errors.totalPurchaseValue}
                      </p>
                    )}
                  </div>
                </>
              ) : (
                <>
                  {/* Quantidade de embalagens adquiridas */}
                  <div className="lg:col-span-3">
                    <label htmlFor="input-insumo-packages" className="admin-form-label">
                      Embalagens adquiridas ({pkgLabel.toLowerCase()}){" "}
                      <span className="text-rose-500">*</span>
                    </label>
                    <NumericInput
                      id="input-insumo-packages"
                      step="any"
                      min="0.0001"
                      required
                      aria-invalid={Boolean(errors.packagesPurchased)}
                      placeholder="Ex: 1 ou 3"
                      value={packagesPurchasedStr}
                      onChange={(e) => {
                        clearError("packagesPurchased");
                        clearError("costCalc");
                        setPackagesPurchasedStr(e.target.value);
                      }}
                      className={`admin-form-input tabular-nums ${
                        errors.packagesPurchased ? "admin-form-input-error" : ""
                      }`}
                    />
                    {errors.packagesPurchased && (
                      <p className="text-[12px] text-rose-600 mt-1">{errors.packagesPurchased}</p>
                    )}
                  </div>

                  {/* Quantidade contida em cada embalagem + unidade da embalagem */}
                  <div className="lg:col-span-3">
                    <label htmlFor="input-insumo-qty-per-package" className="admin-form-label">
                      Qtd. por embalagem <span className="text-rose-500">*</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <NumericInput
                        id="input-insumo-qty-per-package"
                        step="any"
                        min="0.0001"
                        required
                        aria-invalid={Boolean(errors.quantityPerPackage)}
                        placeholder="Ex: 10, 100, 1"
                        value={quantityPerPackageStr}
                        onChange={(e) => {
                          clearError("quantityPerPackage");
                          clearError("costCalc");
                          setQuantityPerPackageStr(e.target.value);
                        }}
                        className={`admin-form-input tabular-nums flex-1 min-w-0 ${
                          errors.quantityPerPackage ? "admin-form-input-error" : ""
                        }`}
                      />
                      <select
                        aria-label="Unidade contida na embalagem"
                        value={packageContentUnit}
                        onChange={(e) => {
                          clearError("consumptionUnit");
                          clearError("costCalc");
                          setPackageContentUnit(e.target.value as InsumoUnit);
                        }}
                        className="admin-form-select w-[92px] shrink-0 px-2.5 text-[13.5px]"
                      >
                        {compatibleContentUnitOptions.map((u) => (
                          <option key={u.value} value={u.value}>
                            {u.shortLabel}
                          </option>
                        ))}
                      </select>
                    </div>
                    {errors.quantityPerPackage && (
                      <p className="text-[12px] text-rose-600 mt-1">{errors.quantityPerPackage}</p>
                    )}
                  </div>

                  {/* Unidade de consumo */}
                  <div className="lg:col-span-3">
                    <label htmlFor="input-insumo-consumption-unit" className="admin-form-label">
                      Unidade de consumo <span className="text-rose-500">*</span>
                    </label>
                    <select
                      id="input-insumo-consumption-unit"
                      aria-invalid={Boolean(errors.consumptionUnit)}
                      value={consumptionUnit}
                      onChange={(e) =>
                        handleConsumptionUnitChange(e.target.value as InsumoUnit)
                      }
                      className={`admin-form-select ${
                        errors.consumptionUnit ? "admin-form-input-error" : ""
                      }`}
                    >
                      {CONSUMPTION_UNIT_OPTIONS.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                    {errors.consumptionUnit && (
                      <p className="text-[12px] text-rose-600 mt-1">{errors.consumptionUnit}</p>
                    )}
                  </div>

                  {/* Valor total da compra */}
                  <div className="lg:col-span-3">
                    <label htmlFor="input-insumo-total-purchase" className="admin-form-label">
                      Valor total da compra (R$) <span className="text-rose-500">*</span>
                    </label>
                    <NumericInput
                      id="input-insumo-total-purchase"
                      step="0.01"
                      min="0"
                      aria-invalid={Boolean(errors.totalPurchaseValue)}
                      placeholder="Ex: 25,00"
                      value={totalPurchaseValueStr}
                      onChange={(e) => {
                        clearError("totalPurchaseValue");
                        clearError("costCalc");
                        setTotalPurchaseValueStr(e.target.value);
                      }}
                      className={`admin-form-input tabular-nums ${
                        errors.totalPurchaseValue ? "admin-form-input-error" : ""
                      }`}
                    />
                    {errors.totalPurchaseValue && (
                      <p className="text-[12px] text-rose-600 mt-1">
                        {errors.totalPurchaseValue}
                      </p>
                    )}
                  </div>
                </>
              )}

              {/* Quantidade disponível em estoque */}
              <div className="lg:col-span-6">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="input-insumo-available-stock" className="admin-form-label">
                    Quantidade disponível em estoque ({consumptionShort})
                  </label>
                  {costCalc.isValid &&
                    hasManualStockOverride &&
                    Math.abs(availableStockNum - costCalc.totalConsumptionUnits) > 0.0001 && (
                      <button
                        type="button"
                        onClick={() => {
                          setAvailableStockStr(String(costCalc.totalConsumptionUnits));
                          setHasManualStockOverride(false);
                        }}
                        className="text-[12px] font-medium text-[#0F2C59] hover:underline mb-1.5 cursor-pointer"
                      >
                        Usar total comprado ({formatMeasureQuantity(costCalc.totalConsumptionUnits)}{" "}
                        {consumptionShort})
                      </button>
                    )}
                </div>
                <NumericInput
                  id="input-insumo-available-stock"
                  step="any"
                  min="0"
                  aria-invalid={Boolean(errors.availableStock)}
                  placeholder="0"
                  value={availableStockStr}
                  onChange={(e) => {
                    clearError("availableStock");
                    setHasManualStockOverride(true);
                    setAvailableStockStr(e.target.value);
                  }}
                  className={`admin-form-input tabular-nums ${
                    errors.availableStock ? "admin-form-input-error" : ""
                  }`}
                />
                {errors.availableStock && (
                  <p className="text-[12px] text-rose-600 mt-1">{errors.availableStock}</p>
                )}
              </div>

              {/* Estoque mínimo */}
              <div className="lg:col-span-6">
                <label htmlFor="input-insumo-min-quantity" className="admin-form-label">
                  Estoque mínimo ({consumptionShort})
                </label>
                <NumericInput
                  id="input-insumo-min-quantity"
                  step="any"
                  min="0"
                  aria-invalid={Boolean(errors.minQuantity)}
                  placeholder="0"
                  value={minQuantityStr}
                  onChange={(e) => {
                    clearError("minQuantity");
                    setMinQuantityStr(e.target.value);
                  }}
                  className={`admin-form-input tabular-nums ${
                    errors.minQuantity ? "admin-form-input-error" : ""
                  }`}
                />
                {errors.minQuantity && (
                  <p className="text-[12px] text-rose-600 mt-1">{errors.minQuantity}</p>
                )}
              </div>
            </div>

            {/* Automatic conversion & unit cost feedback strip */}
            <div
              className={`mt-3 p-3 rounded-[12px] border transition-colors ${
                costCalc.isValid
                  ? "border-slate-200/80 bg-white/85"
                  : "border-rose-200 bg-rose-50/60"
              }`}
            >
              {costCalc.isValid ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1.5">
                      <CheckCircle2 size={13} className="text-emerald-600" />
                      {usesYieldPricing ? "Rendimento estimado da compra" : "Total convertido na compra"}
                    </span>
                    <span className="text-[15px] font-semibold text-[#1B2537] tabular-nums">
                      {formatMeasureQuantity(costCalc.totalConsumptionUnits)} {consumptionShort}
                    </span>
                    <span className="text-[12px] text-[#64748B] tabular-nums">
                      {usesYieldPricing ? (
                        <>
                          {formatCurrency(totalPurchaseValueNum)} ÷{" "}
                          {formatMeasureQuantity(costCalc.totalConsumptionUnits)} {consumptionShort}
                        </>
                      ) : (
                        <>
                          {formatMeasureQuantity(packagesPurchasedNum)} ×{" "}
                          {formatMeasureQuantity(quantityPerPackageNum)} {contentShort}
                          {costCalc.conversionFactor !== 1
                            ? ` (×${formatMeasureQuantity(costCalc.conversionFactor)})`
                            : ""}
                        </>
                      )}
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
                    <span className="text-[12px] font-medium text-[#64748B]">
                      Custo por unidade de consumo
                    </span>
                    <span className="text-[16px] font-semibold text-[#0F2C59] tabular-nums">
                      {formatUnitCost(costCalc.unitCost)} / {consumptionShort}
                    </span>
                    <span className="text-[12px] text-[#64748B]">
                      Alimentado na ficha técnica e precificação
                    </span>
                  </div>

                  <div className="flex flex-col gap-0.5 sm:border-l sm:border-slate-200/75 sm:pl-3">
                    <span className="text-[12px] font-medium text-[#64748B]">
                      Valor patrimonial disponível
                    </span>
                    <span className="text-[15px] font-semibold text-[#1B2537] tabular-nums">
                      {formatCurrency(totalStockValue)}
                    </span>
                    <span className="text-[12px] text-[#64748B] tabular-nums">
                      {formatMeasureQuantity(Number.isFinite(availableStockNum) ? availableStockNum : 0)}{" "}
                      {consumptionShort} em estoque
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-2.5 text-rose-700">
                  <AlertCircle size={16} className="shrink-0 mt-0.5" />
                  <div className="text-[13px] leading-snug">
                    <span className="font-semibold block">Cálculo bloqueado</span>
                    <span>{errors.costCalc || costCalc.error}</span>
                  </div>
                </div>
              )}
            </div>
          </AdminFormSection>
        )}

        {/* 3. ADICIONAIS */}
        <AdminFormSection
          title="Adicionais"
          icon={<Sparkles size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 sm:gap-3 items-start">
            <div className="md:col-span-6">
              <span className="admin-form-label">Disponível como adicional?</span>
              <button
                type="button"
                role="switch"
                aria-checked={availableAsAddon}
                onClick={() => {
                  const next = !availableAsAddon;
                  setAvailableAsAddon(next);
                  if (!next) {
                    clearError("addonSalePrice");
                  }
                }}
                className="w-full h-[42px] px-3 rounded-[10px] border border-slate-200/85 bg-white flex items-center justify-between gap-3 cursor-pointer hover:border-[#0F2C59]/30 transition-colors"
              >
                <span className="text-[13px] font-medium text-[#1B2537] truncate">
                  {availableAsAddon
                    ? "Sim — disponível para venda como adicional"
                    : "Não — uso exclusivo em composição"}
                </span>
                <span
                  className={`w-10 h-5 rounded-full relative transition-colors shrink-0 ${
                    availableAsAddon ? "bg-[#0F2C59]" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-xs transition-all ${
                      availableAsAddon ? "left-5" : "left-0.5"
                    }`}
                  />
                </span>
              </button>
              <p className="text-[12px] text-[#64748B] mt-1.5">
                Mesmo ativo como adicional, este {isManufactured ? "componente" : "insumo"} continua disponível normalmente na ficha técnica dos produtos.
              </p>
            </div>

            {availableAsAddon && (
              <div className="md:col-span-6">
                <label htmlFor="input-insumo-addon-price" className="admin-form-label">
                  Valor de venda do adicional (R$) <span className="text-rose-500">*</span>
                </label>
                <NumericInput
                  id="input-insumo-addon-price"
                  step="0.01"
                  min="0.01"
                  required
                  aria-invalid={Boolean(errors.addonSalePrice)}
                  placeholder="Ex: 5,00"
                  value={addonSalePriceStr}
                  onChange={(e) => {
                    clearError("addonSalePrice");
                    setAddonSalePriceStr(e.target.value);
                  }}
                  className={`admin-form-input tabular-nums ${
                    errors.addonSalePrice ? "admin-form-input-error" : ""
                  }`}
                />
                {errors.addonSalePrice ? (
                  <p className="text-[12px] text-rose-600 mt-1">{errors.addonSalePrice}</p>
                ) : (
                  <p className="text-[12px] text-[#64748B] mt-1.5 flex items-center gap-2 flex-wrap">
                    <span>
                      Independente do custo de {isManufactured ? "produção" : "aquisição"}.
                    </span>
                    {Number.isFinite(addonSalePriceNum) &&
                      addonSalePriceNum > 0 &&
                      effectiveUnitCost > 0 && (
                        <span className="text-emerald-700 font-medium tabular-nums">
                          Custo base: {formatUnitCost(effectiveUnitCost)}/{consumptionShort}
                        </span>
                      )}
                  </p>
                )}
              </div>
            )}
          </div>
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel={
            isEditing
              ? "Salvar alterações"
              : isManufactured
              ? "Salvar componente"
              : "Salvar insumo"
          }
          savingLabel="Salvando..."
          isSaving={isSaving}
          submitIcon={<Save size={16} />}
          leftSlot={
            <span className="text-[12px] text-[#64748B] flex items-center gap-1.5">
              <Layers size={13} className="text-[#94A3B8]" />
              Alterações não modificam custos de pedidos já confirmados.
            </span>
          }
        />
      </form>
    </AdminFormPageShell>
  );
};
