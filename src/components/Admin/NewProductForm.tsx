import React, { useState, useMemo, useRef, useEffect } from "react";
import {
  Plus,
  Trash2,
  Box,
  Tag,
  DollarSign,
  Layers,
  Clock,
  Info,
  Maximize2,
  Weight,
  TrendingUp,
  AlertTriangle,
  Save,
  FolderTree,
} from "lucide-react";
import { Product, Componente, CompanyId, ProductTaxonomy } from "../../types";
import { formatCurrency } from "../../lib/currencyUtils";
import { calculateInsumoLineCost, calculateProductCost } from "../../lib/finance";
import {
  formatUnitCost,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getUnitShortLabel,
  isManufacturedComponent,
} from "../../utils/insumoPricing";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { ImageUpload } from "./ImageUpload";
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

interface NewProductFormProps {
  companyId?: CompanyId;
  components: Componente[];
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
  onSave,
  onClose,
  editingProduct,
  taxonomy: externalTaxonomy,
}) => {
  const orchestrator = useAdminOrchestrator();
  const formRef = useRef<HTMLFormElement>(null);
  const safeComponents = asArray<Componente>(components);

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
    // Only used to initialize or sync legacy IDs once taxonomy loads
    [editingProduct, taxonomy]
  );

  const resolvedCompany: CompanyId = editingProduct?.id
    ? preserveOrDefaultCompanyId(editingProduct.companyId || (editingProduct as any)?.company)
    : OFFICIAL_COMPANY_ID;

  const [formData, setFormData] = useState({
    name: asString(editingProduct?.product_name),
    code: asString(editingProduct?.code),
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
    price: asNumber(editingProduct?.retail_price, 0),
    original_price: asNumber(editingProduct?.original_price, 0),
    isVisible: editingProduct?.isVisible ?? true,
    image: asString(editingProduct?.image),
    tags: asStringArray(editingProduct?.tags).join(", "),
    description: asString(editingProduct?.description),
    productionTime: asNumber(editingProduct?.productionTime, 5),
    weight: asNumber(editingProduct?.weight, 0),
    dimensions: {
      length: asNumber(editingProduct?.dimensions?.length, 0),
      width: asNumber(editingProduct?.dimensions?.width, 0),
      height: asNumber(editingProduct?.dimensions?.height, 0),
    },
    insumos: asArray<any>(editingProduct?.insumos)
      .filter((i) => i && typeof i === "object")
      .map((i) => {
        const comp = safeComponents.find((c) => c?.id === i.insumoId);
        return {
          insumoId: asString(i.insumoId),
          quantity: asNumber(i.quantity, 1),
          unit: comp?.unit || asString(i.unit, "unid"),
        };
      }),
  });

  // When taxonomy finishes loading for an existing product, auto-link matching IDs
  // without overriding user selections.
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

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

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
    Boolean(editingProduct?.id) &&
    ((Boolean(formData.category) && !formData.categoryId) ||
      (Boolean(formData.subcategory) && !formData.subcategoryId) ||
      (Boolean(formData.productType) && !formData.productTypeId));

  const generateCode = (category: string): string => {
    if (formData.code) return formData.code;
    const categoryPrefix = (category || "PRD").substring(0, 3).toUpperCase();
    const sequence = Math.floor(1000 + Math.random() * 9000);
    return `${categoryPrefix}${sequence}`;
  };

  const estimatedCost = useMemo(() => {
    const tempProduct = { ...editingProduct, insumos: formData.insumos } as Product;
    return calculateProductCost(tempProduct, components);
  }, [formData.insumos, components, editingProduct]);

  const profit = formData.price - estimatedCost;
  const margin = formData.price > 0 ? (profit / formData.price) * 100 : 0;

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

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
      const code = generateCode(formData.category);

      const parsedTags = formData.tags
        .split(",")
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      const defaultBrandTag = "Madrinha";
      if (!parsedTags.some((t) => t.toLowerCase() === defaultBrandTag.toLowerCase())) {
        parsedTags.unshift(defaultBrandTag);
      }

      await onSave({
        ...editingProduct,
        product_name: formData.name.trim(),
        category: formData.category.trim(),
        subcategory: formData.subcategory.trim(),
        productType: formData.productType.trim(),
        categoryId: formData.categoryId || "",
        subcategoryId: formData.subcategoryId || "",
        productTypeId: formData.productTypeId || "",
        retail_price: formData.price,
        original_price: formData.original_price,
        isVisible: formData.isVisible,
        image: formData.image,
        description: formData.description,
        productionTime: formData.productionTime,
        weight: formData.weight,
        dimensions: formData.dimensions,
        code,
        company: resolvedCompany,
        companyId: resolvedCompany,
        tags: parsedTags,
        type: formData.type,
        insumos: formData.insumos.map((i) => ({
          insumoId: i.insumoId,
          quantity: i.quantity,
        })),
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

  const addInsumo = () => {
    setFormData((prev) => ({
      ...prev,
      insumos: [
        ...prev.insumos,
        {
          insumoId: components[0]?.id || "",
          quantity: 1,
          unit: components[0]?.unit || "unid",
        },
      ],
    }));
  };

  const removeInsumo = (index: number) => {
    setFormData((prev) => ({
      ...prev,
      insumos: prev.insumos.filter((_, i) => i !== index),
    }));
  };

  const updateInsumo = (index: number, field: string, value: any) => {
    setFormData((prev) => {
      const newInsumos = [...prev.insumos];
      newInsumos[index] = { ...newInsumos[index], [field]: value };
      if (field === "insumoId") {
        const comp = components.find((c) => c.id === value);
        if (comp) newInsumos[index].unit = comp.unit;
      }
      return { ...prev, insumos: newInsumos };
    });
  };

  return (
    <AdminFormPageShell
      title={editingProduct?.id ? "Editar produto" : "Novo produto"}
      backLabel="Voltar"
      icon={<Box size={18} strokeWidth={1.75} />}
      onBack={onClose}
    >
      <form ref={formRef} onSubmit={handleSubmit} noValidate className="w-full flex flex-col">
        {/* 1. Identificação do Produto */}
        <AdminFormSection
          title="Identificação do produto"
          icon={<Tag size={16} strokeWidth={1.75} />}
          tint="rose"
        >
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-4">
              <label className="admin-form-label">Imagem do produto</label>
              <ImageUpload
                label="Upload de imagem"
                path={`products/${OFFICIAL_COMPANY_ID}`}
                currentUrl={formData.image}
                onUploadComplete={(url) => setFormData((prev) => ({ ...prev, image: url }))}
                onRemove={() => setFormData((prev) => ({ ...prev, image: "" }))}
              />
            </div>

            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="sm:col-span-2">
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

              <div>
                <label htmlFor="product-code" className="admin-form-label">
                  Código interno / SKU
                </label>
                <input
                  id="product-code"
                  type="text"
                  value={formData.code}
                  onChange={(e) => setFormData((prev) => ({ ...prev, code: e.target.value }))}
                  placeholder="Gerado automaticamente"
                  className="admin-form-input"
                />
              </div>

              <div>
                <label htmlFor="product-operational-type" className="admin-form-label">
                  Classificação operacional
                </label>
                <select
                  id="product-operational-type"
                  value={formData.type}
                  onChange={(e) =>
                    setFormData((prev) => ({ ...prev, type: e.target.value as any }))
                  }
                  className="admin-form-select"
                >
                  <option value="fabricado">Fabricado no ateliê</option>
                  <option value="revenda">Revenda</option>
                  <option value="kit">Kit</option>
                  <option value="digital">Digital</option>
                  <option value="servico">Serviço</option>
                </select>
              </div>

              <div className="sm:col-span-2">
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
            </div>
          </div>
        </AdminFormSection>

        {/* 2. Classificação Hierárquica (Categoria > Subcategoria > Tipo) */}
        <AdminFormSection
          title="Classificação do catálogo"
          icon={<FolderTree size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-start">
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

          {hasLegacyUnlinkedClassification && (
            <div className="mt-3 rounded-[12px] border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-[12.5px] text-amber-900 flex flex-wrap items-center justify-between gap-2">
              <span>
                Classificação anterior preservada:{" "}
                <strong>
                  {[formData.category, formData.subcategory, formData.productType]
                    .filter(Boolean)
                    .join(" > ")}
                </strong>
                . Você pode manter como está ou vincular/criar na nova estrutura acima.
              </span>
            </div>
          )}
        </AdminFormSection>

        {/* 3. Posicionamento Comercial e Precificação */}
        <AdminFormSection
          title="Posicionamento comercial e precificação"
          icon={<DollarSign size={16} strokeWidth={1.75} />}
          tint="lilac"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-start">
            <div>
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
                  setFormData((prev) => ({ ...prev, price: Number(e.target.value) }));
                }}
                className="admin-form-input font-medium tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="product-original-price" className="admin-form-label">
                Preço original / de tabela (R$)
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
                    original_price: Number(e.target.value),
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

            <div>
              <span className="admin-form-label">Visibilidade no catálogo</span>
              <button
                type="button"
                onClick={() =>
                  setFormData((prev) => ({ ...prev, isVisible: !prev.isVisible }))
                }
                className="w-full h-[42px] px-3.5 rounded-[12px] border border-slate-200/90 bg-white flex items-center justify-between gap-3 cursor-pointer hover:border-pink-200 transition-colors"
              >
                <span className="text-[14px] font-medium text-[#1E293B]">
                  {formData.isVisible ? "Produto ativo no catálogo" : "Oculto no catálogo"}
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
          </div>

          {/* Discreet real-time pricing summary strip */}
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-[14px] border border-slate-200/75 bg-slate-50/55">
            <div className="flex items-center justify-between sm:flex-col sm:items-start gap-1">
              <span className="text-[12px] font-medium text-[#64748B]">Custo estimado</span>
              <span className="text-[16px] font-semibold text-[#1E293B] tabular-nums">
                {formatCurrency(estimatedCost)}
              </span>
            </div>
            <div className="flex items-center justify-between sm:flex-col sm:items-start gap-1">
              <span className="text-[12px] font-medium text-[#64748B]">Lucro bruto</span>
              <span
                className={`text-[16px] font-semibold tabular-nums ${
                  profit >= 0 ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {formatCurrency(profit)}
              </span>
            </div>
            <div className="flex items-center justify-between sm:flex-col sm:items-start gap-1">
              <span className="text-[12px] font-medium text-[#64748B] flex items-center gap-1">
                <TrendingUp size={13} className="text-[#DB2777]" />
                Margem operacional
              </span>
              <span
                className={`text-[16px] font-semibold tabular-nums ${
                  margin > 30 ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {Math.round(margin)}%
              </span>
            </div>
          </div>
        </AdminFormSection>

        {/* 4. Ficha Técnica e Composição */}
        <AdminFormSection
          title="Ficha técnica e composição"
          icon={<Layers size={16} strokeWidth={1.75} />}
          tint="sky"
          rightSlot={
            <button
              type="button"
              onClick={addInsumo}
              disabled={components.length === 0}
              className="admin-btn-secondary h-[36px] px-3.5 rounded-[10px] text-[13px] font-medium text-[#1E293B] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Plus size={15} />
              <span>Adicionar item</span>
            </button>
          }
        >
          {formData.insumos.length > 0 ? (
            <div className="w-full overflow-x-auto rounded-[12px] border border-slate-200/80 bg-white">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200/80 bg-slate-50/70">
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B]">
                      Componente / Insumo
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-28 text-center">
                      Quantidade
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-20">
                      Unidade
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-36 text-right">
                      Custo / unid.
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-28 text-right">
                      Subtotal
                    </th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] w-14 text-right">
                      Ação
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {formData.insumos.map((item, index) => {
                    const matchedComp = components.find((c) => c.id === item.insumoId);
                    const unitCostVal = getEffectiveInsumoUnitCost(matchedComp, components);
                    const lineSubtotal = calculateInsumoLineCost(item, matchedComp, components);
                    const unitLabel = getUnitShortLabel(item.unit || matchedComp?.unit || "unid");
                    const isCompManufactured = isManufacturedComponent(matchedComp);
                    const compMode = getComponentProductionMode(matchedComp);
                    return (
                      <tr key={index} className="hover:bg-slate-50/50 transition-colors">
                        <td className="px-3.5 py-2.5">
                          <select
                            className="admin-form-select"
                            value={item.insumoId}
                            onChange={(e) => updateInsumo(index, "insumoId", e.target.value)}
                          >
                            {components.map((c) => {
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
                                  {cSku}{c.name}{cTag} ({formatUnitCost(getEffectiveInsumoUnitCost(c, components))}/{getUnitShortLabel(c.unit)})
                                </option>
                              );
                            })}
                          </select>
                          {isCompManufactured && (
                            <span className="inline-block mt-1 text-[11px] font-medium text-indigo-700">
                              Componente fabricado • {compMode === "sob_encomenda" ? "baixa pelos insumos da receita" : "baixa direta do componente pronto"}
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            className="admin-form-input text-center tabular-nums"
                            value={item.quantity}
                            onChange={(e) =>
                              updateInsumo(index, "quantity", Number(e.target.value))
                            }
                          />
                        </td>
                        <td className="px-3.5 py-2.5">
                          <span className="text-[13px] font-medium text-[#64748B]">
                            {unitLabel}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <span className="text-[12.5px] font-medium text-[#64748B] tabular-nums">
                            {formatUnitCost(unitCostVal)}/{getUnitShortLabel(matchedComp?.unit || unitLabel)}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">
                            {formatCurrency(lineSubtotal)}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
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
              </table>
            </div>
          ) : (
            <div className="py-7 px-4 rounded-[12px] border border-dashed border-slate-200/90 bg-slate-50/40 text-center flex flex-col items-center gap-2">
              <AlertTriangle size={20} strokeWidth={1.6} className="text-[#94A3B8]" />
              <p className="text-[13px] text-[#64748B]">
                Nenhum componente adicionado à ficha técnica.
              </p>
            </div>
          )}
        </AdminFormSection>

        {/* 5. Produção, Dimensões e Informações Adicionais */}
        <AdminFormSection
          title="Produção, dimensões e informações adicionais"
          icon={<Info size={16} strokeWidth={1.75} />}
          tint="neutral"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <div>
              <label htmlFor="product-production-time" className="admin-form-label flex items-center gap-1.5">
                <Clock size={13} className="text-[#64748B]" />
                Produção (dias)
              </label>
              <input
                id="product-production-time"
                type="number"
                min="0"
                value={formData.productionTime}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    productionTime: Number(e.target.value),
                  }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="product-weight" className="admin-form-label flex items-center gap-1.5">
                <Weight size={13} className="text-[#64748B]" />
                Peso estimado (g)
              </label>
              <input
                id="product-weight"
                type="number"
                min="0"
                value={formData.weight}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, weight: Number(e.target.value) }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="product-dim-length" className="admin-form-label flex items-center gap-1.5">
                <Maximize2 size={13} className="text-[#64748B]" />
                Comprimento (cm)
              </label>
              <input
                id="product-dim-length"
                type="number"
                min="0"
                value={formData.dimensions.length}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    dimensions: { ...prev.dimensions, length: Number(e.target.value) },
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
                value={formData.dimensions.width}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    dimensions: { ...prev.dimensions, width: Number(e.target.value) },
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
                value={formData.dimensions.height}
                onChange={(e) =>
                  setFormData((prev) => ({
                    ...prev,
                    dimensions: { ...prev.dimensions, height: Number(e.target.value) },
                  }))
                }
                className="admin-form-input tabular-nums"
              />
            </div>

            <div className="md:col-span-2 lg:col-span-5">
              <label htmlFor="product-description" className="admin-form-label">
                Observações internas
              </label>
              <textarea
                id="product-description"
                rows={3}
                value={formData.description}
                onChange={(e) =>
                  setFormData((prev) => ({ ...prev, description: e.target.value }))
                }
                placeholder="Instruções de embalagem, detalhes de acabamento, cuidados especiais..."
                className="admin-form-textarea"
              />
            </div>
          </div>
        </AdminFormSection>

        <AdminFormActions
          onCancel={onClose}
          cancelLabel="Cancelar"
          submitLabel={editingProduct?.id ? "Salvar alterações" : "Salvar produto"}
          savingLabel="Salvando..."
          isSaving={loading}
          submitIcon={<Save size={16} />}
        />
      </form>
    </AdminFormPageShell>
  );
};
