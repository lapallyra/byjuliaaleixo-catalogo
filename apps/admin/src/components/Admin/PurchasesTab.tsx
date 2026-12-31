import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState, useMemo, useEffect } from "react";
import { 
  ShoppingBag, 
  AlertTriangle, 
  Clock, 
  CheckCircle2, 
  Plus, 
  Search, 
  Filter, 
  ArrowRight, 
  TrendingDown, 
  TrendingUp,
  Truck,
  Trash2,
  X,
  History,
  FileText,
  MoreVertical,
  ChevronRight,
  Download,
  Calendar,
  DollarSign,
  Package
} from "lucide-react";
import { 
  CheckoutAddon,
  CompanyId, 
  Componente, 
  PurchaseOrder, 
  Supplier, 
  Product, 
  Order,
  ComponenteMovement,
  Equipment,
} from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatOrderDateBR } from "@lapallyra/domain-rules";
import { resolvePurchaseStatusLabelPT } from "@lapallyra/domain-rules";
import { db, auth } from "../../lib/firebase";
import { 
  collection, 
  query, 
  where, 
  onSnapshot, 
  addDoc, 
  updateDoc, 
  doc, 
  serverTimestamp,
  increment,
  deleteDoc,
  setDoc,
  limit
} from "../../services/backendDataStore";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { SupplierForm } from "./SupplierForm";
import { PurchaseOrderForm } from "./PurchaseOrderForm";
import { addInsumo, updateInsumo, deleteInsumo } from "../../services/firebaseService";
import { InsumoFormModal } from "./InsumoFormModal";
import { ComponentsTab } from "./ComponentsTab";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import { formatMeasureQuantity, getUnitShortLabel } from "@lapallyra/domain-rules";
import {
  calculateSuggestedReplenishment,
  type SuggestedReplenishmentItem,
} from "@lapallyra/domain-rules";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { appConfirm, appToast } from "../AppDialogProvider";

interface PurchasesTabProps {
  orders: Order[];
  companyId?: CompanyId;
  equipments?: Equipment[];
  onSaveEquipment?: (equipment: Partial<Equipment>) => Promise<void>;
  onDeleteEquipment?: (id: string) => Promise<void>;
  onRegisterEquipmentMaintenance?: (payload: {
    equipmentId: string;
    date: string;
    cost: number;
    notes?: string;
    performedBy?: string;
    nextMaintenanceAt?: string;
    setAvailable?: boolean;
  }) => Promise<void>;
  onRecordEquipmentManualUsage?: (payload: {
    equipmentId: string;
    usageDelta: number;
  }) => Promise<void>;
  onNavigateNewInsumo?: () => void;
  onNavigateNewPurchase?: () => void;
}

