import React, { useState, useMemo, useEffect } from "react";
import {
  Plus,
  Search,
  Edit,
  Trash2,
  Box,
  TrendingUp,
  Filter,
  ChevronDown,
  LayoutGrid,
  List as ListIcon,
  Archive,
  Tag,
  Copy,
  Layout,
  Calendar,
  DollarSign,
  AlertTriangle,
  ArrowUpDown,
  MoreVertical,
  Activity,
  Eye,
  Settings,
  Package,
  Layers,
  CheckCircle2,
  XCircle,
  Clock,
  FolderTree
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { NewProductForm } from "./NewProductForm";
import { ProductDetailsView } from "./ProductDetailsView";
import { ProductClassificationManager } from "./ProductClassificationManager";
import { Product, CompanyId, Insumo, Order, AuditLog, ProductTaxonomy, Equipment } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { calculateProductCost } from "../../lib/finance";
import {
  calculateLaborPerMinuteCost,
  calculateProductEquipmentCosts,
} from "@lapallyra/domain-rules";
import { getProductTotalCost } from "@lapallyra/domain-rules";
import { getProductVariationInconsistencies } from "@lapallyra/domain-rules";
import { ImageWithFallback } from "../ImageWithFallback";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import { appToast } from "../AppDialogProvider";
import {
  EMPTY_PRODUCT_TAXONOMY,
  getSortedCategories,
  getSubcategoriesForCategory,
  getTypesForSubcategory,
  matchesProductHierarchyFilter,
  matchesProductTaxonomySearch,
  resolveProductClassification,
} from "@lapallyra/domain-rules";
import { subscribeToProductTaxonomy } from "../../services/productTaxonomyService";

interface ProductsTabProps {
  products: Product[];
  insumos: Insumo[];
  equipments?: Equipment[];
  globalLaborRatePerMinute?: number;
  orders: Order[];
  auditLogs: AuditLog[];
  companyId?: CompanyId;
  onSaveProduct: (product: Partial<Product>) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
}

export const ProductsTab: React.FC<ProductsTabProps> = React.memo(({
  products,
  insumos,
  equipments = [],
  globalLaborRatePerMinute,
  orders,
  auditLogs,
  companyId,
  onSaveProduct,
  onDeleteProduct,
}) => {
  const [searchTerm, setSearchTerm] = useState("");
  const [filterType, setFilterType] = useState<string>("all"); // all, fabricado, revenda, kit
  const [filterStatus, setFilterStatus] = useState<string>("all"); // all, active, inactive
  const [filterCategoryId, setFilterCategoryId] = useState<string>("");
  const [filterSubcategoryId, setFilterSubcategoryId] = useState<string>("");
  const [filterProductTypeId, setFilterProductTypeId] = useState<string>("");
  const [sortBy, setSortBy] = useState<string>("name"); // name, date, price, margin, best_sellers, last_update
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(20);
  const [taxonomy, setTaxonomy] = useState<ProductTaxonomy>(EMPTY_PRODUCT_TAXONOMY);
  const [isClassificationManagerOpen, setIsClassificationManagerOpen] = useState(false);

  useEffect(() => {
    const unsub = subscribeToProductTaxonomy(setTaxonomy);
    return () => unsub();
  }, []);

  const categoryFilterOptions = useMemo(() => getSortedCategories(taxonomy), [taxonomy]);
  const subcategoryFilterOptions = useMemo(
    () => getSubcategoriesForCategory(taxonomy, filterCategoryId || null),
    [taxonomy, filterCategoryId]
  );
  const productTypeFilterOptions = useMemo(
    () => getTypesForSubcategory(taxonomy, filterSubcategoryId || null),
    [taxonomy, filterSubcategoryId]
  );
  
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const activeProduct = useMemo(() => products.find(p => p.id === selectedProduct?.id) || selectedProduct, [products, selectedProduct]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [productToDelete, setProductToDelete] = useState<string | null>(null);

  const { filteredProducts, paginatedProducts, totalPages } = useMemo(() => {
    let result = products.filter(p => {
      const matchesSearch = matchesProductTaxonomySearch(p, searchTerm, taxonomy);
      const matchesType = filterType === "all" || p.type === filterType;
      const matchesStatus = filterStatus === "all" || (filterStatus === "active" ? p.isVisible !== false : p.isVisible === false);
      const matchesHierarchy = matchesProductHierarchyFilter(
        p,
        {
          categoryKey: filterCategoryId || null,
          subcategoryId: filterSubcategoryId || null,
          productTypeId: filterProductTypeId || null,
        },
        taxonomy
      );
      
      return matchesSearch && matchesType && matchesStatus && matchesHierarchy;
    });

    result.sort((a, b) => {
      switch (sortBy) {
        case "name": return (a.product_name || "").localeCompare(b.product_name || "");
        case "date": {
          const tA = (a as any).createdAt?.toMillis?.() || new Date((a as any).createdAt).getTime() || 0;
          const tB = (b as any).createdAt?.toMillis?.() || new Date((b as any).createdAt).getTime() || 0;
          return tB - tA;
        }
        case "price": return (b.retail_price || 0) - (a.retail_price || 0);
        case "margin": {
          const eqCostA = calculateProductEquipmentCosts(a.linkedEquipments, equipments);
          const laborA =
            a.laborMinutes && globalLaborRatePerMinute !== undefined
              ? calculateLaborPerMinuteCost({
                  laborMinutes: a.laborMinutes,
                  laborMode: a.laborMode,
                  laborBatchSize: a.laborBatchSize,
                  ratePerMinute: globalLaborRatePerMinute,
                  legacyLaborCost: a.laborCost,
                }).laborCost
              : a.laborCost;
          const costA = getProductTotalCost(a, calculateProductCost(a, insumos), {
            equipmentWearCost: a.linkedEquipments?.length ? eqCostA.wearCost : a.equipmentWearCost,
            equipmentMaintenanceCost: a.linkedEquipments?.length ? eqCostA.maintenanceCost : a.equipmentMaintenanceCost,
            laborCostOverride: laborA,
          });
          const marginA = a.retail_price ? ((a.retail_price - costA) / a.retail_price) : 0;

          const eqCostB = calculateProductEquipmentCosts(b.linkedEquipments, equipments);
          const laborB =
            b.laborMinutes && globalLaborRatePerMinute !== undefined
              ? calculateLaborPerMinuteCost({
                  laborMinutes: b.laborMinutes,
                  laborMode: b.laborMode,
                  laborBatchSize: b.laborBatchSize,
                  ratePerMinute: globalLaborRatePerMinute,
                  legacyLaborCost: b.laborCost,
                }).laborCost
              : b.laborCost;
          const costB = getProductTotalCost(b, calculateProductCost(b, insumos), {
            equipmentWearCost: b.linkedEquipments?.length ? eqCostB.wearCost : b.equipmentWearCost,
            equipmentMaintenanceCost: b.linkedEquipments?.length ? eqCostB.maintenanceCost : b.equipmentMaintenanceCost,
            laborCostOverride: laborB,
          });
          const marginB = b.retail_price ? ((b.retail_price - costB) / b.retail_price) : 0;
          return marginB - marginA;
        }
        case "best_sellers": return ((b as any).soldCount || 0) - ((a as any).soldCount || 0);
        case "last_update": {
          const tA = (a as any).updatedAt?.toMillis?.() || new Date((a as any).updatedAt).getTime() || 0;
          const tB = (b as any).updatedAt?.toMillis?.() || new Date((b as any).updatedAt).getTime() || 0;
          return tB - tA;
        }
        default: return 0;
      }
    });

    const totalPages = Math.ceil(result.length / rowsPerPage);
    const paginatedProducts = result.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);

    return { filteredProducts: result, paginatedProducts, totalPages };
  }, [
    products,
    searchTerm,
    filterType,
    filterStatus,
    filterCategoryId,
    filterSubcategoryId,
    filterProductTypeId,
    sortBy,
    insumos,
    taxonomy,
    currentPage,
    rowsPerPage,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterType, filterStatus, filterCategoryId, filterSubcategoryId, filterProductTypeId, sortBy]);

  const handleOpenDetails = (product: Product) => {
    setSelectedProduct(product);
  };

  const handleDuplicate = async (product: Product) => {
    const { id, code: _legacyCode, ...data } = product;
    await onSaveProduct({
      ...data,
      company: OFFICIAL_COMPANY_ID,
      companyId: OFFICIAL_COMPANY_ID,
      product_name: `${product.product_name} (Cópia)`,
      code: "",
      createdAt: new Date(),
    });
  };

  const getDisplayProductCost = (product: Product): number => {
    const compCost = calculateProductCost(product, insumos);
    const hasLinkedEq = Array.isArray(product.linkedEquipments) && product.linkedEquipments.length > 0;
    const eqCost = hasLinkedEq
      ? calculateProductEquipmentCosts(product.linkedEquipments, equipments)
      : null;
    const laborVal =
      product.laborMinutes && globalLaborRatePerMinute !== undefined
        ? calculateLaborPerMinuteCost({
            laborMinutes: product.laborMinutes,
            laborMode: product.laborMode,
            laborBatchSize: product.laborBatchSize,
            ratePerMinute: globalLaborRatePerMinute,
            legacyLaborCost: product.laborCost,
          }).laborCost
        : product.laborCost;
    return getProductTotalCost(product, compCost, {
      equipmentWearCost: eqCost ? eqCost.wearCost : product.equipmentWearCost,
      equipmentMaintenanceCost: eqCost ? eqCost.maintenanceCost : product.equipmentMaintenanceCost,
      laborCostOverride: laborVal,
    });
  };

  if (isFormOpen) {
    return (
      <NewProductForm
        isPage={true}
        companyId={companyId}
        components={insumos}
        equipments={equipments}
        globalLaborRatePerMinute={globalLaborRatePerMinute}
        taxonomy={taxonomy}
        onSave={onSaveProduct}
        onClose={() => {
          setIsFormOpen(false);
          setEditingProduct(null);
        }}
        existingProducts={products}
        editingProduct={editingProduct || undefined}
      />
    );
  }

  if (isClassificationManagerOpen) {
    return (
      <ProductClassificationManager
        taxonomy={taxonomy}
        products={products}
        onBack={() => setIsClassificationManagerOpen(false)}
        onEditProduct={(prod) => {
          setIsClassificationManagerOpen(false);
          setEditingProduct(prod);
          setIsFormOpen(true);
        }}
      />
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-300 w-full pb-4">
      {/* HEADER SECTION */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
            <Package size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold not-italic text-[#1E293B] tracking-[-0.015em] leading-tight">
              Módulo de Produtos
            </h1>
            <p className="text-[12px] font-medium text-[#64748B] mt-0.5 tabular-nums">
              {filteredProducts.length} {filteredProducts.length === 1 ? "item ativo" : "itens ativos"}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <div className="relative w-full sm:w-64 md:w-72">
            <Search
              size={16}
              strokeWidth={1.75}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
            />
            <input
              type="text"
              placeholder="Buscar por nome, código ou categoria..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="admin-product-search w-full h-[42px] pl-9 pr-3 rounded-[10px] text-[13px] text-[#1E293B] placeholder:text-[#94A3B8] outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => setIsClassificationManagerOpen(true)}
            className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <FolderTree size={16} strokeWidth={1.85} />
            <span>Classificações</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingProduct(null);
              setIsFormOpen(true);
            }}
            className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <Plus size={16} strokeWidth={2} />
            <span>Novo cadastro</span>
          </button>
        </div>
      </div>

      {/* FILTER & SORT BAR */}
      <div className="flex flex-col 2xl:flex-row 2xl:items-center 2xl:justify-between gap-[8px] w-full">
        {/* Linha 1: Filtros de tipo e status */}
        <div className="flex flex-wrap items-center gap-[8px]">
          {[
            { id: "all", label: "Todos", icon: <Layers size={16} strokeWidth={1.75} /> },
            { id: "fabricado", label: "Fabricados", icon: <Settings size={16} strokeWidth={1.75} /> },
            { id: "revenda", label: "Revenda", icon: <Package size={16} strokeWidth={1.75} /> },
            { id: "kit", label: "Kits", icon: <Box size={16} strokeWidth={1.75} /> },
            { id: "active", label: "Ativos", icon: <CheckCircle2 size={16} strokeWidth={1.75} /> },
            { id: "inactive", label: "Inativos", icon: <XCircle size={16} strokeWidth={1.75} /> },
          ].map((f) => {
            const isActive =
              (f.id === "all" && filterType === "all" && filterStatus === "all") ||
              (f.id !== "all" && f.id === filterType) ||
              (f.id === "active" && filterStatus === "active") ||
              (f.id === "inactive" && filterStatus === "inactive");
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  if (f.id === "active" || f.id === "inactive") {
                    setFilterStatus(f.id);
                    setFilterType("all");
                  } else {
                    setFilterType(f.id);
                    setFilterStatus("all");
                  }
                }}
                className={`admin-filter-chip admin-btn-compact inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                  isActive ? "admin-filter-chip-active" : ""
                }`}
              >
                <span className="shrink-0 flex items-center">{f.icon}</span>
                <span>{f.label}</span>
              </button>
            );
          })}
        </div>

        {/* Linha 2: Visualização e Ordenação */}
        <div className="flex flex-wrap items-center gap-[8px]">
          <div
            className="admin-view-switch inline-flex items-center gap-1 shrink-0"
            role="group"
            aria-label="Alternar modo de visualização"
          >
            <button
              type="button"
              onClick={() => setViewMode("grid")}
              aria-label="Visualização em grade"
              aria-pressed={viewMode === "grid"}
              title="Visualização em grade"
              className={`admin-view-toggle-btn admin-btn-compact inline-flex items-center justify-center cursor-pointer ${
                viewMode === "grid" ? "admin-view-toggle-btn-active" : ""
              }`}
            >
              <LayoutGrid size={16} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              aria-label="Visualização em lista"
              aria-pressed={viewMode === "list"}
              title="Visualização em lista"
              className={`admin-view-toggle-btn admin-btn-compact inline-flex items-center justify-center cursor-pointer ${
                viewMode === "list" ? "admin-view-toggle-btn-active" : ""
              }`}
            >
              <ListIcon size={16} strokeWidth={1.75} />
            </button>
          </div>

          <div className="relative inline-flex items-center min-w-[200px] max-w-full">
            <ArrowUpDown
              size={16}
              strokeWidth={1.75}
              className="pointer-events-none absolute left-[12px] text-[#64748B] z-10"
            />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              aria-label="Ordenar produtos"
              className="admin-filter-select w-full appearance-none pl-[36px] pr-[34px] outline-none cursor-pointer"
            >
              <option value="name">Ordenar por nome</option>
              <option value="date">Data de cadastro</option>
              <option value="price">Preço</option>
              <option value="margin">Margem de lucro</option>
              <option value="best_sellers">Mais vendidos</option>
              <option value="last_update">Última atualização</option>
            </select>
            <ChevronDown
              size={16}
              strokeWidth={1.75}
              className="pointer-events-none absolute right-[10px] text-[#64748B]"
            />
          </div>
        </div>
      </div>

      {/* HIERARCHICAL CLASSIFICATION FILTER BAR (CATEGORIA > SUBCATEGORIA > TIPO) */}
      {categoryFilterOptions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 w-full">
          <div className="relative inline-flex items-center min-w-[180px]">
            <select
              value={filterCategoryId}
              onChange={(e) => {
                setFilterCategoryId(e.target.value);
                setFilterSubcategoryId("");
                setFilterProductTypeId("");
              }}
              aria-label="Filtrar por categoria"
              className="admin-filter-select w-full appearance-none pl-3 pr-8 outline-none cursor-pointer"
            >
              <option value="">Todas as categorias</option>
              {categoryFilterOptions.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                  {cat.active === false ? " (Inativa)" : ""}
                </option>
              ))}
            </select>
            <ChevronDown
              size={15}
              strokeWidth={1.75}
              className="pointer-events-none absolute right-[10px] text-[#64748B]"
            />
          </div>

          {filterCategoryId && subcategoryFilterOptions.length > 0 && (
            <div className="relative inline-flex items-center min-w-[180px]">
              <select
                value={filterSubcategoryId}
                onChange={(e) => {
                  setFilterSubcategoryId(e.target.value);
                  setFilterProductTypeId("");
                }}
                aria-label="Filtrar por subcategoria"
                className="admin-filter-select w-full appearance-none pl-3 pr-8 outline-none cursor-pointer"
              >
                <option value="">Todas as subcategorias</option>
                {subcategoryFilterOptions.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.name}
                    {sub.active === false ? " (Inativa)" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={15}
                strokeWidth={1.75}
                className="pointer-events-none absolute right-[10px] text-[#64748B]"
              />
            </div>
          )}

          {filterSubcategoryId && productTypeFilterOptions.length > 0 && (
            <div className="relative inline-flex items-center min-w-[160px]">
              <select
                value={filterProductTypeId}
                onChange={(e) => setFilterProductTypeId(e.target.value)}
                aria-label="Filtrar por tipo"
                className="admin-filter-select w-full appearance-none pl-3 pr-8 outline-none cursor-pointer"
              >
                <option value="">Todos os tipos</option>
                {productTypeFilterOptions.map((typ) => (
                  <option key={typ.id} value={typ.id}>
                    {typ.name}
                    {typ.active === false ? " (Inativo)" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={15}
                strokeWidth={1.75}
                className="pointer-events-none absolute right-[10px] text-[#64748B]"
              />
            </div>
          )}

          {(filterCategoryId || filterSubcategoryId || filterProductTypeId) && (
            <button
              type="button"
              onClick={() => {
                setFilterCategoryId("");
                setFilterSubcategoryId("");
                setFilterProductTypeId("");
              }}
              className="text-[12px] font-medium text-[#DB2777] hover:text-[#BE185D] px-2 py-1 cursor-pointer"
            >
              Limpar classificação
            </button>
          )}
        </div>
      )}

      {/* PRODUCTS DISPLAY */}
      {filteredProducts.length > 0 ? (
        viewMode === "grid" ? (
          <div className="space-y-4">
            <div className="admin-grid-cards">
              <AnimatePresence mode="popLayout">
                {paginatedProducts.map((product) => {
                  const cost = getDisplayProductCost(product);
                  const marginVal = product.retail_price ? ((product.retail_price - cost) / product.retail_price) * 100 : 0;
                  const variationIssues = getProductVariationInconsistencies(product);

                  return (
                    <motion.div
                      key={product.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.97 }}
                      onClick={() => handleOpenDetails(product)}
                      className="group admin-glass-surface rounded-[12px] overflow-hidden hover:border-slate-300 transition-all duration-200 cursor-pointer flex flex-col h-full relative"
                    >
                      {/* Status Badge */}
                      <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${product.isVisible !== false ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white'}`}>
                          {product.isVisible !== false ? 'Ativo' : 'Inativo'}
                        </span>
                        <span className="px-2 py-0.5 rounded-[8px] bg-white/95 border border-slate-200/80 text-[11px] font-medium text-[#1E293B]">
                          {product.type || 'fabricado'}
                        </span>
                      </div>

                      {/* Image Section */}
                      <div className="aspect-[4/3] relative overflow-hidden bg-slate-50 border-b border-slate-100">
                        <ImageWithFallback
                          src={product.main_image}
                          alt={product.product_name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 ease-out"
                        />
                      </div>

                      {/* Info Section */}
                      <div className="p-3 sm:p-4 flex flex-col flex-1 justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-medium text-[#64748B] truncate">
                              {resolveProductClassification(product, taxonomy).formattedPath || product.category || "Sem classificação"}
                            </span>
                            <span className="text-[11px] font-mono text-[#64748B] shrink-0">#{product.code}</span>
                          </div>
                          <h3 className="text-[14px] font-semibold text-[#1E293B] leading-snug group-hover:text-[#0F2C59] transition-colors line-clamp-1">
                            {product.product_name}
                          </h3>
                          {variationIssues.length > 0 && (
                            <p
                              title={variationIssues.map((i) => i.reason).join(" ")}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700"
                            >
                              <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                              <span className="truncate">
                                Variação incompleta ({variationIssues.map((i) => i.groupName).join(", ")})
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-2.5">
                          <div>
                            <p className="text-[12px] text-[#64748B]">Preço de venda</p>
                            <p className="text-[15px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(product.retail_price)}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[12px] text-[#64748B]">Margem</p>
                            <p className={`text-[14px] font-semibold tabular-nums ${marginVal > 40 ? 'text-emerald-600' : 'text-amber-600'}`}>
                              {Math.round(marginVal)}%
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                          <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#64748B]">
                            <TrendingUp size={15} />
                            <span className="tabular-nums">{(product as any).soldCount || 0} vendas</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingProduct(product);
                                setIsFormOpen(true);
                              }}
                              title="Editar produto"
                              className="w-8 h-8 rounded-[8px] admin-btn-secondary inline-flex items-center justify-center text-[#475569] cursor-pointer"
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setProductToDelete(product.id!);
                              }}
                              title="Excluir produto"
                              className="w-8 h-8 rounded-[8px] bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200/70 inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>

            {/* Pagination Controls */}
            <div className="admin-glass-surface rounded-[12px] p-3 flex flex-col sm:flex-row items-center justify-between gap-2.5">
              <div className="text-[12px] text-[#64748B] tabular-nums">
                Exibindo {((currentPage - 1) * rowsPerPage) + 1} - {Math.min(currentPage * rowsPerPage, filteredProducts.length)} de {filteredProducts.length}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={rowsPerPage}
                  onChange={(e) => {
                    setRowsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="admin-filter-select h-[36px] px-2.5 text-[12px]"
                >
                  {[10, 20, 50, 100].map(v => <option key={v} value={v}>{v} por página</option>)}
                </select>
                <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => p - 1)} className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] disabled:opacity-50 cursor-pointer">Anterior</button>
                <span className="text-[12px] font-semibold text-[#1E293B] tabular-nums px-1">{currentPage} / {Math.max(1, totalPages)}</span>
                <button disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => p + 1)} className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] disabled:opacity-50 cursor-pointer">Próximo</button>
              </div>
            </div>
          </div>
        ) : (
          <div className="admin-glass-surface rounded-[12px] overflow-hidden">
            {/* Mobile (< md) Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {paginatedProducts.map((product) => {
                const cost = getDisplayProductCost(product);
                const marginVal = product.retail_price ? ((product.retail_price - cost) / product.retail_price) * 100 : 0;
                const variationIssues = getProductVariationInconsistencies(product);
                return (
                  <div
                    key={product.id}
                    onClick={() => handleOpenDetails(product)}
                    className="p-3 flex flex-col gap-2.5 hover:bg-slate-50/70 transition-colors cursor-pointer"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-12 h-12 rounded-[10px] bg-slate-50 overflow-hidden border border-slate-200/80 shrink-0">
                        <ImageWithFallback src={product.main_image} alt={product.product_name} className="w-full h-full object-cover" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-mono text-[#64748B]">#{product.code}</span>
                          <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${product.isVisible !== false ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-rose-50 text-rose-700 border border-rose-200/70'}`}>
                            {product.isVisible !== false ? 'Ativo' : 'Inativo'}
                          </span>
                        </div>
                        <p className="text-[13px] font-semibold text-[#1E293B] truncate mt-0.5">{product.product_name}</p>
                        <p className="text-[12px] text-[#64748B] truncate">
                          {resolveProductClassification(product, taxonomy).formattedPath || product.category || "Sem classificação"}
                        </p>
                        {variationIssues.length > 0 && (
                          <p className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 mt-0.5">
                            <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                            <span className="truncate">
                              Variação sem opção ativa ({variationIssues.map((i) => i.groupName).join(", ")})
                            </span>
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center gap-3 text-[12px] tabular-nums">
                        <span className="font-semibold text-[#1E293B]">{formatCurrency(product.retail_price)}</span>
                        <span className={`font-semibold ${marginVal > 40 ? 'text-emerald-600' : 'text-amber-600'}`}>
                          {Math.round(marginVal)}% margem
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(product)}
                          title="Duplicar"
                          className="w-8 h-8 rounded-[8px] admin-btn-secondary inline-flex items-center justify-center text-[#64748B]"
                        >
                          <Copy size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEditingProduct(product); setIsFormOpen(true); }}
                          title="Editar"
                          className="w-8 h-8 rounded-[8px] admin-btn-secondary inline-flex items-center justify-center text-[#475569]"
                        >
                          <Edit size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setProductToDelete(product.id!)}
                          title="Excluir"
                          className="w-8 h-8 rounded-[8px] bg-rose-50 border border-rose-200/70 text-rose-600 inline-flex items-center justify-center"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop (>= md) Compact Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-200/80">
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Produto</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Tipo / Classificação</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Preço / Custo</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B]">Métricas</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B] text-center">Status</th>
                    <th className="px-4 py-3 text-[12px] font-semibold text-[#64748B] text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedProducts.map((product) => {
                    const cost = getDisplayProductCost(product);
                    const marginVal = product.retail_price ? ((product.retail_price - cost) / product.retail_price) * 100 : 0;
                    const variationIssues = getProductVariationInconsistencies(product);

                    return (
                      <tr
                        key={product.id}
                        onClick={() => handleOpenDetails(product)}
                        className="hover:bg-slate-50/70 transition-colors cursor-pointer group"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-[10px] bg-slate-50 overflow-hidden border border-slate-200/80 shrink-0">
                              <ImageWithFallback src={product.main_image} alt={product.product_name} className="w-full h-full object-cover" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-[11px] font-mono text-[#64748B]">#{product.code}</p>
                              <p className="text-[13px] font-semibold text-[#1E293B] truncate max-w-[240px]">{product.product_name}</p>
                              {variationIssues.length > 0 && (
                                <p
                                  title={variationIssues.map((i) => i.reason).join(" ")}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 mt-0.5"
                                >
                                  <AlertTriangle size={12} className="shrink-0 text-amber-600" />
                                  <span className="truncate max-w-[220px]">
                                    Variação incompleta: {variationIssues.map((i) => i.groupName).join(", ")}
                                  </span>
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-[13px] font-medium text-[#1E293B] capitalize">{product.type || 'Fabricado'}</p>
                          <p className="text-[12px] text-[#64748B] truncate max-w-[220px]">
                            {resolveProductClassification(product, taxonomy).formattedPath || product.category || "Sem classificação"}
                          </p>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          <p className="text-[13px] font-semibold text-[#1E293B]">{formatCurrency(product.retail_price)}</p>
                          <p className="text-[12px] text-[#64748B]">Custo: {formatCurrency(cost)}</p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`px-2 py-0.5 rounded-[8px] text-[12px] font-semibold tabular-nums ${marginVal > 40 ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-amber-50 text-amber-700 border border-amber-200/70'}`}>
                              {Math.round(marginVal)}% margem
                            </span>
                            <span className="text-[12px] text-[#64748B] tabular-nums">
                              {(product as any).soldCount || 0} vendas
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span className={`inline-flex px-2.5 py-0.5 rounded-[8px] text-[12px] font-semibold ${product.isVisible !== false ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-rose-50 text-rose-700 border border-rose-200/70'}`}>
                            {product.isVisible !== false ? 'Ativo' : 'Inativo'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); handleDuplicate(product); }}
                              title="Duplicar"
                              className="w-8 h-8 admin-btn-secondary rounded-[8px] text-[#64748B] hover:text-[#1E293B] inline-flex items-center justify-center cursor-pointer"
                            >
                              <Copy size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setEditingProduct(product); setIsFormOpen(true); }}
                              title="Editar"
                              className="w-8 h-8 admin-btn-secondary rounded-[8px] text-[#64748B] hover:text-[#1E293B] inline-flex items-center justify-center cursor-pointer"
                            >
                              <Edit size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setProductToDelete(product.id!); }}
                              title="Excluir"
                              className="w-8 h-8 bg-rose-50 border border-rose-200/70 rounded-[8px] text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 p-3 bg-white border-t border-slate-200/80">
              <div className="text-[12px] text-[#64748B] tabular-nums">
                Exibindo {((currentPage - 1) * rowsPerPage) + 1} - {Math.min(currentPage * rowsPerPage, filteredProducts.length)} de {filteredProducts.length}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={rowsPerPage}
                  onChange={(e) => {
                    setRowsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="admin-filter-select h-[36px] px-2.5 text-[12px]"
                >
                  {[10, 20, 50, 100].map(v => <option key={v} value={v}>{v} por página</option>)}
                </select>
                <button disabled={currentPage === 1} onClick={() => setCurrentPage(p => p - 1)} className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] disabled:opacity-50 cursor-pointer">Anterior</button>
                <span className="text-[12px] font-semibold text-[#1E293B] tabular-nums px-1">{currentPage} / {Math.max(1, totalPages)}</span>
                <button disabled={currentPage >= totalPages} onClick={() => setCurrentPage(p => p + 1)} className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] disabled:opacity-50 cursor-pointer">Próximo</button>
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="admin-glass-surface rounded-[12px] py-10 px-4 text-center">
          <div className="w-12 h-12 bg-slate-50 rounded-[10px] border border-slate-200/80 flex items-center justify-center mx-auto mb-3 text-[#64748B]">
            <AlertTriangle size={22} />
          </div>
          <h3 className="text-[16px] font-semibold text-[#1E293B]">Nenhum produto encontrado</h3>
          <p className="text-[13px] text-[#64748B] mt-1 max-w-sm mx-auto">Tente ajustar seus filtros ou busca para localizar o item desejado.</p>
          <button
            type="button"
            onClick={() => {
              setSearchTerm("");
              setFilterType("all");
              setFilterStatus("all");
              setFilterCategoryId("");
              setFilterSubcategoryId("");
              setFilterProductTypeId("");
            }}
            className="mt-4 admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
          >
            Limpar todos os filtros
          </button>
        </div>
      )}

      {/* DRAWERS & CONFIRMAÇÕES (CONSULTA / RESUMO) */}
      {activeProduct && (
        <ProductDetailsView
          product={activeProduct}
          insumos={insumos}
          equipments={equipments}
          onClose={() => setSelectedProduct(null)}
          onEdit={(p) => {
            setEditingProduct(p);
            setIsFormOpen(true);
            setSelectedProduct(null);
          }}
          onDuplicate={handleDuplicate}
          onStatusToggle={async (id, status) => {
            await onSaveProduct({ id, isVisible: status });
            setSelectedProduct(prev => prev ? { ...prev, isVisible: status } : null);
          }}
          orders={orders}
          auditLogs={auditLogs.filter(log => log.resourceId === activeProduct.id)}
          navigation={(() => {
            const currentIndex = filteredProducts.findIndex((item) => item.id === activeProduct.id);
            if (currentIndex === -1 || filteredProducts.length <= 1) return undefined;
            return {
              currentIndex,
              total: filteredProducts.length,
              hasPrev: currentIndex > 0,
              hasNext: currentIndex < filteredProducts.length - 1,
              onPrev: () => {
                if (currentIndex > 0) setSelectedProduct(filteredProducts[currentIndex - 1]);
              },
              onNext: () => {
                if (currentIndex < filteredProducts.length - 1) {
                  setSelectedProduct(filteredProducts[currentIndex + 1]);
                }
              },
              label: "Navegar entre produtos",
            };
          })()}
        />
      )}

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {productToDelete && (
          <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-[300] flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="admin-glass-surface rounded-[12px] p-4 sm:p-5 max-w-sm w-full text-center"
            >
              <div className="w-11 h-11 bg-rose-50 border border-rose-200/70 rounded-[10px] flex items-center justify-center text-rose-600 mx-auto mb-3">
                <Trash2 size={20} />
              </div>
              <h3 className="text-[16px] font-semibold text-[#1E293B] mb-1">Confirmar exclusão</h3>
              <p className="text-[13px] text-[#64748B] leading-relaxed mb-4">
                Tem certeza que deseja remover este produto? Esta ação não pode ser desfeita.
              </p>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setProductToDelete(null)}
                  className="flex-1 admin-btn-secondary h-[38px] rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await onDeleteProduct(productToDelete);
                      appToast("Produto desativado/excluído com sucesso!", "success");
                    } catch {
                      appToast("Erro ao excluir produto. Tente novamente.", "error");
                    } finally {
                      setProductToDelete(null);
                    }
                  }}
                  className="flex-1 h-[38px] bg-rose-600 hover:bg-rose-700 text-white rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer"
                >
                  Excluir
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
});
