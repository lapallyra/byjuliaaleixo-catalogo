import React, { useState, useEffect } from "react";
import { 
  X, 
  Box, 
  Tag, 
  Layers, 
  DollarSign, 
  TrendingUp, 
  History, 
  Package, 
  ShoppingCart, 
  AlertTriangle,
  Clock,
  Edit,
  Copy,
  Archive,
  ArrowUpRight,
  Calculator,
  ShieldCheck,
  ChevronRight,
  Sparkles,
  Wrench,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Product, Insumo, AuditLog, Order, CheckoutAddon, Equipment } from "../../types";
import { subscribeToAddons } from "../../services/firebaseService";
import {
  getAddonChargeModeLabel,
  getLinkedAddonsForProduct,
  normalizeAddonSourceType,
} from "../../utils/addons";
import { formatCurrency, formatCurrencyPerUnit } from "../../lib/currencyUtils";
import {
  formatLeadTimeTierRangeLabel,
  normalizeProductionLeadTimeTiers,
  resolveProductLeadTimeForQty,
} from "../../utils/productionLeadTime";
import { safeFormatISO } from "../../lib/dateUtils";
import {
  calculateInsumoLineCost,
  calculateProductCompositionBreakdown,
} from "../../lib/finance";
import {
  calculateProductEquipmentCosts,
  getEquipmentStatusMeta,
  getEquipmentUsageUnitMeta,
} from "../../utils/equipmentPricing";
import { asArray, asDateMs, asNumber, asString, asStringArray, safeToDate } from "../../utils/safeData";
import {
  formatUnitCost,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getUnitShortLabel,
  isManufacturedComponent,
} from "../../utils/insumoPricing";
import { useAuth } from "../AuthProvider";
import { resolveActorDisplayName } from "../../utils/actorDisplay";
import { getProductTotalCost, hydrateProductGallery } from "../../utils/productPricing";
import { getProductVariationInconsistencies } from "../../utils/productVariations";

interface ProductDetailsViewProps {
  product: Product;
  insumos: Insumo[];
  equipments?: Equipment[];
  orders: Order[];
  auditLogs: AuditLog[];
  onClose: () => void;
  onEdit: (product: Product) => void;
  onDuplicate: (product: Product) => void;
  onStatusToggle: (id: string, status: boolean) => Promise<void>;
}

