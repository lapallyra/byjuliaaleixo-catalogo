import React, { useState, useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Tag,
  Plus,
  Search,
  Filter,
  Trash2,
  Edit2,
  Copy,
  Archive,
  Eye,
  Check,
  X,
  Calendar,
  Sparkles,
  Percent,
  DollarSign,
  TrendingUp,
  AlertCircle,
  Users,
  ShoppingBag,
  Clock,
  Briefcase,
  ChevronRight,
  HelpCircle,
  CheckCircle2,
  XCircle,
  FolderOpen,
  ArrowRight
} from "lucide-react";
import { Coupon, CompanyId, Order, Product } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { AdminDrawer } from "./ui/AdminDrawer";
import {
  subscribeToCoupons,
  saveCoupon,
  deleteCoupon,
  subscribeToCollections
} from "../../services/firebaseService";
import { format, isAfter, isBefore, parseISO } from "date-fns";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { appConfirm, appToast } from "../AppDialogProvider";
import { NumericInput } from "../ui/NumericInput";

interface CouponsTabProps {
  companyId?: CompanyId;
  orders: Order[];
  products: Product[];
}

export const CouponsTab: React.FC<CouponsTabProps> = React.memo(({
  companyId: propCompanyId,
  orders,
  products
}) => {
  // Database Coupons
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [collections, setCollections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters & State
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<"all" | "active" | "inactive" | "archived" | "expired">("all");
  const [selectedType, setSelectedType] = useState<"all" | "percentage" | "fixed">("all");
  const [selectedScope, setSelectedScope] = useState<"all" | "products" | "categories" | "collections">("all");

  // Selected coupon for sidebar details
  const [selectedCoupon, setSelectedCoupon] = useState<Coupon | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [showFilters, setShowFilters] = useState(false);

  // Form State
  const [editingCoupon, setEditingCoupon] = useState<Partial<Coupon> | null>(null);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  // Subscriptions
  useEffect(() => {
    setLoading(true);
    const unsubCoupons = subscribeToCoupons((data) => {
      setCoupons(data);
      setLoading(false);
    });

    const unsubCol = subscribeToCollections((data) => {
      setCollections(data);
    });

    return () => {
      unsubCoupons();
      unsubCol();
    };
  }, []);

  // Extract unique categories from products
  const uniqueCategories = useMemo(() => {
    const cats = new Set<string>();
    products.forEach(p => {
      if (p.category) cats.add(p.category);
    });
    return Array.from(cats);
  }, [products]);

  // Helper to check if coupon is currently expired
  const isCouponExpired = (coupon: Coupon): boolean => {
    if (!coupon.endDate) return false;
    const end = parseISO(coupon.endDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return isBefore(end, today);
  };

  // Helper to check if coupon is near expiration (within 7 days)
  const isCouponNearExpiration = (coupon: Coupon): boolean => {
    if (!coupon.endDate) return false;
    const end = parseISO(coupon.endDate);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    const diffTime = end.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays >= 0 && diffDays <= 7;
  };

  // Helper to count uses and total discount granted for a coupon code
  const couponStats = useMemo(() => {
    const stats: Record<string, { uses: number; totalDiscount: number; uniqueClients: Set<string>; history: any[] }> = {};

    // Initialize stats for each coupon
    coupons.forEach(c => {
      stats[c.code.toUpperCase()] = {
        uses: 0,
        totalDiscount: 0,
        uniqueClients: new Set<string>(),
        history: []
      };
    });

    // Populate from orders
    orders.forEach(o => {
      if (o.couponCode) {
        const code = o.couponCode.toUpperCase();
        if (!stats[code]) {
          stats[code] = {
            uses: 0,
            totalDiscount: 0,
            uniqueClients: new Set<string>(),
            history: []
          };
        }
        
        const discountVal = o.discountAmount || 0;
        stats[code].uses += 1;
        stats[code].totalDiscount += discountVal;
        if (o.customerName) {
          stats[code].uniqueClients.add(o.customerName);
        }
        
        // Parse order date
        let oDate = new Date();
        if (o.createdAt) {
          if (typeof o.createdAt.toDate === "function") {
            oDate = o.createdAt.toDate();
          } else if (o.createdAt.seconds) {
            oDate = new Date(o.createdAt.seconds * 1000);
          } else {
            oDate = new Date(o.createdAt);
          }
        }

        stats[code].history.push({
          orderId: o.id,
          orderCode: o.code,
          clientName: o.customerName || "Anônimo",
          total: o.total,
          discount: discountVal,
          date: oDate
        });
      }
    });

    return stats;
  }, [coupons, orders]);

  // KPIs
  const kpis = useMemo(() => {
    const total = coupons.length;
    let active = 0;
    let expired = 0;
    let usedCount = 0;
    let totalDiscountGranted = 0;

    coupons.forEach(c => {
      const isExp = isCouponExpired(c);
      if (c.status === "active" && !isExp) {
        active++;
      } else if (isExp && c.status !== "archived") {
        expired++;
      }

      const cStat = couponStats[c.code.toUpperCase()];
      if (cStat) {
        usedCount += cStat.uses;
        totalDiscountGranted += cStat.totalDiscount;
      }
    });

    return {
      total,
      active,
      expired,
      usedCount,
      totalDiscountGranted
    };
  }, [coupons, couponStats]);

  // Filter and Search coupons
  const filteredCoupons = useMemo(() => {
    return coupons.filter(c => {
      // 1. Search term (Code, Name, Description)
      if (searchTerm) {
        const term = searchTerm.toLowerCase();
        const codeMatch = String(c?.code || "").toLowerCase().includes(term);
        const nameMatch = String(c?.name || "").toLowerCase().includes(term);
        const descMatch = String(c?.description || "").toLowerCase().includes(term);
        if (!codeMatch && !nameMatch && !descMatch) return false;
      }

      // 2. Status Filter
      const isExp = isCouponExpired(c);
      if (selectedStatus === "active") {
        if (c.status !== "active" || isExp) return false;
      } else if (selectedStatus === "inactive") {
        if (c.status !== "inactive") return false;
      } else if (selectedStatus === "archived") {
        if (c.status !== "archived") return false;
      } else if (selectedStatus === "expired") {
        if (!isExp) return false;
      }

      // 3. Discount Type Filter
      if (selectedType !== "all" && c.discountType !== selectedType) return false;

      // 4. Scope Filter
      if (selectedScope !== "all" && c.scope !== selectedScope) return false;

      return true;
    });
  }, [coupons, searchTerm, selectedStatus, selectedType, selectedScope]);

  // Automatic Indicators
  const indicators = useMemo(() => {
    let mostUsed: { coupon: Coupon; uses: number } | null = null;
    let highestDiscount: { coupon: Coupon; discount: number } | null = null;
    const nearExpiration: Coupon[] = [];
    const expiredList: Coupon[] = [];

    coupons.forEach(c => {
      const cStat = couponStats[c.code.toUpperCase()];
      const uses = cStat ? cStat.uses : 0;
      const discount = cStat ? cStat.totalDiscount : 0;

      if (uses > 0 && (!mostUsed || uses > mostUsed.uses)) {
        mostUsed = { coupon: c, uses };
      }

      if (discount > 0 && (!highestDiscount || discount > highestDiscount.discount)) {
        highestDiscount = { coupon: c, discount };
      }

      if (isCouponNearExpiration(c) && c.status === "active") {
        nearExpiration.push(c);
      }

      if (isCouponExpired(c) && c.status !== "archived") {
        expiredList.push(c);
      }
    });

    return {
      mostUsed,
      highestDiscount,
      nearExpiration: nearExpiration.slice(0, 3),
      expiredCount: expiredList.length
    };
  }, [coupons, couponStats]);

  // Actions
  const handleOpenCreateForm = () => {
    setEditingCoupon({
      companyId: "madrinha" as CompanyId,
      status: "active",
      discountType: "percentage",
      discountValue: 10,
      scope: "all",
      usesCount: 0,
      appliedProducts: [],
      appliedCategories: [],
      appliedCollections: [],
      excludedProducts: []
    });
    setFormErrors({});
    setIsFormOpen(true);
  };

  const handleOpenEditForm = (coupon: Coupon) => {
    setSelectedCoupon(null);
    setEditingCoupon({ ...coupon });
    setFormErrors({});
    setIsFormOpen(true);
  };

  const handleDuplicate = async (coupon: Coupon) => {
    const duplicated: Partial<Coupon> = {
      ...coupon,
      id: undefined,
      name: `${coupon.name} (Cópia)`,
      code: `${coupon.code}_COPY`.toUpperCase(),
      usesCount: 0,
      createdAt: undefined
    };
    await saveCoupon(duplicated);
  };

  const handleToggleStatus = async (coupon: Coupon) => {
    const newStatus = coupon.status === "active" ? "inactive" : "active";
    await saveCoupon({ ...coupon, status: newStatus });
    if (selectedCoupon?.id === coupon.id) {
      setSelectedCoupon(prev => prev ? { ...prev, status: newStatus } : null);
    }
  };

  const handleArchive = async (coupon: Coupon) => {
    await saveCoupon({ ...coupon, status: "archived" });
    if (selectedCoupon?.id === coupon.id) {
      setSelectedCoupon(prev => prev ? { ...prev, status: "archived" } : null);
    }
  };

  const handleDelete = async (id: string) => {
    if (await appConfirm({ title: "Excluir cupom", message: "Deseja realmente excluir permanentemente este cupom? Esta ação não pode ser desfeita.", danger: true, confirmText: "Excluir" })) {
      await deleteCoupon(id);
      setSelectedCoupon(null);
      appToast("Cupom excluído.", "success");
    }
  };

  // Form Submission Validation & Save
  const handleSaveCouponForm = async () => {
    if (!editingCoupon) return;

    const errors: Record<string, string> = {};

    if (!editingCoupon.name?.trim()) {
      errors.name = "Nome interno é obrigatório";
    }

    if (!editingCoupon.code?.trim()) {
      errors.code = "Código do cupom é obrigatório";
    } else {
      const cleanCode = editingCoupon.code.trim().toUpperCase().replace(/\s+/g, "");
      // Check duplicate code
      const duplicate = coupons.find(c => c.code.toUpperCase() === cleanCode && c.id !== editingCoupon.id);
      if (duplicate) {
        errors.code = "Este código de cupom já está em uso";
      }
    }

    if (!editingCoupon.discountValue || editingCoupon.discountValue <= 0) {
      errors.discountValue = "Insira um valor de desconto positivo";
    } else if (editingCoupon.discountType === "percentage" && editingCoupon.discountValue > 100) {
      errors.discountValue = "Desconto percentual não pode ser maior que 100%";
    }

    if (editingCoupon.startDate && editingCoupon.endDate) {
      if (isAfter(parseISO(editingCoupon.startDate), parseISO(editingCoupon.endDate))) {
        errors.endDate = "A data final deve ser igual ou posterior à data inicial";
      }
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    const finalCouponData = {
      ...editingCoupon,
      code: editingCoupon.code!.trim().toUpperCase().replace(/\s+/g, "")
    } as Coupon;

    await saveCoupon(finalCouponData);
    setIsFormOpen(false);
    setEditingCoupon(null);
  };

  // Helper toggle lists for selection inside Form
  const toggleProductSelection = (prodId: string, listType: "applied" | "excluded") => {
    if (!editingCoupon) return;
    const field = listType === "applied" ? "appliedProducts" : "excludedProducts";
    const currentList = editingCoupon[field] || [];
    const newList = currentList.includes(prodId)
      ? currentList.filter(id => id !== prodId)
      : [...currentList, prodId];
    setEditingCoupon({ ...editingCoupon, [field]: newList });
  };

  const toggleCategorySelection = (category: string) => {
    if (!editingCoupon) return;
    const currentList = editingCoupon.appliedCategories || [];
    const newList = currentList.includes(category)
      ? currentList.filter(c => c !== category)
      : [...currentList, category];
    setEditingCoupon({ ...editingCoupon, appliedCategories: newList });
  };

  const toggleCollectionSelection = (colId: string) => {
    if (!editingCoupon) return;
    const currentList = editingCoupon.appliedCollections || [];
    const newList = currentList.includes(colId)
      ? currentList.filter(id => id !== colId)
      : [...currentList, colId];
    setEditingCoupon({ ...editingCoupon, appliedCollections: newList });
  };

  if (isFormOpen && editingCoupon) {
    return (
      <AdminFormPageShell
        title={editingCoupon.id ? "Editar Cupom" : "Cadastrar Novo Cupom"}
        subtitle="Configure as regras de negócio, valores e restrições da campanha promocional."
        breadcrumb={`Cupons / ${editingCoupon.id ? "Editar Cupom" : "Novo Cupom"}`}
        backLabel="Voltar para Cupons"
        icon={<Tag size={18} />}
        onBack={() => {
          setIsFormOpen(false);
          setEditingCoupon(null);
        }}
      >
        <div className="p-3 sm:p-4 space-y-4">

          {/* 1. Nome Interno & Código */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            <div>
              <label className="admin-form-label">Nome Interno da Campanha *</label>
              <input
                type="text"
                placeholder="Ex: Black Friday 15% Off"
                value={editingCoupon.name || ""}
                onChange={(e) => setEditingCoupon({ ...editingCoupon, name: e.target.value })}
                className="admin-form-input"
              />
              {formErrors.name && <p className="text-rose-600 text-[12px] font-medium mt-1">{formErrors.name}</p>}
            </div>

            <div>
              <label className="admin-form-label">Código do Cupom *</label>
              <input
                type="text"
                placeholder="Ex: BLACKFRIDAY15"
                value={editingCoupon.code || ""}
                onChange={(e) => setEditingCoupon({ ...editingCoupon, code: e.target.value.toUpperCase() })}
                className="admin-form-input font-mono uppercase"
              />
              {formErrors.code && <p className="text-rose-600 text-[12px] font-medium mt-1">{formErrors.code}</p>}
            </div>
          </div>

          {/* Descrição */}
          <div>
            <label className="admin-form-label">Descrição (Cliente Visualiza no Checkout)</label>
            <textarea
              placeholder="Ex: Ganhe 15% de desconto especial em toda nossa papelaria fina."
              rows={2}
              value={editingCoupon.description || ""}
              onChange={(e) => setEditingCoupon({ ...editingCoupon, description: e.target.value })}
              className="admin-form-textarea"
            />
          </div>

          {/* 2. Tipo de Desconto & Valor */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            <div>
              <label className="admin-form-label">Tipo de Desconto</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={editingCoupon.discountType === "percentage"}
                  data-admin-selected={editingCoupon.discountType === "percentage" ? "true" : undefined}
                  onClick={() => setEditingCoupon({ ...editingCoupon, discountType: "percentage" })}
                  className={`admin-wizard-option min-h-[42px] px-3 text-[13px] font-medium rounded-[10px] text-center transition-all cursor-pointer ${
                    editingCoupon.discountType === "percentage"
                      ? "admin-wizard-option-active"
                      : ""
                  }`}
                >
                  Percentual (%)
                </button>
                <button
                  type="button"
                  aria-pressed={editingCoupon.discountType === "fixed"}
                  data-admin-selected={editingCoupon.discountType === "fixed" ? "true" : undefined}
                  onClick={() => setEditingCoupon({ ...editingCoupon, discountType: "fixed" })}
                  className={`admin-wizard-option min-h-[42px] px-3 text-[13px] font-medium rounded-[10px] text-center transition-all cursor-pointer ${
                    editingCoupon.discountType === "fixed"
                      ? "admin-wizard-option-active"
                      : ""
                  }`}
                >
                  Valor Fixo (R$)
                </button>
              </div>
            </div>

            <div>
              <label className="admin-form-label">Valor do Desconto *</label>
              <NumericInput
                placeholder={editingCoupon.discountType === "percentage" ? "Ex: 15" : "Ex: 50,00"}
                value={editingCoupon.discountValue ?? ""}
                onChange={(e) =>
                  setEditingCoupon({
                    ...editingCoupon,
                    discountValue: e.target.value === "" ? undefined : parseFloat(e.target.value),
                  })
                }
                className="admin-form-input"
              />
              {formErrors.discountValue && <p className="text-rose-600 text-[12px] font-medium mt-1">{formErrors.discountValue}</p>}
            </div>
          </div>

          {/* 3. Valor Mínimo & Limites */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
            <div>
              <label className="admin-form-label">Compra Mínima (R$)</label>
              <NumericInput
                placeholder="Sem valor mínimo"
                value={editingCoupon.minOrderValue ?? ""}
                onChange={(e) =>
                  setEditingCoupon({
                    ...editingCoupon,
                    minOrderValue: e.target.value === "" ? undefined : parseFloat(e.target.value),
                  })
                }
                className="admin-form-input"
              />
            </div>

            <div>
              <label className="admin-form-label">Máximo de Usos Geral</label>
              <NumericInput
                placeholder="Ilimitado"
                value={editingCoupon.maxUses ?? ""}
                onChange={(e) =>
                  setEditingCoupon({
                    ...editingCoupon,
                    maxUses: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                  })
                }
                className="admin-form-input"
              />
            </div>

            <div>
              <label className="admin-form-label">Limite por Cliente</label>
              <NumericInput
                placeholder="Ilimitado"
                value={editingCoupon.limitPerClient ?? ""}
                onChange={(e) =>
                  setEditingCoupon({
                    ...editingCoupon,
                    limitPerClient: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                  })
                }
                className="admin-form-input"
              />
            </div>
          </div>

          {/* 4. Validade (Datas) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            <div>
              <label className="admin-form-label">Data de Início</label>
              <input
                type="date"
                value={editingCoupon.startDate || ""}
                onChange={(e) => setEditingCoupon({ ...editingCoupon, startDate: e.target.value })}
                className="admin-form-input"
              />
            </div>

            <div>
              <label className="admin-form-label">Data de Término</label>
              <input
                type="date"
                value={editingCoupon.endDate || ""}
                onChange={(e) => setEditingCoupon({ ...editingCoupon, endDate: e.target.value })}
                className="admin-form-input"
              />
              {formErrors.endDate && <p className="text-rose-600 text-[12px] font-medium mt-1">{formErrors.endDate}</p>}
            </div>
          </div>

          {/* Status Inicial */}
          <div>
            <label className="admin-form-label">Status Inicial do Cupom</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setEditingCoupon({ ...editingCoupon, status: "active" })}
                className={`min-h-[42px] px-3 text-[13px] font-medium rounded-[10px] border text-center transition-all cursor-pointer ${
                  editingCoupon.status === "active"
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-slate-50 text-[#1B2537] border-slate-200 hover:bg-slate-100"
                }`}
              >
                Ativo (Elegível para checkout)
              </button>
              <button
                type="button"
                onClick={() => setEditingCoupon({ ...editingCoupon, status: "inactive" })}
                className={`min-h-[42px] px-3 text-[13px] font-medium rounded-[10px] border text-center transition-all cursor-pointer ${
                  editingCoupon.status === "inactive"
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-slate-50 text-[#1B2537] border-slate-200 hover:bg-slate-100"
                }`}
              >
                Inativo (Pausado)
              </button>
            </div>
          </div>

          {/* 5. RESTRIÇÕES / ESCOPO DO CUPOM */}
          <div className="space-y-3 border-t border-slate-200/70 pt-4">
            <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
              Elegibilidade de Catálogo (Restrições)
            </h4>

            <div>
              <label className="admin-form-label">Este cupom se aplica a:</label>
              <select
                value={editingCoupon.scope || "all"}
                onChange={(e) => setEditingCoupon({ ...editingCoupon, scope: e.target.value as any })}
                className="admin-form-select"
              >
                <option value="all">Todo o Catálogo (Sem Restrição de Categoria/Coleção)</option>
                <option value="products">Produtos específicos</option>
                <option value="categories">Categorias específicas</option>
                <option value="collections">Coleções específicas</option>
              </select>
            </div>

            {editingCoupon.scope === "products" && (
              <div>
                <label className="admin-form-label">Selecione os produtos participantes:</label>
                <div className="border border-slate-200/80 rounded-[10px] p-2.5 bg-slate-50/80 max-h-56 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2">
                  {products.map(p => {
                    const isSelected = editingCoupon.appliedProducts?.includes(p.id);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => toggleProductSelection(p.id, "applied")}
                        className={`flex items-center justify-between p-2 rounded-[8px] text-left text-[13px] font-medium transition-all cursor-pointer ${
                          isSelected ? "bg-[#0F2C59]/10 border border-[#0F2C59]/30 text-[#0F2C59]" : "bg-white border border-slate-200 text-[#1B2537] hover:bg-slate-50"
                        }`}
                      >
                        <span className="truncate pr-2">{p.product_name}</span>
                        {isSelected && <Check size={14} className="text-[#0F2C59] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {editingCoupon.scope === "categories" && (
              <div>
                <label className="admin-form-label">Selecione as categorias participantes:</label>
                <div className="border border-slate-200/80 rounded-[10px] p-2.5 bg-slate-50/80 max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {uniqueCategories.map(cat => {
                    const isSelected = editingCoupon.appliedCategories?.includes(cat);
                    return (
                      <button
                        type="button"
                        key={cat}
                        onClick={() => toggleCategorySelection(cat)}
                        className={`flex items-center justify-between p-2 rounded-[8px] text-left text-[13px] font-medium transition-all cursor-pointer ${
                          isSelected ? "bg-[#0F2C59]/10 border border-[#0F2C59]/30 text-[#0F2C59]" : "bg-white border border-slate-200 text-[#1B2537] hover:bg-slate-50"
                        }`}
                      >
                        <span className="truncate pr-2">{cat}</span>
                        {isSelected && <Check size={14} className="text-[#0F2C59] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {editingCoupon.scope === "collections" && (
              <div>
                <label className="admin-form-label">Selecione as coleções participantes:</label>
                <div className="border border-slate-200/80 rounded-[10px] p-2.5 bg-slate-50/80 max-h-56 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2">
                  {collections.map(col => {
                    const isSelected = editingCoupon.appliedCollections?.includes(col.id);
                    return (
                      <button
                        type="button"
                        key={col.id}
                        onClick={() => toggleCollectionSelection(col.id)}
                        className={`flex items-center justify-between p-2 rounded-[8px] text-left text-[13px] font-medium transition-all cursor-pointer ${
                          isSelected ? "bg-[#0F2C59]/10 border border-[#0F2C59]/30 text-[#0F2C59]" : "bg-white border border-slate-200 text-[#1B2537] hover:bg-slate-50"
                        }`}
                      >
                        <span className="truncate pr-2">{col.name}</span>
                        {isSelected && <Check size={14} className="text-[#0F2C59] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Excluding Specific Products */}
            <div className="space-y-2 border-t border-slate-200/70 pt-3">
              <label className="text-[13px] font-medium text-rose-600 flex items-center gap-1.5">
                <AlertCircle size={14} />
                Excluir produtos específicos do cupom (Opcional):
              </label>
              <div className="border border-slate-200/80 rounded-[10px] p-2.5 bg-slate-50/80 max-h-56 overflow-y-auto grid grid-cols-1 md:grid-cols-2 gap-2">
                {products.map(p => {
                  const isExcluded = editingCoupon.excludedProducts?.includes(p.id);
                  return (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => toggleProductSelection(p.id, "excluded")}
                      className={`flex items-center justify-between p-2 rounded-[8px] text-left text-[13px] font-medium transition-all cursor-pointer ${
                        isExcluded ? "bg-rose-50 border border-rose-200 text-rose-700" : "bg-white border border-slate-200 text-[#1B2537] hover:bg-slate-50"
                      }`}
                    >
                      <span className="truncate pr-2">{p.product_name}</span>
                      {isExcluded && <X size={14} className="text-rose-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Form Footer Buttons */}
        <div className="admin-form-footer px-3 sm:px-4 py-3 flex flex-wrap gap-2.5 justify-end">
          <button
            type="button"
            onClick={() => {
              setIsFormOpen(false);
              setEditingCoupon(null);
            }}
            className="admin-btn-secondary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSaveCouponForm}
            className="admin-btn-primary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
          >
            Salvar Cupom
          </button>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="w-full space-y-4">
      
      {/* AREA 1: Cabeçalho */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Tag size={20} strokeWidth={1.75} className="text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] truncate">
              Cupons de Desconto
            </h1>
            <p className="text-[12px] text-[#64748B] truncate">
              Regras de desconto, elegibilidade e performance no checkout
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowFilters(!showFilters)}
            className={`admin-filter-chip inline-flex items-center gap-2 cursor-pointer ${
              showFilters ? "admin-filter-chip-active" : ""
            }`}
          >
            <Filter size={16} />
            <span>Filtros</span>
            {(searchTerm || selectedStatus !== "all" || selectedType !== "all" || selectedScope !== "all") && (
              <span className="w-2 h-2 rounded-full bg-[#D4AF37]" />
            )}
          </button>

          <button
            type="button"
            onClick={handleOpenCreateForm}
            className="admin-btn-primary inline-flex items-center gap-2 min-h-[44px] md:min-h-[38px] md:h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer whitespace-nowrap"
          >
            <Plus size={16} />
            <span>Novo Cupom</span>
          </button>
        </div>
      </div>

      {/* FILTER EXPANSION DRAWER */}
      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">

              <div>
                <label className="admin-form-label">Status</label>
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value as any)}
                  className="admin-form-select"
                >
                  <option value="all">Todos os Status</option>
                  <option value="active">Ativos</option>
                  <option value="inactive">Inativos</option>
                  <option value="expired">Expirados</option>
                  <option value="archived">Arquivados</option>
                </select>
              </div>

              <div>
                <label className="admin-form-label">Tipo de Desconto</label>
                <select
                  value={selectedType}
                  onChange={(e) => setSelectedType(e.target.value as any)}
                  className="admin-form-select"
                >
                  <option value="all">Todos os tipos</option>
                  <option value="percentage">Percentual (%)</option>
                  <option value="fixed">Valor Fixo (R$)</option>
                </select>
              </div>

              <div>
                <label className="admin-form-label">Aplicável a</label>
                <select
                  value={selectedScope}
                  onChange={(e) => setSelectedScope(e.target.value as any)}
                  className="admin-form-select"
                >
                  <option value="all">Todo o catálogo</option>
                  <option value="products">Produtos específicos</option>
                  <option value="categories">Categorias específicas</option>
                  <option value="collections">Coleções específicas</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm("");
                    setSelectedStatus("all");
                    setSelectedType("all");
                    setSelectedScope("all");
                  }}
                  className="admin-btn-secondary w-full min-h-[42px] h-[42px] px-3 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Limpar Filtros
                </button>
              </div>

            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AREA 2: KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Total</span>
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
              <Tag size={20} strokeWidth={1.75} />
            </div>
          </div>
          <p className="text-[20px] font-semibold text-[#0F2C59] tabular-nums truncate">{kpis.total}</p>
          <p className="text-[12px] text-[#64748B] truncate">Cupons cadastrados</p>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Ativos</span>
            <div className="w-8 h-8 rounded-[8px] bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Check size={15} />
            </div>
          </div>
          <p className="text-[20px] font-semibold text-emerald-700 tabular-nums truncate">{kpis.active}</p>
          <p className="text-[12px] text-[#64748B] truncate">Válidos no checkout</p>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Expirados</span>
            <div className="w-8 h-8 rounded-[8px] bg-rose-50 text-rose-600 flex items-center justify-center">
              <X size={15} />
            </div>
          </div>
          <p className="text-[20px] font-semibold text-rose-600 tabular-nums truncate">{kpis.expired}</p>
          <p className="text-[12px] text-[#64748B] truncate">Fora de validade</p>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Utilizações</span>
            <div className="w-8 h-8 rounded-[8px] bg-amber-50 text-amber-600 flex items-center justify-center">
              <ShoppingBag size={15} />
            </div>
          </div>
          <p className="text-[20px] font-semibold text-[#0F2C59] tabular-nums truncate">{kpis.usedCount}</p>
          <p className="text-[12px] text-[#64748B] truncate">Usos registrados</p>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[12px] font-medium text-[#64748B]">Economia</span>
            <div className="w-8 h-8 rounded-[8px] bg-[#FCF9F3] text-[#A88334] flex items-center justify-center">
              <DollarSign size={15} />
            </div>
          </div>
          <p className="text-[20px] font-semibold text-[#0F2C59] tabular-nums truncate">{formatCurrency(kpis.totalDiscountGranted)}</p>
          <p className="text-[12px] text-[#64748B] truncate">Desconto concedido</p>
        </div>
      </div>

      {/* CORE WORKSPACE GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        
        {/* AREA 3: Lista de Cupons & Busca (Colspan 3/5) */}
        <div className="lg:col-span-3">
          <div className="admin-glass-surface rounded-[12px] overflow-hidden">
            
            {/* Table Header Controls */}
            <div className="p-3 sm:p-4 border-b border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Campanhas de Desconto ({filteredCoupons.length})
              </h3>

              <div className="relative w-full sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" size={15} />
                <input
                  type="text"
                  placeholder="Código ou nome do cupom..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="admin-form-input pl-9"
                />
              </div>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200/70">
              {loading ? (
                <div className="p-6 text-center text-[13px] text-[#64748B]">Carregando cupons...</div>
              ) : filteredCoupons.length > 0 ? (
                filteredCoupons.map((c) => {
                  const isExp = isCouponExpired(c);
                  const stats = couponStats[c.code.toUpperCase()] || { uses: 0, totalDiscount: 0 };
                  const statusColor = c.status === "archived"
                    ? "text-slate-600 bg-slate-100 border-slate-200"
                    : isExp
                      ? "text-rose-700 bg-rose-50 border-rose-200"
                      : c.status === "active"
                        ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                        : "text-amber-700 bg-amber-50 border-amber-200";

                  return (
                    <div
                      key={c.id}
                      onClick={() => setSelectedCoupon(c)}
                      className={`p-3 space-y-2 cursor-pointer transition-colors ${selectedCoupon?.id === c.id ? "bg-[#0F2C59]/5" : "bg-white/80"}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold text-[14px] text-[#0F2C59] truncate">{c.code}</p>
                          <p className="text-[12px] text-[#64748B] truncate">{c.name}</p>
                        </div>
                        <span className={`px-2 py-0.5 rounded-[8px] text-[12px] font-medium border shrink-0 ${statusColor}`}>
                          {c.status === "archived" ? "Arquivado" : isExp ? "Expirado" : c.status === "active" ? "Ativo" : "Inativo"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[13px] pt-1">
                        <span className="font-semibold text-[#1B2537]">
                          {c.discountType === "percentage" ? `${c.discountValue}%` : formatCurrency(c.discountValue)}
                        </span>
                        <span className="text-[12px] text-[#64748B]">
                          {stats.uses}{c.maxUses ? ` / ${c.maxUses}` : ""} usos · {c.endDate ? format(parseISO(c.endDate), "dd/MM/yyyy") : "Sem expiração"}
                        </span>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="p-6 text-center text-[13px] text-[#64748B]">Nenhum cupom promocional encontrado.</div>
              )}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr>
                    <th>Código / Nome</th>
                    <th className="text-center">Tipo</th>
                    <th className="text-right">Valor</th>
                    <th className="text-center">Utilizações</th>
                    <th className="text-center">Validade</th>
                    <th className="text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[13px] text-[#64748B]">
                        Carregando cupons...
                      </td>
                    </tr>
                  ) : filteredCoupons.length > 0 ? (
                    filteredCoupons.map((c) => {
                      const isExp = isCouponExpired(c);
                      const stats = couponStats[c.code.toUpperCase()] || { uses: 0, totalDiscount: 0 };
                      
                      const statusColor = c.status === "archived"
                        ? "text-slate-600 bg-slate-100 border-slate-200"
                        : isExp
                          ? "text-rose-700 bg-rose-50 border-rose-200"
                          : c.status === "active"
                            ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                            : "text-amber-700 bg-amber-50 border-amber-200";

                      return (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedCoupon(c)}
                          className={`cursor-pointer ${selectedCoupon?.id === c.id ? "bg-[#0F2C59]/5" : ""}`}
                        >
                          <td>
                            <p className="font-semibold text-[#0F2C59] font-mono text-[13px]">
                              {c.code}
                            </p>
                            <p className="text-[#64748B] text-[12px] truncate max-w-[180px]">
                              {c.name}
                            </p>
                          </td>
                          <td className="text-center">
                            {c.discountType === "percentage" ? (
                              <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0F2C59] bg-slate-100 px-2 py-0.5 rounded-[8px]">
                                <Percent size={12} />
                                Percentual
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#A88334] bg-[#FCF9F3] px-2 py-0.5 rounded-[8px]">
                                <DollarSign size={12} />
                                Valor Fixo
                              </span>
                            )}
                          </td>
                          <td className="text-[13px] font-semibold text-[#1B2537] text-right tabular-nums">
                            {c.discountType === "percentage" ? `${c.discountValue}%` : formatCurrency(c.discountValue)}
                          </td>
                          <td className="text-center text-[13px] text-[#475569] tabular-nums">
                            {stats.uses} {c.maxUses ? `/ ${c.maxUses}` : ""}
                          </td>
                          <td className="text-center text-[13px] text-[#64748B] tabular-nums">
                            {c.endDate ? format(parseISO(c.endDate), "dd/MM/yyyy") : "Sem expiração"}
                          </td>
                          <td className="text-center">
                            <span className={`inline-block px-2 py-0.5 rounded-[8px] text-[12px] font-medium border ${statusColor}`}>
                              {c.status === "archived" ? "Arquivado" : isExp ? "Expirado" : c.status === "active" ? "Ativo" : "Inativo"}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[13px] text-[#64748B]">
                        Nenhum cupom promocional encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* INDICATORS & INSIGHTS (Colspan 2/5) */}
        <div className="lg:col-span-2">
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
            
            <div className="flex items-center justify-between border-b border-slate-200/70 pb-2.5">
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Indicadores Operacionais
              </h3>
              <Sparkles size={16} className="text-[#D4AF37]" />
            </div>

            {/* Indicator 1: Cupom mais utilizado */}
            <div className="p-3 bg-slate-50/80 rounded-[10px] border border-slate-200/80">
              <span className="text-[12px] font-medium text-[#64748B]">Cupom Campeão de Usos</span>
              {indicators.mostUsed ? (
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[#0F2C59] bg-white border border-slate-200 px-2 py-0.5 rounded-[6px] text-[12px] inline-block">
                      {indicators.mostUsed.coupon.code}
                    </span>
                    <p className="text-[12px] font-medium text-[#1B2537] mt-1 truncate">
                      {indicators.mostUsed.coupon.name}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[16px] font-semibold text-[#0F2C59] tabular-nums">{indicators.mostUsed.uses} usos</p>
                    <p className="text-[12px] text-[#64748B]">No checkout</p>
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-[#64748B] mt-1">Nenhum cupom utilizado até o momento.</p>
              )}
            </div>

            {/* Indicator 2: Cupom de maior desconto concedido */}
            <div className="p-3 bg-slate-50/80 rounded-[10px] border border-slate-200/80">
              <span className="text-[12px] font-medium text-[#64748B]">Maior Desconto Concedido</span>
              {indicators.highestDiscount ? (
                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-[#A88334] bg-[#FCF9F3] border border-[#D4AF37]/30 px-2 py-0.5 rounded-[6px] text-[12px] inline-block">
                      {indicators.highestDiscount.coupon.code}
                    </span>
                    <p className="text-[12px] font-medium text-[#1B2537] mt-1 truncate">
                      {indicators.highestDiscount.coupon.name}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-[16px] font-semibold text-[#0F2C59] tabular-nums">{formatCurrency(indicators.highestDiscount.discount)}</p>
                    <p className="text-[12px] text-[#64748B]">Total acumulado</p>
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-[#64748B] mt-1">Nenhum cupom gerou desconto real até o momento.</p>
              )}
            </div>

            {/* Indicator 3: Cupons próximos do vencimento */}
            <div className="space-y-2 pt-1">
              <h4 className="text-[13px] font-medium text-amber-700 flex items-center gap-1.5">
                <Clock size={14} />
                Próximos do Vencimento (≤ 7 dias)
              </h4>
              <div className="space-y-1.5">
                {indicators.nearExpiration.length > 0 ? (
                  indicators.nearExpiration.map((c, idx) => {
                    const diffTime = parseISO(c.endDate!).getTime() - new Date().getTime();
                    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                    return (
                      <div key={idx} className="flex justify-between items-center text-[13px] p-2.5 bg-amber-50/70 rounded-[10px] border border-amber-200/60 gap-2">
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-[#1B2537]">{c.code}</span>
                          <span className="text-[12px] text-[#64748B] block truncate">{c.name}</span>
                        </div>
                        <span className="text-[12px] font-medium text-amber-800 bg-amber-100 px-2 py-0.5 rounded-[8px] shrink-0">
                          {diffDays === 0 ? "Vence hoje" : `${diffDays}d`}
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-[12px] text-[#64748B]">Nenhum cupom ativo vencendo nos próximos dias.</p>
                )}
              </div>
            </div>

            {/* Indicator 4: Cupons expirados */}
            <div className="flex items-center justify-between p-3 bg-rose-50/70 rounded-[10px] border border-rose-200/70">
              <span className="text-[13px] font-medium text-rose-700 flex items-center gap-1.5">
                <AlertCircle size={15} />
                Cupons Expirados
              </span>
              <span className="text-[13px] font-semibold text-rose-700 tabular-nums">{indicators.expiredCount} cupons</span>
            </div>

          </div>
        </div>

      </div>

      {/* AREA 4: PAINEL LATERAL DE DETALHES (AdminDrawer padronizado) */}
      <AdminDrawer
        open={Boolean(selectedCoupon)}
        onClose={() => setSelectedCoupon(null)}
        title={selectedCoupon?.name || ""}
        subtitle={
          selectedCoupon
            ? selectedCoupon.description || "Sem descrição informada."
            : undefined
        }
        icon={<Tag size={19} strokeWidth={1.8} className="text-[#D4AF37]" />}
        statusColor={
          selectedCoupon
            ? isCouponExpired(selectedCoupon)
              ? "#F43F5E"
              : selectedCoupon.status === "active"
                ? "#10B981"
                : "#F59E0B"
            : "#D4AF37"
        }
        neonIntensity={selectedCoupon && isCouponExpired(selectedCoupon) ? "intense" : "medium"}
        maxWidthClassName="lg:max-w-[920px]"
        summaryWidthClassName="lg:w-[300px]"
        ariaLabel={selectedCoupon ? `Cupom ${selectedCoupon.code}` : "Detalhes do cupom"}
        badges={
          selectedCoupon ? (
            <>
              <span className="admin-badge-royal border text-[11px] font-semibold px-2 py-0.5 rounded-[6px] font-mono">
                #{selectedCoupon.code}
              </span>
              <span
                className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium border ${
                  isCouponExpired(selectedCoupon)
                    ? "admin-badge-danger"
                    : selectedCoupon.status === "active"
                      ? "admin-badge-success"
                      : "admin-badge-warning"
                }`}
              >
                {isCouponExpired(selectedCoupon)
                  ? "Expirado"
                  : selectedCoupon.status === "active"
                    ? "Ativo"
                    : "Inativo"}
              </span>
            </>
          ) : undefined
        }
        navigation={
          selectedCoupon
            ? (() => {
                const currentIndex = filteredCoupons.findIndex((c) => c.id === selectedCoupon.id);
                if (currentIndex === -1 || filteredCoupons.length <= 1) return undefined;
                return {
                  currentIndex,
                  total: filteredCoupons.length,
                  hasPrev: currentIndex > 0,
                  hasNext: currentIndex < filteredCoupons.length - 1,
                  onPrev: () => {
                    if (currentIndex > 0) setSelectedCoupon(filteredCoupons[currentIndex - 1]);
                  },
                  onNext: () => {
                    if (currentIndex < filteredCoupons.length - 1) {
                      setSelectedCoupon(filteredCoupons[currentIndex + 1]);
                    }
                  },
                  label: "Navegar entre cupons",
                };
              })()
            : undefined
        }
        summaryColumn={
          selectedCoupon ? (
            <div className="space-y-3">
              <div className="admin-glass-surface rounded-[12px] p-3 space-y-1.5 text-[12px]">
                <span className="text-[10px] font-semibold uppercase tracking-wider admin-text-muted block">
                  Criação
                </span>
                <span className="font-medium admin-heading-color">
                  {selectedCoupon.createdAt
                    ? format(
                        selectedCoupon.createdAt.toDate
                          ? selectedCoupon.createdAt.toDate()
                          : new Date(selectedCoupon.createdAt),
                        "dd/MM/yyyy"
                      )
                    : "Recente"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="admin-glass-surface admin-glow-bottom-medium rounded-[12px] p-3 text-center">
                  <span className="text-[11px] admin-text-muted block">Usos</span>
                  <span className="text-[20px] font-semibold admin-heading-color tabular-nums block">
                    {couponStats[selectedCoupon.code.toUpperCase()]?.uses || 0}
                  </span>
                </div>
                <div className="admin-glass-surface admin-glass-tint-royal admin-glow-bottom-medium rounded-[12px] p-3 text-center">
                  <span className="text-[11px] admin-text-muted block">Clientes</span>
                  <span className="text-[20px] font-semibold admin-heading-color tabular-nums block">
                    {couponStats[selectedCoupon.code.toUpperCase()]?.uniqueClients.size || 0}
                  </span>
                </div>
                <div className="col-span-2 admin-glass-surface admin-glow-bottom-medium rounded-[12px] p-3 flex items-center justify-between gap-2">
                  <span className="text-[12px] admin-text-muted">Total descontado</span>
                  <span className="text-[15px] font-semibold text-emerald-500 tabular-nums">
                    {formatCurrency(
                      couponStats[selectedCoupon.code.toUpperCase()]?.totalDiscount || 0
                    )}
                  </span>
                </div>
              </div>
            </div>
          ) : undefined
        }
        footer={
          selectedCoupon ? (
            <div className="w-full grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => handleToggleStatus(selectedCoupon)}
                className="admin-btn-secondary flex items-center justify-center gap-2 min-h-[40px] md:h-[38px] px-3.5 text-[13px] font-medium rounded-[10px] cursor-pointer"
              >
                {selectedCoupon.status === "active" ? "Pausar" : "Ativar"}
              </button>
              <button
                type="button"
                onClick={() => handleOpenEditForm(selectedCoupon)}
                className="admin-btn-primary flex items-center justify-center gap-2 min-h-[40px] md:h-[38px] px-3.5 text-[13px] font-medium rounded-[10px] cursor-pointer"
              >
                <Edit2 size={16} />
                <span>Editar</span>
              </button>
              <button
                type="button"
                onClick={() => handleDuplicate(selectedCoupon)}
                className="admin-btn-secondary flex items-center justify-center gap-2 min-h-[40px] md:h-[38px] px-3.5 text-[13px] font-medium rounded-[10px] cursor-pointer"
              >
                <Copy size={16} />
                <span>Duplicar</span>
              </button>
              {selectedCoupon.status !== "archived" ? (
                <button
                  type="button"
                  onClick={() => handleArchive(selectedCoupon)}
                  className="admin-btn-secondary flex items-center justify-center gap-2 min-h-[40px] md:h-[38px] px-3.5 text-[13px] font-medium rounded-[10px] cursor-pointer"
                >
                  <Archive size={16} />
                  <span>Arquivar</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleDelete(selectedCoupon.id)}
                  className="admin-btn-danger flex items-center justify-center gap-2 min-h-[40px] md:h-[38px] px-3.5 text-[13px] font-medium rounded-[10px] cursor-pointer"
                >
                  <Trash2 size={16} />
                  <span>Excluir</span>
                </button>
              )}
            </div>
          ) : undefined
        }
      >
        {selectedCoupon && (
          <div className="space-y-4">
                {/* 2. Regras de Desconto */}
                <div className="space-y-2">
                  <h4 className="whitespace-nowrap text-[14px] font-semibold admin-heading-color border-b border-[var(--admin-glass-border)] pb-1">
                    Regras do Cupom
                  </h4>
                  <div className="space-y-1.5 text-[13px]">
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#64748B]">Valor do Desconto:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.discountType === "percentage" ? `${selectedCoupon.discountValue}%` : formatCurrency(selectedCoupon.discountValue)}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#64748B]">Compra Mínima:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.minOrderValue ? formatCurrency(selectedCoupon.minOrderValue) : "Sem valor mínimo"}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#64748B]">Data Inicial:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.startDate ? format(parseISO(selectedCoupon.startDate), "dd/MM/yyyy") : "Não definida"}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#64748B]">Data Final:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.endDate ? format(parseISO(selectedCoupon.endDate), "dd/MM/yyyy") : "Sem expiração"}
                      </span>
                    </div>
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#64748B]">Limite Total de Usos:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.maxUses ? `${selectedCoupon.maxUses} vezes` : "Ilimitado"}
                      </span>
                    </div>
                    <div className="flex justify-between py-1">
                      <span className="text-[#64748B]">Limite por Cliente:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.limitPerClient ? `${selectedCoupon.limitPerClient} por cliente` : "Ilimitado"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 3. Escopo de Restrições */}
                <div className="space-y-2">
                  <h4 className="whitespace-nowrap text-[14px] font-semibold text-[#0F2C59] border-b border-slate-200/70 pb-1">
                    Restrições e Elegibilidade
                  </h4>
                  <div className="space-y-1.5 text-[13px]">
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <span className="text-[#64748B]">Aplicável a:</span>
                      <span className="font-semibold text-[#1B2537]">
                        {selectedCoupon.scope === "all" ? "Todos os produtos" : selectedCoupon.scope === "products" ? "Produtos específicos" : selectedCoupon.scope === "categories" ? "Categorias específicas" : "Coleções específicas"}
                      </span>
                    </div>
                    {selectedCoupon.scope === "products" && selectedCoupon.appliedProducts && (
                      <div className="py-1">
                        <span className="text-[12px] text-[#64748B] block mb-1">Produtos participantes:</span>
                        <div className="flex flex-wrap gap-1">
                          {selectedCoupon.appliedProducts.map(id => {
                            const p = products.find(prod => prod.id === id);
                            return (
                              <span key={id} className="text-[12px] font-medium bg-slate-100 text-[#1B2537] px-2 py-0.5 rounded-[6px] border border-slate-200">
                                {p ? p.product_name : `ID: ${id}`}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {selectedCoupon.scope === "categories" && selectedCoupon.appliedCategories && (
                      <div className="py-1">
                        <span className="text-[12px] text-[#64748B] block mb-1">Categorias participantes:</span>
                        <div className="flex flex-wrap gap-1">
                          {selectedCoupon.appliedCategories.map(cat => (
                            <span key={cat} className="text-[12px] font-medium bg-[#0F2C59]/10 text-[#0F2C59] px-2 py-0.5 rounded-[6px]">
                              {cat}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {selectedCoupon.scope === "collections" && selectedCoupon.appliedCollections && (
                      <div className="py-1">
                        <span className="text-[12px] text-[#64748B] block mb-1">Coleções participantes:</span>
                        <div className="flex flex-wrap gap-1">
                          {selectedCoupon.appliedCollections.map(id => {
                            const col = collections.find(c => c.id === id);
                            return (
                              <span key={id} className="text-[12px] font-medium bg-[#FCF9F3] text-[#A88334] px-2 py-0.5 rounded-[6px] border border-[#D4AF37]/30">
                                {col ? col.name : `ID: ${id}`}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {selectedCoupon.excludedProducts && selectedCoupon.excludedProducts.length > 0 && (
                      <div className="py-1 border-t border-slate-100 mt-1">
                        <span className="text-rose-600 font-medium block mb-1 text-[12px]">Produtos excluídos:</span>
                        <div className="flex flex-wrap gap-1">
                          {selectedCoupon.excludedProducts.map(id => {
                            const p = products.find(prod => prod.id === id);
                            return (
                              <span key={id} className="text-[12px] font-medium bg-rose-50 text-rose-700 px-2 py-0.5 rounded-[6px] border border-rose-200">
                                {p ? p.product_name : `ID: ${id}`}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* 4. Histórico de Utilização */}
                <div className="space-y-2">
                  <h4 className="whitespace-nowrap text-[14px] font-semibold text-[#0F2C59] border-b border-slate-200/70 pb-1">
                    Histórico de Utilização
                  </h4>
                  {couponStats[selectedCoupon.code.toUpperCase()]?.history.length > 0 ? (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {couponStats[selectedCoupon.code.toUpperCase()].history.map((h, index) => (
                        <div key={index} className="flex justify-between items-center text-[13px] p-2.5 bg-slate-50/80 rounded-[10px] border border-slate-200/70">
                          <div className="min-w-0">
                            <span className="font-semibold text-[#0F2C59]">Pedido #{h.orderCode}</span>
                            <span className="text-[12px] text-[#64748B] block truncate">Cliente: {h.clientName}</span>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-semibold text-rose-600 tabular-nums">-{formatCurrency(h.discount)}</span>
                            <span className="text-[12px] text-[#64748B] block">{format(h.date, "dd/MM/yyyy")}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[12px] text-[#64748B]">Nenhum uso registrado para este cupom.</p>
                  )}
                </div>

          </div>
        )}
      </AdminDrawer>

    </div>
  );
});