export const PurchasesTab: React.FC<PurchasesTabProps> = React.memo(({
  companyId,
  orders,
  equipments = [],
  onSaveEquipment,
  onDeleteEquipment,
  onRegisterEquipmentMaintenance,
  onRecordEquipmentManualUsage,
  onNavigateNewInsumo,
  onNavigateNewPurchase,
}) => {
  const orchestrator = useAdminOrchestrator();
  const [activeTab, setActiveTab] = useState<'items' | 'suggestions' | 'manual' | 'history' | 'suppliers'>('items');
  const [insumos, setInsumos] = useState<Componente[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [addons, setAddons] = useState<CheckoutAddon[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | 'pendente' | 'comprado' | 'recebido' | 'cancelado'>('all');
  const [preselectedPurchaseItem, setPreselectedPurchaseItem] = useState<{ insumo: Componente; quantity?: number } | null>(null);
  
  // Modal states
  const [isSupplierModalOpen, setIsSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [isPurchaseModalOpen, setIsPurchaseModalOpen] = useState(false);
  const [isInsumoModalOpen, setIsInsumoModalOpen] = useState(false);
  const [selectedPurchase, setSelectedPurchase] = useState<PurchaseOrder | null>(null);
  const activePurchase = useMemo(() => purchaseOrders.find(p => p.id === selectedPurchase?.id) || selectedPurchase, [purchaseOrders, selectedPurchase]);

  const filteredPurchaseOrders = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return purchaseOrders.filter(order => {
      const matchesStatus = historyStatusFilter === 'all' || order.status === historyStatusFilter;
      const matchesSearch = !q ||
        (order.code || '').toLowerCase().includes(q) ||
        (order.supplierName || '').toLowerCase().includes(q) ||
        (order.status || '').toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [purchaseOrders, historySearch, historyStatusFilter]);

  useEffect(() => {
    if (!auth.currentUser) {
      setLoading(false);
      return;
    }

    const qInsumos = query(collection(db, "componentes"), limit(500));
    const unsubInsumos = onSnapshot(qInsumos, (snap) => {
      setInsumos(snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Componente)));
    }, (err) => {
      console.error("Error loading componentes:", err);
    });

    const qProducts = query(collection(db, "products"), limit(500));
    const unsubProducts = onSnapshot(qProducts, (snap) => {
      setProducts(
        snap.docs
          .map(doc => ({ id: doc.id, ...doc.data() } as Product))
          .filter(p => isOfficialOperationRecord(p))
      );
    }, (err) => {
      console.error("Error loading products:", err);
    });

    const qPurchases = query(collection(db, "purchase_orders"), limit(300));
    const unsubPurchases = onSnapshot(qPurchases, (snap) => {
      const allPurchases = snap.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as PurchaseOrder))
        .filter(p => isOfficialOperationRecord(p));
      setPurchaseOrders(allPurchases);
    }, (err) => {
      console.error("Error loading purchase_orders:", err);
    });

    const qAddons = query(collection(db, "addons"), limit(300));
    const unsubAddons = onSnapshot(qAddons, (snap) => {
      setAddons(
        snap.docs
          .map(doc => ({ id: doc.id, ...doc.data() } as CheckoutAddon))
          .filter(a => isOfficialOperationRecord(a))
      );
    }, (err) => {
      console.error("Error loading addons:", err);
    });

    const qSuppliers = query(collection(db, "suppliers"), limit(200));
    const unsubSuppliers = onSnapshot(qSuppliers, (snap) => {
      setSuppliers(snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as Supplier)));
    }, (err) => {
      console.error("Error loading suppliers:", err);
    });

    setLoading(false);
    return () => {
      unsubInsumos();
      unsubProducts();
      unsubPurchases();
      unsubAddons();
      unsubSuppliers();
    };
  }, []);

  // Calculate suggested replenishment integrating active confirmed orders & minimum stock
  const replenishmentSummary = useMemo(
    () =>
      calculateSuggestedReplenishment({
        insumos,
        orders,
        products,
        addons,
        purchaseOrders,
      }),
    [insumos, orders, products, addons, purchaseOrders]
  );
  const suggestedItems = replenishmentSummary.items;

  const filteredSuggestedItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return suggestedItems;
    return suggestedItems.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        i.category.toLowerCase().includes(q) ||
        i.contributingOrderCodes.some((c) => c.toLowerCase().includes(q))
    );
  }, [suggestedItems, searchTerm]);

  const handleUpdateStatus = async (purchaseId: string, newStatus: PurchaseOrder['status']) => {
    try {
      const purchaseRef = doc(db, "purchase_orders", purchaseId);
      const purchase = purchaseOrders.find(p => p.id === purchaseId);
      
      if (!purchase) return;

      if (newStatus === 'recebido' && purchase.status !== 'recebido') {
        // Update physical stock for each item
        for (const item of purchase.items) {
          await fetch(buildApiUrl('/api/inventory/movement'), {
            method: 'POST',
            headers: await getAdminAuthHeaders(true),
            body: JSON.stringify({
              componenteId: item.insumoId,
              type: 'entrada',
              quantity: item.quantity,
              reason: `Recebimento de mercadoria do fornecedor ${purchase.supplierName}`,
              origin: `Compra ${purchase.code}`,
              cost: item.unitPrice || 0,
              user: "Sistema"
            })
          });
        }
      }

      await updateDoc(purchaseRef, { 
        status: newStatus,
        updatedAt: serverTimestamp()
      });
      setSelectedPurchase(null);
    } catch (error) {
      console.error("Error updating purchase status:", error);
    }
  };

  const handleDeleteSupplier = async (id: string) => {
    if (await appConfirm({ title: "Excluir fornecedor", message: "Deseja realmente excluir este fornecedor?", danger: true, confirmText: "Excluir" })) {
      await deleteDoc(doc(db, "suppliers", id));
      appToast("Fornecedor excluído.", "success");
    }
  };

  const getPriorityColor = (status: string) => {
    switch (status) {
      case 'Crítico':
        return 'bg-rose-100 text-rose-700 border-rose-200';
      case 'Falta p/ pedidos':
        return 'bg-rose-50 text-rose-800 border-rose-200';
      case 'Abaixo do mínimo':
      case 'Baixo':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'Normal':
        return 'bg-emerald-100 text-emerald-700 border-emerald-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  const getPriorityIcon = (status: string) => {
    switch (status) {
      case 'Crítico':
      case 'Falta p/ pedidos':
        return <AlertTriangle size={14} className="text-rose-500" />;
      case 'Abaixo do mínimo':
      case 'Baixo':
        return <Clock size={14} className="text-amber-600" />;
      case 'Normal':
        return <CheckCircle2 size={14} className="text-emerald-500" />;
      default:
        return null;
    }
  };

  if (isSupplierModalOpen) {
    return (
      <SupplierForm
        isPage={true}
        companyId={companyId}
        editingSupplier={editingSupplier}
        onClose={() => {
          setIsSupplierModalOpen(false);
          setEditingSupplier(null);
        }}
      />
    );
  }

  if (isPurchaseModalOpen) {
    return (
      <PurchaseOrderForm
        isPage={true}
        companyId={companyId}
        suppliers={suppliers}
        insumos={insumos}
        initialItem={preselectedPurchaseItem}
        onClose={() => {
          setIsPurchaseModalOpen(false);
          setPreselectedPurchaseItem(null);
        }}
      />
    );
  }

  if (isInsumoModalOpen) {
    return (
      <InsumoFormModal
        isPage={true}
        companyId={companyId}
        editing={null}
        existingInsumos={insumos}
        equipments={equipments}
        onClose={() => setIsInsumoModalOpen(false)}
        onSave={async (data) => {
          try {
            await addInsumo(data);
            setIsInsumoModalOpen(false);
          } catch (err) {
            console.error("Error adding insumo: ", err);
            orchestrator.dispatchEvent({
              type: 'FEEDBACK',
              message: "Erro ao cadastrar insumo. Tente novamente.",
              priority: 'HIGH',
              customerName: '',
              productName: '',
              companyId: companyId,
              data: { success: false, title: 'Erro' }
            });
          }
        }}
      />
    );
  }

  return (
    <div className="admin-stage-container space-y-4 w-full">
      {/* Cabeçalho */}
      <header className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <ShoppingBag size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] whitespace-nowrap truncate">
              Insumos & Reposição
            </h1>
            <p className="text-[12px] text-[#64748B] truncate">
              Gestão de insumos, materiais e reposições
            </p>
          </div>
        </div>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (onNavigateNewInsumo) onNavigateNewInsumo();
              else setIsInsumoModalOpen(true);
            }}
            className="purchases-header-action h-[38px] px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 font-poppins text-[13px] font-medium text-[#1E293B] bg-white/90 backdrop-blur-md border border-slate-200 whitespace-nowrap cursor-pointer hover:bg-slate-50 transition-colors"
          >
            <Plus size={14} strokeWidth={2} className="text-[#0F2C59] shrink-0" />
            <span>Insumo</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onNavigateNewPurchase) onNavigateNewPurchase();
              else setIsPurchaseModalOpen(true);
            }}
            className="purchases-header-action h-[38px] px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 font-poppins text-[13px] font-medium text-[#1E293B] bg-white/90 backdrop-blur-md border border-slate-200 whitespace-nowrap cursor-pointer hover:bg-slate-50 transition-colors"
          >
            <Plus size={14} strokeWidth={2} className="text-[#0F2C59] shrink-0" />
            <span>Lista de compras</span>
          </button>
        </div>
      </header>

      {/* Abas */}
      <div
        role="tablist"
        className="admin-tabs-rail inline-flex flex-wrap items-center gap-2 p-1.5 rounded-[12px] max-w-full"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'items'}
          data-admin-selected={activeTab === 'items' ? 'true' : undefined}
          onClick={() => setActiveTab('items')}
          className={`admin-btn-compact inline-flex items-center gap-2 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'items'
              ? 'admin-tab-item-active text-[#0F2C59]'
              : 'admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]'
          }`}
        >
          <Package size={16} />
          <span>Estoque de Insumos</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'suggestions'}
          data-admin-selected={activeTab === 'suggestions' ? 'true' : undefined}
          onClick={() => setActiveTab('suggestions')}
          className={`admin-btn-compact inline-flex items-center gap-2 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'suggestions'
              ? 'admin-tab-item-active text-[#0F2C59]'
              : 'admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]'
          }`}
        >
          <TrendingDown size={16} />
          <span>Reposição Sugerida</span>
          {suggestedItems.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-[8px] text-[11px] font-semibold bg-rose-100 text-rose-700">
              {suggestedItems.length}
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          data-admin-selected={activeTab === 'history' ? 'true' : undefined}
          onClick={() => setActiveTab('history')}
          className={`admin-btn-compact inline-flex items-center gap-2 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'history'
              ? 'admin-tab-item-active text-[#0F2C59]'
              : 'admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]'
          }`}
        >
          <History size={16} />
          <span>Histórico de Compras</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'suppliers'}
          data-admin-selected={activeTab === 'suppliers' ? 'true' : undefined}
          onClick={() => setActiveTab('suppliers')}
          className={`admin-btn-compact inline-flex items-center gap-2 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap transition-all cursor-pointer ${
            activeTab === 'suppliers'
              ? 'admin-tab-item-active text-[#0F2C59]'
              : 'admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]'
          }`}
        >
          <Truck size={16} />
          <span>Fornecedores</span>
        </button>
      </div>

      {/* Conteúdo */}
      <div className="space-y-4">
        {activeTab === 'items' && (
          <ComponentsTab
            companyId={companyId}
            products={products}
            componentes={insumos}
            equipments={equipments}
            onSaveEquipment={onSaveEquipment}
            onDeleteEquipment={onDeleteEquipment}
            onRegisterEquipmentMaintenance={onRegisterEquipmentMaintenance}
            onRecordEquipmentManualUsage={onRecordEquipmentManualUsage}
            onSaveComponente={async (data) => {
              try {
                if (data.id) {
                  await updateInsumo(data.id, data);
                } else {
                  await addInsumo(data as any);
                }
              } catch (err) {
                console.error("Error saving insumo: ", err);
                orchestrator.dispatchEvent({
                  type: 'FEEDBACK',
                  message: "Erro ao salvar insumo. Tente novamente.",
                  priority: 'HIGH',
                  customerName: '',
                  productName: '',
                  companyId: OFFICIAL_COMPANY_ID,
                  data: { success: false, title: 'Erro' }
                });
              }
            }}
            onDeleteComponente={async (id) => {
              try {
                if (await appConfirm({ title: "Excluir insumo", message: "Tem certeza que deseja excluir este insumo?", danger: true, confirmText: "Excluir" })) {
                  await deleteInsumo(id);
                  appToast("Insumo excluído.", "success");
                }
              } catch (err) {
                console.error("Error deleting insumo: ", err);
                orchestrator.dispatchEvent({
                  type: 'FEEDBACK',
                  message: "Erro ao excluir insumo.",
                  priority: 'HIGH',
                  customerName: '',
                  productName: '',
                  companyId: OFFICIAL_COMPANY_ID,
                  data: { success: false, title: 'Erro' }
                });
              }
            }}
          />
        )}

        {activeTab === 'suggestions' && (
          <div className="space-y-4">
            {/* KPIs */}
            <div className="admin-grid-kpi">
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
                <div className="w-10 h-10 bg-rose-50 border border-rose-200 rounded-[10px] flex items-center justify-center text-rose-600 shrink-0">
                  <AlertTriangle size={16} />
                </div>
                <div>
                  <p className="text-[12px] font-medium text-[#64748B]">Falta p/ pedidos ou crítico</p>
                  <p className="text-[20px] font-semibold text-rose-700 leading-tight tabular-nums">
                    {replenishmentSummary.criticalCount}
                  </p>
                  {replenishmentSummary.orderShortageItemCount > 0 && (
                    <p className="text-[11px] text-rose-700 font-medium">
                      {replenishmentSummary.orderShortageItemCount} com falta imediata em pedidos
                    </p>
                  )}
                </div>
              </div>
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
                <div className="w-10 h-10 bg-amber-50 border border-amber-200 rounded-[10px] flex items-center justify-center text-amber-600 shrink-0">
                  <Clock size={16} />
                </div>
                <div>
                  <p className="text-[12px] font-medium text-[#64748B]">Abaixo do mínimo</p>
                  <p className="text-[20px] font-semibold text-amber-700 leading-tight tabular-nums">
                    {replenishmentSummary.belowMinCount}
                  </p>
                </div>
              </div>
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                  <TrendingUp size={20} strokeWidth={1.75} />
                </div>
                <div>
                  <p className="text-[12px] font-medium text-[#64748B]">Pedidos confirmados ativos</p>
                  <p className="text-[20px] font-semibold text-[#0F2C59] leading-tight tabular-nums">
                    {replenishmentSummary.confirmedOrderCount}
                  </p>
                </div>
              </div>
            </div>

            {/* Lista de Reposição */}
            <div className="admin-glass-surface rounded-[12px] overflow-hidden">
              <div className="p-3 sm:p-4 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
                    Lista de reposição sugerida
                  </h2>
                  <p className="text-[12px] text-[#64748B]">
                    Consolida estoque mínimo e demandas reais dos pedidos confirmados (incluindo componentes sob encomenda).
                  </p>
                </div>
                <div className="relative w-full sm:w-72 shrink-0">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="text"
                    placeholder="Buscar insumo ou pedido..."
                    className="admin-form-input pl-10"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                  />
                </div>
              </div>

              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredSuggestedItems.map((item: SuggestedReplenishmentItem) => {
                  const unitShort = getUnitShortLabel(item.unit);
                  const qtyToOrder =
                    item.remainingAfterOpenPurchases > 0
                      ? item.remainingAfterOpenPurchases
                      : item.needToBuyQty;
                  return (
                    <div key={item.insumoId} className="p-3 space-y-2.5 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-[#0F2C59] truncate">
                            {item.name}
                          </p>
                          <p className="text-[12px] text-[#64748B] truncate">
                            {item.category || "Sem categoria"}
                            {item.code ? ` · ${item.code}` : ""}
                          </p>
                          {item.contributingOrderCodes.length > 0 && (
                            <p className="text-[11px] text-[#8B6B1E] font-medium truncate mt-0.5">
                              Pedidos: {item.contributingOrderCodes.slice(0, 4).join(", ")}
                              {item.contributingOrderCodes.length > 4
                                ? ` +${item.contributingOrderCodes.length - 4}`
                                : ""}
                            </p>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] border text-[11px] font-medium shrink-0 ${getPriorityColor(
                            item.statusLabel
                          )}`}
                        >
                          {getPriorityIcon(item.statusLabel)}
                          {item.statusLabel}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                        <div className="bg-slate-50 rounded-[8px] p-2">
                          <span className="text-[#64748B] block">Em estoque</span>
                          <span
                            className={`font-semibold tabular-nums ${
                              item.orderShortageQty > 0 || item.stockQty < item.minStock
                                ? "text-rose-600"
                                : "text-[#1B2537]"
                            }`}
                          >
                            {formatMeasureQuantity(item.stockQty)} {unitShort}
                          </span>
                        </div>
                        <div className="bg-slate-50 rounded-[8px] p-2">
                          <span className="text-[#64748B] block">Demanda pedidos</span>
                          <span className="font-semibold text-[#0F2C59] tabular-nums">
                            {formatMeasureQuantity(item.effectiveDemandQty)} {unitShort}
                          </span>
                        </div>
                        <div className="bg-slate-50 rounded-[8px] p-2">
                          <span className="text-[#64748B] block">Mínimo</span>
                          <span className="font-semibold text-[#1B2537] tabular-nums">
                            {formatMeasureQuantity(item.minStock)} {unitShort}
                          </span>
                        </div>
                        <div className="bg-emerald-50 rounded-[8px] p-2">
                          <span className="text-emerald-700 block">Precisa comprar</span>
                          <span className="font-semibold text-emerald-700 tabular-nums">
                            +{formatMeasureQuantity(item.needToBuyQty)} {unitShort}
                          </span>
                        </div>
                      </div>
                      {item.inTransitPurchaseQty > 0 && (
                        <p className="text-[11px] text-[#0F2C59] bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-[8px] px-2.5 py-1.5">
                          Já existe compra em aberto: +{formatMeasureQuantity(item.inTransitPurchaseQty)}{" "}
                          {unitShort}
                          {item.remainingAfterOpenPurchases > 0
                            ? ` (ainda falta pedir ${formatMeasureQuantity(item.remainingAfterOpenPurchases)} ${unitShort})`
                            : " (coberto pelos pedidos de compra abertos)"}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setPreselectedPurchaseItem({
                            insumo: item.insumo as Componente,
                            quantity: Math.max(1, Math.ceil(qtyToOrder)),
                          });
                          setIsPurchaseModalOpen(true);
                        }}
                        className="admin-btn-secondary w-full"
                      >
                        <Plus size={15} /> Criar pedido de compra
                      </button>
                    </div>
                  );
                })}
                {filteredSuggestedItems.length === 0 && (
                  <p className="p-6 text-center text-[13px] text-[#64748B]">
                    Nenhum insumo precisa de reposição no momento.
                  </p>
                )}
              </div>

              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B]">Item / Pedidos</th>
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-right">Estoque atual</th>
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-right">Demanda pedidos</th>
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-right">Mínimo</th>
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-right">Precisa comprar</th>
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-center">Prioridade</th>
                      <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSuggestedItems.map((item: SuggestedReplenishmentItem) => {
                      const unitShort = getUnitShortLabel(item.unit);
                      const qtyToOrder =
                        item.remainingAfterOpenPurchases > 0
                          ? item.remainingAfterOpenPurchases
                          : item.needToBuyQty;
                      return (
                        <tr key={item.insumoId} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 bg-slate-100 rounded-[8px] flex items-center justify-center text-[#64748B] shrink-0">
                                <Box size={16} />
                              </div>
                              <div className="min-w-0">
                                <p className="text-[13px] font-semibold text-[#0F2C59] flex items-center gap-1.5">
                                  <span>{item.name}</span>
                                  {item.code && (
                                    <span className="font-mono text-[11px] font-normal text-[#64748B] bg-slate-100 px-1.5 py-0.5 rounded">
                                      {item.code}
                                    </span>
                                  )}
                                </p>
                                <p className="text-[12px] text-[#64748B]">
                                  {item.category || "Sem categoria"}
                                  {item.contributingOrderCodes.length > 0 && (
                                    <span className="ml-1.5 text-[#8B6B1E] font-medium">
                                      · Pedidos: {item.contributingOrderCodes.slice(0, 3).join(", ")}
                                      {item.contributingOrderCodes.length > 3
                                        ? ` +${item.contributingOrderCodes.length - 3}`
                                        : ""}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            <span
                              className={`text-[13px] font-semibold block ${
                                item.orderShortageQty > 0 || item.stockQty < item.minStock
                                  ? "text-rose-600"
                                  : "text-[#1B2537]"
                              }`}
                            >
                              {formatMeasureQuantity(item.stockQty)} {unitShort}
                            </span>
                            {item.orderShortageQty > 0 && (
                              <span className="text-[11px] text-rose-700 font-medium">
                                Falta {formatMeasureQuantity(item.orderShortageQty)} {unitShort}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right text-[13px] font-medium text-[#0F2C59] tabular-nums">
                            {item.effectiveDemandQty > 0 ? (
                              <>
                                {formatMeasureQuantity(item.effectiveDemandQty)} {unitShort}
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right text-[13px] text-[#64748B] tabular-nums">
                            {formatMeasureQuantity(item.minStock)} {unitShort}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums">
                            <span className="text-[13px] font-semibold text-emerald-700 block">
                              +{formatMeasureQuantity(item.needToBuyQty)} {unitShort}
                            </span>
                            {item.inTransitPurchaseQty > 0 && (
                              <span className="text-[11px] text-[#0F2C59] font-medium block">
                                Em compra: +{formatMeasureQuantity(item.inTransitPurchaseQty)} {unitShort}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div
                              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[8px] border text-[12px] font-medium mx-auto whitespace-nowrap ${getPriorityColor(
                                item.statusLabel
                              )}`}
                            >
                              {getPriorityIcon(item.statusLabel)}
                              {item.statusLabel}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setPreselectedPurchaseItem({
                                  insumo: item.insumo as Componente,
                                  quantity: Math.max(1, Math.ceil(qtyToOrder)),
                                });
                                setIsPurchaseModalOpen(true);
                              }}
                              title="Criar pedido de compra para este item"
                              className="admin-btn-compact admin-btn-secondary inline-flex"
                            >
                              <Plus size={15} /> Comprar
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSuggestedItems.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-[13px] text-[#64748B]">
                          Nenhum insumo precisa de reposição no momento.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'history' && (
          <div className="admin-glass-surface rounded-[12px] overflow-hidden">
            <div className="p-3 sm:p-4 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Histórico de pedidos de compra</h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const order: Array<'all' | 'pendente' | 'comprado' | 'recebido' | 'cancelado'> = ['all', 'pendente', 'comprado', 'recebido', 'cancelado'];
                    const next = order[(order.indexOf(historyStatusFilter) + 1) % order.length];
                    setHistoryStatusFilter(next);
                    appToast(next === 'all' ? 'Mostrando todos os status' : `Filtro: ${next.toUpperCase()}`, 'info');
                  }}
                  title="Alternar filtro por status"
                  className={historyStatusFilter !== 'all' ? 'admin-btn-primary' : 'admin-btn-secondary'}
                >
                  <Filter size={15} />
                  <span>{historyStatusFilter === 'all' ? 'Status: Todos' : `Status: ${historyStatusFilter}`}</span>
                </button>
                <div className="relative flex-1 sm:w-64">
                  <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Buscar pedido..."
                    className="admin-form-input pl-10"
                  />
                </div>
              </div>
            </div>

            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredPurchaseOrders.map((order) => (
                <div key={order.id} className="p-3 space-y-2.5 bg-white">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText size={16} className="text-[#64748B] shrink-0" />
                      <span className="text-[13px] font-semibold text-[#0F2C59] truncate">{order.code}</span>
                    </div>
                    <span className={`px-2.5 py-0.5 rounded-[8px] border text-[12px] font-medium ${
                      order.status === 'recebido' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                      order.status === 'comprado' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                      order.status === 'cancelado' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                      'bg-amber-50 text-amber-700 border-amber-200'
                    }`}>
                      {resolvePurchaseStatusLabelPT(order.status)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[#64748B] truncate">{order.supplierName}</span>
                    <span className="font-semibold text-[#0F2C59]">{formatCurrency(order.totalValue)}</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedPurchase(order)}
                      className="admin-btn-secondary flex-1"
                    >
                      Ver detalhes
                    </button>
                    {order.status === 'comprado' && (
                      <button
                        type="button"
                        onClick={() => handleUpdateStatus(order.id, 'recebido')}
                        className="admin-btn-primary flex-1"
                      >
                        Receber
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {filteredPurchaseOrders.length === 0 && (
                <div className="p-6 text-center text-[13px] text-[#64748B]">Nenhum pedido de compra encontrado.</div>
              )}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="px-4 py-3 text-[12px] font-medium text-[#64748B]">Pedido</th>
                    <th className="px-4 py-3 text-[12px] font-medium text-[#64748B]">Fornecedor</th>
                    <th className="px-4 py-3 text-[12px] font-medium text-[#64748B]">Data</th>
                    <th className="px-4 py-3 text-[12px] font-medium text-[#64748B]">Valor</th>
                    <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-center">Status</th>
                    <th className="px-4 py-3 text-[12px] font-medium text-[#64748B] text-right">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPurchaseOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <FileText size={16} className="text-[#64748B]" />
                          <span className="text-[13px] font-semibold text-[#0F2C59]">{order.code}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[13px] text-[#1B2537]">{order.supplierName}</td>
                      <td className="px-4 py-3 text-[13px] text-[#64748B] tabular-nums">
                        {formatOrderDateBR(order.createdAt) || "Não informada"}
                      </td>
                      <td className="px-4 py-3 text-[13px] font-semibold text-[#0F2C59]">{formatCurrency(order.totalValue)}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-[8px] border text-[12px] font-medium ${
                          order.status === 'recebido' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                          order.status === 'comprado' ? 'bg-blue-50 text-blue-700 border-blue-200' :
                          order.status === 'cancelado' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                          'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {resolvePurchaseStatusLabelPT(order.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedPurchase(order)}
                            className="admin-btn-compact admin-btn-secondary"
                          >
                            Ver detalhes
                          </button>
                          {order.status === 'comprado' && (
                            <button
                              type="button"
                              onClick={() => handleUpdateStatus(order.id, 'recebido')}
                              className="admin-btn-compact admin-btn-primary"
                            >
                              Receber
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {filteredPurchaseOrders.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-[13px] text-[#64748B]">
                        Nenhum pedido de compra encontrado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'suppliers' && (
          <div className="admin-grid-cards">
            {suppliers.map((supplier) => (
              <div key={supplier.id} className="admin-glass-surface p-3 sm:p-4 rounded-[12px] flex flex-col justify-between gap-3">
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                      <Truck size={20} strokeWidth={1.75} />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSupplier(supplier);
                          setIsSupplierModalOpen(true);
                        }}
                        className="w-8 h-8 rounded-[10px] border border-slate-200 bg-white text-[#64748B] hover:text-[#0F2C59] hover:bg-slate-50 flex items-center justify-center transition-colors"
                        title="Editar fornecedor"
                      >
                        <ChevronRight size={15} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSupplier(supplier.id)}
                        className="w-8 h-8 rounded-[10px] border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors"
                        title="Excluir fornecedor"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                  <h3 className="text-[15px] font-semibold text-[#0F2C59] truncate">{supplier.name}</h3>
                  <p className="text-[12px] text-[#64748B] mb-3">{supplier.cnpj || 'CNPJ não informado'}</p>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-[12px] text-[#64748B]">
                      <Clock size={14} />
                      <span>Última compra: Nunca</span>
                    </div>
                    <div className="flex items-center gap-2 text-[12px] text-[#64748B]">
                      <DollarSign size={14} />
                      <span>Preço médio: R$ 0,00</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplier(supplier);
                    setIsSupplierModalOpen(true);
                  }}
                  className="admin-btn-secondary w-full"
                >
                  Ver detalhes <ArrowRight size={15} />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => {
                setEditingSupplier(null);
                setIsSupplierModalOpen(true);
              }}
              className="bg-slate-50/70 border-2 border-dashed border-slate-200 p-4 rounded-[12px] flex flex-col items-center justify-center gap-2.5 text-[#64748B] hover:text-[#0F2C59] hover:border-[#0F2C59]/40 transition-colors cursor-pointer min-h-[180px]"
            >
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0">
                <Plus size={20} strokeWidth={1.75} />
              </div>
              <span className="text-[13px] font-semibold">Novo fornecedor</span>
            </button>
          </div>
        )}
      </div>

      {/* Modal de Detalhes da Compra */}
      {activePurchase && (
        <div className="fixed inset-0 bg-slate-900/40 z-[200] flex items-center justify-center p-3 sm:p-4 backdrop-blur-[2px]">
          <div className="bg-white rounded-[12px] w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-3 sm:p-4 border-b border-slate-200 flex justify-between items-center bg-white shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                  <FileText size={20} strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap truncate">Pedido {activePurchase.code}</h2>
                  <p className="text-[12px] text-[#64748B] truncate">{activePurchase.supplierName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPurchase(null)}
                className="h-[38px] w-[38px] rounded-[10px] border border-slate-200 bg-white text-[#64748B] hover:text-[#0F2C59] hover:bg-slate-50 flex items-center justify-center transition-colors shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4 bg-[#F8FAFC]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="admin-glass-surface p-3 rounded-[10px]">
                  <p className="text-[12px] font-medium text-[#64748B] mb-1">Status</p>
                  <p className="text-[14px] font-semibold text-[#0F2C59]">{resolvePurchaseStatusLabelPT(activePurchase.status)}</p>
                </div>
                <div className="admin-glass-surface p-3 rounded-[10px]">
                  <p className="text-[12px] font-medium text-[#64748B] mb-1">Data do pedido</p>
                  <p className="text-[14px] font-semibold text-[#0F2C59] tabular-nums">
                    {formatOrderDateBR(activePurchase.orderDate) || 'Não informada'}
                  </p>
                </div>
              </div>

              <div>
                <h3 className="text-[13px] font-semibold text-[#0F2C59] mb-2">Itens comprados</h3>
                <div className="space-y-2">
                  {activePurchase.items.map((item, idx) => (
                    <div key={idx} className="admin-glass-surface flex items-center justify-between p-3 rounded-[10px] gap-3">
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-[#0F2C59] truncate">{item.name}</p>
                        <p className="text-[12px] text-[#64748B]">{item.quantity} {item.unit} × {formatCurrency(item.unitPrice)}</p>
                      </div>
                      <p className="text-[13px] font-semibold text-[#0F2C59] shrink-0">{formatCurrency(item.totalPrice)}</p>
                    </div>
                  ))}
                </div>
              </div>

              {activePurchase.notes && (
                <div>
                  <h3 className="text-[13px] font-semibold text-[#0F2C59] mb-2">Observações</h3>
                  <p className="text-[13px] text-[#1B2537] bg-white p-3 rounded-[10px] border border-slate-200">
                    "{activePurchase.notes}"
                  </p>
                </div>
              )}
            </div>

            <div className="p-3 sm:p-4 border-t border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div>
                <span className="text-[12px] text-[#64748B] block">Total do pedido</span>
                <span className="text-[18px] font-semibold text-[#0F2C59]">{formatCurrency(activePurchase.totalValue)}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {activePurchase.status === 'pendente' && (
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(activePurchase.id, 'comprado')}
                    className="admin-btn-primary"
                  >
                    Marcar como comprado
                  </button>
                )}
                {activePurchase.status === 'comprado' && (
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(activePurchase.id, 'recebido')}
                    className="admin-btn-primary"
                  >
                    Receber mercadoria
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

const Box = ({ size, className }: { size: number; className?: string }) => (
  <svg 
    width={size} 
    height={size} 
    viewBox="0 0 24 24" 
    fill="none" 
    stroke="currentColor" 
    strokeWidth="2" 
    strokeLinecap="round" 
    strokeLinejoin="round" 
    className={className}
  >
    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
    <path d="m3.3 7 8.7 5 8.7-5" />
    <path d="M12 22V12" />
  </svg>
);
