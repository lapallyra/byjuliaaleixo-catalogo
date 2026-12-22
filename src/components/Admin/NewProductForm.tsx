import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  Plus,
  Trash2,
  Box,
  Tag,
  DollarSign,
  Layers,
  Clock,
  Maximize2,
  Weight,
  TrendingUp,
  AlertTriangle,
  Save,
  Sparkles,
  Search,
  Package,
  Wrench,
  X,
  Camera,
  Truck,
  Lock,
  ArrowRight,
  Info,
  ChevronDown,
  Check,
  Cpu,
} from "lucide-react";
import {
  Product,
  Componente,
  Equipment,
  ProductLinkedEquipment,
  CompanyId,
  ProductTaxonomy,
  CheckoutAddon,
  InsumoUnit,
  ProductSaleMode,
  WholesalePriceTier,
  ProductionLeadTimeTier,
  Variation,
  VariationCombinationStock,
  VariationOption,
  VariationStockMode,
} from "../../types";
import {
  STANDARD_VARIATION_UNITS,
  createVariationId,
  getProductVariationInconsistencies,
  getVariationDisplayName,
  normalizeProductVariations,
  normalizeVariationCombinations,
  normalizeVariationUnit,
  syncVariationCombinations,
  validateProductVariations,
} from "../../utils/productVariations";
import {
  MIN_FABRICATED_LEAD_TIME_DAYS,
  getMinLeadTimeDaysForProduct,
  matchLegacyLeadTimeDaysForWholesaleTier,
  normalizeProductionLeadTimeTiers,
  validateProductionLeadTimeTiers,
} from "../../utils/productionLeadTime";
import { formatCurrency } from "../../lib/currencyUtils";
import {
  calculateInsumoLineCost,
  calculateProductCompositionBreakdown,
} from "../../lib/finance";
import {
  calculateEquipmentMetrics,
  calculateLaborPerMinuteCost,
  calculateProductEquipmentCosts,
  getEquipmentStatusMeta,
  getEquipmentUsageUnitMeta,
  normalizeEquipmentUsageUnit,
  resolveGlobalLaborRatePerMinute,
} from "../../utils/equipmentPricing";
import {
  areUnitsCompatible,
  convertUnitQuantity,
  formatUnitCost,
  getCompatibleContentUnits,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getUnitShortLabel,
  isManufacturedComponent,
  normalizeInsumoUnit,
} from "../../utils/insumoPricing";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { ProductGalleryManager } from "./ProductGalleryManager";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "../../config/company";
import { asArray, asNumber, asString, asStringArray } from "../../utils/safeData";
import {
  EMPTY_PRODUCT_TAXONOMY,
  getSortedCategories,
  getSubcategoriesForCategory,
  getTypesForSubcategory,
  resolveProductClassification,
} from "../../utils/productTaxonomy";
import {
  createProductCategory,
  createProductSubcategory,
  createProductType,
  subscribeToProductTaxonomy,
} from "../../services/productTaxonomyService";
import { TaxonomyCombobox } from "./TaxonomyCombobox";
import { getAdminGlobalSettings, subscribeToAddons } from "../../services/firebaseService";
import {
  getAddonChargeModeLabel,
  normalizeAddonChargeMode,
  normalizeAddonSourceType,
} from "../../utils/addons";
import {
  ProductGalleryState,
  calculateProductPricing,
  getProductSkuDisplay,
  hydrateProductGallery,
  normalizeProductGalleryForSave,
} from "../../utils/productPricing";
import {
  calculateWholesaleTierEconomics,
  formatLocaleDecimalPrice,
  getEffectiveWholesaleTiers,
  normalizeWholesaleTiers,
  parseLocaleDecimalPrice,
  resolveProductSaleMode,
  transitionProductSaleModeTiers,
  validateWholesaleTiers,
} from "../../utils/wholesalePricing";

interface NewProductFormProps {
  companyId?: CompanyId;
  components: Componente[];
  equipments?: Equipment[];
  globalLaborRatePerMinute?: number;
  onSave: (productData: any) => Promise<void>;
  onClose: () => void;
  existingProducts: Product[];
  editingProduct?: Partial<Product> | null;
  taxonomy?: ProductTaxonomy;
  /** Kept for backwards compatibility; forms always open full-page per Etapa 90 */
  isPage?: boolean;
}