export const ProductDetailsView: React.FC<ProductDetailsViewProps> = ({
  product,
  insumos,
  equipments = [],
  orders,
  auditLogs,
  onClose,
  onEdit,
  onDuplicate,
  onStatusToggle
}) => {
  const { adminUsers } = useAuth();
  const [activeTab, setActiveTab] = useState<"geral" | "producao" | "historico" | "vendas">("geral");
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);

  useEffect(() => {
    const unsub = subscribeToAddons((data) => {
      setAllAddons(asArray<CheckoutAddon>(data));
    });
    return () => unsub();
  }, []);

  const linkedAddons = getLinkedAddonsForProduct(product, allAddons, {
    onlyActive: false,
  });

  const safeInsumos = asArray<Insumo>(insumos);
  const safeOrders = asArray<Order>(orders);
  const safeAuditLogs = asArray<AuditLog>(auditLogs);
  const productInsumos = asArray<any>(product?.insumos);
  const productTags = asStringArray(product?.tags);
  const retailPrice = asNumber(product?.retail_price, 0);

  const productLogs = safeAuditLogs
    .filter((log) => log && log.resourceId === product?.id)
    .sort((a, b) => asDateMs(b?.timestamp) - asDateMs(a?.timestamp));

  const productOrders = safeOrders
    .filter((order) =>
      asArray<any>(order?.items).some(
        (item) => item && (item.id === product?.id || item.productId === product?.id)
      )
    )
    .sort((a, b) => asDateMs(b?.createdAt) - asDateMs(a?.createdAt));

  const compositionBreakdown = calculateProductCompositionBreakdown(product, safeInsumos);
  const manufacturingCost = compositionBreakdown.manufacturingCost;
  const linkedEquipmentsList = asArray<any>(product?.linkedEquipments);
  const eqCosts = calculateProductEquipmentCosts(linkedEquipmentsList, equipments);
  const equipmentWearCost =
    linkedEquipmentsList.length > 0 && equipments.length > 0
      ? eqCosts.wearCost
      : Math.max(0, asNumber(product?.equipmentWearCost, eqCosts.wearCost));
  const equipmentMaintenanceCost =
    linkedEquipmentsList.length > 0 && equipments.length > 0
      ? eqCosts.maintenanceCost
      : Math.max(0, asNumber(product?.equipmentMaintenanceCost, eqCosts.maintenanceCost));
  const additionalCosts = Math.max(0, asNumber(product?.additionalCosts, 0));
  const laborCost = Math.max(0, asNumber(product?.laborCost, 0));
  const cost = getProductTotalCost(product, manufacturingCost, {
    equipmentWearCost,
    equipmentMaintenanceCost,
  });
  const profit = retailPrice - cost;
  const margin = retailPrice > 0 ? (profit / retailPrice) * 100 : 0;
  const galleryState = hydrateProductGallery(product);
  const allGalleryImages = [galleryState.mainImage, ...galleryState.detailImages].filter(Boolean);

  const totalSold = productOrders.reduce((acc, order) => {
    const item = asArray<any>(order?.items).find(
      (i) => i && (i.id === product?.id || i.productId === product?.id)
    );
    return acc + asNumber(item?.quantity, 0);
  }, 0);

  const totalRevenue = productOrders.reduce((acc, order) => {
    const item = asArray<any>(order?.items).find(
      (i) => i && (i.id === product?.id || i.productId === product?.id)
    );
    return acc + asNumber(item?.retail_price ?? item?.unit_price, 0) * asNumber(item?.quantity, 0);
  }, 0);

  const totalProfit = totalRevenue - cost * totalSold;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-end bg-slate-950/40 backdrop-blur-xs animate-in fade-in duration-200">
      <motion.div
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 260 }}
        className="w-full max-w-4xl h-full bg-[#F8FAFC] shadow-2xl flex flex-col relative overflow-hidden border-l border-slate-200/80"
      >
        {/* Top Action Bar */}
        <div className="bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shrink-0 z-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar detalhes"
              className="admin-btn-secondary w-[38px] h-[38px] rounded-[10px] inline-flex items-center justify-center text-[#475569] shrink-0 cursor-pointer"
            >
              <X size={16} />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-mono text-[#64748B]">#{product.code}</span>
                <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${product.isVisible !== false ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' : 'bg-rose-50 text-rose-700 border border-rose-200/70'}`}>
                  {product.isVisible !== false ? 'Ativo' : 'Inativo'}
                </span>
              </div>
              <h1 className="text-[clamp(1.05rem,2vw,1.25rem)] font-semibold text-[#1E293B] truncate leading-tight">
                {product.product_name}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onEdit(product)}
              className="admin-btn-secondary h-[38px] px-3 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Edit size={15} /> Editar
            </button>
            <button
              type="button"
              onClick={() => onDuplicate(product)}
              className="admin-btn-secondary h-[38px] px-3 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy size={15} /> Duplicar
            </button>
            <button
              type="button"
              onClick={() => onStatusToggle(product.id, !(product.isVisible !== false))}
              className={`h-[38px] px-3 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                product.isVisible !== false
                  ? 'bg-rose-50 text-rose-700 border-rose-200/80 hover:bg-rose-100'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200/80 hover:bg-emerald-100'
              }`}
            >
              <Archive size={15} /> {product.isVisible !== false ? 'Desativar' : 'Ativar'}
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Product Summary Header */}
          <div className="bg-white border-b border-slate-200/80 p-3 sm:p-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3.5">
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-[12px] bg-slate-50 border border-slate-200/80 overflow-hidden shrink-0">
                {product.image ? (
                  <img src={product.image} alt={product.product_name} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[#94A3B8]">
                    <Box size={28} strokeWidth={1.5} />
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2.5 py-0.5 bg-slate-100 text-[#1E293B] text-[12px] font-medium rounded-[8px]">
                    {product.category || "Sem Categoria"}
                  </span>
                  {product.productType && (
                    <span className="px-2.5 py-0.5 bg-pink-50 text-[#BE185D] text-[12px] font-medium rounded-[8px] border border-pink-200/70">
                      {product.productType}
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-[#64748B]">
                  {[product.category, product.subcategory, product.productType].filter(Boolean).join(" › ") || "Linha padrão"}
                </p>
              </div>
            </div>
            {(() => {
              const variationIssues = getProductVariationInconsistencies(product);
              if (variationIssues.length === 0) return null;
              return (
                <div className="mt-3 rounded-[10px] border border-amber-200 bg-amber-50/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px] text-amber-900">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                    <span>
                      <strong>Inconsistência de variação:</strong>{" "}
                      {variationIssues.map((i) => i.reason).join(" ")}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(product)}
                    className="px-2.5 py-1 rounded-[8px] bg-white border border-amber-300 text-[11.5px] font-semibold text-[#0F2C59] hover:bg-amber-100/60 transition-colors cursor-pointer shrink-0"
                  >
                    Corrigir variação
                  </button>
                </div>
              );
            })()}
          </div>

          {/* Navigation Tabs */}
          <div className="bg-white/95 backdrop-blur-md border-b border-slate-200/80 px-3 sm:px-4 sticky top-0 z-40">
            <div
              role="tablist"
              className="admin-tabs-rail inline-flex gap-1 overflow-x-auto scrollbar-hide p-1 rounded-[12px] my-1.5 max-w-full"
            >
              {[
                { id: "geral", label: "Visão Geral", icon: <Layers size={15} /> },
                { id: "producao", label: "Produção & Custos", icon: <Calculator size={15} /> },
                { id: "vendas", label: "Vendas & Performance", icon: <TrendingUp size={15} /> },
                { id: "historico", label: "Rastreabilidade", icon: <History size={15} /> }
              ].map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    data-admin-selected={isActive ? "true" : undefined}
                    onClick={() => setActiveTab(tab.id as any)}
                    className={`admin-btn-compact h-[36px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'admin-tab-item-active text-[#0F2C59]'
                        : 'admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]'
                    }`}
                  >
                    {tab.icon}
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab Panels */}
          <div className="p-3 sm:p-4 space-y-4">
            <AnimatePresence mode="wait">
              {activeTab === "geral" && (
                <motion.div
                  key="geral"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="space-y-4"
                >
                  {/* KPI Row */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="admin-glass-surface p-3 rounded-[12px] flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between">
                        <div className="w-8 h-8 rounded-[8px] bg-slate-50 border border-slate-200/70 flex items-center justify-center text-[#0F2C59]">
                          <DollarSign size={16} />
                        </div>
                        <span className="text-[12px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-[8px] tabular-nums">
                          Margem: {Math.round(margin)}%
                        </span>
                      </div>
                      <div>
                        <span className="text-[12px] text-[#64748B] block">Preço de venda</span>
                        <span className="text-[18px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(product.retail_price || 0)}</span>
                      </div>
                    </div>

                    <div className="admin-glass-surface p-3 rounded-[12px] flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between">
                        <div className="w-8 h-8 rounded-[8px] bg-slate-50 border border-slate-200/70 flex items-center justify-center text-[#0F2C59]">
                          <Calculator size={16} />
                        </div>
                        <span className="text-[12px] font-semibold text-rose-700 bg-rose-50 border border-rose-200/70 px-2 py-0.5 rounded-[8px] tabular-nums">
                          Fator: {(retailPrice / (cost || 1)).toFixed(1)}x
                        </span>
                      </div>
                      <div>
                        <span className="text-[12px] text-[#64748B] block">Custo produção</span>
                        <span className="text-[18px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(cost)}</span>
                      </div>
                    </div>

                    <div className="admin-glass-surface p-3 rounded-[12px] flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between">
                        <div className="w-8 h-8 rounded-[8px] bg-slate-50 border border-slate-200/70 flex items-center justify-center text-[#0F2C59]">
                          <Package size={16} />
                        </div>
                        <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-[8px] tabular-nums ${product.stock && product.stock <= 5 ? 'bg-rose-50 text-rose-700 border border-rose-200/70' : 'bg-slate-100 text-[#1E293B]'}`}>
                          Mín: {product.minStock || 0}
                        </span>
                      </div>
                      <div>
                        <span className="text-[12px] text-[#64748B] block">Estoque atual</span>
                        <span className="text-[18px] font-semibold text-[#1E293B] tabular-nums">{product.stock || 0} un</span>
                      </div>
                    </div>

                    <div className="admin-glass-surface p-3 rounded-[12px] flex flex-col justify-between gap-2.5">
                      <div className="flex items-center justify-between">
                        <div className="w-8 h-8 rounded-[8px] bg-slate-50 border border-slate-200/70 flex items-center justify-center text-[#0F2C59]">
                          <Clock size={16} />
                        </div>
                      </div>
                      <div>
                        <span className="text-[12px] text-[#64748B] block">Tempo de produção</span>
                        {(() => {
                          const tiers = normalizeProductionLeadTimeTiers(product.productionLeadTimeTiers);
                          if (tiers.length > 0) {
                            const firstLabel = resolveProductLeadTimeForQty(product, 1).label;
                            return (
                              <>
                                <span className="text-[16px] font-semibold text-[#1E293B] block leading-tight">
                                  {firstLabel}
                                </span>
                                <span className="text-[12px] text-[#64748B] mt-0.5 block truncate">
                                  {tiers.length} faixa(s):{" "}
                                  {tiers
                                    .slice(0, 2)
                                    .map((t, idx) =>
                                      `${formatLeadTimeTierRangeLabel(t, idx > 0 ? tiers[idx - 1].maxQuantity : null)} ${t.days}d`
                                    )
                                    .join(" · ")}
                                </span>
                              </>
                            );
                          }
                          return (
                            <span className="text-[16px] font-semibold text-[#1E293B]">
                              {resolveProductLeadTimeForQty(product, 1).label}
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  {/* Details Sections */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                      <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 whitespace-nowrap">
                        Informações de mercado
                      </h2>
                      <div className="space-y-2 text-[13px]">
                        <div className="flex justify-between items-center py-1.5 border-b border-slate-100">
                          <span className="text-[#64748B]">Marca</span>
                          <span className="font-semibold text-[#1E293B]">{product.brand || "Própria"}</span>
                        </div>
                        <div className="flex justify-between items-center py-1.5 border-b border-slate-100">
                          <span className="text-[#64748B]">Exclusivo</span>
                          <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-[8px] ${product.isExclusive ? 'bg-purple-50 text-purple-700' : 'bg-slate-100 text-[#64748B]'}`}>{product.isExclusive ? 'Sim' : 'Não'}</span>
                        </div>
                        <div className="flex justify-between items-center py-1.5 border-b border-slate-100">
                          <span className="text-[#64748B]">Destaque</span>
                          <span className={`text-[12px] font-semibold px-2 py-0.5 rounded-[8px] ${product.isFeatured ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-[#64748B]'}`}>{product.isFeatured ? 'Sim' : 'Não'}</span>
                        </div>
                        <div className="pt-1 space-y-1.5">
                          <span className="text-[12px] font-medium text-[#64748B] block">Tags de busca</span>
                          <div className="flex flex-wrap gap-1.5">
                            {productTags.length > 0 ? (
                              productTags.map((tag) => (
                                <span key={tag} className="px-2.5 py-1 bg-slate-50 border border-slate-200/80 text-[12px] font-medium text-[#1E293B] rounded-[8px]">
                                  {tag}
                                </span>
                              ))
                            ) : (
                              <span className="text-[12px] text-[#94A3B8]">Nenhuma tag cadastrada</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                      <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 whitespace-nowrap">
                        Posicionamento Web (SEO)
                      </h2>
                      <div className="space-y-2.5 text-[13px]">
                        <div>
                          <span className="text-[12px] text-[#64748B] block">SEO Title</span>
                          <p className="font-semibold text-[#1E293B] truncate">{product.seoTitle || product.product_name}</p>
                        </div>
                        <div>
                          <span className="text-[12px] text-[#64748B] block">URL Slug</span>
                          <p className="font-mono text-[12px] text-[#0F2C59] break-all">/produtos/{product.slug || "---"}</p>
                        </div>
                        <div>
                          <span className="text-[12px] text-[#64748B] block">SEO Keywords</span>
                          <p className="text-[12px] text-[#475569] leading-relaxed">{product.seoKeywords || "Não informado"}</p>
                        </div>
                        <div className="pt-2 border-t border-slate-100 flex items-center gap-2 text-emerald-700">
                          <ShieldCheck size={16} />
                          <span className="text-[12px] font-semibold">Indexação otimizada</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {allGalleryImages.length > 0 && (
                    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                      <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 whitespace-nowrap">
                        Galeria do produto ({allGalleryImages.length})
                      </h2>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                        {allGalleryImages.map((imgUrl, idx) => (
                          <div
                            key={`${imgUrl}-${idx}`}
                            className="relative aspect-square rounded-[10px] overflow-hidden border border-slate-200/80 bg-white"
                          >
                            <img src={imgUrl} alt={`${product.product_name} ${idx + 1}`} className="w-full h-full object-cover" />
                            {idx === 0 && (
                              <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded-[6px] bg-[#0F2C59]/90 text-white text-[10px] font-semibold">
                                Principal
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {(asNumber(product.weight, 0) > 0 ||
                    asNumber(product.dimensions?.height, 0) > 0 ||
                    asNumber(product.dimensions?.width, 0) > 0 ||
                    asNumber(product.dimensions?.length, 0) > 0 ||
                    Boolean(product.shippingNotes)) && (
                    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                      <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 whitespace-nowrap">
                        Frete e embalagem
                      </h2>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
                        <div>
                          <span className="text-[12px] text-[#64748B] block">Peso</span>
                          <span className="font-semibold text-[#1E293B] tabular-nums">{asNumber(product.weight, 0)} g</span>
                        </div>
                        <div>
                          <span className="text-[12px] text-[#64748B] block">Altura</span>
                          <span className="font-semibold text-[#1E293B] tabular-nums">{asNumber(product.dimensions?.height, 0)} cm</span>
                        </div>
                        <div>
                          <span className="text-[12px] text-[#64748B] block">Largura</span>
                          <span className="font-semibold text-[#1E293B] tabular-nums">{asNumber(product.dimensions?.width, 0)} cm</span>
                        </div>
                        <div>
                          <span className="text-[12px] text-[#64748B] block">Comprimento</span>
                          <span className="font-semibold text-[#1E293B] tabular-nums">{asNumber(product.dimensions?.length, 0)} cm</span>
                        </div>
                      </div>
                      {product.shippingNotes && (
                        <p className="text-[13px] text-[#475569] leading-relaxed pt-2 border-t border-slate-100 whitespace-pre-wrap">
                          {product.shippingNotes}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
                    <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 whitespace-nowrap">
                      Descrição estratégica
                    </h2>
                    <p className="text-[13px] text-[#334155] leading-relaxed whitespace-pre-wrap">
                      {product.description || "Nenhuma descrição detalhada informada para este item."}
                    </p>
                  </div>
                </motion.div>
              )}

              {activeTab === "producao" && (
                <motion.div
                  key="producao"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 admin-glass-surface rounded-[12px] overflow-hidden">
                      <div className="p-3 sm:p-4 border-b border-slate-200/80 flex items-center justify-between gap-2">
                        <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                          Ficha técnica integrada
                        </h2>
                        <span className="text-[13px] font-semibold text-[#0F2C59] tabular-nums">
                          Total: {formatCurrency(cost)}
                        </span>
                      </div>

                      {/* Mobile (< md) Card Fallback */}
                      <div className="md:hidden divide-y divide-slate-100">
                        {productInsumos.length > 0 ? (
                          productInsumos.map((item, idx) => {
                            const insumo = safeInsumos.find((i) => i?.id === item?.insumoId);
                            const itemQty = asNumber(item?.quantity, 0);
                            const itemSubtotal = calculateInsumoLineCost(item, insumo, safeInsumos);
                            const unitCostVal = getEffectiveInsumoUnitCost(insumo, safeInsumos);
                            const unitLabel = getUnitShortLabel(item?.unit || insumo?.unit);
                            const baseUnitLabel = getUnitShortLabel(insumo?.unit || item?.unit);
                            return (
                              <div key={idx} className="p-3 space-y-1">
                                <div className="flex items-start justify-between gap-2">
                                  <span className="text-[13px] font-semibold text-[#1E293B]">{insumo?.name || "Insumo não encontrado"}</span>
                                  <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(itemSubtotal)}</span>
                                </div>
                                <div className="flex items-center justify-between text-[12px] text-[#64748B] tabular-nums">
                                  <span>{itemQty} {unitLabel}</span>
                                  <span>
                                    {formatCurrencyPerUnit(unitCostVal, baseUnitLabel)}
                                    {unitLabel !== baseUnitLabel ? " (conv.)" : ""}
                                  </span>
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <div className="p-6 text-center text-[13px] text-[#64748B]">Nenhuma composição definida</div>
                        )}
                      </div>

                      {/* Desktop Table */}
                      <div className="hidden md:block overflow-x-auto">
                        <table className="w-full text-left">
                          <thead>
                            <tr className="bg-slate-50/80 border-b border-slate-200/80">
                              <th className="px-3.5 py-2.5 text-[12px] font-semibold text-[#64748B]">Insumo / Componente</th>
                              <th className="px-3.5 py-2.5 text-[12px] font-semibold text-[#64748B] text-center">Quantidade</th>
                              <th className="px-3.5 py-2.5 text-[12px] font-semibold text-[#64748B] text-right">Custo unit.</th>
                              <th className="px-3.5 py-2.5 text-[12px] font-semibold text-[#64748B] text-right">Subtotal</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {productInsumos.length > 0 ? (
                              productInsumos.map((item, idx) => {
                                const insumo = safeInsumos.find((i) => i?.id === item?.insumoId);
                                const itemQty = asNumber(item?.quantity, 0);
                                const itemSubtotal = calculateInsumoLineCost(item, insumo, safeInsumos);
                                const unitCostVal = getEffectiveInsumoUnitCost(insumo, safeInsumos);
                                const unitLabel = getUnitShortLabel(item?.unit || insumo?.unit);
                                const isMfg = isManufacturedComponent(insumo);
                                const prodMode = getComponentProductionMode(insumo);
                                return (
                                  <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                                    <td className="px-3.5 py-2.5">
                                      <div className="flex flex-col">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="text-[13px] font-medium text-[#1E293B]">{insumo?.name || "Insumo não encontrado"}</span>
                                          {insumo?.code && (
                                            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-[#64748B]">
                                              {insumo.code}
                                            </span>
                                          )}
                                          {isMfg && (
                                            <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                                              {prodMode === "sob_encomenda" ? "Sob encomenda" : "Fabricado"}
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-[12px] text-[#64748B]">
                                          {[insumo?.category, insumo?.subcategory].filter(Boolean).join(" › ")}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="px-3.5 py-2.5 text-center">
                                      <span className="text-[12px] font-semibold text-[#1E293B] bg-slate-100 px-2 py-0.5 rounded-[8px] tabular-nums">
                                        {itemQty} {unitLabel}
                                      </span>
                                    </td>
                                    <td className="px-3.5 py-2.5 text-right text-[12px] text-[#64748B] font-mono tabular-nums">
                                      {formatCurrencyPerUnit(unitCostVal, getUnitShortLabel(insumo?.unit || unitLabel))}
                                      {unitLabel !== getUnitShortLabel(insumo?.unit || unitLabel) ? (
                                        <span className="block text-[11px] text-[#94A3B8]">
                                          convertido de {unitLabel}
                                        </span>
                                      ) : null}
                                    </td>
                                    <td className="px-3.5 py-2.5 text-right text-[13px] font-semibold text-[#1E293B] tabular-nums">
                                      {formatCurrency(itemSubtotal)}
                                    </td>
                                  </tr>
                                );
                              })
                            ) : (
                              <tr>
                                <td colSpan={4} className="px-4 py-8 text-center text-[#64748B]">
                                  <div className="flex flex-col items-center gap-2">
                                    <AlertTriangle size={22} />
                                    <span className="text-[13px]">Nenhuma composição definida</span>
                                  </div>
                                </td>
                              </tr>
                            )}
                          </tbody>
                          <tfoot className="bg-slate-50 border-t border-slate-200/80">
                            <tr>
                              <td colSpan={3} className="px-3.5 py-3 text-[13px] font-semibold text-[#1E293B]">Custo total de materiais e operação</td>
                              <td className="px-3.5 py-3 text-right text-[15px] font-semibold text-[#0F2C59] tabular-nums">{formatCurrency(cost)}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>

                      {eqCosts.lines.length > 0 && (
                        <div className="border-t border-slate-200/80 p-3 sm:p-4 space-y-2.5 bg-slate-50/40">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-[13.5px] font-semibold text-[#0F2C59]">
                              Equipamentos vinculados ({eqCosts.lines.length})
                            </h3>
                            <span className="text-[12px] font-semibold text-[#0F2C59] tabular-nums">
                              Desgaste + Manut.: {formatCurrency(equipmentWearCost + equipmentMaintenanceCost)}
                            </span>
                          </div>
                          <div className="space-y-2">
                            {eqCosts.lines.map((line) => {
                              const eqObj = equipments.find((e) => e.id === line.equipmentId);
                              const statusMeta = getEquipmentStatusMeta(eqObj?.status || "disponivel");
                              const unitMeta = getEquipmentUsageUnitMeta(line.usageUnit);
                              return (
                                <div
                                  key={line.equipmentId}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-[10px] border border-slate-200/80 bg-white px-3 py-2 text-[12px]"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="font-semibold text-[#1E293B] truncate">{line.equipmentName}</span>
                                      {line.equipmentCode && (
                                        <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 text-[#64748B]">
                                          {line.equipmentCode}
                                        </span>
                                      )}
                                      {eqObj && eqObj.status !== "disponivel" && (
                                        <span className={`text-[10.5px] font-semibold px-1.5 py-0.5 rounded border ${statusMeta.badgeClass}`}>
                                          {statusMeta.label}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[#64748B] tabular-nums mt-0.5">
                                      Uso: {line.usageQuantity} {unitMeta.shortLabel}{" "}
                                      {line.usageMode === "per_batch" ? `(lote de ${line.batchSize} un. → ${line.effectiveUsagePerUnit}/un.)` : "por unidade"}
                                    </p>
                                  </div>
                                  <div className="text-right tabular-nums shrink-0">
                                    <p className="font-semibold text-[#0F2C59]">
                                      {formatCurrency(line.totalCostPerProductUnit)}/un.
                                    </p>
                                    <p className="text-[11px] text-[#64748B]">
                                      Desg. {formatCurrency(line.wearCostPerProductUnit)} + Manut. {formatCurrency(line.maintenanceCostPerProductUnit)}
                                    </p>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                      <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 whitespace-nowrap">
                        Lucratividade
                      </h2>
                      <div className="space-y-2 text-[13px]">
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>Preço de venda</span>
                          <span className="font-semibold text-[#1E293B] tabular-nums">{formatCurrency(product.retail_price || 0)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>Custo dos insumos (-)</span>
                          <span className="tabular-nums">{formatCurrency(compositionBreakdown.insumosCost)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>Custo dos componentes (-)</span>
                          <span className="tabular-nums">{formatCurrency(compositionBreakdown.componentesCost)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>Desgaste dos equipamentos (-)</span>
                          <span className="tabular-nums">{formatCurrency(equipmentWearCost)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>Manutenção dos equipamentos (-)</span>
                          <span className="tabular-nums">{formatCurrency(equipmentMaintenanceCost)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>
                            Mão de obra por minuto (-)
                            {product.laborMinutes ? ` (${product.laborMinutes} min${product.laborMode === "per_batch" ? `/${product.laborBatchSize || 1}` : ""})` : ""}
                          </span>
                          <span className="tabular-nums">{formatCurrency(laborCost)}</span>
                        </div>
                        <div className="flex justify-between items-center text-[#64748B]">
                          <span>Custos complementares (-)</span>
                          <span className="tabular-nums">{formatCurrency(additionalCosts)}</span>
                        </div>
                        <div className="flex justify-between items-center text-rose-600 font-medium">
                          <span>Custo total de produção (-)</span>
                          <span className="tabular-nums">{formatCurrency(cost)}</span>
                        </div>
                        <div className="pt-2.5 border-t border-slate-100 flex justify-between items-center">
                          <span className="font-semibold text-[#1E293B]">Lucro bruto un.</span>
                          <span className={`text-[16px] font-semibold tabular-nums ${profit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{formatCurrency(profit)}</span>
                        </div>
                      </div>

                      {linkedAddons.length > 0 && (
                        <div className="pt-2.5 border-t border-slate-100 space-y-2">
                          <h4 className="text-[13px] font-semibold text-[#1E293B] flex items-center gap-1.5">
                            <Sparkles size={14} className="text-[#A88334]" /> Adicionais disponíveis ({linkedAddons.length})
                          </h4>
                          <div className="space-y-1.5">
                            {linkedAddons.map((addon) => {
                              const isStock = normalizeAddonSourceType(addon) === "stock";
                              return (
                                <div
                                  key={addon.id}
                                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] bg-slate-50 border border-slate-200/80 text-[12px]"
                                >
                                  <div className="min-w-0">
                                    <p className="font-semibold text-[#1E293B] truncate flex items-center gap-1">
                                      {isStock ? <Package size={12} className="text-[#0F2C59]" /> : <Wrench size={12} className="text-[#A88334]" />}
                                      {addon.name}
                                      {addon.active === false && (
                                        <span className="text-[11px] text-rose-600">(Inativo)</span>
                                      )}
                                    </p>
                                    <p className="text-[11px] text-[#64748B]">
                                      {isStock ? (addon.sourceCode || "Estoque") : "Serviço"} • {getAddonChargeModeLabel(addon.chargeMode, true)}
                                    </p>
                                  </div>
                                  <span className="font-semibold text-[#0F2C59] shrink-0 tabular-nums">
                                    {formatCurrency(addon.price)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div className="p-3 bg-emerald-50/70 rounded-[10px] border border-emerald-200/70 space-y-1.5">
                        <div className="flex justify-between items-center text-[12px]">
                          <span className="font-semibold text-emerald-800">Markup atual</span>
                          <span className="font-semibold text-emerald-800 tabular-nums">{(retailPrice / (cost || 1)).toFixed(2)}x</span>
                        </div>
                        <div className="w-full bg-emerald-100 rounded-full h-1.5">
                          <div className="bg-emerald-600 h-1.5 rounded-full" style={{ width: `${Math.max(0, Math.min(margin, 100))}%` }} />
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-100 space-y-2">
                        <h4 className="text-[12px] font-semibold text-[#64748B]">Preços sugeridos</h4>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/80">
                            <span className="text-[11px] text-[#64748B] block">Margem 40%</span>
                            <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(cost / 0.6)}</span>
                          </div>
                          <div className="p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/80">
                            <span className="text-[11px] text-[#64748B] block">Margem 50%</span>
                            <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(cost / 0.5)}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}

              {activeTab === "vendas" && (
                <motion.div
                  key="vendas"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="space-y-4"
                >
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[12px] text-[#64748B]">Volume de vendas</span>
                        <ShoppingCart className="text-[#0F2C59]" size={16} />
                      </div>
                      <div className="text-[20px] font-semibold text-[#1E293B] tabular-nums">
                        {totalSold} <span className="text-[12px] font-normal text-[#64748B]">unidades</span>
                      </div>
                    </div>

                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[12px] text-[#64748B]">Receita gerada</span>
                        <TrendingUp className="text-emerald-600" size={16} />
                      </div>
                      <div className="text-[20px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(totalRevenue)}</div>
                    </div>

                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[12px] text-[#64748B]">Lucro acumulado</span>
                        <Calculator className="text-indigo-600" size={16} />
                      </div>
                      <div className="text-[20px] font-semibold text-[#1E293B] tabular-nums">{formatCurrency(totalProfit)}</div>
                    </div>
                  </div>

                  <div className="admin-glass-surface rounded-[12px] overflow-hidden">
                    <div className="p-3 sm:p-4 border-b border-slate-200/80">
                      <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                        Últimos pedidos com este produto
                      </h2>
                    </div>

                    {/* Mobile (< md) Card List */}
                    <div className="md:hidden divide-y divide-slate-100">
                      {productOrders.length > 0 ? (
                        productOrders.slice(0, 10).map((order) => {
                          const item = asArray<any>(order?.items).find((i) => i && (i.id === product?.id || i.productId === product?.id));
                          return (
                            <div key={order.id} className="p-3 flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-[#1E293B] truncate">
                                  #{order.code} · {order.customerName}
                                </p>
                                <p className="text-[12px] text-[#64748B] tabular-nums">
                                  {safeFormatISO(order.createdAt, "dd/MM/yyyy")} · {item?.quantity} un
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  window.dispatchEvent(new CustomEvent('edit-order', { detail: order.id }));
                                }}
                                title="Abrir pedido"
                                className="admin-btn-secondary w-[38px] h-[38px] rounded-[10px] inline-flex items-center justify-center shrink-0 cursor-pointer"
                              >
                                <ChevronRight size={16} />
                              </button>
                            </div>
                          );
                        })
                      ) : (
                        <div className="p-6 text-center text-[13px] text-[#64748B]">Nenhuma venda registrada ainda</div>
                      )}
                    </div>

                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left">
                        <thead>
                          <tr className="bg-slate-50/80 border-b border-slate-200/80">
                            <th className="px-4 py-2.5 text-[12px] font-semibold text-[#64748B]">Pedido</th>
                            <th className="px-4 py-2.5 text-[12px] font-semibold text-[#64748B]">Cliente</th>
                            <th className="px-4 py-2.5 text-[12px] font-semibold text-[#64748B] text-center">Data</th>
                            <th className="px-4 py-2.5 text-[12px] font-semibold text-[#64748B] text-center">Qtd</th>
                            <th className="px-4 py-2.5 text-[12px] font-semibold text-[#64748B] text-right">Ações</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {productOrders.length > 0 ? (
                            productOrders.slice(0, 10).map((order) => {
                              const item = asArray<any>(order?.items).find((i) => i && (i.id === product?.id || i.productId === product?.id));
                              return (
                                <tr key={order.id} className="hover:bg-slate-50/70 transition-colors">
                                  <td className="px-4 py-2.5 text-[13px] font-semibold text-[#1E293B] font-mono">#{order.code}</td>
                                  <td className="px-4 py-2.5 text-[13px] font-medium text-[#1E293B]">{order.customerName}</td>
                                  <td className="px-4 py-2.5 text-center text-[12px] text-[#64748B] tabular-nums">
                                    {safeFormatISO(order.createdAt, "dd/MM/yyyy")}
                                  </td>
                                  <td className="px-4 py-2.5 text-center">
                                    <span className="text-[12px] font-semibold text-[#1E293B] bg-slate-100 px-2 py-0.5 rounded-[8px] tabular-nums">
                                      {item?.quantity} un
                                    </span>
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        window.dispatchEvent(new CustomEvent('edit-order', { detail: order.id }));
                                      }}
                                      title="Abrir pedido"
                                      className="admin-btn-secondary w-8 h-8 rounded-[8px] inline-flex items-center justify-center text-[#475569] cursor-pointer"
                                    >
                                      <ChevronRight size={15} />
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          ) : (
                            <tr>
                              <td colSpan={5} className="px-4 py-8 text-center text-[13px] text-[#64748B]">
                                Nenhuma venda registrada ainda
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </motion.div>
              )}

              {activeTab === "historico" && (
                <motion.div
                  key="historico"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="space-y-3"
                >
                  {productLogs.length > 0 ? (
                    productLogs.map((log, idx) => {
                      const logDate = safeToDate(log?.timestamp) || new Date();
                      const logChanges = asArray<any>(log?.details?.changes);
                      return (
                        <div key={idx} className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                          <div className="flex flex-wrap justify-between items-start gap-2">
                            <div>
                              <div className="flex items-center gap-2 mb-1">
                                <span className={`px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${
                                  log.action === 'Criação' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70' :
                                  log.action === 'Exclusão Lógica' ? 'bg-rose-50 text-rose-700 border border-rose-200/70' :
                                  'bg-indigo-50 text-indigo-700 border border-indigo-200/70'
                                }`}>
                                  {log.action || "Registro"}
                                </span>
                                <span className="text-[12px] text-[#64748B] tabular-nums">
                                  {safeFormatISO(logDate, "dd/MM/yyyy HH:mm")}
                                </span>
                              </div>
                              <h4 className="text-[14px] font-semibold text-[#1E293B] flex items-center gap-1.5">
                                <ArrowUpRight size={14} className="text-[#64748B]" />
                                {log.resourceName || product.product_name}
                              </h4>
                            </div>

                            <div className="text-right">
                              <span className="text-[11px] text-[#64748B] block">Responsável</span>
                              <span className="text-[12px] font-semibold text-[#1E293B]">
                                {resolveActorDisplayName(log.user?.name, {
                                  actorType: log.user?.uid === "system" ? "system" : "admin",
                                  uid: log.user?.uid,
                                  email: log.user?.email,
                                  adminDirectory: adminUsers,
                                  fallback: log.user?.uid === "system" ? "Sistema" : "Administrador",
                                })}
                              </span>
                            </div>
                          </div>

                          {logChanges.length > 0 && (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                              {logChanges.map((change: any, cidx: number) => (
                                <div key={cidx} className="p-2.5 bg-slate-50 rounded-[10px] border border-slate-200/70">
                                  <span className="text-[11px] font-semibold text-[#64748B] mb-1 block">{change.field}</span>
                                  <div className="flex items-center gap-1.5 text-[12px] overflow-hidden">
                                    <span className="text-rose-500 line-through truncate max-w-[90px]">{JSON.stringify(change.from)}</span>
                                    <ChevronRight size={12} className="text-[#94A3B8] shrink-0" />
                                    <span className="text-emerald-700 font-medium truncate">{JSON.stringify(change.to)}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}

                          {log.details?.observations && (
                            <div className="p-2.5 bg-amber-50/70 border border-amber-200/70 rounded-[10px] text-[12px] font-medium text-amber-800">
                              {log.details.observations}
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="admin-glass-surface rounded-[12px] py-10 text-center text-[#64748B]">
                      <History size={28} className="mx-auto mb-2 text-[#94A3B8]" />
                      <p className="text-[13px]">Nenhum histórico de alterações disponível</p>
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
