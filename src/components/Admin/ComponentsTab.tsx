import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import React, { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Search,
  Plus,
  Filter,
  Package,
  AlertTriangle,
  Clock,
  MoreVertical,
  X,
  Edit,
  History,
  TrendingDown,
  TrendingUp,
  Save,
  ArrowUpRight,
  ArrowDownLeft,
  Settings,
  Archive,
  Eye,
  Trash2,
  Calendar,
  Layers,
  ShoppingBag,
  Info,
  DollarSign,
  MapPin,
  CheckCircle,
  AlertCircle,
  Power,
  RotateCcw,
  Sparkles
} from "lucide-react";
import { Componente, Product, ComponenteMovement, CompanyId } from "../../types";
import { formatCurrency } from "../../lib/currencyUtils";
import { InsumoFormModal } from "./InsumoFormModal";
import { asArray, asNumber, asString, safeToDate } from "../../utils/safeData";
import {
  calculateComponentRecipeCost,
  formatMeasureQuantity,
  formatUnitCost,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getPurchasePackageLabel,
  getUnitShortLabel,
  isManufacturedComponent,
} from "../../utils/insumoPricing";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { db } from "../../lib/firebase";
import { 
  collection, 
  query, 
  where, 
  onSnapshot,
  limit
} from "firebase/firestore";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { appConfirm, appToast } from "../AppDialogProvider";

interface ComponentsTabProps {
  companyId?: CompanyId;
  products: Product[];
  componentes: Componente[];
  onSaveComponente: (componente: Partial<Componente>) => Promise<void>;
  onDeleteComponente: (id: string) => Promise<void>;
  onNavigateNewItem?: () => void;
}