export const NewProductForm: React.FC<NewProductFormProps> = ({
  components,
  equipments = [],
  globalLaborRatePerMinute,
  onSave,
  onClose,
  editingProduct,
  taxonomy: externalTaxonomy,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);
  const safeComponents = asArray<Componente>(components);
  const safeEquipments = asArray<Equipment>(equipments);
  const isEditing = Boolean(editingProduct?.id);

  const [internalTaxonomy, setInternalTaxonomy] = useState<ProductTaxonomy>(
    externalTaxonomy || EMPTY_PRODUCT_TAXONOMY
  );

  useEffect(() => {
    if (externalTaxonomy) {
      setInternalTaxonomy(externalTaxonomy);
      return;
    }
    const unsub = subscribeToProductTaxonomy(setInternalTaxonomy);
    return () => unsub();
  }, [externalTaxonomy]);

  const taxonomy = externalTaxonomy || internalTaxonomy;

  const initialResolved = useMemo(
    () => resolveProductClassification(editingProduct, taxonomy),
    [editingProduct, taxonomy]
  );

  const resolvedCompany: CompanyId = editingProduct?.id
    ? preserveOrDefaultCompanyId(editingProduct.companyId || (editingProduct as any)?.company)
    : OFFICIAL_COMPANY_ID;

  // 1. Gallery state (1 main showcase photo + up to 5 detail gallery photos)
  const [gallery, setGallery] = useState<ProductGalleryState>(() =>
    hydrateProductGallery(editingProduct)
  );
  const [isUploadingImages, setIsUploadingImages] = useState(false);

  // Initial margin estimation without mutating published prices
  const initialComposition = useMemo(() => {
    if (!editingProduct) return { insumosCost: 0, componentesCost: 0, manufacturingCost: 0 };
    return calculateProductCompositionBreakdown(editingProduct as Product, safeComponents);
  }, [editingProduct, safeComponents]);

  const initialEquipmentCosts = useMemo(() => {
    if (!editingProduct?.linkedEquipments?.length) {
      return {
        wearCost: Math.max(0, asNumber(editingProduct?.equipmentWearCost, 0)),
        maintenanceCost: Math.max(0, asNumber(editingProduct?.equipmentMaintenanceCost, 0)),
      };
    }
    return calculateProductEquipmentCosts(editingProduct.linkedEquipments, safeEquipments);
  }, [editingProduct, safeEquipments]);

  const initialTargetMargin = useMemo(() => {
    if (typeof editingProduct?.profitMargin === "number" && Number.isFinite(editingProduct.profitMargin)) {
      return editingProduct.profitMargin;
    }
    const initialTotalCost =
      initialComposition.manufacturingCost +
      initialEquipmentCosts.wearCost +
      initialEquipmentCosts.maintenanceCost +
      Math.max(0, asNumber(editingProduct?.additionalCosts, 0)) +
      Math.max(0, asNumber(editingProduct?.laborCost, 0));
    const initialPrice = Math.max(0, asNumber(editingProduct?.retail_price, 0));
    if (initialPrice > 0 && initialTotalCost >= 0) {
      return Math.round(((initialPrice - initialTotalCost) / initialPrice) * 10000) / 100;
    }
    return 0;
  }, [editingProduct, initialComposition.manufacturingCost, initialEquipmentCosts]);

  const [formData, setFormData] = useState({
    name: asString(editingProduct?.product_name),
    code: asString(editingProduct?.code),
    description: asString(editingProduct?.description),
    categoryId: asString(editingProduct?.categoryId) || initialResolved.categoryId || "",
    category: asString(editingProduct?.category) || initialResolved.categoryName || "",
    subcategoryId:
      asString(editingProduct?.subcategoryId) || initialResolved.subcategoryId || "",
    subcategory:
      asString(editingProduct?.subcategory) || initialResolved.subcategoryName || "",
    productTypeId:
      asString(editingProduct?.productTypeId) || initialResolved.productTypeId || "",
    productType:
      asString(editingProduct?.productType) || initialResolved.productTypeName || "",
    type:
      ((editingProduct as any)?.type as
        | "fabricado"
        | "kit"
        | "revenda"
        | "digital"
        | "servico") || "fabricado",
    availableAddonIds: asStringArray(editingProduct?.availableAddonIds),
    saleMode: resolveProductSaleMode(editingProduct) as ProductSaleMode,
    wholesaleMinQty: Math.max(1, Math.floor(asNumber(editingProduct?.wholesale_min_qty, 1))),
    wholesaleTiers: (() => {
      const initialMode = resolveProductSaleMode(editingProduct);
      const baseRetailPrice = Math.max(
        0,
        asNumber(editingProduct?.retail_price ?? editingProduct?.current_price, 0)
      );
      const baseTiers: WholesalePriceTier[] = getEffectiveWholesaleTiers(editingProduct).map(
        (t, idx) => ({
          ...t,
          id: t.id || `tier-${Date.now()}-${idx}`,
          productionDays: matchLegacyLeadTimeDaysForWholesaleTier(
            t,
            editingProduct?.productionLeadTimeTiers,
            editingProduct?.productionTime
          ),
        })
      );

      if (initialMode === "varejo") {
        return baseTiers;
      }

      // In "atacado" or "ambos", promote any legacy pre-wholesale productionLeadTimeTiers rows
      // into editable wholesaleTiers so every row has its own editable unit price.
      if (Array.isArray(editingProduct?.productionLeadTimeTiers)) {
        const normalizedLead = normalizeProductionLeadTimeTiers(
          editingProduct.productionLeadTimeTiers
        );
        let prevMax = 0;
        const leadRows = normalizedLead.map((t, idx) => {
          const maxQty =
            t.maxQuantity === null || t.maxQuantity === undefined
              ? null
              : Math.max(1, Math.floor(asNumber(t.maxQuantity, 1)));
          const inferredMin =
            typeof t.minQty === "number" && Number.isFinite(t.minQty) && t.minQty >= 1
              ? Math.floor(t.minQty)
              : idx === 0
              ? 1
              : prevMax + 1;
          if (maxQty !== null) prevMax = maxQty;
          return {
            id: t.id || `tier-lead-${Date.now()}-${idx}`,
            minQty: inferredMin,
            maxQty,
            days: Math.max(0, Math.floor(asNumber(t.days, 0))),
          };
        });

        if (baseTiers.length === 0 && leadRows.length > 0) {
          return leadRows.map((row) => ({
            id: row.id,
            minQty: row.minQty,
            maxQty: row.maxQty,
            unitPrice: baseRetailPrice,
            productionDays: row.days,
          }));
        }

        if (initialMode === "ambos" && baseTiers.length > 0) {
          const firstWholesaleMin = baseTiers[0].minQty;
          if (firstWholesaleMin > 1) {
            const preRows: WholesalePriceTier[] = leadRows
              .filter((row) => row.maxQty !== null && row.maxQty < firstWholesaleMin)
              .map((row) => ({
                id: row.id,
                minQty: row.minQty,
                maxQty: row.maxQty,
                unitPrice: baseRetailPrice,
                productionDays: row.days,
              }));
            if (preRows.length > 0) {
              return [...preRows, ...baseTiers].sort((a, b) => a.minQty - b.minQty);
            }
          }
        }
      }

      return baseTiers;
    })(),
    wholesalePersonalizationEnabled: Boolean(editingProduct?.wholesalePersonalizationEnabled),
    wholesalePersonalizationRequired: Boolean(editingProduct?.wholesalePersonalizationRequired),
    wholesalePersonalizationLabel: asString(editingProduct?.wholesalePersonalizationLabel),
    wholesalePersonalizationCharLimit: Math.max(
      0,
      Math.floor(asNumber(editingProduct?.wholesalePersonalizationCharLimit, 0))
    ),
    additionalCosts: Math.max(0, asNumber(editingProduct?.additionalCosts, 0)),
    laborCost: Math.max(0, asNumber(editingProduct?.laborCost, 0)),
    laborMinutes: Math.max(0, asNumber(editingProduct?.laborMinutes, 0)),
    laborMode: (editingProduct?.laborMode === "per_batch" ? "per_batch" : "per_unit") as
      | "per_unit"
      | "per_batch",
    laborBatchSize: Math.max(1, Math.floor(asNumber(editingProduct?.laborBatchSize, 1))),
    targetMargin: initialTargetMargin,
    price: Math.max(0, asNumber(editingProduct?.retail_price, 0)),
    original_price: Math.max(0, asNumber(editingProduct?.original_price, 0)),
    isVisible: editingProduct?.isVisible ?? true,
    tags: asStringArray(editingProduct?.tags).join(", "),
    productionTime: Math.max(0, asNumber(editingProduct?.productionTime, 0)),
    retailLeadTimeTiers: (() => {
      const initialMode = resolveProductSaleMode(editingProduct);

      const toRangedRows = (
        rawArr: ProductionLeadTimeTier[]
      ): { id: string; minQty: number; maxQty: number | null; days: number | null }[] => {
        const normalized = normalizeProductionLeadTimeTiers(rawArr);
        let prevMax = 0;
        return normalized.map((t, idx) => {
          const maxQty =
            t.maxQuantity === null || t.maxQuantity === undefined
              ? null
              : Math.max(1, Math.floor(asNumber(t.maxQuantity, 1)));
          const inferredMin =
            typeof t.minQty === "number" && Number.isFinite(t.minQty) && t.minQty >= 1
              ? Math.floor(t.minQty)
              : idx === 0
              ? 1
              : prevMax + 1;
          if (maxQty !== null) prevMax = maxQty;
          return {
            id: t.id || `rlt-${Date.now()}-${idx}`,
            minQty: inferredMin,
            maxQty,
            days: Math.max(0, Math.floor(asNumber(t.days, 0))),
          };
        });
      };

      if (initialMode !== "varejo") {
        return [];
      }

      if (Array.isArray(editingProduct?.productionLeadTimeTiers)) {
        return toRangedRows(editingProduct.productionLeadTimeTiers);
      }

      const legacy = asNumber(editingProduct?.productionTime, 0);
      if (editingProduct?.id && legacy > 0) {
        return [
          {
            id: `rlt-legacy-${Date.now()}`,
            minQty: 1,
            maxQty: null,
            days: Math.max(getMinLeadTimeDaysForProduct(editingProduct), Math.floor(legacy)),
          },
        ];
      }

      if (!editingProduct?.id) {
        return [
          {
            id: `rlt-init-${Date.now()}`,
            minQty: 1,
            maxQty: 1,
            days: MIN_FABRICATED_LEAD_TIME_DAYS,
          },
        ];
      }

      return [];
    })(),
    weight: Math.max(0, asNumber(editingProduct?.weight, 0)),
    dimensions: {
      height: Math.max(0, asNumber(editingProduct?.dimensions?.height, 0)),
      width: Math.max(0, asNumber(editingProduct?.dimensions?.width, 0)),
      length: Math.max(0, asNumber(editingProduct?.dimensions?.length, 0)),
    },
    shippingNotes: asString(editingProduct?.shippingNotes),
    internalNotes: asString(editingProduct?.internalNotes),
    insumos: asArray<any>(editingProduct?.insumos)
      .filter((i) => i && typeof i === "object" && i.insumoId)
      .map((i) => {
        const comp = safeComponents.find((c) => c?.id === i.insumoId);
        return {
          insumoId: asString(i.insumoId),
          quantity: asNumber(i.quantity, 1),
          unit: normalizeInsumoUnit(i.unit || comp?.unit || "unid"),
        };
      }),
    linkedEquipments: asArray<ProductLinkedEquipment>(editingProduct?.linkedEquipments)
      .filter((item) => item && typeof item === "object" && item.equipmentId)
      .map((item) => {
        const eq = safeEquipments.find((e) => e?.id === item.equipmentId);
        const mode: "per_unit" | "per_batch" =
          item.usageMode === "per_batch" ? "per_batch" : "per_unit";
        return {
          equipmentId: asString(item.equipmentId),
          equipmentName: asString(eq?.name || item.equipmentName),
          equipmentCode: asString(eq?.code || item.equipmentCode),
          usageUnit: normalizeEquipmentUsageUnit(eq?.usageUnit || item.usageUnit),
          usageQuantity: Math.max(0, asNumber(item.usageQuantity, 1)),
          usageMode: mode,
          batchSize: mode === "per_batch" ? Math.max(1, Math.floor(asNumber(item.batchSize, 1))) : 1,
        } as ProductLinkedEquipment;
      }),
    variations: normalizeProductVariations(editingProduct?.variations),
    variationStockMode: (editingProduct?.variationStockMode === "per_combination"
      ? "per_combination"
      : "per_option") as VariationStockMode,
    variationCombinations: normalizeVariationCombinations(
      editingProduct?.variationCombinations,
      normalizeProductVariations(editingProduct?.variations)
    ),
  });

  const [newVariationName, setNewVariationName] = useState("");
  const [newVariationUnit, setNewVariationUnit] = useState("");
  const [customVariationUnit, setCustomVariationUnit] = useState("");
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);
  const [addonSearch, setAddonSearch] = useState("");
  const [pendingAddonId, setPendingAddonId] = useState("");
  const [isAddonDropdownOpen, setIsAddonDropdownOpen] = useState(false);
  const addonPickerRef = useRef<HTMLDivElement>(null);
  const addonSearchInputRef = useRef<HTMLInputElement>(null);
  const [equipmentSearch, setEquipmentSearch] = useState("");
  const [pendingEquipmentId, setPendingEquipmentId] = useState("");
  const [isEquipmentDropdownOpen, setIsEquipmentDropdownOpen] = useState(false);
  const equipmentPickerRef = useRef<HTMLDivElement>(null);
  const equipmentSearchInputRef = useRef<HTMLInputElement>(null);
  const [fetchedLaborRatePerMinute, setFetchedLaborRatePerMinute] = useState(0);
  const [componentSearch, setComponentSearch] = useState("");
  const [tierPriceDrafts, setTierPriceDrafts] = useState<Record<string, string>>({});
  const [tierMinQtyDrafts, setTierMinQtyDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const unsub = subscribeToAddons((data) => {
      setAllAddons(asArray<CheckoutAddon>(data));
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (globalLaborRatePerMinute !== undefined) return;
    let active = true;
    getAdminGlobalSettings()
      .then((globalData) => {
        if (!active || !globalData) return;
        setFetchedLaborRatePerMinute(resolveGlobalLaborRatePerMinute(globalData));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [globalLaborRatePerMinute]);

  const activeLaborRatePerMinute =
    globalLaborRatePerMinute !== undefined
      ? Math.max(0, asNumber(globalLaborRatePerMinute, 0))
      : fetchedLaborRatePerMinute;

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        addonPickerRef.current &&
        !addonPickerRef.current.contains(event.target as Node)
      ) {
        setIsAddonDropdownOpen(false);
      }
      if (
        equipmentPickerRef.current &&
        !equipmentPickerRef.current.contains(event.target as Node)
      ) {
        setIsEquipmentDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (isAddonDropdownOpen) {
      requestAnimationFrame(() => addonSearchInputRef.current?.focus());
    }
  }, [isAddonDropdownOpen]);

  useEffect(() => {
    if (isEquipmentDropdownOpen) {
      requestAnimationFrame(() => equipmentSearchInputRef.current?.focus());
    }
  }, [isEquipmentDropdownOpen]);

  // Hydrate taxonomy IDs once taxonomy finishes loading for legacy products
  const hasHydratedIdsRef = useRef(false);
  useEffect(() => {
    if (hasHydratedIdsRef.current) return;
    if (!editingProduct?.id) {
      hasHydratedIdsRef.current = true;
      return;
    }
    if (
      taxonomy.categories.length === 0 &&
      taxonomy.subcategories.length === 0 &&
      taxonomy.types.length === 0
    ) {
      return;
    }
    hasHydratedIdsRef.current = true;
    const resolved = resolveProductClassification(editingProduct, taxonomy);
    setFormData((prev) => ({
      ...prev,
      categoryId: prev.categoryId || resolved.categoryId || "",
      category: resolved.categoryName || prev.category,
      subcategoryId: prev.subcategoryId || resolved.subcategoryId || "",
      subcategory: resolved.subcategoryName || prev.subcategory,
      productTypeId: prev.productTypeId || resolved.productTypeId || "",
      productType: resolved.productTypeName || prev.productType,
    }));
  }, [editingProduct, taxonomy]);

  const categoryOptions = useMemo(
    () =>
      getSortedCategories(taxonomy, {
        onlyActive: true,
        includeId: formData.categoryId || null,
      }),
    [taxonomy, formData.categoryId]
  );

  const subcategoryOptions = useMemo(
    () =>
      getSubcategoriesForCategory(taxonomy, formData.categoryId || null, {
        onlyActive: true,
        includeId: formData.subcategoryId || null,
      }),
    [taxonomy, formData.categoryId, formData.subcategoryId]
  );

  const typeOptions = useMemo(
    () =>
      getTypesForSubcategory(taxonomy, formData.subcategoryId || null, {
        onlyActive: true,
        includeId: formData.productTypeId || null,
      }),
    [taxonomy, formData.subcategoryId, formData.productTypeId]
  );

  const hasLegacyUnlinkedClassification =
    isEditing &&
    ((Boolean(formData.category) && !formData.categoryId) ||
      (Boolean(formData.subcategory) && !formData.subcategoryId) ||
      (Boolean(formData.productType) && !formData.productTypeId));

  // Addons filtering
  const linkedAddons = useMemo(() => {
    const map = new Map<string, CheckoutAddon>();
    for (const a of allAddons) {
      if (a?.id) map.set(a.id, a);
    }
    return formData.availableAddonIds
      .map((id) => map.get(id) || null)
      .filter(Boolean) as CheckoutAddon[];
  }, [allAddons, formData.availableAddonIds]);

  const unlinkedMatchingAddons = useMemo(() => {
    const selectedSet = new Set(formData.availableAddonIds);
    const q = addonSearch.trim().toLowerCase();
    return allAddons
      .filter((a) => {
        if (!a?.id || selectedSet.has(a.id)) return false;
        if (!q) return true;
        return (
          asString(a.name).toLowerCase().includes(q) ||
          asString(a.description).toLowerCase().includes(q) ||
          asString(a.sourceCode).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => asString(a.name).localeCompare(asString(b.name), "pt-BR"));
  }, [allAddons, addonSearch, formData.availableAddonIds]);

  const pendingSelectedAddon = useMemo(
    () => allAddons.find((a) => a?.id === pendingAddonId) || null,
    [allAddons, pendingAddonId]
  );

  const handleAddSelectedAddon = () => {
    if (!pendingAddonId) return;
    setFormData((prev) => {
      if (prev.availableAddonIds.includes(pendingAddonId)) return prev;
      return {
        ...prev,
        availableAddonIds: [...prev.availableAddonIds, pendingAddonId],
      };
    });
    setPendingAddonId("");
    setAddonSearch("");
    setIsAddonDropdownOpen(false);
  };

  const handleRemoveProductAddon = (addonId: string) => {
    setFormData((prev) => ({
      ...prev,
      availableAddonIds: prev.availableAddonIds.filter((id) => id !== addonId),
    }));
  };

  // Composition catalog search
  const componentMap = useMemo(() => {
    const map = new Map<string, Componente>();
    for (const c of safeComponents) {
      if (c?.id) map.set(c.id, c);
    }
    return map;
  }, [safeComponents]);

  const matchingComponents = useMemo(() => {
    const q = componentSearch.trim().toLowerCase();
    return safeComponents
      .filter((c) => {
        if (!c?.id) return false;
        if (!q) return true;
        return (
          asString(c.name).toLowerCase().includes(q) ||
          asString(c.code).toLowerCase().includes(q) ||
          asString(c.description).toLowerCase().includes(q) ||
          asString(c.category).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => asString(a.name).localeCompare(asString(b.name), "pt-BR"));
  }, [safeComponents, componentSearch]);

  // Equipment catalog search & linking
  const equipmentMap = useMemo(() => {
    const map = new Map<string, Equipment>();
    for (const eq of safeEquipments) {
      if (eq?.id) map.set(eq.id, eq);
    }
    return map;
  }, [safeEquipments]);

  const unlinkedMatchingEquipments = useMemo(() => {
    const selectedSet = new Set(formData.linkedEquipments.map((l) => l.equipmentId));
    const q = equipmentSearch.trim().toLowerCase();
    return safeEquipments
      .filter((eq) => {
        if (!eq?.id || selectedSet.has(eq.id)) return false;
        if (!q) return true;
        return (
          asString(eq.name).toLowerCase().includes(q) ||
          asString(eq.code).toLowerCase().includes(q) ||
          asString(eq.brand).toLowerCase().includes(q) ||
          asString(eq.model).toLowerCase().includes(q) ||
          asString(eq.category).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => asString(a.name).localeCompare(asString(b.name), "pt-BR"));
  }, [safeEquipments, equipmentSearch, formData.linkedEquipments]);

  const pendingSelectedEquipment = useMemo(
    () => safeEquipments.find((eq) => eq?.id === pendingEquipmentId) || null,
    [safeEquipments, pendingEquipmentId]
  );

  // Real-time composition, equipment wear/maintenance & per-minute labor calculations
  // NEVER auto-mutates published `price` or `wholesaleTiers`.
  const compositionBreakdown = useMemo(() => {
    const tempProduct = { ...editingProduct, insumos: formData.insumos } as Product;
    return calculateProductCompositionBreakdown(tempProduct, safeComponents);
  }, [formData.insumos, safeComponents, editingProduct]);

  const equipmentCosts = useMemo(
    () => calculateProductEquipmentCosts(formData.linkedEquipments, safeEquipments),
    [formData.linkedEquipments, safeEquipments]
  );

  const laborBreakdown = useMemo(
    () =>
      calculateLaborPerMinuteCost({
        laborMinutes: formData.laborMinutes,
        laborMode: formData.laborMode,
        laborBatchSize: formData.laborBatchSize,
        ratePerMinute: activeLaborRatePerMinute,
        legacyLaborCost: formData.laborCost,
      }),
    [
      formData.laborMinutes,
      formData.laborMode,
      formData.laborBatchSize,
      activeLaborRatePerMinute,
      formData.laborCost,
    ]
  );

  const pricing = useMemo(
    () =>
      calculateProductPricing({
        manufacturingCost: compositionBreakdown.manufacturingCost,
        insumosCost: compositionBreakdown.insumosCost,
        componentesCost: compositionBreakdown.componentesCost,
        equipmentWearCost: equipmentCosts.wearCost,
        equipmentMaintenanceCost: equipmentCosts.maintenanceCost,
        additionalCosts: formData.additionalCosts,
        laborCost: laborBreakdown.laborCost,
        salePrice: formData.price,
        targetMarginPercent: formData.targetMargin,
      }),
    [
      compositionBreakdown,
      equipmentCosts,
      formData.additionalCosts,
      laborBreakdown.laborCost,
      formData.price,
      formData.targetMargin,
    ]
  );

  const suggestedDiffersFromCurrent =
    pricing.suggestedPrice !== null &&
    Math.abs(pricing.suggestedPrice - pricing.salePrice) >= 0.01 &&
    pricing.totalCost > 0;

  const clearError = (field: string) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleCreateCategoryInline = async (name: string) => {
    const created = await createProductCategory(name, taxonomy);
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Categoria "${created.name}" cadastrada com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Categoria criada" },
    });
    return created;
  };

  const handleCreateSubcategoryInline = async (name: string) => {
    if (!formData.categoryId) {
      throw new Error("Selecione ou crie uma categoria primeiro.");
    }
    const created = await createProductSubcategory(formData.categoryId, name, taxonomy);
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Subcategoria "${created.name}" cadastrada com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Subcategoria criada" },
    });
    return created;
  };

  const handleCreateTypeInline = async (name: string) => {
    if (!formData.categoryId || !formData.subcategoryId) {
      throw new Error("Selecione uma subcategoria antes de criar um tipo.");
    }
    const created = await createProductType(
      formData.categoryId,
      formData.subcategoryId,
      name,
      taxonomy
    );
    orchestrator.dispatchEvent({
      type: "FEEDBACK",
      message: `Tipo "${created.name}" cadastrado com sucesso.`,
      priority: "MEDIUM",
      customerName: "",
      productName: "",
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: "Tipo criado" },
    });
    return created;
  };

  const addInsumoById = (insumoId: string) => {
    const comp = componentMap.get(insumoId);
    if (!comp) return;
    setFormData((prev) => ({
      ...prev,
      insumos: [
        ...prev.insumos,
        {
          insumoId: comp.id,
          quantity: 1,
          unit: normalizeInsumoUnit(comp.unit || "unid"),
        },
      ],
    }));
  };

  const addBlankInsumoRow = () => {
    const first = safeComponents[0];
    if (!first) return;
    addInsumoById(first.id);
  };

  const removeInsumo = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      insumos: prev.insumos.filter((_, i) => i !== index),
    }));
  };

  const updateInsumo = (index: number, field: "insumoId" | "quantity" | "unit", value: any) => {
    setFormData((prev) => {
      const next = [...prev.insumos];
      next[index] = { ...next[index], [field]: value };
      if (field === "insumoId") {
        const comp = componentMap.get(value);
        if (comp) {
          next[index].unit = normalizeInsumoUnit(comp.unit || "unid");
        }
      }
      return { ...prev, insumos: next };
    });
  };

  const handleAddEquipmentLink = (equipmentIdToAdd?: string) => {
    const targetId = equipmentIdToAdd || pendingEquipmentId;
    if (!targetId) return;
    const eq = equipmentMap.get(targetId);
    if (!eq) return;
    clearError("equipments");
    setFormData((prev) => {
      if (prev.linkedEquipments.some((l) => l.equipmentId === eq.id)) return prev;
      return {
        ...prev,
        linkedEquipments: [
          ...prev.linkedEquipments,
          {
            equipmentId: eq.id,
            equipmentName: eq.name,
            equipmentCode: eq.code || "",
            usageUnit: normalizeEquipmentUsageUnit(eq.usageUnit),
            usageQuantity: 1,
            usageMode: "per_unit",
            batchSize: 1,
          },
        ],
      };
    });
    setPendingEquipmentId("");
    setEquipmentSearch("");
    setIsEquipmentDropdownOpen(false);
  };

  const removeEquipmentLink = (index: number) => {
    clearError("equipments");
    setFormData((prev) => ({
      ...prev,
      linkedEquipments: prev.linkedEquipments.filter((_, i) => i !== index),
    }));
  };

  const updateEquipmentLink = (
    index: number,
    patch: Partial<ProductLinkedEquipment>
  ) => {
    clearError("equipments");
    setFormData((prev) => ({
      ...prev,
      linkedEquipments: prev.linkedEquipments.map((item, i) =>
        i === index ? { ...item, ...patch } : item
      ),
    }));
  };

  // --- Dynamic Product Variations Handlers ---
  const basePriceGroup = useMemo(
    () =>
      formData.variations.find(
        (g) => g.isBasePriceGroup || g.options.some((o) => o.priceMode === "override")
      ) || null,
    [formData.variations]
  );

  const handleAddVariationGroup = () => {
    const cleanName = newVariationName.trim();
    if (!cleanName) {
      setErrors((prev) => ({
        ...prev,
        variations: "Informe o nome do grupo de variação antes de adicionar.",
      }));
      return;
    }
    const resolvedUnit =
      newVariationUnit === "__custom__"
        ? normalizeVariationUnit(customVariationUnit)
        : normalizeVariationUnit(newVariationUnit);

    clearError("variations");
    const newGroup: Variation = {
      id: createVariationId("var"),
      name: cleanName,
      unit: resolvedUnit || undefined,
      type: "single",
      isBasePriceGroup: false,
      options: [
        {
          id: createVariationId("opt"),
          name: "",
          description: "",
          price: 0,
          alterPrice: false,
          priceMode: "none",
          priceDelta: 0,
          stockControlled: false,
          active: true,
        },
      ],
    };

    setFormData((prev) => ({
      ...prev,
      variations: [...prev.variations, newGroup],
    }));
    setNewVariationName("");
    setNewVariationUnit("");
    setCustomVariationUnit("");
  };

  const handleRemoveVariationGroup = (groupId: string) => {
    clearError("variations");
    setFormData((prev) => {
      const nextVariations = prev.variations.filter((g) => g.id !== groupId);
      const nextMode: VariationStockMode =
        nextVariations.length < 2 && prev.variationStockMode === "per_combination"
          ? "per_option"
          : prev.variationStockMode;
      const nextCombos =
        nextMode === "per_combination"
          ? syncVariationCombinations(nextVariations, prev.variationCombinations)
          : [];
      return {
        ...prev,
        variations: nextVariations,
        variationStockMode: nextMode,
        variationCombinations: nextCombos,
      };
    });
  };

  const handleUpdateVariationGroup = (groupId: string, patch: Partial<Variation>) => {
    clearError("variations");
    setFormData((prev) => {
      const nextVariations = prev.variations.map((g) => {
        if (g.id !== groupId) return g;
        const updated = { ...g, ...patch };
        // If turning off base price group, convert any override options cleanly to delta=0/none
        if (patch.isBasePriceGroup === false) {
          updated.options = updated.options.map((o) =>
            o.priceMode === "override"
              ? {
                  ...o,
                  priceMode: "none",
                  alterPrice: false,
                  ownPrice: undefined,
                  priceDelta: 0,
                  price: 0,
                }
              : o
          );
        }
        return updated;
      });
      return {
        ...prev,
        variations: nextVariations,
      };
    });
  };

  const handleAddVariationOption = (groupId: string) => {
    clearError("variations");
    setFormData((prev) => ({
      ...prev,
      variations: prev.variations.map((g) => {
        if (g.id !== groupId) return g;
        const newOpt: VariationOption = {
          id: createVariationId("opt"),
          name: "",
          description: "",
          price: 0,
          alterPrice: false,
          priceMode: "none",
          priceDelta: 0,
          stockControlled: false,
          active: true,
        };
        return { ...g, options: [...g.options, newOpt] };
      }),
    }));
  };

  const handleRemoveVariationOption = (groupId: string, optionId: string) => {
    clearError("variations");
    setFormData((prev) => {
      const nextVariations = prev.variations.map((g) =>
        g.id === groupId
          ? { ...g, options: g.options.filter((o) => o.id !== optionId) }
          : g
      );
      return {
        ...prev,
        variations: nextVariations,
        variationCombinations:
          prev.variationStockMode === "per_combination"
            ? syncVariationCombinations(nextVariations, prev.variationCombinations)
            : prev.variationCombinations,
      };
    });
  };

  const handleUpdateVariationOption = (
    groupId: string,
    optionId: string,
    updater: (opt: VariationOption, group: Variation) => VariationOption,
    alsoSetGroupBasePrice?: boolean
  ) => {
    clearError("variations");
    setFormData((prev) => {
      const nextVariations = prev.variations.map((g) => {
        if (g.id !== groupId) return g;
        const nextOpts = g.options.map((o) => (o.id === optionId ? updater(o, g) : o));
        return {
          ...g,
          ...(alsoSetGroupBasePrice !== undefined
            ? { isBasePriceGroup: alsoSetGroupBasePrice }
            : {}),
          options: nextOpts,
        };
      });
      return {
        ...prev,
        variations: nextVariations,
      };
    });
  };

  const handleSwitchVariationStockMode = (mode: VariationStockMode) => {
    clearError("variations");
    setFormData((prev) => ({
      ...prev,
      variationStockMode: mode,
      variationCombinations:
        mode === "per_combination"
          ? syncVariationCombinations(prev.variations, prev.variationCombinations)
          : prev.variationCombinations,
    }));
  };

  const handleRefreshCombinations = () => {
    clearError("variations");
    setFormData((prev) => ({
      ...prev,
      variationCombinations: syncVariationCombinations(
        prev.variations,
        prev.variationCombinations
      ),
    }));
  };

  const applySuggestedPrice = () => {
    if (pricing.suggestedPrice === null) return;
    clearError("original_price");
    setFormData((prev) => ({
      ...prev,
      price: pricing.suggestedPrice!,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (isUploadingImages) {
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Aguarde o término do envio das imagens antes de salvar.",
        priority: "MEDIUM",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Upload em andamento" },
      });
      return;
    }

    const nextErrors: Record<string, string> = {};
    if (!formData.name.trim()) {
      nextErrors.name = "Informe o nome do produto.";
    }
    if (!formData.category.trim()) {
      nextErrors.category = "Selecione ou crie a categoria do produto.";
    }
    if (formData.original_price > 0 && formData.original_price < formData.price) {
      nextErrors.original_price =
        "O preço original deve ser maior ou igual ao preço de venda.";
    }
    if (formData.targetMargin >= 100 || formData.targetMargin < 0) {
      nextErrors.targetMargin = "A margem de lucro deve estar entre 0% e 99,99%.";
    }

    const productLeadTimeContext = {
      type: formData.type,
      personalizationSettings: editingProduct?.personalizationSettings,
      wholesalePersonalizationEnabled:
        formData.saleMode === "atacado" || formData.saleMode === "ambos"
          ? formData.wholesalePersonalizationEnabled
          : false,
    };
    const minLeadDays = getMinLeadTimeDaysForProduct(productLeadTimeContext);

    // Validate unified table (wholesale progressive tiers + lead times, or retail lead time tiers)
    if (formData.saleMode === "atacado" || formData.saleMode === "ambos") {
      if (formData.wholesaleMinQty < 1) {
        nextErrors.wholesaleTiers = "A quantidade mínima de atacado deve ser pelo menos 1.";
      } else {
        const tierValidation = validateWholesaleTiers(
          formData.wholesaleTiers,
          formData.saleMode,
          { minLeadDays }
        );
        if (!tierValidation.isValid) {
          nextErrors.wholesaleTiers = tierValidation.errors[0];
        }
      }
    } else {
      const retailCheck = validateProductionLeadTimeTiers(
        formData.retailLeadTimeTiers.map((r) => ({
          id: r.id,
          minQty: r.minQty,
          maxQuantity: r.maxQty,
          days: r.days,
        })),
        productLeadTimeContext
      );
      if (!retailCheck.valid && retailCheck.error) {
        nextErrors.wholesaleTiers = retailCheck.error;
      }
    }

    // Validate composition rows
    for (const row of formData.insumos) {
      const comp = componentMap.get(row.insumoId);
      if (comp && !areUnitsCompatible(row.unit, normalizeInsumoUnit(comp.unit || "unid"))) {
        nextErrors.insumos = `Unidade incompatível em "${comp.name}". Ajuste antes de salvar.`;
        break;
      }
      if (row.quantity <= 0) {
        nextErrors.insumos = `Informe uma quantidade maior que zero em todos os itens da composição.`;
        break;
      }
    }

    // Validate linked equipments
    for (const eqLink of formData.linkedEquipments) {
      if (asNumber(eqLink.usageQuantity, 0) <= 0) {
        nextErrors.equipments = `Informe a quantidade de utilização (> 0) para o equipamento "${eqLink.equipmentName || eqLink.equipmentCode || "selecionado"}".`;
        break;
      }
      if (eqLink.usageMode === "per_batch" && asNumber(eqLink.batchSize, 0) < 1) {
        nextErrors.equipments = `Informe o tamanho do lote (>= 1) para o equipamento "${eqLink.equipmentName || eqLink.equipmentCode || "selecionado"}".`;
        break;
      }
    }

    // Validate dynamic variations
    if (formData.variations.length > 0) {
      const variationErrors = validateProductVariations(formData.variations);
      if (variationErrors.length > 0) {
        nextErrors.variations = variationErrors[0];
      }
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      const firstMessage = Object.values(nextErrors)[0];
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: firstMessage,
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
    setLoading(true);
    try {
      const parsedTags = formData.tags
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      const defaultBrandTag = "Madrinha";
      if (!parsedTags.some((t) => t.toLowerCase() === defaultBrandTag.toLowerCase())) {
        parsedTags.unshift(defaultBrandTag);
      }

      const galleryPayload = normalizeProductGalleryForSave(
        gallery.mainImage,
        gallery.detailImages
      );

      // Preserve existing SKU on edit; omit/blank on create so the server/Firestore transaction allocates PRD-0001+
      const preservedCode = isEditing ? asString(editingProduct?.code).trim() : "";

      const isWholesaleActiveMode =
        formData.saleMode === "atacado" || formData.saleMode === "ambos";
      const normalizedTiers = isWholesaleActiveMode
        ? normalizeWholesaleTiers(formData.wholesaleTiers)
        : [];
      const fallbackWholesalePrice =
        normalizedTiers.length > 0
          ? normalizedTiers[0].unitPrice
          : isWholesaleActiveMode
          ? pricing.salePrice
          : 0;
      const effectiveWholesaleMinQty = isWholesaleActiveMode
        ? Math.max(1, Math.floor(formData.wholesaleMinQty || 1))
        : 1;

      await onSave({
        ...editingProduct,
        product_name: formData.name.trim(),
        description: formData.description.trim(),
        category: formData.category.trim(),
        subcategory: formData.subcategory.trim(),
        productType: formData.productType.trim(),
        categoryId: formData.categoryId || "",
        subcategoryId: formData.subcategoryId || "",
        productTypeId: formData.productTypeId || "",
        code: preservedCode,
        type: formData.type,
        ...(formData.type === "servico" || formData.type === "digital"
          ? { stock: undefined }
          : {}),
        isKit: formData.type === "kit" ? true : editingProduct?.isKit ?? false,
        ...galleryPayload,
        availableAddonIds: Array.from(new Set(formData.availableAddonIds.filter(Boolean))),
        saleMode: formData.saleMode,
        isWholesaleEnabled: isWholesaleActiveMode,
        wholesale_min_qty: effectiveWholesaleMinQty,
        wholesale_price: fallbackWholesalePrice,
        wholesaleTiers: normalizedTiers,
        wholesalePersonalizationEnabled: isWholesaleActiveMode
          ? Boolean(formData.wholesalePersonalizationEnabled)
          : false,
        wholesalePersonalizationRequired:
          isWholesaleActiveMode && formData.wholesalePersonalizationEnabled
            ? Boolean(formData.wholesalePersonalizationRequired)
            : false,
        wholesalePersonalizationLabel: formData.wholesalePersonalizationLabel.trim(),
        wholesalePersonalizationCharLimit: Math.max(
          0,
          Math.floor(asNumber(formData.wholesalePersonalizationCharLimit, 0))
        ),
        insumosCost: pricing.insumosCost,
        componentesCost: pricing.componentesCost,
        manufacturingCost: pricing.manufacturingCost,
        equipmentWearCost: pricing.equipmentWearCost,
        equipmentMaintenanceCost: pricing.equipmentMaintenanceCost,
        additionalCosts: pricing.additionalCosts,
        laborMinutes: formData.laborMinutes > 0 ? formData.laborMinutes : 0,
        laborMode: formData.laborMode,
        laborBatchSize:
          formData.laborMode === "per_batch" ? Math.max(1, formData.laborBatchSize) : 1,
        laborRatePerMinuteSnapshot: activeLaborRatePerMinute,
        laborCost: pricing.laborCost,
        profitMargin: Number.isFinite(formData.targetMargin) ? formData.targetMargin : 0,
        estimatedCost: pricing.totalCost,
        retail_price: pricing.salePrice,
        current_price: pricing.salePrice,
        original_price: Math.max(0, asNumber(formData.original_price, 0)),
        isVisible: formData.isVisible,
        tags: parsedTags,
        ...(() => {
          const syncedRawLeadTiers: ProductionLeadTimeTier[] = [];
          if (formData.saleMode === "varejo") {
            for (const row of formData.retailLeadTimeTiers) {
              if (row.days === null || row.days === undefined) continue;
              syncedRawLeadTiers.push({
                id: row.id,
                minQty: row.minQty,
                maxQuantity: row.maxQty,
                days: row.days,
              });
            }
          } else {
            for (const tier of normalizedTiers) {
              if (tier.productionDays === null || tier.productionDays === undefined) {
                continue;
              }
              syncedRawLeadTiers.push({
                ...(tier.id ? { id: tier.id } : {}),
                minQty: tier.minQty,
                maxQuantity: tier.maxQty ?? null,
                days: tier.productionDays,
              });
            }
          }

          const normalizedLeadTiers = normalizeProductionLeadTimeTiers(syncedRawLeadTiers);
          const legacyFallbackDays =
            normalizedLeadTiers.length > 0 ? normalizedLeadTiers[0].days : 0;
          return {
            productionLeadTimeTiers: normalizedLeadTiers,
            productionTime: legacyFallbackDays,
          };
        })(),
        weight: Math.max(0, asNumber(formData.weight, 0)),
        dimensions: {
          height: Math.max(0, asNumber(formData.dimensions.height, 0)),
          width: Math.max(0, asNumber(formData.dimensions.width, 0)),
          length: Math.max(0, asNumber(formData.dimensions.length, 0)),
        },
        shippingNotes: formData.shippingNotes.trim(),
        internalNotes: formData.internalNotes.trim(),
        company: resolvedCompany,
        companyId: resolvedCompany,
        insumos: formData.insumos.map((i) => ({
          insumoId: i.insumoId,
          quantity: i.quantity,
          unit: normalizeInsumoUnit(i.unit),
        })),
        linkedEquipments: formData.linkedEquipments.map((item) => {
          const eq = equipmentMap.get(item.equipmentId);
          const mode: "per_unit" | "per_batch" =
            item.usageMode === "per_batch" ? "per_batch" : "per_unit";
          return {
            equipmentId: item.equipmentId,
            equipmentName: eq?.name || item.equipmentName || "Equipamento",
            equipmentCode: eq?.code || item.equipmentCode || "",
            usageUnit: normalizeEquipmentUsageUnit(eq?.usageUnit || item.usageUnit),
            usageQuantity: Math.max(0, asNumber(item.usageQuantity, 0)),
            usageMode: mode,
            batchSize: mode === "per_batch" ? Math.max(1, Math.floor(asNumber(item.batchSize, 1))) : 1,
          };
        }),
        variations: normalizeProductVariations(formData.variations),
        variationStockMode:
          formData.variations.length >= 2 ? formData.variationStockMode : "per_option",
        variationCombinations:
          formData.variations.length >= 2 &&
          formData.variationStockMode === "per_combination"
            ? syncVariationCombinations(
                normalizeProductVariations(formData.variations),
                formData.variationCombinations
              )
            : [],
      });
      onClose();
    } catch (error) {
      console.error(error);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao salvar produto.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: "Erro" },
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AdminFormPageShell
      title={isEditing ? "Editar produto" : "Novo produto"}
      backLabel="Voltar"
      icon={<Box size={18} strokeWidth={1.75} />}
      onBack={onClose}
    >
      <form ref={formRef} onSubmit={handleSubmit} noValidate className="w-full flex flex-col">
        {/* 1. FOTOS DO PRODUTO */}
        <AdminFormSection
          title="1. Fotos do produto"
          icon={<Camera size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <ProductGalleryManager
            value={gallery}
            onChange={setGallery}
            storagePath={`products/${OFFICIAL_COMPANY_ID}`}
            onUploadingChange={setIsUploadingImages}
          />
        </AdminFormSection>

        {/* 2. IDENTIFICAÇÃO */}
        <AdminFormSection
          title="2. Identificação"
          icon={<Tag size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
            <div className="md:col-span-6">
              <label htmlFor="product-name" className="admin-form-label">
                Nome do produto <span className="text-rose-500">*</span>
              </label>
              <input
                id="product-name"
                type="text"
                required
                aria-invalid={Boolean(errors.name)}
                value={formData.name}
                onChange={(e) => {
                  clearError("name");
                  setFormData((prev) => ({ ...prev, name: e.target.value }));
                }}
                placeholder="Ex: Planner Anual Personalizado"
                className={`admin-form-input ${errors.name ? "admin-form-input-error" : ""}`}
              />
              {errors.name && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.name}</p>
              )}
            </div>

            <div className="md:col-span-3">
              <label htmlFor="product-code" className="admin-form-label flex items-center gap-1.5">
                <Lock size={12} className="text-[#64748B]" />
                Código interno / SKU
              </label>
              <input
                id="product-code"
                type="text"
                readOnly
                disabled
                value={getProductSkuDisplay(formData.code)}
                className="admin-form-input font-mono text-[13px] bg-slate-50/90 text-[#475569] cursor-not-allowed"
                title="Código gerado automaticamente ao salvar"
              />
            </div>

            <div className="md:col-span-3">
              <label htmlFor="product-operational-type" className="admin-form-label">
                Forma de produção e venda
              </label>
              <select
                id="product-operational-type"
                value={formData.type}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, type: e.target.value as any }))
                }
                className="admin-form-select"
              >
                <option value="fabricado">Fabricado / Personalizado no ateliê</option>
                <option value="revenda">Revenda</option>
                <option value="kit">Kit de produtos</option>
                <option value="digital">Produto digital</option>
                <option value="servico">Serviço</option>
              </select>
            </div>

            {formData.type === "servico" && (
              <div className="md:col-span-12 rounded-[12px] border border-[#D4AF37]/45 bg-[#FAF8F5] px-3.5 py-2.5 text-[12.5px] text-[#0F2C59]">
                <strong>Serviço em produto fornecido pelo cliente:</strong> por ser classificado como{" "}
                <strong>Serviço</strong>, o produto físico é considerado automaticamente como fornecido pelo cliente — sem entrada ou baixa do produto final no estoque (apenas insumos do ateliê usados no serviço, se houver).
              </div>
            )}

            <div className="md:col-span-12">
              <label htmlFor="product-description" className="admin-form-label">
                Descrição
              </label>
              <textarea
                id="product-description"
                rows={3}
                value={formData.description}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder="Descreva os detalhes, materiais, acabamento e diferenciais do produto exibidos aos clientes..."
                className="admin-form-textarea"
              />
            </div>

            <div className="md:col-span-4">
              <TaxonomyCombobox
                id="product-category"
                label="Categoria"
                required
                options={categoryOptions}
                selectedId={formData.categoryId || null}
                selectedName={formData.category}
                placeholder="Selecione ou crie..."
                error={errors.category}
                createPlaceholder="Ex: Lembrancinhas, Encadernação..."
                createButtonTitle="Nova categoria"
                onSelect={(opt) => {
                  clearError("category");
                  if (!opt) {
                    setFormData((prev) => ({
                      ...prev,
                      categoryId: "",
                      category: "",
                      subcategoryId: "",
                      subcategory: "",
                      productTypeId: "",
                      productType: "",
                    }));
                    return;
                  }
                  setFormData((prev) => {
                    const categoryChanged = prev.categoryId !== opt.id;
                    return {
                      ...prev,
                      categoryId: opt.id,
                      category: opt.name,
                      ...(categoryChanged
                        ? {
                            subcategoryId: "",
                            subcategory: "",
                            productTypeId: "",
                            productType: "",
                          }
                        : {}),
                    };
                  });
                }}
                onCreate={handleCreateCategoryInline}
              />
            </div>

            <div className="md:col-span-4">
              <TaxonomyCombobox
                id="product-subcategory"
                label="Subcategoria"
                options={subcategoryOptions}
                selectedId={formData.subcategoryId || null}
                selectedName={formData.subcategory}
                placeholder="Selecione ou crie..."
                disabled={!formData.categoryId}
                disabledHint="Selecione uma categoria primeiro"
                createPlaceholder="Ex: Tubolata, Agenda, Caneca..."
                createButtonTitle="Nova subcategoria"
                onSelect={(opt) => {
                  if (!opt) {
                    setFormData((prev) => ({
                      ...prev,
                      subcategoryId: "",
                      subcategory: "",
                      productTypeId: "",
                      productType: "",
                    }));
                    return;
                  }
                  setFormData((prev) => {
                    const subChanged = prev.subcategoryId !== opt.id;
                    return {
                      ...prev,
                      subcategoryId: opt.id,
                      subcategory: opt.name,
                      ...(subChanged ? { productTypeId: "", productType: "" } : {}),
                    };
                  });
                }}
                onCreate={handleCreateSubcategoryInline}
              />
            </div>

            <div className="md:col-span-4">
              <TaxonomyCombobox
                id="product-hierarchy-type"
                label="Tipo"
                options={typeOptions}
                selectedId={formData.productTypeId || null}
                selectedName={formData.productType}
                placeholder="Selecione ou crie..."
                disabled={!formData.subcategoryId}
                disabledHint="Selecione uma subcategoria primeiro"
                createPlaceholder="Ex: Simples, Luxo, Mini, A5..."
                createButtonTitle="Novo tipo"
                onSelect={(opt) => {
                  setFormData((prev) => ({
                    ...prev,
                    productTypeId: opt?.id || "",
                    productType: opt?.name || "",
                  }));
                }}
                onCreate={handleCreateTypeInline}
              />
            </div>
          </div>

          {hasLegacyUnlinkedClassification && (
            <div className="mt-3 rounded-[12px] border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-[12.5px] text-amber-900">
              Classificação anterior preservada:{" "}
              <strong>
                {[formData.category, formData.subcategory, formData.productType]
                  .filter(Boolean)
                  .join(" > ")}
              </strong>
              . Você pode manter como está ou vincular/criar na nova estrutura acima.
            </div>
          )}
        </AdminFormSection>

        {/* 3. VARIAÇÕES */}
        <AdminFormSection
          title="3. Variações"
          icon={<Layers size={16} strokeWidth={1.75} />}
          tint="sky"
        >
          <div className="space-y-3.5">
            {/* Linha de criação de novo grupo de variação */}
            <div className="rounded-[12px] border border-slate-200/80 bg-white/85 backdrop-blur-sm p-3">
              <div className="flex flex-col md:flex-row md:items-end gap-2.5">
                <div className="flex-1 min-w-0">
                  <label htmlFor="new-variation-name" className="admin-form-label">
                    Nome da variação
                  </label>
                  <input
                    id="new-variation-name"
                    type="text"
                    value={newVariationName}
                    onChange={(e) => {
                      clearError("variations");
                      setNewVariationName(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddVariationGroup();
                      }
                    }}
                    placeholder="Ex: Cor, Fonte, Desenho, Tamanho, Acabamento..."
                    className="admin-form-input"
                  />
                </div>

                <div className="w-full md:w-52 shrink-0">
                  <label htmlFor="new-variation-unit" className="admin-form-label">
                    Unidade de medida (opcional)
                  </label>
                  <select
                    id="new-variation-unit"
                    value={newVariationUnit}
                    onChange={(e) => setNewVariationUnit(e.target.value)}
                    className="admin-form-select"
                  >
                    {STANDARD_VARIATION_UNITS.map((u) => (
                      <option key={u.value || "none"} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                    <option value="__custom__">Outra unidade...</option>
                  </select>
                </div>

                {newVariationUnit === "__custom__" && (
                  <div className="w-full md:w-36 shrink-0">
                    <label htmlFor="new-variation-custom-unit" className="admin-form-label">
                      Qual unidade?
                    </label>
                    <input
                      id="new-variation-custom-unit"
                      type="text"
                      value={customVariationUnit}
                      onChange={(e) => setCustomVariationUnit(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddVariationGroup();
                        }
                      }}
                      placeholder="Ex: folha, cx"
                      className="admin-form-input"
                    />
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleAddVariationGroup}
                  aria-label="Criar grupo de variação"
                  title="Adicionar grupo de variação"
                  className="h-[38px] px-4 rounded-[10px] border border-[#0F2C59] bg-[#0F2C59] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#0B2246] shadow-xs transition-colors shrink-0 cursor-pointer"
                >
                  <Plus size={16} strokeWidth={2.2} />
                  <span>Grupo</span>
                </button>
              </div>
              <p className="text-[12px] text-[#64748B] mt-2">
                Crie quantos grupos forem necessários (sem classificação fixa). Cada opção pode controlar estoque e alterar o preço individualmente ou manter o valor base.
              </p>
            </div>

            {errors.variations && (
              <div
                data-field-error="true"
                className="rounded-[12px] border border-rose-200 bg-rose-50/85 px-3.5 py-2.5 text-[12.5px] text-rose-700 font-medium"
              >
                {errors.variations}
              </div>
            )}

            {(() => {
              const variationInconsistencies = getProductVariationInconsistencies({
                variations: formData.variations,
              });
              if (variationInconsistencies.length === 0) return null;
              return (
                <div className="rounded-[12px] border border-amber-200 bg-amber-50/85 px-3.5 py-2.5 text-[12px] text-amber-900 space-y-1">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                    <span>Inconsistência nas variações configuradas</span>
                  </p>
                  <p className="text-amber-800">
                    {variationInconsistencies.map((i) => i.reason).join(" ")} Enquanto não houver
                    opções ativas, o grupo ficará oculto para o cliente na loja.
                  </p>
                </div>
              );
            })()}

            {/* Lista de grupos criados */}
            {formData.variations.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/50 py-5 px-4 text-center">
                <p className="text-[12.5px] text-[#64748B]">
                  Nenhuma variação adicionada. Use o campo acima e clique em <strong>+</strong> para criar um grupo.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {formData.variations.map((group, groupIdx) => {
                  const hasAnotherBaseGroup =
                    basePriceGroup !== null && basePriceGroup.id !== group.id;
                  const canBeBasePriceGroup = !hasAnotherBaseGroup;

                  return (
                    <div
                      key={group.id}
                      className="rounded-[12px] border border-slate-200/90 bg-white/90 backdrop-blur-sm p-3.5 space-y-3 shadow-[0_2px_10px_-4px_rgba(15,44,89,0.06)]"
                    >
                      {/* Cabeçalho do grupo */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pb-2.5 border-b border-slate-100">
                        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                          <span className="inline-flex items-center justify-center px-2 h-6 rounded-md bg-[#0F2C59]/8 text-[#0F2C59] text-[11px] font-bold">
                            #{groupIdx + 1}
                          </span>
                          <input
                            type="text"
                            value={group.name}
                            aria-label={`Nome do grupo ${groupIdx + 1}`}
                            onChange={(e) =>
                              handleUpdateVariationGroup(group.id, { name: e.target.value })
                            }
                            placeholder="Nome da variação"
                            className="h-[38px] px-3 rounded-[10px] border border-slate-200 bg-white text-[13.5px] font-semibold text-[#1B2537] focus:outline-none focus:border-[#0F2C59]/50 min-w-[160px] flex-1 sm:flex-none sm:w-56"
                          />
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11.5px] text-[#64748B]">Unidade:</span>
                            <input
                              type="text"
                              value={group.unit || ""}
                              aria-label={`Unidade da variação ${group.name}`}
                              onChange={(e) =>
                                handleUpdateVariationGroup(group.id, {
                                  unit: normalizeVariationUnit(e.target.value) || undefined,
                                })
                              }
                              placeholder="nenhuma"
                              className="h-[38px] w-24 px-2.5 rounded-[10px] border border-slate-200 bg-slate-50/70 text-[12.5px] text-[#1B2537] focus:outline-none focus:border-[#0F2C59]/50 focus:bg-white"
                            />
                          </div>
                          <span className="text-[12px] text-[#64748B]">
                            ({group.options.length}{" "}
                            {group.options.length === 1 ? "opção" : "opções"})
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={hasAnotherBaseGroup}
                            onClick={() =>
                              handleUpdateVariationGroup(group.id, {
                                isBasePriceGroup: !group.isBasePriceGroup,
                              })
                            }
                            title={
                              hasAnotherBaseGroup
                                ? `Já existe um grupo base de preço (${basePriceGroup?.name}). Apenas um grupo pode definir preço próprio.`
                                : "Permite que as opções deste grupo definam o preço unitário próprio do produto."
                            }
                            className={`h-[38px] px-3 rounded-[10px] border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                              group.isBasePriceGroup
                                ? "border-[#D4AF37] bg-[#FAF8F5] text-[#0F2C59] font-semibold"
                                : "border-slate-200 bg-white text-[#475569] hover:border-slate-300"
                            }`}
                          >
                            <DollarSign size={14} />
                            <span>
                              {group.isBasePriceGroup
                                ? "Grupo base (preço próprio)"
                                : "Usar preço próprio"}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleAddVariationOption(group.id)}
                            className="h-[38px] px-3 rounded-[10px] border border-[#0F2C59]/20 bg-white text-[#0F2C59] text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors cursor-pointer"
                            title={`Adicionar opção em ${group.name || "variação"}`}
                          >
                            <Plus size={15} />
                            <span>Opção</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleRemoveVariationGroup(group.id)}
                            aria-label={`Remover variação ${group.name}`}
                            title="Remover grupo de variação"
                            className="h-[38px] w-[38px] rounded-[10px] border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <X size={15} />
                          </button>
                        </div>
                      </div>

                      {group.isBasePriceGroup && (
                        <div className="rounded-[10px] border border-[#D4AF37]/40 bg-[#FAF8F5] px-3 py-2 text-[12px] text-[#0F2C59]">
                          Este é o <strong>grupo de referência para preço próprio</strong>. Demais grupos podem aplicar acréscimos (+), descontos (-) ou manter o valor inalterado.
                        </div>
                      )}

                      {/* Opções do grupo */}
                      {group.options.length === 0 ? (
                        <p className="text-[12px] text-[#64748B] py-2">
                          Nenhuma opção cadastrada neste grupo. Clique em <strong>+ Opção</strong> para adicionar.
                        </p>
                      ) : (
                        <div className="space-y-2.5">
                          {group.options.map((option, optIdx) => {
                            const optionId = option.id || `opt-${optIdx}`;
                            const isStockOn = Boolean(option.stockControlled);
                            const isPriceOn = Boolean(option.alterPrice);
                            const isActive = option.active !== false;
                            const uiPriceMode =
                              option.priceMode === "override" && canBeBasePriceGroup
                                ? "override"
                                : option.priceMode === "delta" && Number(option.priceDelta ?? 0) < 0
                                ? "discount"
                                : "surcharge";
                            const uiPriceValue =
                              option.priceMode === "override"
                                ? Number(option.ownPrice ?? 0)
                                : Math.abs(Number(option.priceDelta ?? 0));

                            return (
                              <div
                                key={optionId}
                                className={`rounded-[10px] border p-2.5 transition-colors ${
                                  isActive
                                    ? "border-slate-200/90 bg-slate-50/45"
                                    : "border-slate-200/70 bg-slate-100/70 opacity-80"
                                }`}
                              >
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
                                  <div className="lg:col-span-3">
                                    <label className="admin-form-label text-[12px]">
                                      Nome da opção <span className="text-rose-500">*</span>
                                    </label>
                                    <input
                                      type="text"
                                      value={option.name}
                                      onChange={(e) =>
                                        handleUpdateVariationOption(group.id, optionId, (o) => ({
                                          ...o,
                                          name: e.target.value,
                                        }))
                                      }
                                      placeholder="Ex: Verde, Amorena, P..."
                                      className="admin-form-input"
                                    />
                                  </div>

                                  <div className="lg:col-span-3">
                                    <label className="admin-form-label text-[12px]">
                                      Descrição / medida / intervalo
                                    </label>
                                    <input
                                      type="text"
                                      value={option.description || ""}
                                      onChange={(e) =>
                                        handleUpdateVariationOption(group.id, optionId, (o) => ({
                                          ...o,
                                          description: e.target.value,
                                        }))
                                      }
                                      placeholder={
                                        group.unit
                                          ? `Ex: 05 a 10 ${group.unit}`
                                          : "Opcional (medida, detalhe...)"
                                      }
                                      className="admin-form-input"
                                    />
                                  </div>

                                  <div className="lg:col-span-2">
                                    <label className="admin-form-label text-[12px]">
                                      Controlar estoque?
                                    </label>
                                    <select
                                      value={isStockOn ? "sim" : "nao"}
                                      onChange={(e) => {
                                        const enabled = e.target.value === "sim";
                                        handleUpdateVariationOption(group.id, optionId, (o) => ({
                                          ...o,
                                          stockControlled: enabled,
                                          stock: enabled ? Math.max(0, Number(o.stock ?? 0) || 0) : undefined,
                                        }));
                                      }}
                                      className="admin-form-select"
                                    >
                                      <option value="nao">Não</option>
                                      <option value="sim">Sim</option>
                                    </select>
                                  </div>

                                  <div className="lg:col-span-2">
                                    <label className="admin-form-label text-[12px]">
                                      Alterar preço?
                                    </label>
                                    <select
                                      value={isPriceOn ? "sim" : "nao"}
                                      onChange={(e) => {
                                        const enabled = e.target.value === "sim";
                                        handleUpdateVariationOption(group.id, optionId, (o) => {
                                          if (!enabled) {
                                            return {
                                              ...o,
                                              alterPrice: false,
                                              priceMode: "none",
                                              priceDelta: 0,
                                              ownPrice: undefined,
                                              price: 0,
                                            };
                                          }
                                          const defaultMode = group.isBasePriceGroup ? "override" : "delta";
                                          return {
                                            ...o,
                                            alterPrice: true,
                                            priceMode: defaultMode,
                                            priceDelta: defaultMode === "delta" ? Number(o.priceDelta ?? 0) : 0,
                                            ownPrice:
                                              defaultMode === "override"
                                                ? Number(o.ownPrice ?? formData.price ?? 0)
                                                : undefined,
                                          };
                                        });
                                      }}
                                      className="admin-form-select"
                                    >
                                      <option value="nao">Não</option>
                                      <option value="sim">Sim</option>
                                    </select>
                                  </div>

                                  <div className="lg:col-span-2 flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUpdateVariationOption(group.id, optionId, (o) => ({
                                          ...o,
                                          active: o.active === false,
                                        }))
                                      }
                                      className={`h-[38px] flex-1 px-2.5 rounded-[10px] border text-[12px] font-medium transition-colors cursor-pointer ${
                                        isActive
                                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                          : "border-slate-300 bg-slate-100 text-slate-600"
                                      }`}
                                    >
                                      {isActive ? "Ativo" : "Inativo"}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveVariationOption(group.id, optionId)}
                                      aria-label={`Remover opção ${option.name || optIdx + 1}`}
                                      title="Remover opção"
                                      className="h-[38px] w-[38px] rounded-[10px] border border-slate-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                                    >
                                      <X size={15} />
                                    </button>
                                  </div>
                                </div>

                                {/* Campos condicionais: exibidos somente quando Controlar estoque? ou Alterar preço? estiverem ativados */}
                                {(isStockOn || isPriceOn) && (
                                  <div className="mt-2.5 pt-2.5 border-t border-slate-200/70 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
                                    {isStockOn && (
                                      <div className="lg:col-span-3">
                                        <label className="admin-form-label text-[12px]">
                                          Quantidade disponível
                                        </label>
                                        <input
                                          type="number"
                                          min="0"
                                          step="1"
                                          value={option.stock ?? 0}
                                          onChange={(e) => {
                                            const qtyVal = Math.max(
                                              0,
                                              Math.floor(Number(e.target.value) || 0)
                                            );
                                            handleUpdateVariationOption(group.id, optionId, (o) => ({
                                              ...o,
                                              stockControlled: true,
                                              stock: qtyVal,
                                            }));
                                          }}
                                          className="admin-form-input tabular-nums"
                                        />
                                        {Number(option.reservedStock || 0) > 0 && (
                                          <p className="text-[11px] text-amber-700 mt-1">
                                            Reservado em pedidos: {option.reservedStock}
                                          </p>
                                        )}
                                      </div>
                                    )}

                                    {isPriceOn && (
                                      <>
                                        <div className="lg:col-span-4">
                                          <label className="admin-form-label text-[12px]">
                                            Tipo de alteração no preço
                                          </label>
                                          <select
                                            value={uiPriceMode}
                                            onChange={(e) => {
                                              const chosen = e.target.value;
                                              if (chosen === "override" && !canBeBasePriceGroup) {
                                                return;
                                              }
                                              handleUpdateVariationOption(
                                                group.id,
                                                optionId,
                                                (o) => {
                                                  if (chosen === "override") {
                                                    const baseVal = Math.max(
                                                      0,
                                                      Number(o.ownPrice ?? formData.price ?? 0) || 0
                                                    );
                                                    return {
                                                      ...o,
                                                      alterPrice: true,
                                                      priceMode: "override",
                                                      ownPrice: baseVal,
                                                      priceDelta: 0,
                                                      price: baseVal,
                                                    };
                                                  }
                                                  const absVal = Math.abs(
                                                    Number(o.priceDelta ?? 0) || 0
                                                  );
                                                  const signed =
                                                    chosen === "discount" ? -absVal : absVal;
                                                  return {
                                                    ...o,
                                                    alterPrice: true,
                                                    priceMode: "delta",
                                                    priceDelta: signed,
                                                    ownPrice: undefined,
                                                    price: signed,
                                                  };
                                                },
                                                chosen === "override" ? true : undefined
                                              );
                                            }}
                                            className="admin-form-select"
                                          >
                                            <option value="surcharge">Acréscimo (+ R$)</option>
                                            <option value="discount">Desconto (- R$)</option>
                                            {canBeBasePriceGroup && (
                                              <option value="override">
                                                Preço próprio da opção (= R$)
                                              </option>
                                            )}
                                          </select>
                                        </div>

                                        <div className="lg:col-span-3">
                                          <label className="admin-form-label text-[12px]">
                                            {uiPriceMode === "override"
                                              ? "Preço unitário (R$)"
                                              : uiPriceMode === "discount"
                                              ? "Valor do desconto (R$)"
                                              : "Valor do acréscimo (R$)"}
                                          </label>
                                          <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={uiPriceValue}
                                            onChange={(e) => {
                                              const val = Math.max(
                                                0,
                                                Number(e.target.value) || 0
                                              );
                                              handleUpdateVariationOption(
                                                group.id,
                                                optionId,
                                                (o) => {
                                                  if (uiPriceMode === "override") {
                                                    return {
                                                      ...o,
                                                      alterPrice: true,
                                                      priceMode: "override",
                                                      ownPrice: val,
                                                      priceDelta: 0,
                                                      price: val,
                                                    };
                                                  }
                                                  const signed =
                                                    uiPriceMode === "discount" ? -val : val;
                                                  return {
                                                    ...o,
                                                    alterPrice: true,
                                                    priceMode: "delta",
                                                    priceDelta: signed,
                                                    ownPrice: undefined,
                                                    price: signed,
                                                  };
                                                }
                                              );
                                            }}
                                            className="admin-form-input tabular-nums"
                                          />
                                        </div>
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Controle opcional de estoque por combinação (ex: Cor Verde + Tamanho M) */}
                {formData.variations.length >= 2 && (
                  <div className="rounded-[12px] border border-slate-200/90 bg-white/85 p-3.5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div>
                        <span className="text-[13px] font-semibold text-[#1B2537]">
                          Modo de controle de estoque entre grupos
                        </span>
                        <p className="text-[12px] text-[#64748B]">
                          Use controle individual por opção ou combine grupos (ex:{" "}
                          {getVariationDisplayName(formData.variations[0])} +{" "}
                          {getVariationDisplayName(formData.variations[1])}).
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSwitchVariationStockMode("per_option")}
                          className={`h-[38px] px-3 rounded-[10px] border text-[12.5px] font-medium cursor-pointer transition-colors ${
                            formData.variationStockMode === "per_option"
                              ? "border-[#0F2C59] bg-[#0F2C59] text-white"
                              : "border-slate-200 bg-white text-[#475569] hover:bg-slate-50"
                          }`}
                        >
                          Por opção individual
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSwitchVariationStockMode("per_combination")}
                          className={`h-[38px] px-3 rounded-[10px] border text-[12.5px] font-medium cursor-pointer transition-colors ${
                            formData.variationStockMode === "per_combination"
                              ? "border-[#0F2C59] bg-[#0F2C59] text-white"
                              : "border-slate-200 bg-white text-[#475569] hover:bg-slate-50"
                          }`}
                        >
                          Por combinação
                        </button>
                      </div>
                    </div>

                    {formData.variationStockMode === "per_combination" && (
                      <div className="space-y-2.5 pt-2 border-t border-slate-100">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-[#475569]">
                            {formData.variationCombinations.length} combinação(ões) mapeada(s)
                          </span>
                          <button
                            type="button"
                            onClick={handleRefreshCombinations}
                            className="h-[38px] px-3 rounded-[10px] border border-slate-200 bg-white text-[12.5px] font-medium text-[#0F2C59] hover:bg-slate-50 cursor-pointer"
                          >
                            Atualizar combinações
                          </button>
                        </div>

                        {formData.variationCombinations.length === 0 ? (
                          <p className="text-[12px] text-[#64748B]">
                            Preencha os nomes das opções acima e clique em <strong>Atualizar combinações</strong>.
                          </p>
                        ) : (
                          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 rounded-[10px] border border-slate-200 bg-white">
                            {formData.variationCombinations.map((combo) => (
                              <div
                                key={combo.id}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="text-[12.5px] font-medium text-[#1B2537]">
                                    {combo.label}
                                  </span>
                                  {Number(combo.reservedStock || 0) > 0 && (
                                    <span className="ml-2 text-[11px] text-amber-700">
                                      (Reservado: {combo.reservedStock})
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setFormData((prev) => ({
                                        ...prev,
                                        variationCombinations: prev.variationCombinations.map((c) =>
                                          c.id === combo.id ? { ...c, active: !c.active } : c
                                        ),
                                      }))
                                    }
                                    className={`h-[38px] px-2.5 rounded-[10px] border text-[12px] font-medium cursor-pointer ${
                                      combo.active
                                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                        : "border-slate-300 bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {combo.active ? "Ativo" : "Inativo"}
                                  </button>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    aria-label={`Estoque da combinação ${combo.label}`}
                                    value={combo.stock}
                                    onChange={(e) => {
                                      const qtyVal = Math.max(
                                        0,
                                        Math.floor(Number(e.target.value) || 0)
                                      );
                                      setFormData((prev) => ({
                                        ...prev,
                                        variationCombinations: prev.variationCombinations.map((c) =>
                                          c.id === combo.id ? { ...c, stock: qtyVal } : c
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input w-24 text-center tabular-nums"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </AdminFormSection>

        {/* 4. ADICIONAIS */}
        <AdminFormSection
          title="4. Adicionais"
          icon={<Sparkles size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div ref={addonPickerRef} className="relative flex-1 min-w-0">
                <button
                  id="product-addon-selector"
                  type="button"
                  onClick={() => setIsAddonDropdownOpen((prev) => !prev)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setIsAddonDropdownOpen(false);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={isAddonDropdownOpen}
                  className="admin-form-input flex items-center justify-between gap-2 text-left bg-white/80 backdrop-blur-sm border-slate-200/90 hover:border-[#0F2C59]/35 transition-colors cursor-pointer"
                >
                  <span
                    className={`truncate text-[13px] ${
                      pendingSelectedAddon
                        ? "text-[#1B2537] font-medium"
                        : "text-slate-400"
                    }`}
                  >
                    {pendingSelectedAddon
                      ? `${pendingSelectedAddon.name} — ${formatCurrency(pendingSelectedAddon.price)} · ${getAddonChargeModeLabel(
                          normalizeAddonChargeMode(pendingSelectedAddon.chargeMode),
                          true
                        )}`
                      : "Selecione um adicional..."}
                  </span>
                  <div className="flex items-center gap-1 shrink-0">
                    {pendingSelectedAddon && (
                      <span
                        role="button"
                        tabIndex={0}
                        aria-label="Limpar seleção"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPendingAddonId("");
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            e.stopPropagation();
                            setPendingAddonId("");
                          }
                        }}
                        className="p-0.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                      >
                        <X size={13} />
                      </span>
                    )}
                    <ChevronDown
                      size={15}
                      className={`text-slate-500 transition-transform ${
                        isAddonDropdownOpen ? "rotate-180" : ""
                      }`}
                    />
                  </div>
                </button>

                {isAddonDropdownOpen && (
                  <div className="absolute z-30 left-0 right-0 mt-1.5 rounded-xl border border-white/80 bg-white/95 backdrop-blur-md shadow-[0_12px_32px_-8px_rgba(15,44,89,0.18)] ring-1 ring-slate-200/80 overflow-hidden">
                    <div className="p-2 border-b border-slate-100">
                      <div className="relative">
                        <Search
                          size={14}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                          ref={addonSearchInputRef}
                          type="text"
                          value={addonSearch}
                          onChange={(e) => setAddonSearch(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setIsAddonDropdownOpen(false);
                            }
                          }}
                          placeholder="Buscar por nome, descrição ou código..."
                          className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50/90 border border-slate-200/80 text-[12.5px] text-[#1B2537] placeholder:text-slate-400 focus:outline-none focus:border-[#0F2C59]/45 focus:bg-white transition-colors"
                        />
                      </div>
                    </div>

                    <div role="listbox" className="max-h-56 overflow-y-auto divide-y divide-slate-100/90">
                      {allAddons.length === 0 ? (
                        <p className="text-[12px] text-slate-500 px-3.5 py-3">
                          Nenhum adicional cadastrado ainda.
                        </p>
                      ) : unlinkedMatchingAddons.length === 0 ? (
                        <p className="text-[12px] text-slate-500 px-3.5 py-3">
                          {addonSearch.trim()
                            ? "Nenhum adicional disponível corresponde à busca."
                            : "Todos os adicionais cadastrados já estão vinculados."}
                        </p>
                      ) : (
                        unlinkedMatchingAddons.map((addon) => {
                          const isSelected = pendingAddonId === addon.id;
                          const chargeMode = normalizeAddonChargeMode(addon.chargeMode);
                          return (
                            <button
                              key={addon.id}
                              type="button"
                              role="option"
                              aria-selected={isSelected}
                              onClick={() => {
                                setPendingAddonId(addon.id);
                                setIsAddonDropdownOpen(false);
                              }}
                              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors cursor-pointer ${
                                isSelected
                                  ? "bg-[#0F2C59]/[0.07] text-[#0F2C59]"
                                  : "hover:bg-slate-50 text-[#1B2537]"
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[12.5px] font-medium truncate">
                                    {addon.name}
                                  </span>
                                  {addon.active === false && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-700 shrink-0">
                                      Inativo
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                                  {formatCurrency(addon.price)} ·{" "}
                                  {getAddonChargeModeLabel(chargeMode, true)}
                                </p>
                              </div>
                              {isSelected && (
                                <Check size={14} className="text-[#0F2C59] shrink-0" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleAddSelectedAddon}
                disabled={
                  !pendingAddonId ||
                  formData.availableAddonIds.includes(pendingAddonId)
                }
                aria-label="Adicionar adicional selecionado"
                title="Vincular adicional ao produto"
                className={`h-[38px] w-[38px] shrink-0 inline-flex items-center justify-center rounded-[10px] border transition-all ${
                  !pendingAddonId ||
                  formData.availableAddonIds.includes(pendingAddonId)
                    ? "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed"
                    : "bg-[#0F2C59] border-[#0F2C59] text-white hover:bg-[#0B2246] shadow-xs cursor-pointer"
                }`}
              >
                <Plus size={16} strokeWidth={2.25} />
              </button>
            </div>

            {formData.availableAddonIds.length > 0 && (
              <div className="divide-y divide-slate-200/70 rounded-xl border border-slate-200/80 bg-white/75 backdrop-blur-sm overflow-hidden">
                {formData.availableAddonIds.map((addonId) => {
                  const addon = linkedAddons.find((a) => a.id === addonId);
                  if (!addon) {
                    return (
                      <div
                        key={addonId}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-amber-50/70 text-[12px] text-amber-900"
                      >
                        <span className="truncate">
                          Adicional removido ou indisponível ({addonId})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveProductAddon(addonId)}
                          aria-label="Remover vínculo"
                          title="Remover vínculo"
                          className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-amber-200/90 bg-white/80 text-amber-800 hover:bg-amber-100 transition-colors shrink-0 cursor-pointer"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    );
                  }
                  const chargeMode = normalizeAddonChargeMode(addon.chargeMode);
                  return (
                    <div
                      key={addon.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                        <span className="text-[13px] font-semibold text-[#1B2537] truncate">
                          {addon.name}
                        </span>
                        <span className="text-[12.5px] font-semibold text-[#0F2C59] tabular-nums">
                          {formatCurrency(addon.price)}
                        </span>
                        <span className="text-[11.5px] text-slate-600">
                          {getAddonChargeModeLabel(chargeMode, true)}
                        </span>
                        {addon.active === false && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-50 text-rose-700">
                            Inativo
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveProductAddon(addon.id)}
                        aria-label={`Remover adicional ${addon.name}`}
                        title="Remover vínculo"
                        className="h-7 w-7 inline-flex items-center justify-center rounded-lg border border-slate-200/90 bg-white/80 text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 transition-colors shrink-0 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </AdminFormSection>

        {/* 5. PRECIFICAÇÃO */}
        <AdminFormSection
          title="5. Precificação"
          icon={<DollarSign size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          {/* Linha 1: Inputs operacionais (Mão de obra por minuto, Custos complementares, Margem alvo, Preço de venda, Preço original) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-start">
            <div className="lg:col-span-4 rounded-[12px] border border-slate-200/85 bg-slate-50/60 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="product-labor-minutes" className="admin-form-label mb-0">
                  Mão de obra (minutos)
                </label>
                <span className="text-[11px] font-semibold text-[#0F2C59] bg-white px-2 py-0.5 rounded-[8px] border border-slate-200/80 tabular-nums">
                  {formatCurrency(activeLaborRatePerMinute)}/min
                </span>
              </div>

              <div className="grid grid-cols-12 gap-2">
                <div className={formData.laborMode === "per_batch" ? "col-span-4" : "col-span-5"}>
                  <input
                    id="product-labor-minutes"
                    type="number"
                    step="0.5"
                    min="0"
                    value={formData.laborMinutes}
                    onChange={(e) => {
                      const mins = Math.max(0, Number(e.target.value) || 0);
                      setFormData((prev) => ({
                        ...prev,
                        laborMinutes: mins,
                      }));
                    }}
                    placeholder="Minutos"
                    className="admin-form-input tabular-nums text-center"
                  />
                </div>
                <div className={formData.laborMode === "per_batch" ? "col-span-5" : "col-span-7"}>
                  <select
                    aria-label="Modo de cálculo da mão de obra"
                    value={formData.laborMode}
                    onChange={(e) =>
                      setFormData((prev) => ({
                        ...prev,
                        laborMode: e.target.value === "per_batch" ? "per_batch" : "per_unit",
                      }))
                    }
                    className="admin-form-select"
                  >
                    <option value="per_unit">Por unidade</option>
                    <option value="per_batch">Por lote</option>
                  </select>
                </div>
                {formData.laborMode === "per_batch" && (
                  <div className="col-span-3">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      aria-label="Quantidade do lote para mão de obra"
                      title="Unidades produzidas no lote"
                      value={formData.laborBatchSize}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          laborBatchSize: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        }))
                      }
                      placeholder="Lote"
                      className="admin-form-input tabular-nums text-center"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1 text-[11.5px] text-[#64748B]">
                {laborBreakdown.isFromMinutes ? (
                  <span className="tabular-nums">
                    {laborBreakdown.effectiveMinutesPerUnit.toFixed(2).replace(".", ",")} min/un. ×{" "}
                    R$ {activeLaborRatePerMinute.toFixed(4).replace(".", ",")} ={" "}
                    <strong className="text-[#0F2C59]">{formatCurrency(laborBreakdown.laborCost)}</strong>
                  </span>
                ) : formData.laborCost > 0 ? (
                  <>
                    <span>Valor manual legado: {formatCurrency(formData.laborCost)}</span>
                    <button
                      type="button"
                      onClick={() => setFormData((prev) => ({ ...prev, laborCost: 0 }))}
                      className="text-rose-600 hover:underline font-medium cursor-pointer"
                    >
                      Zerar
                    </button>
                  </>
                ) : (
                  <span>Informe os minutos gastos para calcular</span>
                )}
              </div>
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="product-additional-costs" className="admin-form-label">
                Custos complementares (R$)
              </label>
              <input
                id="product-additional-costs"
                type="number"
                step="0.01"
                min="0"
                value={formData.additionalCosts}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    additionalCosts: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                placeholder="0,00"
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="product-target-margin" className="admin-form-label">
                Margem de lucro alvo (%)
              </label>
              <input
                id="product-target-margin"
                type="number"
                step="0.1"
                min="0"
                max="99.9"
                aria-invalid={Boolean(errors.targetMargin)}
                value={formData.targetMargin}
                onChange={(e) => {
                  clearError("targetMargin");
                  setFormData((prev) => ({
                    ...prev,
                    targetMargin: Number(e.target.value) || 0,
                  }));
                }}
                placeholder="Ex: 50"
                className={`admin-form-input tabular-nums ${
                  errors.targetMargin ? "admin-form-input-error" : ""
                }`}
              />
              {errors.targetMargin && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.targetMargin}</p>
              )}
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="product-price" className="admin-form-label">
                Preço de venda (R$)
              </label>
              <input
                id="product-price"
                type="number"
                step="0.01"
                min="0"
                value={formData.price}
                onChange={(e) => {
                  clearError("original_price");
                  setFormData((prev) => ({
                    ...prev,
                    price: Math.max(0, Number(e.target.value) || 0),
                  }));
                }}
                className="admin-form-input font-semibold text-[#0F2C59] tabular-nums"
              />
            </div>

            <div className="lg:col-span-2">
              <label htmlFor="product-original-price" className="admin-form-label">
                Preço original / tabela (R$)
              </label>
              <input
                id="product-original-price"
                type="number"
                step="0.01"
                min="0"
                aria-invalid={Boolean(errors.original_price)}
                value={formData.original_price}
                onChange={(e) => {
                  clearError("original_price");
                  setFormData((prev) => ({
                    ...prev,
                    original_price: Math.max(0, Number(e.target.value) || 0),
                  }));
                }}
                className={`admin-form-input tabular-nums ${
                  errors.original_price ? "admin-form-input-error" : ""
                }`}
              />
              {errors.original_price && (
                <p className="text-[12px] text-rose-600 mt-1">{errors.original_price}</p>
              )}
            </div>
          </div>

          {/* Linha 2: Demonstrativo completo das 9 rubricas de custo e precificação */}
          <div className="mt-3 rounded-[12px] border border-slate-200/85 bg-white/95 p-3 sm:p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <span className="text-[13px] font-semibold text-[#0F2C59]">
                Composição detalhada do preço unitário
              </span>
              <span className="text-[12px] text-[#64748B] tabular-nums">
                Lucro bruto: <strong className={pricing.profit >= 0 ? "text-emerald-600" : "text-rose-600"}>{formatCurrency(pricing.profit)}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {/* 1. Custo dos insumos */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B]">1. Custo dos insumos</span>
                <span className="text-[13.5px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(pricing.insumosCost)}
                </span>
              </div>

              {/* 2. Custo dos componentes */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B]">2. Custo dos componentes</span>
                <span className="text-[13.5px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(pricing.componentesCost)}
                </span>
              </div>

              {/* 3. Desgaste dos equipamentos */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B]">3. Desgaste dos equipamentos</span>
                <span className="text-[13.5px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(pricing.equipmentWearCost)}
                </span>
              </div>

              {/* 4. Manutenção dos equipamentos */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B]">4. Manutenção dos equipamentos</span>
                <span className="text-[13.5px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(pricing.equipmentMaintenanceCost)}
                </span>
              </div>

              {/* 5. Mão de obra por minuto */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B]">5. Mão de obra por minuto</span>
                <span className="text-[13.5px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(pricing.laborCost)}
                </span>
              </div>

              {/* 6. Custos complementares */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B]">6. Custos complementares</span>
                <span className="text-[13.5px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(pricing.additionalCosts)}
                </span>
              </div>

              {/* 7. Custo total de produção */}
              <div className="rounded-[10px] border border-[#0F2C59]/20 bg-[#0F2C59]/[0.04] px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-[#0F2C59]">7. Custo total de produção</span>
                <span className="text-[14.5px] font-bold text-[#0F2C59] tabular-nums">
                  {formatCurrency(pricing.totalCost)}
                </span>
              </div>

              {/* 8. Margem de lucro (%) */}
              <div className="rounded-[10px] border border-slate-200/75 bg-slate-50/60 px-3 py-2 flex items-center justify-between gap-2">
                <span className="text-[12px] text-[#64748B] flex items-center gap-1">
                  <TrendingUp size={13} className="text-[#DB2777]" />
                  8. Margem de lucro real (%)
                </span>
                <span
                  className={`text-[14px] font-semibold tabular-nums ${
                    pricing.actualMarginPercent > 30
                      ? "text-emerald-600"
                      : pricing.actualMarginPercent >= 0
                      ? "text-amber-600"
                      : "text-rose-600"
                  }`}
                >
                  {pricing.actualMarginPercent.toFixed(1).replace(".", ",")}%
                </span>
              </div>

              {/* 9. Preço sugerido */}
              <div className="rounded-[10px] border border-[#D4AF37]/45 bg-[#FAF8F5] px-3 py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="text-[12px] font-medium text-[#64748B] block">
                    9. Preço sugerido
                  </span>
                  <span className="text-[14.5px] font-bold text-[#0F2C59] tabular-nums">
                    {pricing.suggestedPrice !== null
                      ? formatCurrency(pricing.suggestedPrice)
                      : "—"}
                  </span>
                </div>
                {suggestedDiffersFromCurrent && (
                  <button
                    type="button"
                    onClick={applySuggestedPrice}
                    className="admin-btn-primary h-[34px] px-3 rounded-[8px] text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <span>Aplicar</span>
                    <ArrowRight size={13} />
                  </button>
                )}
              </div>
            </div>

            <p className="text-[12px] text-[#64748B] flex items-start gap-1.5 pt-1">
              <Info size={14} className="shrink-0 mt-0.5 text-[#0F2C59]" />
              <span>
                Alterar insumos, componentes, equipamentos, mão de obra ou custos recalcula custos e preço sugerido em tempo real, mas <strong>não altera automaticamente o preço de venda publicado nem faixas de atacado</strong>.
              </span>
            </p>
          </div>

          {pricing.isBelowCost && (
            <div className="mt-3 rounded-[12px] border border-rose-200 bg-rose-50/75 px-3.5 py-2.5 text-[12.5px] text-rose-700 flex items-center gap-2">
              <AlertTriangle size={15} className="shrink-0" />
              <span>
                Atenção: o preço de venda atual está abaixo do custo total calculado ({formatCurrency(pricing.totalCost)}).
              </span>
            </div>
          )}

          <div className="mt-4 pt-4 border-t border-slate-200/80 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <span className="admin-form-label mb-0.5">Modalidade de venda</span>
                <p className="text-[12px] text-[#64748B]">
                  Defina se o produto é vendido apenas no varejo, apenas no atacado ou em ambas as modalidades.
                </p>
              </div>
              <div className="admin-view-switch self-start sm:self-auto">
                {(
                  [
                    { id: "varejo", label: "Varejo" },
                    { id: "atacado", label: "Atacado" },
                    { id: "ambos", label: "Varejo e atacado" },
                  ] as const
                ).map((mode) => {
                  const active = formData.saleMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      aria-pressed={active}
                      data-admin-selected={active ? "true" : undefined}
                      onClick={() => {
                        clearError("wholesaleTiers");
                        setTierPriceDrafts({});
                        setTierMinQtyDrafts({});
                        setFormData((prev) => {
                          const transitioned = transitionProductSaleModeTiers({
                            prevMode: prev.saleMode,
                            nextMode: mode.id,
                            wholesaleTiers: prev.wholesaleTiers,
                            retailLeadTimeTiers: prev.retailLeadTimeTiers,
                            currentRetailPrice: pricing.salePrice || prev.price || 0,
                          });
                          return {
                            ...prev,
                            saleMode: transitioned.saleMode,
                            wholesaleTiers: transitioned.wholesaleTiers,
                            retailLeadTimeTiers: transitioned.retailLeadTimeTiers,
                          };
                        });
                      }}
                      className={`admin-segmented-btn cursor-pointer ${
                        active ? "admin-segmented-btn-active" : ""
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {(() => {
              const isWholesaleMode =
                formData.saleMode === "atacado" || formData.saleMode === "ambos";
              const minLeadDays = getMinLeadTimeDaysForProduct({
                type: formData.type,
                personalizationSettings: editingProduct?.personalizationSettings,
                wholesalePersonalizationEnabled: isWholesaleMode
                  ? formData.wholesalePersonalizationEnabled
                  : false,
              });

              const handleAddRow = () => {
                clearError("wholesaleTiers");
                if (isWholesaleMode) {
                  setFormData((prev) => {
                    const existing = [...prev.wholesaleTiers];
                    const last = existing[existing.length - 1];
                    const nextMin = last
                      ? last.maxQty
                        ? Number(last.maxQty) + 1
                        : Number(last.minQty) + 10
                      : Math.max(1, prev.wholesaleMinQty || 1);
                    if (last && (last.maxQty === null || last.maxQty === undefined)) {
                      existing[existing.length - 1] = {
                        ...last,
                        maxQty: Math.max(last.minQty, nextMin - 1),
                      };
                    }
                    const nextDays =
                      last && typeof last.productionDays === "number"
                        ? Math.max(minLeadDays, last.productionDays)
                        : minLeadDays;
                    const seedPrice = last
                      ? last.unitPrice
                      : pricing.salePrice || prev.price || 0;
                    return {
                      ...prev,
                      wholesaleTiers: [
                        ...existing,
                        {
                          id: `tier-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                          minQty: nextMin,
                          maxQty: null,
                          unitPrice: seedPrice,
                          productionDays: nextDays,
                        },
                      ],
                    };
                  });
                } else {
                  setFormData((prev) => {
                    const existing = [...prev.retailLeadTimeTiers];
                    const last = existing[existing.length - 1];
                    const nextMin = last
                      ? last.maxQty !== null
                        ? Number(last.maxQty) + 1
                        : Number(last.minQty) + 10
                      : 1;
                    if (last && last.maxQty === null) {
                      existing[existing.length - 1] = {
                        ...last,
                        maxQty: Math.max(last.minQty, nextMin - 1),
                      };
                    }
                    const nextDays =
                      last && typeof last.days === "number"
                        ? Math.max(minLeadDays, last.days)
                        : minLeadDays;
                    return {
                      ...prev,
                      retailLeadTimeTiers: [
                        ...existing,
                        {
                          id: `rlt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                          minQty: nextMin,
                          maxQty: null,
                          days: nextDays,
                        },
                      ],
                    };
                  });
                }
              };

              const visibleRetailRows =
                formData.saleMode === "varejo" ? formData.retailLeadTimeTiers : [];
              const visibleWholesaleRows = isWholesaleMode
                ? formData.wholesaleTiers
                : [];
              const totalRows = visibleRetailRows.length + visibleWholesaleRows.length;

              return (
                <div className="space-y-3 rounded-[12px] border border-slate-200/85 bg-slate-50/45 p-3 sm:p-4">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                    {isWholesaleMode && (
                      <div className="sm:col-span-4 lg:col-span-3">
                        <label
                          htmlFor="product-wholesale-min-qty"
                          className="admin-form-label"
                        >
                          Quantidade mínima de compra
                        </label>
                        <input
                          id="product-wholesale-min-qty"
                          type="number"
                          min="1"
                          step="1"
                          value={formData.wholesaleMinQty}
                          onChange={(e) => {
                            clearError("wholesaleTiers");
                            setFormData((prev) => ({
                              ...prev,
                              wholesaleMinQty: Math.max(
                                1,
                                Math.floor(Number(e.target.value) || 1)
                              ),
                            }));
                          }}
                          className="admin-form-input tabular-nums"
                        />
                      </div>
                    )}
                    <div
                      className={`${
                        isWholesaleMode
                          ? "sm:col-span-8 lg:col-span-9"
                          : "sm:col-span-12"
                      } flex flex-wrap items-center justify-between gap-2 pb-1`}
                    >
                      <div className="space-y-0.5">
                        <p className="text-[12px] text-[#64748B]">
                          {formData.saleMode === "atacado"
                            ? "Edite individualmente o preço unitário e o prazo de cada faixa. Compras abaixo da quantidade mínima serão bloqueadas."
                            : formData.saleMode === "ambos"
                            ? "Edite individualmente o preço unitário e o prazo de cada faixa (ex: 1 un., 10 un., 30 un.). Abaixo da primeira faixa cadastrada, vale o preço de varejo."
                            : "Configure prazos de produção por faixa de quantidade usando o preço unitário de varejo."}
                        </p>
                        <p className="text-[12px] text-[#64748B] flex items-center gap-1">
                          <Clock size={13} className="text-[#A88334] shrink-0" />
                          <span>
                            {minLeadDays > 0
                              ? `Prazo mínimo de ${minLeadDays} dias úteis para produtos fabricados ou personalizados. Deixe em branco para exibir "a confirmar".`
                              : `Informe o prazo em dias úteis por faixa ou deixe em branco para exibir "a confirmar".`}
                          </span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleAddRow}
                          className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-semibold text-[#0F2C59] inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Plus size={15} /> Adicionar faixa
                        </button>
                      </div>
                    </div>
                  </div>

                  {errors.wholesaleTiers && (
                    <div
                      data-field-error="true"
                      className="rounded-[10px] border border-rose-200 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 font-medium"
                    >
                      {errors.wholesaleTiers}
                    </div>
                  )}

                  {totalRows > 0 ? (
                    <>
                      {/* Mobile cards view */}
                      <div className="md:hidden space-y-2.5">
                        {visibleRetailRows.map((row, idx) => {
                          const econ = calculateWholesaleTierEconomics(
                            pricing.salePrice || 0,
                            pricing.totalCost
                          );
                          return (
                            <div
                              key={row.id || `rlt-mob-${idx}`}
                              className="rounded-[12px] border border-slate-200/80 bg-white p-3 space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                                <span className="text-[12px] font-semibold text-[#0F2C59]">
                                  Faixa varejo #{idx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    clearError("wholesaleTiers");
                                    setFormData((prev) => ({
                                      ...prev,
                                      retailLeadTimeTiers: prev.retailLeadTimeTiers.filter(
                                        (_, i) => i !== idx
                                      ),
                                    }));
                                  }}
                                  aria-label={`Remover faixa de varejo ${idx + 1}`}
                                  className="h-8 w-8 rounded-[8px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                  <label className="admin-form-label text-[12px]">De (un.)</label>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={row.minQty}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const val = Math.max(1, Math.floor(Number(e.target.value) || 1));
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.map((t, i) =>
                                          i === idx ? { ...t, minQty: val } : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input text-center tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="admin-form-label text-[12px]">Até (un.)</label>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    placeholder="Em diante"
                                    value={row.maxQty ?? ""}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const val = raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 1));
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.map((t, i) =>
                                          i === idx ? { ...t, maxQty: val } : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input text-center tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="admin-form-label text-[12px]">Preço/un.</label>
                                  <div className="admin-form-input bg-slate-50 text-[#475569] flex items-center justify-end font-semibold tabular-nums">
                                    {formatCurrency(pricing.salePrice || 0)}
                                  </div>
                                </div>
                                <div>
                                  <label className="admin-form-label text-[12px]">Prazo (dias úteis)</label>
                                  <input
                                    type="number"
                                    min={minLeadDays}
                                    step="1"
                                    placeholder="A confirmar"
                                    value={row.days ?? ""}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const parsed = raw === "" ? null : Math.max(0, Math.floor(Number(raw)));
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.map((t, i) =>
                                          i === idx
                                            ? { ...t, days: parsed !== null && Number.isFinite(parsed) ? parsed : null }
                                            : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input text-center tabular-nums"
                                  />
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[12px] tabular-nums">
                                <span className="text-[#64748B]">Custo: {formatCurrency(econ.totalCost)}</span>
                                <span className={econ.profit >= 0 ? "text-emerald-600 font-semibold" : "text-rose-600 font-semibold"}>
                                  Lucro: {formatCurrency(econ.profit)} ({econ.marginPercent.toFixed(1).replace(".", ",")}%)
                                </span>
                              </div>
                            </div>
                          );
                        })}

                        {visibleWholesaleRows.map((tier, idx) => {
                          const tierKey = tier.id || `wt-${idx}`;
                          const econ = calculateWholesaleTierEconomics(tier.unitPrice, pricing.totalCost);
                          return (
                            <div
                              key={tierKey}
                              className="rounded-[12px] border border-slate-200/80 bg-white p-3 space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                                <span className="text-[12px] font-semibold text-[#0F2C59]">
                                  Faixa #{idx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    clearError("wholesaleTiers");
                                    setTierPriceDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[tierKey];
                                      return next;
                                    });
                                    setTierMinQtyDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[tierKey];
                                      return next;
                                    });
                                    setFormData((prev) => ({
                                      ...prev,
                                      wholesaleTiers: prev.wholesaleTiers.filter((_, i) => i !== idx),
                                    }));
                                  }}
                                  aria-label={`Remover faixa ${idx + 1}`}
                                  className="h-8 w-8 rounded-[8px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 size={15} />
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-2.5">
                                <div>
                                  <label className="admin-form-label text-[12px]">De (un.)</label>
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={tierMinQtyDrafts[tierKey] ?? String(tier.minQty)}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.replace(/[^\d]/g, "");
                                      setTierMinQtyDrafts((prev) => ({ ...prev, [tierKey]: raw }));
                                      if (raw !== "") {
                                        const val = Math.max(1, Math.floor(Number(raw) || 1));
                                        setFormData((prev) => ({
                                          ...prev,
                                          wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                            i === idx ? { ...t, minQty: val } : t
                                          ),
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const raw = tierMinQtyDrafts[tierKey];
                                      if (raw !== undefined) {
                                        const val = Math.max(1, Math.floor(Number(raw) || 1));
                                        setFormData((prev) => ({
                                          ...prev,
                                          wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                            i === idx ? { ...t, minQty: val } : t
                                          ),
                                        }));
                                        setTierMinQtyDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[tierKey];
                                          return next;
                                        });
                                      }
                                    }}
                                    className="admin-form-input text-center tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="admin-form-label text-[12px]">Até (un.)</label>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    placeholder="Em diante"
                                    value={tier.maxQty ?? ""}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const val = raw === "" ? null : Math.max(1, Math.floor(Number(raw) || 1));
                                      setFormData((prev) => ({
                                        ...prev,
                                        wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                          i === idx ? { ...t, maxQty: val } : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input text-center tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="admin-form-label text-[12px]">Preço/un. (R$)</label>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    placeholder="0,00"
                                    value={
                                      tierPriceDrafts[tierKey] ??
                                      formatLocaleDecimalPrice(tier.unitPrice)
                                    }
                                    onFocus={(e) => {
                                      setTierPriceDrafts((prev) =>
                                        prev[tierKey] !== undefined
                                          ? prev
                                          : { ...prev, [tierKey]: formatLocaleDecimalPrice(tier.unitPrice) }
                                      );
                                      e.currentTarget.select();
                                    }}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value;
                                      setTierPriceDrafts((prev) => ({ ...prev, [tierKey]: raw }));
                                      const parsed = parseLocaleDecimalPrice(raw);
                                      if (parsed !== null || raw.trim() === "") {
                                        setFormData((prev) => ({
                                          ...prev,
                                          wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                            i === idx ? { ...t, unitPrice: parsed ?? 0 } : t
                                          ),
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const raw = tierPriceDrafts[tierKey];
                                      if (raw !== undefined) {
                                        const parsed = parseLocaleDecimalPrice(raw);
                                        if (parsed !== null) {
                                          setFormData((prev) => ({
                                            ...prev,
                                            wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                              i === idx ? { ...t, unitPrice: parsed } : t
                                            ),
                                          }));
                                        }
                                        setTierPriceDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[tierKey];
                                          return next;
                                        });
                                      }
                                    }}
                                    className="admin-form-input text-right font-semibold text-[#0F2C59] tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="admin-form-label text-[12px]">Prazo (dias úteis)</label>
                                  <input
                                    type="number"
                                    min={minLeadDays}
                                    step="1"
                                    placeholder="A confirmar"
                                    value={tier.productionDays ?? ""}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const parsed = raw === "" ? null : Math.max(0, Math.floor(Number(raw)));
                                      setFormData((prev) => ({
                                        ...prev,
                                        wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                          i === idx
                                            ? {
                                                ...t,
                                                productionDays: parsed !== null && Number.isFinite(parsed) ? parsed : null,
                                              }
                                            : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input text-center tabular-nums"
                                  />
                                </div>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[12px] tabular-nums">
                                <span className="text-[#64748B]">Custo: {formatCurrency(econ.totalCost)}</span>
                                <span className={econ.profit >= 0 ? "text-emerald-600 font-semibold" : "text-rose-600 font-semibold"}>
                                  Lucro: {formatCurrency(econ.profit)} ({econ.marginPercent.toFixed(1).replace(".", ",")}%)
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Desktop table view */}
                      <div className="hidden md:block w-full overflow-x-auto rounded-[12px] border border-slate-200/80 bg-white">
                        <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200/80 bg-slate-50/70">
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] w-24">
                              De (un.)
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] w-28">
                              Até (un.)
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] w-32">
                              Preço/un. (R$)
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] w-40 whitespace-nowrap">
                              Prazo de produção (dias úteis)
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] text-right">
                              Custo
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] text-right">
                              Lucro/un.
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] text-right">
                              Margem
                            </th>
                            <th className="px-3 py-2 text-[11.5px] font-medium text-[#64748B] w-12 text-right">
                              Ação
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {visibleRetailRows.map((row, idx) => {
                            const econ = calculateWholesaleTierEconomics(
                              pricing.salePrice || 0,
                              pricing.totalCost
                            );
                            return (
                              <tr key={row.id || `rlt-${idx}`} className="hover:bg-slate-50/50">
                                <td className="px-3 py-2">
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={row.minQty}
                                    aria-label={`Quantidade inicial da faixa de varejo ${idx + 1}`}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const val = Math.max(
                                        1,
                                        Math.floor(Number(e.target.value) || 1)
                                      );
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.map(
                                          (t, i) => (i === idx ? { ...t, minQty: val } : t)
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input h-[36px] text-center tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    placeholder="Em diante"
                                    value={row.maxQty ?? ""}
                                    aria-label={`Quantidade final da faixa de varejo ${idx + 1}`}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const val =
                                        raw === ""
                                          ? null
                                          : Math.max(1, Math.floor(Number(raw) || 1));
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.map(
                                          (t, i) => (i === idx ? { ...t, maxQty: val } : t)
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input h-[36px] text-center tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <div
                                    className="admin-form-input h-[36px] bg-slate-50 text-[#475569] flex items-center justify-end text-[12.5px] font-semibold tabular-nums select-none"
                                    title="Preço unitário de varejo aplicado automaticamente"
                                  >
                                    {formatCurrency(pricing.salePrice || 0)}
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="number"
                                    min={minLeadDays}
                                    step="1"
                                    placeholder="A confirmar"
                                    value={row.days ?? ""}
                                    aria-label={`Prazo de produção em dias úteis da faixa de varejo ${idx + 1}`}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const parsed =
                                        raw === "" ? null : Math.max(0, Math.floor(Number(raw)));
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.map(
                                          (t, i) =>
                                            i === idx
                                              ? {
                                                  ...t,
                                                  days:
                                                    parsed !== null && Number.isFinite(parsed)
                                                      ? parsed
                                                      : null,
                                                }
                                              : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input h-[36px] text-center tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2 text-right text-[12.5px] text-[#64748B] tabular-nums whitespace-nowrap">
                                  {formatCurrency(econ.totalCost)}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right text-[12.5px] font-semibold tabular-nums whitespace-nowrap ${
                                    econ.profit >= 0 ? "text-emerald-600" : "text-rose-600"
                                  }`}
                                >
                                  {formatCurrency(econ.profit)}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right text-[12.5px] font-semibold tabular-nums whitespace-nowrap ${
                                    econ.marginPercent > 30
                                      ? "text-emerald-600"
                                      : econ.marginPercent >= 0
                                      ? "text-amber-600"
                                      : "text-rose-600"
                                  }`}
                                >
                                  {econ.marginPercent.toFixed(1).replace(".", ",")}%
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      clearError("wholesaleTiers");
                                      setFormData((prev) => ({
                                        ...prev,
                                        retailLeadTimeTiers: prev.retailLeadTimeTiers.filter(
                                          (_, i) => i !== idx
                                        ),
                                      }));
                                    }}
                                    aria-label={`Remover faixa de varejo ${idx + 1}`}
                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}

                          {visibleWholesaleRows.map((tier, idx) => {
                            const tierKey = tier.id || `wt-${idx}`;
                            const econ = calculateWholesaleTierEconomics(
                              tier.unitPrice,
                              pricing.totalCost
                            );
                            return (
                              <tr key={tierKey} className="hover:bg-slate-50/50">
                                <td className="px-3 py-2">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={tierMinQtyDrafts[tierKey] ?? String(tier.minQty)}
                                    aria-label={`Quantidade inicial da faixa ${idx + 1}`}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.replace(/[^\d]/g, "");
                                      setTierMinQtyDrafts((prev) => ({ ...prev, [tierKey]: raw }));
                                      if (raw !== "") {
                                        const val = Math.max(1, Math.floor(Number(raw) || 1));
                                        setFormData((prev) => ({
                                          ...prev,
                                          wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                            i === idx ? { ...t, minQty: val } : t
                                          ),
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const raw = tierMinQtyDrafts[tierKey];
                                      if (raw !== undefined) {
                                        const val = Math.max(1, Math.floor(Number(raw) || 1));
                                        setFormData((prev) => ({
                                          ...prev,
                                          wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                            i === idx ? { ...t, minQty: val } : t
                                          ),
                                        }));
                                        setTierMinQtyDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[tierKey];
                                          return next;
                                        });
                                      }
                                    }}
                                    className="admin-form-input h-[36px] text-center tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    placeholder="Em diante"
                                    value={tier.maxQty ?? ""}
                                    aria-label={`Quantidade final da faixa ${idx + 1}`}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const val =
                                        raw === ""
                                          ? null
                                          : Math.max(1, Math.floor(Number(raw) || 1));
                                      setFormData((prev) => ({
                                        ...prev,
                                        wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                          i === idx ? { ...t, maxQty: val } : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input h-[36px] text-center tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    placeholder="0,00"
                                    value={
                                      tierPriceDrafts[tierKey] ??
                                      formatLocaleDecimalPrice(tier.unitPrice)
                                    }
                                    aria-label={`Preço unitário da faixa ${idx + 1}`}
                                    onFocus={(e) => {
                                      setTierPriceDrafts((prev) =>
                                        prev[tierKey] !== undefined
                                          ? prev
                                          : { ...prev, [tierKey]: formatLocaleDecimalPrice(tier.unitPrice) }
                                      );
                                      e.currentTarget.select();
                                    }}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value;
                                      setTierPriceDrafts((prev) => ({ ...prev, [tierKey]: raw }));
                                      const parsed = parseLocaleDecimalPrice(raw);
                                      if (parsed !== null || raw.trim() === "") {
                                        setFormData((prev) => ({
                                          ...prev,
                                          wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                            i === idx ? { ...t, unitPrice: parsed ?? 0 } : t
                                          ),
                                        }));
                                      }
                                    }}
                                    onBlur={() => {
                                      const raw = tierPriceDrafts[tierKey];
                                      if (raw !== undefined) {
                                        const parsed = parseLocaleDecimalPrice(raw);
                                        if (parsed !== null) {
                                          setFormData((prev) => ({
                                            ...prev,
                                            wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                              i === idx ? { ...t, unitPrice: parsed } : t
                                            ),
                                          }));
                                        }
                                        setTierPriceDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[tierKey];
                                          return next;
                                        });
                                      }
                                    }}
                                    className="admin-form-input h-[36px] text-right font-semibold text-[#0F2C59] tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2">
                                  <input
                                    type="number"
                                    min={minLeadDays}
                                    step="1"
                                    placeholder="A confirmar"
                                    value={tier.productionDays ?? ""}
                                    aria-label={`Prazo de produção em dias úteis da faixa ${idx + 1}`}
                                    onChange={(e) => {
                                      clearError("wholesaleTiers");
                                      const raw = e.target.value.trim();
                                      const parsed =
                                        raw === "" ? null : Math.max(0, Math.floor(Number(raw)));
                                      setFormData((prev) => ({
                                        ...prev,
                                        wholesaleTiers: prev.wholesaleTiers.map((t, i) =>
                                          i === idx
                                            ? {
                                                ...t,
                                                productionDays:
                                                  parsed !== null && Number.isFinite(parsed)
                                                    ? parsed
                                                    : null,
                                              }
                                            : t
                                        ),
                                      }));
                                    }}
                                    className="admin-form-input h-[36px] text-center tabular-nums"
                                  />
                                </td>
                                <td className="px-3 py-2 text-right text-[12.5px] text-[#64748B] tabular-nums whitespace-nowrap">
                                  {formatCurrency(econ.totalCost)}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right text-[12.5px] font-semibold tabular-nums whitespace-nowrap ${
                                    econ.profit >= 0 ? "text-emerald-600" : "text-rose-600"
                                  }`}
                                >
                                  {formatCurrency(econ.profit)}
                                </td>
                                <td
                                  className={`px-3 py-2 text-right text-[12.5px] font-semibold tabular-nums whitespace-nowrap ${
                                    econ.marginPercent > 30
                                      ? "text-emerald-600"
                                      : econ.marginPercent >= 0
                                      ? "text-amber-600"
                                      : "text-rose-600"
                                  }`}
                                >
                                  {econ.marginPercent.toFixed(1).replace(".", ",")}%
                                </td>
                                <td className="px-3 py-2 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      clearError("wholesaleTiers");
                                      setTierPriceDrafts((prev) => {
                                        const next = { ...prev };
                                        delete next[tierKey];
                                        return next;
                                      });
                                      setTierMinQtyDrafts((prev) => {
                                        const next = { ...prev };
                                        delete next[tierKey];
                                        return next;
                                      });
                                      setFormData((prev) => ({
                                        ...prev,
                                        wholesaleTiers: prev.wholesaleTiers.filter(
                                          (_, i) => i !== idx
                                        ),
                                      }));
                                    }}
                                    aria-label={`Remover faixa ${idx + 1}`}
                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  >
                                    <Trash2 size={14} />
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
                    <p className="text-[12.5px] text-[#64748B] py-3 px-3.5 rounded-[10px] border border-dashed border-slate-200 bg-white">
                      {isWholesaleMode ? (
                        <>
                          Nenhuma faixa configurada. Clique em <strong>Adicionar faixa</strong> para definir preços e prazos de produção por quantidade (ex: 1 a 9, 10 a 29, 30 em diante).
                        </>
                      ) : (
                        <>
                          Nenhuma faixa configurada — o produto exibirá{" "}
                          <strong>&ldquo;Prazo de produção a confirmar&rdquo;</strong>. Clique em{" "}
                          <strong>Adicionar faixa</strong> para informar os dias úteis por quantidade.
                        </>
                      )}
                    </p>
                  )}

                  {isWholesaleMode && (
                /* Personalização individual por unidade no atacado */
                <div className="pt-3 border-t border-slate-200/75 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <span className="text-[13px] font-semibold text-[#1E293B]">
                        Personalização individual por unidade (atacado)
                      </span>
                      <p className="text-[11.5px] text-[#64748B]">
                        Exibe uma lista numerada (ex: nomes dos chaveiros) no Checkout e nos pedidos manuais do Admin.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setFormData((prev) => ({
                          ...prev,
                          wholesalePersonalizationEnabled: !prev.wholesalePersonalizationEnabled,
                        }))
                      }
                      className="inline-flex items-center gap-2.5 h-[38px] px-3 rounded-[10px] border border-slate-200 bg-white cursor-pointer shrink-0 self-start sm:self-auto"
                    >
                      <span className="text-[12px] font-medium text-[#1E293B]">
                        {formData.wholesalePersonalizationEnabled ? "Ativada" : "Desativada"}
                      </span>
                      <span
                        className={`w-9 h-5 rounded-full relative transition-colors ${
                          formData.wholesalePersonalizationEnabled ? "bg-emerald-500" : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-xs transition-all ${
                            formData.wholesalePersonalizationEnabled ? "left-4.5" : "left-0.5"
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {formData.wholesalePersonalizationEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-6">
                        <label htmlFor="product-wp-label" className="admin-form-label">
                          Rótulo do campo de texto
                        </label>
                        <input
                          id="product-wp-label"
                          type="text"
                          value={formData.wholesalePersonalizationLabel}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              wholesalePersonalizationLabel: e.target.value,
                            }))
                          }
                          placeholder="Ex: Nome para gravar em cada unidade"
                          className="admin-form-input"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label htmlFor="product-wp-charlimit" className="admin-form-label">
                          Máx. caracteres (0 = livre)
                        </label>
                        <input
                          id="product-wp-charlimit"
                          type="number"
                          min="0"
                          step="1"
                          value={formData.wholesalePersonalizationCharLimit}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              wholesalePersonalizationCharLimit: Math.max(
                                0,
                                Math.floor(Number(e.target.value) || 0)
                              ),
                            }))
                          }
                          className="admin-form-input tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="flex items-center gap-2 h-[42px] px-3 rounded-[12px] border border-slate-200 bg-white cursor-pointer">
                          <input
                            type="checkbox"
                            checked={formData.wholesalePersonalizationRequired}
                            onChange={(e) =>
                              setFormData((prev) => ({
                                ...prev,
                                wholesalePersonalizationRequired: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 rounded accent-[#0F2C59]"
                          />
                          <span className="text-[12.5px] font-medium text-[#1E293B]">
                            Obrigatório p/ todas un.
                          </span>
                        </label>
                      </div>
                    </div>
                  )}
                </div>
                  )}
                </div>
              );
            })()}
          </div>
        </AdminFormSection>

        {/* 6. COMPOSIÇÃO */}
        <AdminFormSection
          title="6. Composição"
          icon={<Layers size={16} strokeWidth={1.75} />}
          tint="sky"
          rightSlot={
            <button
              type="button"
              onClick={addBlankInsumoRow}
              disabled={safeComponents.length === 0}
              className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium text-[#1E293B] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus size={16} />
              <span>Adicionar item</span>
            </button>
          }
        >
          <div className="space-y-3.5">
            {/* Pesquisa rápida para adicionar insumos e componentes */}
            {safeComponents.length > 0 && (
              <div className="space-y-2">
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={componentSearch}
                    onChange={(e) => setComponentSearch(e.target.value)}
                    placeholder="Buscar insumo ou componente por nome, código (INS/CMP) ou categoria para adicionar..."
                    className="admin-form-input pl-10"
                  />
                </div>
                {componentSearch.trim().length > 0 && (
                  <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                    {matchingComponents.length === 0 ? (
                      <p className="px-3.5 py-3 text-[12.5px] text-slate-500">
                        Nenhum insumo ou componente encontrado para &ldquo;{componentSearch}&rdquo;.
                      </p>
                    ) : (
                      matchingComponents.slice(0, 30).map((c) => {
                        const cMfg = isManufacturedComponent(c);
                        const cMode = getComponentProductionMode(c);
                        const cCost = getEffectiveInsumoUnitCost(c, safeComponents);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              addInsumoById(c.id);
                              setComponentSearch("");
                            }}
                            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-medium text-slate-800 truncate">
                                  {c.name}
                                </span>
                                {c.code && (
                                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                                    {c.code}
                                  </span>
                                )}
                                {cMfg && (
                                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                                    {cMode === "sob_encomenda" ? "Sob encomenda" : "Fabricado"}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              <span className="text-[12px] text-slate-600 tabular-nums">
                                {formatUnitCost(cCost)}/{getUnitShortLabel(c.unit)}
                              </span>
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F2C59] text-white text-[11px] font-semibold">
                                <Plus size={12} /> Incluir
                              </span>
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            )}

            {errors.insumos && (
              <div
                data-field-error="true"
                className="rounded-[12px] border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-[12.5px] text-rose-700 font-medium"
              >
                {errors.insumos}
              </div>
            )}

            {formData.insumos.length > 0 ? (
              <>
                {/* Mobile cards view for insumos */}
                <div className="md:hidden space-y-2.5">
                  {formData.insumos.map((item, index) => {
                    const matchedComp = componentMap.get(item.insumoId);
                    const compBaseUnit = normalizeInsumoUnit(matchedComp?.unit || "unid");
                    const selectedUnit = normalizeInsumoUnit(item.unit || compBaseUnit);
                    const compatibleUnits = matchedComp
                      ? getCompatibleContentUnits(compBaseUnit)
                      : [{ value: selectedUnit, label: getUnitShortLabel(selectedUnit), shortLabel: getUnitShortLabel(selectedUnit) }];
                    const unitCostVal = getEffectiveInsumoUnitCost(matchedComp, safeComponents);
                    const lineSubtotal = calculateInsumoLineCost(item, matchedComp, safeComponents);

                    return (
                      <div
                        key={`ins-mob-${index}`}
                        className="rounded-[12px] border border-slate-200/80 bg-white p-3 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <label className="admin-form-label text-[12px]">Insumo / Componente</label>
                            <select
                              className="admin-form-select"
                              value={item.insumoId}
                              onChange={(e) => {
                                clearError("insumos");
                                updateInsumo(index, "insumoId", e.target.value);
                              }}
                            >
                              {!matchedComp && item.insumoId && (
                                <option value={item.insumoId}>Item não encontrado ({item.insumoId})</option>
                              )}
                              {safeComponents.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.code ? `[${c.code}] ` : ""}{c.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeInsumo(index)}
                            aria-label="Remover item"
                            className="mt-6 w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 shrink-0 cursor-pointer"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="admin-form-label text-[12px]">Quantidade</label>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              className="admin-form-input text-center tabular-nums"
                              value={item.quantity}
                              onChange={(e) => {
                                clearError("insumos");
                                updateInsumo(index, "quantity", Number(e.target.value));
                              }}
                            />
                          </div>
                          <div>
                            <label className="admin-form-label text-[12px]">Unidade</label>
                            <select
                              aria-label="Unidade de consumo"
                              className="admin-form-select"
                              value={selectedUnit}
                              onChange={(e) => {
                                clearError("insumos");
                                updateInsumo(index, "unit", e.target.value as InsumoUnit);
                              }}
                            >
                              {compatibleUnits.map((u) => (
                                <option key={u.value} value={u.value}>{u.shortLabel}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[12px] tabular-nums">
                          <span className="text-[#64748B]">
                            Unit.: {formatUnitCost(unitCostVal)}/{getUnitShortLabel(compBaseUnit)}
                          </span>
                          <span className="font-semibold text-[#1E293B]">
                            Subtotal: {formatCurrency(lineSubtotal)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                  <div className="rounded-[12px] border border-slate-200 bg-slate-50/80 px-3 py-2.5 flex items-center justify-between text-[13px] font-semibold">
                    <span className="text-[#334155]">Custo total da composição</span>
                    <span className="text-[#0F2C59] tabular-nums">{formatCurrency(pricing.manufacturingCost)}</span>
                  </div>
                </div>

                {/* Desktop table */}
                <div className="hidden md:block w-full overflow-x-auto rounded-[12px] border border-slate-200/80 bg-white">
                  <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 bg-slate-50/70">
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B]">
                        Insumo / Componente
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-28 text-center">
                        Quantidade
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-36">
                        Unidade
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-36 text-right">
                        Custo unit.
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-32 text-right">
                        Custo item
                      </th>
                      <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-14 text-right">
                        Ação
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {formData.insumos.map((item, index) => {
                      const matchedComp = componentMap.get(item.insumoId);
                      const compBaseUnit = normalizeInsumoUnit(matchedComp?.unit || "unid");
                      const selectedUnit = normalizeInsumoUnit(item.unit || compBaseUnit);
                      const compatibleUnits = matchedComp
                        ? getCompatibleContentUnits(compBaseUnit)
                        : [{ value: selectedUnit, label: getUnitShortLabel(selectedUnit), shortLabel: getUnitShortLabel(selectedUnit) }];
                      const unitCostVal = getEffectiveInsumoUnitCost(matchedComp, safeComponents);
                      const lineSubtotal = calculateInsumoLineCost(item, matchedComp, safeComponents);
                      const isUnitDifferent = matchedComp && selectedUnit !== compBaseUnit;
                      const convertedPreview =
                        isUnitDifferent && item.quantity > 0
                          ? convertUnitQuantity(item.quantity, selectedUnit, compBaseUnit)
                          : null;
                      const isCompManufactured = isManufacturedComponent(matchedComp);
                      const compMode = getComponentProductionMode(matchedComp);

                      return (
                        <tr key={index} className="hover:bg-slate-50/50 transition-colors">
                          <td className="px-3.5 py-2.5">
                            <select
                              className="admin-form-select"
                              value={item.insumoId}
                              onChange={(e) => {
                                clearError("insumos");
                                updateInsumo(index, "insumoId", e.target.value);
                              }}
                            >
                              {!matchedComp && item.insumoId && (
                                <option value={item.insumoId}>
                                  Item não encontrado ({item.insumoId})
                                </option>
                              )}
                              {safeComponents.map((c) => {
                                const cMfg = isManufacturedComponent(c);
                                const cMode = getComponentProductionMode(c);
                                const cSku = c.code ? `[${c.code}] ` : "";
                                const cTag = cMfg
                                  ? cMode === "sob_encomenda"
                                    ? " • Sob encomenda"
                                    : " • Fabricado"
                                  : "";
                                return (
                                  <option key={c.id} value={c.id}>
                                    {cSku}
                                    {c.name}
                                    {cTag} (
                                    {formatUnitCost(getEffectiveInsumoUnitCost(c, safeComponents))}/
                                    {getUnitShortLabel(c.unit)})
                                  </option>
                                );
                              })}
                            </select>
                            <div className="flex flex-wrap items-center gap-2 mt-1">
                              {isCompManufactured && (
                                <span className="text-[11px] font-medium text-indigo-700">
                                  Componente fabricado •{" "}
                                  {compMode === "sob_encomenda"
                                    ? "baixa pelos insumos da receita"
                                    : "baixa direta do componente pronto"}
                                </span>
                              )}
                              {isUnitDifferent && convertedPreview !== null && (
                                <span className="text-[11px] font-medium text-[#0F2C59]">
                                  Conversão: {item.quantity} {getUnitShortLabel(selectedUnit)} ={" "}
                                  {convertedPreview} {getUnitShortLabel(compBaseUnit)}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 align-top">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              className="admin-form-input text-center tabular-nums"
                              value={item.quantity}
                              onChange={(e) => {
                                clearError("insumos");
                                updateInsumo(index, "quantity", Number(e.target.value));
                              }}
                            />
                          </td>
                          <td className="px-3.5 py-2.5 align-top">
                            <select
                              aria-label="Unidade de consumo"
                              className="admin-form-select"
                              value={selectedUnit}
                              onChange={(e) => {
                                clearError("insumos");
                                updateInsumo(index, "unit", e.target.value as InsumoUnit);
                              }}
                            >
                              {compatibleUnits.map((u) => (
                                <option key={u.value} value={u.value}>
                                  {u.shortLabel}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3.5 py-2.5 text-right align-top pt-4">
                            <span className="text-[12.5px] font-medium text-[#64748B] tabular-nums">
                              {formatUnitCost(unitCostVal)}/{getUnitShortLabel(compBaseUnit)}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right align-top pt-4">
                            <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">
                              {formatCurrency(lineSubtotal)}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-right align-top pt-3">
                            <button
                              type="button"
                              onClick={() => removeInsumo(index)}
                              aria-label="Remover item"
                              className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 size={16} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50/85 border-t border-slate-200">
                      <td
                        colSpan={4}
                        className="px-3.5 py-3 text-right text-[13px] font-semibold text-[#334155]"
                      >
                        Custo total da composição
                      </td>
                      <td className="px-3.5 py-3 text-right text-[15px] font-bold text-[#0F2C59] tabular-nums">
                        {formatCurrency(pricing.manufacturingCost)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
            ) : (
              <div className="py-7 px-4 rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/40 text-center flex flex-col items-center gap-2">
                <AlertTriangle size={20} strokeWidth={1.6} className="text-[#94A3B8]" />
                <p className="text-[13px] text-[#64748B]">
                  Nenhum insumo ou componente adicionado à composição deste produto.
                </p>
              </div>
            )}

            {/* Equipamentos vinculados exclusivamente a este produto ou serviço */}
            <div className="pt-4 mt-4 border-t border-slate-200/80 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-[14px] font-semibold text-[#0F2C59] flex items-center gap-1.5">
                    <Cpu size={15} className="text-[#0F2C59]" />
                    <span>Equipamentos utilizados na produção (opcional)</span>
                  </h4>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Somente os equipamentos vinculados aqui aplicam desgaste e manutenção a este item — produtos sem vínculo têm custo R$ 0,00.
                  </p>
                </div>
                {formData.linkedEquipments.length > 0 && (
                  <span className="text-[12px] font-semibold text-[#0F2C59] tabular-nums shrink-0">
                    Desgaste + Manut.: {formatCurrency(equipmentCosts.totalEquipmentCost)}/un.
                  </span>
                )}
              </div>

              <div ref={equipmentPickerRef} className="relative flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <button
                    type="button"
                    disabled={safeEquipments.length === 0}
                    onClick={() => {
                      if (safeEquipments.length === 0) return;
                      setIsEquipmentDropdownOpen((prev) => !prev);
                    }}
                    className={`w-full h-[42px] px-3.5 rounded-[12px] border text-left text-[13.5px] flex items-center justify-between gap-2 transition-colors ${
                      safeEquipments.length === 0
                        ? "bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed"
                        : "bg-white border-slate-200/90 text-[#1B2537] hover:border-slate-300 cursor-pointer"
                    }`}
                  >
                    <span className="truncate">
                      {pendingSelectedEquipment
                        ? `${pendingSelectedEquipment.code ? `[${pendingSelectedEquipment.code}] ` : ""}${pendingSelectedEquipment.name}`
                        : safeEquipments.length === 0
                        ? "Nenhum equipamento cadastrado no estoque"
                        : unlinkedMatchingEquipments.length === 0 && !equipmentSearch
                        ? "Todos os equipamentos disponíveis já estão vinculados"
                        : "Selecionar equipamento para vincular..."}
                    </span>
                    <ChevronDown
                      size={16}
                      className={`shrink-0 text-[#64748B] transition-transform ${
                        isEquipmentDropdownOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {isEquipmentDropdownOpen && (
                    <div className="absolute left-0 right-0 top-[46px] z-30 rounded-[12px] border border-slate-200 bg-white shadow-xl overflow-hidden">
                      <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                        <div className="relative">
                          <Search
                            size={14}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                          />
                          <input
                            ref={equipmentSearchInputRef}
                            type="text"
                            value={equipmentSearch}
                            onChange={(e) => setEquipmentSearch(e.target.value)}
                            placeholder="Buscar equipamento por nome, marca, modelo ou código..."
                            className="admin-form-input h-[36px] pl-8 text-[13px]"
                          />
                        </div>
                      </div>
                      <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                        {unlinkedMatchingEquipments.length === 0 ? (
                          <p className="px-3.5 py-3 text-[12px] text-slate-500">
                            {equipmentSearch.trim()
                              ? `Nenhum equipamento encontrado para "${equipmentSearch}".`
                              : "Todos os equipamentos disponíveis já foram vinculados."}
                          </p>
                        ) : (
                          unlinkedMatchingEquipments.map((eq) => {
                            const metrics = calculateEquipmentMetrics(eq);
                            const unitMeta = getEquipmentUsageUnitMeta(eq.usageUnit);
                            const statusMeta = getEquipmentStatusMeta(eq.status);
                            const isPending = pendingEquipmentId === eq.id;
                            return (
                              <button
                                key={eq.id}
                                type="button"
                                onClick={() => {
                                  setPendingEquipmentId(eq.id);
                                  setIsEquipmentDropdownOpen(false);
                                }}
                                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2 text-left text-[12.5px] hover:bg-slate-50 transition-colors cursor-pointer ${
                                  isPending ? "bg-[#FAF8F5]" : ""
                                }`}
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-[#1E293B] truncate">
                                      {eq.name}
                                    </span>
                                    {eq.code && (
                                      <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 text-[#64748B]">
                                        {eq.code}
                                      </span>
                                    )}
                                    {eq.status !== "disponivel" && (
                                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${statusMeta.badgeClass}`}>
                                        {statusMeta.label}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-[#64748B] truncate">
                                    {[eq.brand, eq.model].filter(Boolean).join(" • ") || eq.category}
                                  </p>
                                </div>
                                <div className="text-right tabular-nums shrink-0">
                                  <span className="font-semibold text-[#0F2C59]">
                                    R$ {metrics.totalRatePerUnit.toFixed(4).replace(".", ",")}/{unitMeta.shortLabel}
                                  </span>
                                  {isPending && <Check size={14} className="inline ml-1.5 text-[#0F2C59]" />}
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!pendingEquipmentId}
                  onClick={() => handleAddEquipmentLink()}
                  title="Adicionar equipamento selecionado"
                  aria-label="Adicionar equipamento selecionado"
                  className="h-[42px] px-3.5 rounded-[12px] bg-[#0F2C59] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#0B2246] disabled:opacity-45 disabled:cursor-not-allowed transition-colors shrink-0 cursor-pointer"
                >
                  <Plus size={16} />
                  <span className="hidden sm:inline">Adicionar</span>
                </button>
              </div>

              {errors.equipments && (
                <div
                  data-field-error="true"
                  className="rounded-[12px] border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-[12.5px] text-rose-700 font-medium"
                >
                  {errors.equipments}
                </div>
              )}

              {formData.linkedEquipments.length > 0 && (
                <div className="space-y-2">
                  {formData.linkedEquipments.map((eqLink, index) => {
                    const eq = equipmentMap.get(eqLink.equipmentId);
                    const unitMeta = getEquipmentUsageUnitMeta(eq?.usageUnit || eqLink.usageUnit);
                    const statusMeta = getEquipmentStatusMeta(eq?.status || "disponivel");
                    const lineBreakdown = equipmentCosts.lines[index];
                    return (
                      <div
                        key={eqLink.equipmentId}
                        className="rounded-[12px] border border-slate-200/90 bg-white p-3 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end"
                      >
                        <div className="md:col-span-4 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[13.5px] font-semibold text-[#1E293B] truncate">
                              {eq?.name || eqLink.equipmentName}
                            </span>
                            {(eq?.code || eqLink.equipmentCode) && (
                              <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 text-[#64748B]">
                                {eq?.code || eqLink.equipmentCode}
                              </span>
                            )}
                            {eq && eq.status !== "disponivel" && (
                              <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded border ${statusMeta.badgeClass}`}>
                                {statusMeta.label}
                              </span>
                            )}
                          </div>
                          {!eq ? (
                            <p className="text-[11.5px] text-amber-700 mt-0.5">
                              Equipamento não localizado no cadastro atual
                            </p>
                          ) : (
                            <p className="text-[11.5px] text-[#64748B] tabular-nums mt-0.5">
                              Desgaste: R$ {lineBreakdown?.wearRatePerUnit.toFixed(4).replace(".", ",")} • Manut.: R$ {lineBreakdown?.maintenanceRatePerUnit.toFixed(4).replace(".", ",")} / {unitMeta.shortLabel}
                            </p>
                          )}
                        </div>

                        <div className="md:col-span-2">
                          <label className="admin-form-label text-[12px]">
                            Uso ({unitMeta.shortLabel})
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={eqLink.usageQuantity}
                            onChange={(e) =>
                              updateEquipmentLink(index, {
                                usageQuantity: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="admin-form-input text-center tabular-nums"
                          />
                        </div>

                        <div className={eqLink.usageMode === "per_batch" ? "md:col-span-2" : "md:col-span-3"}>
                          <label className="admin-form-label text-[12px]">Aplicação</label>
                          <select
                            value={eqLink.usageMode}
                            onChange={(e) =>
                              updateEquipmentLink(index, {
                                usageMode: e.target.value === "per_batch" ? "per_batch" : "per_unit",
                              })
                            }
                            className="admin-form-select"
                          >
                            <option value="per_unit">Por unidade</option>
                            <option value="per_batch">Por lote</option>
                          </select>
                        </div>

                        {eqLink.usageMode === "per_batch" && (
                          <div className="md:col-span-1">
                            <label className="admin-form-label text-[12px]">Lote</label>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={eqLink.batchSize ?? 1}
                              onChange={(e) =>
                                updateEquipmentLink(index, {
                                  batchSize: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                                })
                              }
                              className="admin-form-input text-center tabular-nums"
                            />
                          </div>
                        )}

                        <div className={`${eqLink.usageMode === "per_batch" ? "md:col-span-2" : "md:col-span-2"} flex items-center justify-between md:justify-end gap-2`}>
                          <div className="text-left md:text-right tabular-nums">
                            <p className="text-[11px] text-[#64748B]">Custo/un.</p>
                            <p className="text-[13px] font-semibold text-[#0F2C59]">
                              {formatCurrency(lineBreakdown?.totalCostPerProductUnit || 0)}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeEquipmentLink(index)}
                            aria-label={`Remover equipamento ${eq?.name || eqLink.equipmentName}`}
                            className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0 cursor-pointer"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </AdminFormSection>

        {/* 7. INFORMAÇÕES ADICIONAIS PARA FRETE E ENVIO */}
        <AdminFormSection
          title="7. Informações adicionais para frete e envio"
          icon={<Truck size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label
                htmlFor="product-weight"
                className="admin-form-label flex items-center gap-1.5"
              >
                <Weight size={13} className="text-[#64748B]" />
                Peso embalado (g)
              </label>
              <input
                id="product-weight"
                type="number"
                min="0"
                step="1"
                value={formData.weight}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    weight: Math.max(0, Number(e.target.value) || 0),
                  }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="product-dim-height" className="admin-form-label">
                Altura (cm)
              </label>
              <input
                id="product-dim-height"
                type="number"
                min="0"
                step="0.1"
                value={formData.dimensions.height}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    dimensions: {
                      ...prev.dimensions,
                      height: Math.max(0, Number(e.target.value) || 0),
                    },
                  }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="product-dim-width" className="admin-form-label">
                Largura (cm)
              </label>
              <input
                id="product-dim-width"
                type="number"
                min="0"
                step="0.1"
                value={formData.dimensions.width}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    dimensions: {
                      ...prev.dimensions,
                      width: Math.max(0, Number(e.target.value) || 0),
                    },
                  }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div>
              <label
                htmlFor="product-dim-length"
                className="admin-form-label flex items-center gap-1.5"
              >
                <Maximize2 size={13} className="text-[#64748B]" />
                Comprimento (cm)
              </label>
              <input
                id="product-dim-length"
                type="number"
                min="0"
                step="0.1"
                value={formData.dimensions.length}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    dimensions: {
                      ...prev.dimensions,
                      length: Math.max(0, Number(e.target.value) || 0),
                    },
                  }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-5">
              <label htmlFor="product-shipping-notes" className="admin-form-label">
                Informações complementares de envio
              </label>
              <textarea
                id="product-shipping-notes"
                rows={2}
                value={formData.shippingNotes}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, shippingNotes: e.target.value }))
                }
                placeholder="Ex: Enviar em caixa rígida com papel bolha, item frágil, embalagem de presente..."
                className="admin-form-textarea"
              />
            </div>

            <div className="sm:col-span-1 lg:col-span-2">
              <span className="admin-form-label">Visibilidade no catálogo</span>
              <button
                type="button"
                onClick={() =>
                  setFormData((prev) => ({ ...prev, isVisible: !prev.isVisible }))
                }
                className="w-full h-[42px] px-3.5 rounded-[12px] border border-slate-200/90 bg-white flex items-center justify-between gap-3 cursor-pointer hover:border-pink-200 transition-colors"
              >
                <span className="text-[13.5px] font-medium text-[#1E293B]">
                  {formData.isVisible ? "Ativo no catálogo" : "Oculto no catálogo"}
                </span>
                <span
                  className={`w-10 h-5 rounded-full relative transition-colors shrink-0 ${
                    formData.isVisible ? "bg-emerald-500" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-xs transition-all ${
                      formData.isVisible ? "left-5" : "left-0.5"
                    }`}
                  />
                </span>
              </button>
            </div>

            <div className="sm:col-span-1 lg:col-span-3">
              <label htmlFor="product-tags" className="admin-form-label">
                Tags (separadas por vírgula)
              </label>
              <input
                id="product-tags"
                type="text"
                value={formData.tags}
                onChange={(e) => setFormData((prev) => ({ ...prev, tags: e.target.value }))}
                placeholder="Ex: presentes, personalizados, luxo"
                className="admin-form-input"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-5">
              <label htmlFor="product-internal-notes" className="admin-form-label">
                Observações internas
              </label>
              <textarea
                id="product-internal-notes"
                rows={2}
                value={formData.internalNotes}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, internalNotes: e.target.value }))
                }
                placeholder="Anotações de produção, fornecedores preferenciais ou cuidados internos (não exibido aos clientes)..."
                className="admin-form-textarea"
              />
            </div>
          </div>
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel={isEditing ? "Salvar alterações" : "Salvar produto"}
          savingLabel="Salvando..."
          isSaving={loading}
          disabled={isUploadingImages}
          submitIcon={<Save size={16} />}
        />
      </form>
    </AdminFormPageShell>
  );
};