export const ComponentsTab: React.FC<ComponentsTabProps> = React.memo(({
  companyId,
  products,
  componentes,
  onSaveComponente,
  onDeleteComponente,
  onNavigateNewItem,
}) => {
  const orchestrator = useAdminOrchestrator();
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingComponente, setEditingComponente] = useState<Partial<Componente> | null>(null);
  
  // Quick Filters
  // "all" | "insumo" | "componente" | "fabricados" | "adicionais" | "critico" | "baixo_minimo" | "sem_movimentacao"
  const [filterType, setFilterType] = useState<"all" | "insumo" | "componente" | "fabricados" | "adicionais" | "critico" | "baixo_minimo" | "sem_movimentacao">("all");

  // Selected item for Summary view (Resumo do Item)
  const [selectedItem, setSelectedItem] = useState<Componente | null>(null);
  const [itemMovements, setItemMovements] = useState<any[]>([]);
  const [loadingMovements, setLoadingMovements] = useState(false);

  // Quick Action Modal state (Entrada / Saída rápida)
  const [quickAction, setQuickAction] = useState<{
    type: "entrada" | "saida" | null;
    item: Componente | null;
  }>({ type: null, item: null });

  // Quick action form state
  const [quickQty, setQuickQty] = useState<string>("0");
  const [quickReason, setQuickReason] = useState<string>("");
  const [quickOrigin, setQuickOrigin] = useState<string>("");
  const [quickCost, setQuickCost] = useState<string>("0");

  // Load all products to detect which ones use this inventory item
  // Fetch movements for the selected item dynamically
  useEffect(() => {
    if (!selectedItem) {
      setItemMovements([]);
      return;
    }
    setLoadingMovements(true);
    const q = query(
      collection(db, "insumo_movements"),
      where("insumoId", "==", selectedItem.id),
      limit(200)
    );
    const unsub = onSnapshot(q, (snap) => {
      const moves = snap.docs.map(d => {
        const data = d.data() as any;
        const typeMapped = (data.type === 'out') ? 'saida' : (data.type === 'in' ? 'entrada' : data.type);
        const quantityMapped = data.quantity !== undefined ? data.quantity : (data.quantityDeducted || 0);
        const reasonMapped = data.reason || (typeMapped === 'saida' ? `Consumo: ${data.productName || 'Produto'} (Ped. ${data.orderCode || '?'})` : 'Entrada de Estoque');
        
        let dateVal = data.date;
        if (!dateVal && data.timestamp) {
          dateVal = { seconds: Math.floor(new Date(data.timestamp).getTime() / 1000) };
        }

        return {
          id: d.id,
          ...data,
          type: typeMapped,
          quantity: quantityMapped,
          reason: reasonMapped,
          date: dateVal
        };
      });
      // Sort desc by date
      moves.sort((a, b) => {
        const timeA = a.date?.seconds || 0;
        const timeB = b.date?.seconds || 0;
        return timeB - timeA;
      });
      setItemMovements(moves);
      setLoadingMovements(false);
    }, (err) => {
      console.error("Error loading movements: ", err);
      setLoadingMovements(false);
    });

    return unsub;
  }, [selectedItem]);

  const safeComponentes = asArray<Componente>(componentes).filter(Boolean);
  const safeProducts = asArray<Product>(products).filter(Boolean);

  // KPIs
  const totalInsumosCount = safeComponentes.length;
  const activeInsumos = safeComponentes.filter((c) => c.isActive !== false);
  const lowStockCount = activeInsumos.filter((c) => asNumber(c.quantity, 0) <= asNumber(c.minQuantity, 0) && asNumber(c.quantity, 0) > 0).length;
  const criticalStockCount = activeInsumos.filter((c) => asNumber(c.quantity, 0) === 0).length;
  const totalStockValue = activeInsumos.reduce((acc, c) => acc + asNumber(c.quantity, 0) * getEffectiveInsumoUnitCost(c, safeComponentes), 0);

  // Filter components
  const filtered = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return safeComponentes.filter((c) => {
      // Search
      const matchesSearch =
        asString(c.name).toLowerCase().includes(q) ||
        asString(c.code).toLowerCase().includes(q) ||
        asString(c.category).toLowerCase().includes(q) ||
        asString(c.subcategory).toLowerCase().includes(q) ||
        asString(c.description).toLowerCase().includes(q);

      if (!matchesSearch) return false;

      // Filter quick types
      const isItemActive = c.isActive !== false;
      const isComponent = c.classification === "componente";
      const isInsumo = c.classification === "insumo" || !c.classification; // default to insumo
      const qty = asNumber(c.quantity, 0);
      const minQty = asNumber(c.minQuantity, 0);

      const isManufactured = isManufacturedComponent(c);
      switch (filterType) {
        case "insumo":
          return isInsumo && !isManufactured && isItemActive;
        case "componente":
          return (isComponent || isManufactured) && isItemActive;
        case "fabricados":
          return isManufactured && isItemActive;
        case "adicionais":
          return Boolean(c.availableAsAddon) && isItemActive;
        case "critico":
          return qty === 0 && isItemActive;
        case "baixo_minimo":
          return qty <= minQty && qty > 0 && isItemActive;
        case "sem_movimentacao":
          return isItemActive;
        default:
          return true; // show all (including inactive)
      }
    });
  }, [safeComponentes, searchTerm, filterType]);

  // Handle Quick Entry or Exit
  const handleQuickActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const item = quickAction.item;
    const type = quickAction.type;
    const qty = parseFloat(quickQty) || 0;

    if (!item || !type || qty <= 0) {
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Por favor, preencha os dados corretamente.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId,
      data: { success: true, title: 'Sucesso' }
    });
      return;
    }

    try {
      const currentQty = item.quantity || 0;
      let newQty = currentQty;

      if (type === "entrada") {
        newQty = currentQty + qty;
      } else {
        newQty = currentQty - qty;
        if (newQty < 0) {
          orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro: O estoque não pode ficar negativo!",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId,
      data: { success: false, title: 'Erro' }
    });
          return;
        }
      }

      const res = await fetch('/api/inventory/movement', {
        method: 'POST',
        headers: await getAdminAuthHeaders(true),
        body: JSON.stringify({
          componenteId: item.id,
          type,
          quantity: qty,
          reason: quickReason || (type === "entrada" ? "Entrada Manual" : "Saída Manual"),
          origin: quickOrigin || "Madrinha Principal",
          cost: parseFloat(quickCost) || item.unitCost || 0,
          user: "Madrinha Admin",
          componenteName: item.name,
          companyId
        })
      });
      const result = await res.json();
      if (!result.success) throw new Error(result.error);

      const updatePayload: Partial<Componente> = {
        quantity: result.newQuantity,
      };

      if (type === "entrada" && parseFloat(quickCost) > 0) {
        updatePayload.unitCost = parseFloat(quickCost);
      }

      // Reset
      setQuickAction({ type: null, item: null });
      setQuickQty("0");
      setQuickReason("");
      setQuickOrigin("");
      setQuickCost("0");
      
      // If selectedItem is active, update details view immediately
      if (selectedItem?.id === item.id) {
        setSelectedItem({ ...selectedItem, ...updatePayload });
      }

    } catch (err) {
      console.error("Error executing quick stock action: ", err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao salvar a movimentação.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId,
      data: { success: false, title: 'Erro' }
    });
    }
  };

  // Toggle active status (Soft delete / inactivate)
  const handleToggleActive = async (item: Componente) => {
    try {
      const nextActive = item.isActive === false ? true : false;
      const confirmMsg = nextActive 
        ? `Deseja reativar o item "${item.name}"?` 
        : `Deseja inativar o item "${item.name}"? Ele continuará no histórico de forma segura.`;

      const confirmed = await appConfirm({
        title: nextActive ? "Reativar Insumo?" : "Inativar Insumo?",
        message: confirmMsg,
        confirmLabel: nextActive ? "Sim, Reativar" : "Sim, Inativar",
        destructive: !nextActive,
      });

      if (confirmed) {
        await onSaveComponente({ id: item.id, isActive: nextActive });
        
        if (selectedItem?.id === item.id) {
          setSelectedItem({ ...selectedItem, isActive: nextActive });
        }
        appToast(nextActive ? "Insumo reativado!" : "Insumo inativado!", "success");
      }
    } catch (err) {
      console.error("Error toggling active status: ", err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao alterar status do item.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId,
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleDeleteItem = async (item: Componente) => {
    const confirmed = await appConfirm({
      title: "Excluir Insumo?",
      message: `Deseja realmente excluir "${item.name}"? Esta ação não pode ser desfeita.`,
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (!confirmed) return;

    try {
      await onDeleteComponente(item.id);
      if (selectedItem?.id === item.id) {
        setSelectedItem(null);
      }
      appToast("Insumo excluído com sucesso!", "success");
    } catch (err) {
      console.error("Error deleting insumo:", err);
      appToast("Erro ao excluir insumo.", "error");
    }
  };

  // Get status color & label
  const getStatus = (item: Componente) => {
    if (item.isActive === false) {
      return { label: "Inativo", color: "bg-slate-100 text-slate-500 border-slate-200", led: "bg-slate-400" };
    }
    if (item.quantity === 0) {
      return { label: "Crítico", color: "bg-rose-50 text-rose-700 border-rose-200/60", led: "bg-rose-500 animate-pulse" };
    }
    if (item.quantity <= item.minQuantity) {
      return { label: "Atenção", color: "bg-amber-50 text-amber-700 border-amber-200/60", led: "bg-amber-500 animate-pulse" };
    }
    return { label: "Normal", color: "bg-emerald-50 text-emerald-700 border-emerald-200/60", led: "bg-emerald-500" };
  };

  // Filtered list of products using the selected item
  const productsUsingSelectedItem = useMemo(() => {
    if (!selectedItem) return [];
    return safeProducts.filter(
      (p) =>
        asArray<any>(p?.insumos).some((i) => i && i.insumoId === selectedItem.id) ||
        asArray<any>(p?.kitItems).some((k) => k && k.id === selectedItem.id)
    );
  }, [selectedItem, safeProducts]);

  // Average consumption calculated from recent exit/consumption movements
  const averageConsumption = useMemo(() => {
    if (itemMovements.length === 0) return 0;
    const exitMovements = itemMovements.filter(m => m.type === "saida");
    if (exitMovements.length === 0) return 0;
    const totalQty = exitMovements.reduce((sum, m) => sum + (m.quantity || 0), 0);
    return (totalQty / exitMovements.length).toFixed(1);
  }, [itemMovements]);

  // Recent purchases calculated from entries with reason related to "Compra" or just entries
  const lastPurchases = useMemo(() => {
    return itemMovements.filter(m => m.type === "entrada");
  }, [itemMovements]);

  if (isModalOpen && editingComponente) {
    return (
      <InsumoFormModal
        isPage={true}
        companyId={companyId}
        editing={editingComponente}
        existingInsumos={safeComponentes}
        onClose={() => { setIsModalOpen(false); setEditingComponente(null); }}
        onSave={async (data) => {
          await onSaveComponente(data);
          setIsModalOpen(false);
          setEditingComponente(null);
        }}
      />
    );
  }

  if (quickAction.type && quickAction.item) {
    const isEntrada = quickAction.type === "entrada";
    return (
      <AdminFormPageShell
        title={`Nova ${isEntrada ? "entrada" : "saída"} de estoque`}
        onBack={() => setQuickAction({ type: null, item: null })}
        icon={<Layers size={18} strokeWidth={1.75} />}
      >
        <form
          onSubmit={(e) => {
            if (!quickQty || Number(quickQty) <= 0 || !quickReason.trim()) {
              e.preventDefault();
              focusFirstFormError(e.currentTarget);
              return;
            }
            handleQuickActionSubmit(e);
          }}
          className="w-full flex flex-col"
        >
          <AdminFormSection
            title={`Movimentação — ${quickAction.item.name}`}
            icon={<Layers size={16} strokeWidth={1.75} />}
            tint={isEntrada ? "sky" : "rose"}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label htmlFor="comp-move-qty" className="admin-form-label">
                  Quantidade ({quickAction.item.unit}) <span className="text-rose-500">*</span>
                </label>
                <input
                  id="comp-move-qty"
                  type="number"
                  step="any"
                  min="0.01"
                  required
                  className="admin-form-input tabular-nums"
                  placeholder="0"
                  value={quickQty}
                  onChange={(e) => setQuickQty(e.target.value)}
                />
              </div>

              {isEntrada ? (
                <div>
                  <label htmlFor="comp-move-cost" className="admin-form-label">
                    Custo unitário (R$)
                  </label>
                  <input
                    id="comp-move-cost"
                    type="number"
                    step="0.0001"
                    min="0"
                    className="admin-form-input tabular-nums"
                    placeholder="0,00"
                    value={quickCost}
                    onChange={(e) => setQuickCost(e.target.value)}
                  />
                </div>
              ) : (
                <div>
                  <span className="admin-form-label">Estoque atual</span>
                  <div className="h-[42px] px-3.5 rounded-[12px] border border-slate-200/80 bg-slate-50/70 flex items-center text-[15px] font-semibold text-[#1E293B] tabular-nums">
                    {quickAction.item.quantity} {quickAction.item.unit}
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="comp-move-reason" className="admin-form-label">
                  Motivo / descrição <span className="text-rose-500">*</span>
                </label>
                <input
                  id="comp-move-reason"
                  type="text"
                  required
                  placeholder={
                    isEntrada
                      ? "Ex: Compra com fornecedor, ajuste"
                      : "Ex: Consumo de produção, perda"
                  }
                  className="admin-form-input"
                  value={quickReason}
                  onChange={(e) => setQuickReason(e.target.value)}
                />
              </div>

              <div>
                <label htmlFor="comp-move-origin" className="admin-form-label">
                  {isEntrada ? "Origem / fornecedor" : "Origem / destino"}
                </label>
                <input
                  id="comp-move-origin"
                  type="text"
                  placeholder="Ex: Madrinha Central, setor de costura"
                  className="admin-form-input"
                  value={quickOrigin}
                  onChange={(e) => setQuickOrigin(e.target.value)}
                />
              </div>
            </div>
          </AdminFormSection>

          <AdminFormActions
            onCancel={() => setQuickAction({ type: null, item: null })}
            cancelLabel="Cancelar"
            submitLabel={`Confirmar ${isEntrada ? "entrada" : "saída"}`}
          />
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-6">
      
      {/* KPIs Grid - Clean 3D Premium design */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { 
            label: "Total de Insumos", 
            value: totalInsumosCount, 
            subtitle: "Itens catalogados",
            color: "text-slate-900",
            bg: "from-blue-50/50 to-indigo-50/20 border-blue-100",
            icon: <Layers size={20} className="text-blue-600" />
          },
          { 
            label: "Estoque Baixo", 
            value: lowStockCount, 
            subtitle: "Abaixo do ponto de reposição",
            color: "text-amber-700",
            bg: "from-amber-50/60 to-orange-50/20 border-amber-100",
            icon: <AlertTriangle size={20} className="text-amber-500 animate-pulse" />
          },
          { 
            label: "Sem Estoque (Crítico)", 
            value: criticalStockCount, 
            subtitle: "Exige reposição imediata",
            color: "text-rose-700",
            bg: "from-rose-50/60 to-red-50/20 border-rose-100",
            icon: <AlertCircle size={20} className="text-rose-500" />
          },
          { 
            label: "Investimento em Estoque", 
            value: formatCurrency(totalStockValue), 
            subtitle: "Valor patrimonial ativo",
            color: "text-emerald-700",
            bg: "from-emerald-50/60 to-teal-50/20 border-emerald-100",
            icon: <DollarSign size={20} className="text-emerald-600" />
          },
        ].map((ind, idx) => (
          <div 
            key={idx} 
            className={`bg-white rounded-3xl border border-slate-200 shadow-[0_4px_20px_rgba(0,0,0,0.02)] p-6 transition-all hover:translate-y-[-2px] hover:shadow-[0_8px_30px_rgba(142,91,245,0.06)] bg-gradient-to-br ${ind.bg}`}
          >
            <div className="flex justify-between items-start mb-3">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block">{ind.label}</span>
              <div className="p-2 rounded-xl bg-white shadow-xs border border-slate-100">
                {ind.icon}
              </div>
            </div>
            <span className={`text-2xl font-black ${ind.color} tracking-tight block`}>{ind.value}</span>
            <span className="text-[10px] text-slate-400 font-bold block mt-1">{ind.subtitle}</span>
          </div>
        ))}
      </div>

      {/* SEARCH, ADD & QUICK FILTERS */}
      <div className="bg-white/75 backdrop-blur-md p-6 rounded-[22px] border border-white/80 shadow-sm flex flex-col gap-5">
        
        {/* Top bar with search input and Novo Item button */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
            <div className="relative flex-1 max-w-lg">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                placeholder="Pesquisar por nome, código interno ou categoria..."
                className="w-full pl-12 pr-4 py-3.5 bg-pink-50/10 border border-pink-100/20 rounded-2xl text-xs font-semibold focus:border-pink-300 focus:bg-white focus:ring-4 focus:ring-pink-300/10 outline-none transition-all text-[#1C1C1E]"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
          </div>
          
          <button
            onClick={() => { 
              if (onNavigateNewItem) {
                onNavigateNewItem();
              } else {
                setEditingComponente({}); 
                setIsModalOpen(true); 
              }
            }}
            className="flex items-center justify-center gap-2 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white px-6 py-4 rounded-2xl text-xs font-bold uppercase tracking-wider transition-all active:scale-[0.98] shadow-md shadow-pink-500/10 shrink-0"
          >
            <Plus size={16} /> Novo Item de Estoque
          </button>
        </div>

        {/* Horizontal quick filter badges */}
        <div className="border-t border-pink-50 pt-4">
          <div className="flex flex-wrap gap-2">
            {[
              { id: "all", label: "Todos os Itens", count: totalInsumosCount },
              { id: "insumo", label: "Insumos (Consumíveis)", count: activeInsumos.filter(c => (c.classification === "insumo" || !c.classification) && !isManufacturedComponent(c)).length },
              { id: "componente", label: "Componentes", count: activeInsumos.filter(c => c.classification === "componente" || isManufacturedComponent(c)).length },
              { id: "fabricados", label: "Fabricados (Receita)", count: activeInsumos.filter(c => isManufacturedComponent(c)).length, badge: "bg-indigo-100 text-indigo-700 font-bold" },
              { id: "adicionais", label: "Adicionais", count: activeInsumos.filter(c => Boolean(c.availableAsAddon)).length, badge: "bg-purple-100 text-purple-700 font-bold" },
              { id: "baixo_minimo", label: "Abaixo do Mínimo", count: lowStockCount, badge: "bg-amber-100 text-amber-700 font-bold" },
              { id: "critico", label: "Estoque Crítico (Zerado)", count: criticalStockCount, badge: "bg-rose-100 text-rose-700 font-bold" }
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setFilterType(f.id as any)}
                className={`px-4 py-2.5 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all flex items-center gap-2 border ${
                  filterType === f.id
                    ? "bg-pink-500 text-white border-transparent shadow-[0_4px_12px_rgba(236,72,153,0.15)] scale-[1.02]"
                    : "bg-pink-50/10 text-gray-500 border-pink-100/20 hover:bg-pink-50/20"
                }`}
              >
                {f.label}
                <span className={`px-1.5 py-0.5 rounded-md text-[9px] ${
                  filterType === f.id ? "bg-white/25 text-white" : f.badge || "bg-pink-50 text-pink-700"
                }`}>
                  {f.count}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ACTIVE CRITICAL ALERTS BANNER (LEDs only when adding value) */}
      {(lowStockCount > 0 || criticalStockCount > 0) && (
        <div className="bg-amber-50 border border-amber-200/70 p-5 rounded-3xl flex flex-col md:flex-row md:items-center justify-between gap-4 animate-fade-in shadow-xs">
          <div className="flex items-start gap-4">
            <div className="p-3 bg-amber-100 text-amber-600 rounded-2xl shrink-0">
              <AlertTriangle size={22} className="animate-bounce" />
            </div>
            <div>
              <h4 className="text-xs font-black uppercase tracking-wider text-amber-900">Atenção ao Ponto de Reposição</h4>
              <p className="text-[11px] text-amber-700 font-semibold mt-0.5">
                Há <strong className="font-extrabold text-amber-900">{criticalStockCount} itens zerados</strong> e <strong className="font-extrabold text-amber-900">{lowStockCount} itens abaixo do estoque mínimo</strong>. Complete compras ou registre entradas para manter o fluxo de produção estável.
              </p>
            </div>
          </div>
          <button
            onClick={() => setFilterType("baixo_minimo")}
            className="px-5 py-3 bg-amber-600 hover:bg-amber-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider shadow-sm transition-all text-center shrink-0 self-start md:self-center"
          >
            Ver Itens Críticos
          </button>
        </div>
      )}

      {/* RESPONSIVE TABLE LISTING */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-[0_4px_20px_rgba(0,0,0,0.02)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50/75 border-b border-slate-100">
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400">Item / SKU</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400">Tipo</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400">Categoria</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400">Custo / Consumo</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400 text-center">Qtd Atual</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400 text-center">Qtd Mínima</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400 text-center">Status</th>
                <th className="p-5 text-[10px] font-black uppercase tracking-widest text-slate-400 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-10 text-center text-slate-400">
                    <Package size={40} className="mx-auto text-slate-300 mb-3" />
                    <p className="text-xs font-bold uppercase tracking-wider">Nenhum item encontrado</p>
                    <p className="text-[11px] text-slate-400 mt-1">Experimente mudar o filtro ou cadastrar novos insumos.</p>
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const statusInfo = getStatus(item);
                  const isItemActive = item.isActive !== false;
                  const unitShort = getUnitShortLabel(item.unit);
                  const isManufactured = isManufacturedComponent(item);
                  const prodMode = getComponentProductionMode(item);
                  const unitCostVal = getEffectiveInsumoUnitCost(item, safeComponentes);
                  const categoryPath = [item.category, item.subcategory].filter(Boolean).join(" › ");
                  const compCount = asArray(item.composition).length;
                  
                  return (
                    <tr 
                      key={item.id}
                      onClick={() => setSelectedItem(item)}
                      className={`hover:bg-[#F5F5F7]/40 cursor-pointer transition-all ${!isItemActive ? "opacity-60 bg-slate-50/40" : ""}`}
                    >
                      {/* Name / SKU */}
                      <td className="p-5">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-extrabold text-xs text-slate-800 hover:text-pink-500 transition-colors">{item.name}</span>
                            {isManufactured && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[9px] font-bold">
                                {prodMode === "sob_encomenda" ? "Sob encomenda" : "Estoque"}
                                {compCount > 0 ? ` • ${compCount} ${compCount === 1 ? "item" : "itens"}` : ""}
                              </span>
                            )}
                            {item.availableAsAddon && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200/70 text-[9px] font-bold">
                                <Sparkles size={9} />
                                Adicional {formatCurrency(item.addonSalePrice || 0)}
                              </span>
                            )}
                          </div>
                          {item.description && (
                            <span className="block text-[11px] text-slate-500 line-clamp-1 mt-0.5">{item.description}</span>
                          )}
                          {item.code && (
                            <span className="block font-mono text-[9px] font-black text-slate-400 uppercase tracking-widest mt-0.5">{item.code}</span>
                          )}
                        </div>
                      </td>

                      {/* Tipo badge */}
                      <td className="p-5">
                        <span className={`px-2.5 py-1 rounded-lg text-[9px] font-black uppercase tracking-wider whitespace-nowrap ${
                          isManufactured
                            ? "bg-indigo-50 text-indigo-700 border border-indigo-200/80"
                            : item.classification === "componente" 
                            ? "bg-blue-50 text-blue-700 border border-blue-100" 
                            : "bg-teal-50 text-teal-700 border border-teal-100"
                        }`}>
                          {isManufactured ? "Fabricado" : item.classification === "componente" ? "Componente" : "Insumo"}
                        </span>
                      </td>

                      {/* Category > Subcategory */}
                      <td className="p-5">
                        <span className="text-xs text-slate-600 font-semibold">{categoryPath || "---"}</span>
                      </td>

                      {/* Unit Cost / Consumption Unit */}
                      <td className="p-5">
                        <span className="font-mono text-xs font-bold text-slate-800">
                          {formatUnitCost(unitCostVal)}
                          <span className="text-slate-400 font-semibold">/{unitShort}</span>
                        </span>
                      </td>

                      {/* Quantity */}
                      <td className="p-5 text-center">
                        <span className="font-mono text-xs font-black text-slate-800 block">
                          {formatMeasureQuantity(item.quantity)} <span className="text-[10px] text-slate-400 font-semibold">{unitShort}</span>
                        </span>
                        {asNumber(item.reservedQuantity, 0) > 0 && (
                          <span className="inline-block mt-0.5 text-[9px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 font-mono">
                            Res: {formatMeasureQuantity(asNumber(item.reservedQuantity, 0))} • Livre: {formatMeasureQuantity(Math.max(0, asNumber(item.quantity, 0) - asNumber(item.reservedQuantity, 0)))}
                          </span>
                        )}
                      </td>

                      {/* Min Quantity */}
                      <td className="p-5 text-center">
                        <span className="font-mono text-xs text-slate-400 font-bold">
                          {formatMeasureQuantity(item.minQuantity)}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="p-5 text-center">
                        <div className="flex items-center justify-center">
                          <span className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider border flex items-center gap-1.5 ${statusInfo.color}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.led}`} />
                            {statusInfo.label}
                          </span>
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="p-5 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          {isItemActive && (
                            <>
                              {/* Quick Entrada */}
                              <button
                                onClick={() => setQuickAction({ type: "entrada", item })}
                                title="Registrar Entrada"
                                className="p-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-600 rounded-xl transition-all active:scale-95 border border-emerald-200/30"
                              >
                                <ArrowUpRight size={15} />
                              </button>

                              {/* Quick Saída */}
                              <button
                                onClick={() => setQuickAction({ type: "saida", item })}
                                title="Registrar Saída"
                                className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl transition-all active:scale-95 border border-rose-200/30"
                              >
                                <ArrowDownLeft size={15} />
                              </button>
                            </>
                          )}

                          {/* Edit */}
                          <button
                            onClick={() => { setEditingComponente(item); setIsModalOpen(true); }}
                            title="Editar Dados"
                            className="p-2 bg-slate-50 hover:bg-slate-100 text-slate-600 rounded-xl transition-all active:scale-95 border border-slate-200/50"
                          >
                            <Edit size={15} />
                          </button>

                          {/* Inativar/Reativar Toggle */}
                          <button
                            type="button"
                            onClick={() => handleToggleActive(item)}
                            title={isItemActive ? "Inativar" : "Reativar"}
                            className={`p-2 rounded-xl transition-all active:scale-95 border cursor-pointer ${
                              isItemActive 
                                ? "bg-amber-50 hover:bg-amber-100 text-amber-600 border-amber-200/30" 
                                : "bg-teal-50 hover:bg-teal-100 text-teal-600 border-teal-200/30"
                            }`}
                          >
                            {isItemActive ? <Power size={15} /> : <RotateCcw size={15} />}
                          </button>

                          {/* Excluir */}
                          <button
                            type="button"
                            onClick={() => handleDeleteItem(item)}
                            title="Excluir"
                            className="p-2 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl transition-all active:scale-95 border border-rose-200/40 cursor-pointer"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ITEM SUMMARY DETAIL MODAL (RESUMO DO ITEM) */}
      <AnimatePresence>
        {selectedItem && (
          <div className="fixed inset-0 z-[150] flex items-center justify-end bg-slate-900/60 backdrop-blur-md">
            <motion.div
              initial={{ x: "100%", opacity: 0.9 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0.9 }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="bg-slate-50 w-full max-w-4xl h-full shadow-2xl border-l border-slate-200 flex flex-col overflow-hidden"
            >
              {/* Header */}
              <div className="p-6 bg-white border-b border-slate-200 flex justify-between items-center shrink-0">
                <div className="flex items-center gap-3">
                  <div className={`p-3 rounded-2xl ${selectedItem.classification === "componente" ? "bg-indigo-50 text-indigo-600" : "bg-teal-50 text-teal-600"}`}>
                    <Package size={24} />
                  </div>
                  <div>
                    <h3 className="text-lg font-black tracking-tight text-slate-800 leading-tight">{selectedItem.name}</h3>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">SKU: {selectedItem.code || "N/A"}</span>
                      <span className="text-slate-200">•</span>
                      <span className={`text-[10px] font-extrabold uppercase tracking-wider ${
                        selectedItem.classification === "componente" ? "text-indigo-600" : "text-teal-600"
                      }`}>{selectedItem.classification === "componente" ? "Componente" : "Insumo"}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => { setEditingComponente(selectedItem); setSelectedItem(null); setIsModalOpen(true); }}
                    className="flex items-center gap-1.5 px-4 py-2 border border-slate-200 rounded-xl text-[10px] font-black uppercase text-slate-600 hover:bg-slate-50"
                  >
                    <Edit size={14} /> Editar
                  </button>
                  <button
                    onClick={() => setSelectedItem(null)}
                    className="p-2.5 hover:bg-slate-100 rounded-full text-slate-400 hover:text-slate-600 transition-all"
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              {/* 6 CARDS CONTENT */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                
                {/* Visual Header / Summary widgets */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  
                  {/* CARD 1: DADOS GERAIS */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
                    <div>
                      <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-2">DADOS GERAIS</span>
                      <div className="space-y-2 text-xs font-semibold">
                        <div className="flex justify-between py-1 border-b border-slate-50 gap-2">
                          <span className="text-slate-400">Categoria:</span>
                          <span className="text-slate-700 text-right">
                            {[selectedItem.category, selectedItem.subcategory].filter(Boolean).join(" › ") || "---"}
                          </span>
                        </div>
                        {selectedItem.description && (
                          <div className="flex justify-between py-1 border-b border-slate-50 gap-2">
                            <span className="text-slate-400">Descrição:</span>
                            <span className="text-slate-700 text-right line-clamp-2 max-w-[170px]">{selectedItem.description}</span>
                          </div>
                        )}
                        <div className="flex justify-between py-1 border-b border-slate-50 gap-2">
                          <span className="text-slate-400">Embalagem:</span>
                          <span className="text-slate-700 text-right">
                            {getPurchasePackageLabel(selectedItem.purchasePackageType)}
                            {selectedItem.quantityPerPackage
                              ? ` (${formatMeasureQuantity(selectedItem.quantityPerPackage)} ${getUnitShortLabel(selectedItem.packageContentUnit || selectedItem.unit)})`
                              : ""}
                          </span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-50">
                          <span className="text-slate-400">Consumo:</span>
                          <span className="text-slate-700">{getUnitShortLabel(selectedItem.unit)}</span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-50">
                          <span className="text-slate-400">Localização:</span>
                          <span className="text-slate-700">{selectedItem.location || "Não informada"}</span>
                        </div>
                        <div className="flex justify-between py-1">
                          <span className="text-slate-400">Fornecedor:</span>
                          <span className="text-slate-700 max-w-[140px] truncate text-right">{selectedItem.supplier || "Nenhum"}</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* CARD 2: ESTOQUE ATUAL */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
                    <div>
                      <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-2">ESTOQUE ATUAL</span>
                      <div className="text-center py-2">
                        <span className="text-3xl font-black text-slate-800 tracking-tight">
                          {formatMeasureQuantity(selectedItem.quantity)}
                          <span className="text-sm font-bold text-slate-400 ml-1">{getUnitShortLabel(selectedItem.unit)}</span>
                        </span>
                        
                        {/* Progress Bar Current vs Min */}
                        <div className="mt-4 w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div 
                            className={`h-full rounded-full ${
                              selectedItem.quantity === 0 
                                ? "bg-rose-500" 
                                : selectedItem.quantity <= selectedItem.minQuantity 
                                ? "bg-amber-500" 
                                : "bg-emerald-500"
                            }`}
                            style={{ width: `${Math.min(100, (selectedItem.quantity / (selectedItem.minQuantity || 1)) * 100)}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[10px] font-bold text-slate-400 mt-1.5">
                          <span>Estoque Mínimo: {formatMeasureQuantity(selectedItem.minQuantity)}</span>
                          <span>
                            {selectedItem.quantity === 0 
                              ? "Esgotado" 
                              : selectedItem.quantity <= selectedItem.minQuantity 
                              ? "Abaixo do Mínimo" 
                              : "Seguro"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* CARD 5: CONSUMO MÉDIO & CUSTOS */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
                    <div>
                      <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block mb-2 font-mono">FINANCEIRO & ADICIONAL</span>
                      <div className="space-y-3">
                        <div className="flex justify-between items-center">
                          <span className="text-xs text-slate-400 font-semibold">Custo / Consumo:</span>
                          <span className="text-sm font-black text-pink-500 font-mono">
                            {formatUnitCost(getEffectiveInsumoUnitCost(selectedItem, safeComponentes))}/{getUnitShortLabel(selectedItem.unit)}
                          </span>
                        </div>
                        {isManufacturedComponent(selectedItem) && (
                          <div className="flex justify-between items-center">
                            <span className="text-xs text-slate-400 font-semibold">Produção:</span>
                            <span className="text-[11px] font-bold text-indigo-700">
                              {getComponentProductionMode(selectedItem) === "sob_encomenda"
                                ? "Sob encomenda"
                                : "Estoque antecipado"}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between items-center">
                          <span className="text-xs text-slate-400 font-semibold">Venda Adicional:</span>
                          <span className={`text-xs font-bold font-mono ${selectedItem.availableAsAddon ? "text-purple-700" : "text-slate-400"}`}>
                            {selectedItem.availableAsAddon
                              ? formatCurrency(selectedItem.addonSalePrice || 0)
                              : "Não ativo"}
                          </span>
                        </div>
                        <div className="flex justify-between items-center pt-2 border-t border-slate-50">
                          <span className="text-xs text-slate-400 font-semibold">Consumo Médio:</span>
                          <span className="text-xs text-rose-600 font-black">{averageConsumption} {getUnitShortLabel(selectedItem.unit)} / ação</span>
                        </div>
                      </div>
                    </div>
                  </div>

                </div>

                {/* Composição multinível (quando componente fabricado) */}
                {isManufacturedComponent(selectedItem) && (() => {
                  const recipe = calculateComponentRecipeCost(
                    selectedItem.composition,
                    asNumber(selectedItem.recipeYield, 1),
                    safeComponentes,
                    { rootComponentId: selectedItem.id }
                  );
                  return (
                    <div className="bg-white p-6 rounded-3xl border border-indigo-100 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                        <div>
                          <span className="text-[10px] font-black uppercase tracking-wider text-indigo-700 block">
                            COMPOSIÇÃO DO COMPONENTE FABRICADO
                          </span>
                          <span className="text-[11px] text-slate-500 font-semibold">
                            Rendimento: {formatMeasureQuantity(recipe.recipeYield || asNumber(selectedItem.recipeYield, 1))}{" "}
                            {getUnitShortLabel(selectedItem.unit)} por receita • Total:{" "}
                            <strong className="text-slate-800">{formatCurrency(recipe.totalCompositionCost)}</strong>
                          </span>
                        </div>
                        <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-mono font-black">
                          {formatUnitCost(recipe.isValid ? recipe.unitCost : getEffectiveInsumoUnitCost(selectedItem, safeComponentes))}/
                          {getUnitShortLabel(selectedItem.unit)}
                        </span>
                      </div>

                      {recipe.lines.length > 0 ? (
                        <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl overflow-hidden">
                          {recipe.lines.map((line, idx) => (
                            <div
                              key={`${line.insumoId}-${idx}`}
                              className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs bg-slate-50/40"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-slate-800 truncate">{line.name}</span>
                                  {line.code && (
                                    <span className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600">
                                      {line.code}
                                    </span>
                                  )}
                                  {line.isManufactured && (
                                    <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">
                                      Subcomponente
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10.5px] text-slate-500">
                                  {formatMeasureQuantity(line.quantity)} {getUnitShortLabel(line.unit)} ×{" "}
                                  {formatUnitCost(line.unitCost)}/{getUnitShortLabel(line.targetUnit)}
                                </span>
                              </div>
                              <span className="font-mono font-black text-slate-800 shrink-0">
                                {formatCurrency(line.subtotal)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">
                          Nenhum item cadastrado nesta composição.
                        </p>
                      )}
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
                  
                  {/* CARD 3: HISTÓRICO DE MOVIMENTAÇÕES (Span 7) */}
                  <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs md:col-span-7 flex flex-col h-[400px]">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-4">HISTÓRICO DE MOVIMENTAÇÕES</span>
                    
                    <div className="flex-1 overflow-y-auto space-y-3 pr-2">
                      {loadingMovements ? (
                        <div className="text-center py-10 text-xs text-slate-400">Carregando movimentações...</div>
                      ) : itemMovements.length === 0 ? (
                        <div className="text-center py-10 text-xs text-slate-400">
                          <History size={32} className="mx-auto text-slate-300 mb-2" />
                          Nenhuma movimentação registrada para este item.
                        </div>
                      ) : (
                        itemMovements.map((move) => (
                          <div 
                            key={move.id} 
                            className="p-3 bg-slate-50 rounded-xl border border-slate-100 flex justify-between items-start text-xs"
                          >
                            <div className="flex items-start gap-3">
                              <div className={`p-2 rounded-lg shrink-0 ${
                                move.type === "entrada" ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
                              }`}>
                                {move.type === "entrada" ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                              </div>
                              <div>
                                <span className="font-extrabold text-slate-800 block capitalize">{move.reason}</span>
                                <span className="text-[10px] text-slate-400 font-bold flex items-center gap-1.5 mt-0.5">
                                  <Clock size={10} />
                                  {(() => {
                                    const d = safeToDate(move?.date);
                                    return d ? d.toLocaleString("pt-BR") : "Agora";
                                  })()}
                                </span>
                              </div>
                            </div>

                            <span className={`font-mono font-black ${
                              move.type === "entrada" ? "text-emerald-600" : "text-rose-600"
                            }`}>
                              {move.type === "entrada" ? "+" : "-"}{asNumber(move.quantity, 0)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* CARD 4: PRODUTOS VINCULADOS & CARD 6 (Span 5) */}
                  <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xs md:col-span-5 flex flex-col h-[400px]">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-4">PRODUTOS VINCULADOS (RECEITA)</span>
                    
                    <div className="flex-1 overflow-y-auto space-y-3 pr-2">
                      {productsUsingSelectedItem.length === 0 ? (
                        <div className="text-center py-12 text-xs text-slate-400">
                          <ShoppingBag size={32} className="mx-auto text-slate-300 mb-2" />
                          Este item não está associado à Ficha Técnica de nenhum produto.
                        </div>
                      ) : (
                        productsUsingSelectedItem.map((p) => {
                          const quantityNeeded = asArray<any>(p?.insumos).find((i) => i && i.insumoId === selectedItem.id)?.quantity || 1;
                          
                          return (
                            <div key={p.id} className="p-3 bg-slate-50 border border-slate-150 rounded-xl flex items-center justify-between">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <img 
                                  src={p.image || "https://images.unsplash.com/photo-1513151233558-d860c5398176?w=200"} 
                                  className="w-10 h-10 object-cover rounded-lg bg-slate-200 border border-slate-200" 
                                  alt=""
                                  referrerPolicy="no-referrer"
                                />
                                <div className="min-w-0">
                                  <span className="text-xs font-extrabold text-slate-800 block truncate">{p.product_name}</span>
                                  <span className="text-[10px] text-slate-400 font-bold block">SKU: {p.code}</span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="text-xs font-black text-pink-500 block">{quantityNeeded} {selectedItem.unit}</span>
                                <span className="text-[9px] text-slate-400 font-bold block">p/ unidade</span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                </div>

              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
});
