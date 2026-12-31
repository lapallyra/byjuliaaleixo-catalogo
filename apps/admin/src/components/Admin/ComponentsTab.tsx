import { buildApiUrl } from "@lapallyra/api-client";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useAuth } from "../AuthProvider";
import React, { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Search,
  Plus,
  Filter,
  Package,
  AlertTriangle,
  Clock,
  X,
  Edit,
  Copy,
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
  Sparkles,
  Wrench,
  Gauge,
} from "lucide-react";
import { Componente, Product, ComponenteMovement, CompanyId, Equipment } from "@lapallyra/contracts";
import { formatCurrency, formatCurrencyPerUnit } from "@lapallyra/domain-rules";
import { safeFormat } from "@lapallyra/domain-rules";
import { InsumoFormModal } from "./InsumoFormModal";
import { EquipmentFormModal } from "./EquipmentFormModal";
import { EquipmentMaintenanceModal } from "./EquipmentMaintenanceModal";
import { asArray, asNumber, asString, safeToDate } from "@lapallyra/domain-rules";
import {
  calculateComponentRecipeCost,
  formatMeasureQuantity,
  formatUnitCost,
  getComponentProductionMode,
  getEffectiveInsumoUnitCost,
  getPurchasePackageLabel,
  getUnitShortLabel,
  isManufacturedComponent,
} from "@lapallyra/domain-rules";
import {
  calculateEquipmentMetrics,
  getEquipmentStatusMeta,
  getEquipmentUsageUnitMeta,
} from "@lapallyra/domain-rules";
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
} from "../../services/backendDataStore";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { appConfirm, appToast } from "../AppDialogProvider";
import { NumericInput } from "../ui/NumericInput";
import { OrderActionMenu, OrderActionMenuItem } from "./OrderActionMenu";

interface ComponentsTabProps {
  companyId?: CompanyId;
  products: Product[];
  componentes: Componente[];
  equipments?: Equipment[];
  onSaveComponente: (componente: Partial<Componente>) => Promise<void>;
  onDeleteComponente: (id: string) => Promise<void>;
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
  onNavigateNewItem?: () => void;
}

export const ComponentsTab: React.FC<ComponentsTabProps> = React.memo(({
  companyId,
  products,
  componentes,
  equipments = [],
  onSaveComponente,
  onDeleteComponente,
  onSaveEquipment,
  onDeleteEquipment,
  onRegisterEquipmentMaintenance,
  onRecordEquipmentManualUsage,
  onNavigateNewItem,
}) => {
  const orchestrator = useAdminOrchestrator();
  const { displayName } = useAuth();
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingComponente, setEditingComponente] = useState<Partial<Componente> | null>(null);
  const [isDuplicatingComponente, setIsDuplicatingComponente] = useState(false);

  // Equipment states
  const [isEquipmentModalOpen, setIsEquipmentModalOpen] = useState(false);
  const [editingEquipment, setEditingEquipment] = useState<Partial<Equipment> | null>(null);
  const [maintenanceTarget, setMaintenanceTarget] = useState<Equipment | null>(null);
  const [selectedEquipment, setSelectedEquipment] = useState<Equipment | null>(null);
  const [manualUsageTarget, setManualUsageTarget] = useState<Equipment | null>(null);
  const [manualUsageDeltaStr, setManualUsageDeltaStr] = useState("1");
  const [isSavingManualUsage, setIsSavingManualUsage] = useState(false);
  
  // Quick Filters
  const [filterType, setFilterType] = useState<
    | "all"
    | "insumo"
    | "componente"
    | "equipamento"
    | "manutencao_pendente"
    | "fabricados"
    | "adicionais"
    | "critico"
    | "baixo_minimo"
    | "sem_movimentacao"
  >("all");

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
  const safeEquipments = asArray<Equipment>(equipments).filter(Boolean);
  const safeProducts = asArray<Product>(products).filter(Boolean);
  const isMadeToOrderOnly = (item: Partial<Componente> | null | undefined) =>
    isManufacturedComponent(item) && getComponentProductionMode(item) === "sob_encomenda";

  // Equipment metrics & alerts
  const equipmentsWithMetrics = useMemo(
    () =>
      safeEquipments.map((eq) => ({
        eq,
        metrics: calculateEquipmentMetrics(eq),
      })),
    [safeEquipments]
  );

  const maintenanceAlertsCount = useMemo(
    () =>
      equipmentsWithMetrics.filter(
        ({ eq, metrics }) =>
          eq.isActive !== false && metrics.maintenanceAlertLevel !== "ok"
      ).length,
    [equipmentsWithMetrics]
  );

  const filteredEquipments = useMemo(() => {
    const q = searchTerm.toLowerCase();
    return equipmentsWithMetrics.filter(({ eq, metrics }) => {
      const matchesSearch =
        !q ||
        asString(eq.name).toLowerCase().includes(q) ||
        asString(eq.code).toLowerCase().includes(q) ||
        asString(eq.brand).toLowerCase().includes(q) ||
        asString(eq.model).toLowerCase().includes(q) ||
        asString(eq.category).toLowerCase().includes(q) ||
        asString(eq.subcategory).toLowerCase().includes(q);
      if (!matchesSearch) return false;
      if (filterType === "manutencao_pendente") {
        return eq.isActive !== false && metrics.maintenanceAlertLevel !== "ok";
      }
      return true;
    });
  }, [equipmentsWithMetrics, searchTerm, filterType]);

  // KPIs (componentes sob encomenda não mantêm estoque físico próprio)
  const totalInsumosCount = safeComponentes.length;
  const activeInsumos = safeComponentes.filter((c) => c.isActive !== false);
  const physicalActiveItems = activeInsumos.filter((c) => !isMadeToOrderOnly(c));
  const lowStockCount = physicalActiveItems.filter(
    (c) => asNumber(c.quantity, 0) <= asNumber(c.minQuantity, 0) && asNumber(c.quantity, 0) > 0
  ).length;
  const criticalStockCount = physicalActiveItems.filter(
    (c) => asNumber(c.quantity, 0) === 0
  ).length;
  const totalStockValue = physicalActiveItems.reduce(
    (acc, c) => acc + asNumber(c.quantity, 0) * getEffectiveInsumoUnitCost(c, safeComponentes),
    0
  );

  // Filter components
  const filtered = useMemo(() => {
    if (filterType === "equipamento" || filterType === "manutencao_pendente") {
      return [];
    }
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
      const isRecipeOnly = isManufactured && getComponentProductionMode(c) === "sob_encomenda";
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
          return !isRecipeOnly && qty === 0 && isItemActive;
        case "baixo_minimo":
          return !isRecipeOnly && qty <= minQty && qty > 0 && isItemActive;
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

      const res = await fetch(buildApiUrl('/api/inventory/movement'), {
        method: 'POST',
        headers: await getAdminAuthHeaders(true),
        body: JSON.stringify({
          componenteId: item.id,
          type,
          quantity: qty,
          reason: quickReason || (type === "entrada" ? "Entrada Manual" : "Saída Manual"),
          origin: quickOrigin || "Madrinha Principal",
          cost: parseFloat(quickCost) || item.unitCost || 0,
          user: displayName || "Administrador",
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

  const handleDuplicateItem = (item: Componente) => {
    const rawName = asString(item.name).trim();
    const copyName = /\(Cópia\)$/i.test(rawName) ? rawName : rawName ? `${rawName} (Cópia)` : "";
    const clonedComposition = asArray<Componente["composition"] extends Array<infer T> ? T : any>(
      item.composition
    )
      .filter((row) => row && row.insumoId)
      .map((row) => ({
        insumoId: row.insumoId,
        quantity: row.quantity,
        unit: row.unit,
      }));

    // Build a clean new-item draft copying specs, packaging, yield, costs, and addon config
    // while strictly stripping ID, SKU code, stock balance, reservations, and history.
    const draft: Partial<Componente> = {
      name: copyName,
      description: item.description ?? "",
      category: item.category ?? "",
      categoryId: item.categoryId ?? "",
      subcategory: item.subcategory ?? "",
      subcategoryId: item.subcategoryId ?? "",
      supplier: item.supplier ?? "",
      ...(item.brand ? { brand: item.brand } : {}),
      location: item.location ?? "",
      classification: item.classification,
      isManufactured: Boolean(item.isManufactured),
      productionMode: item.productionMode,
      recipeYield: item.recipeYield,
      composition: clonedComposition,
      unit: item.unit,
      purchasePackageType: item.purchasePackageType,
      packagesPurchased: item.packagesPurchased,
      quantityPerPackage: item.quantityPerPackage,
      packageContentUnit: item.packageContentUnit,
      usesYieldPricing: Boolean(item.usesYieldPricing),
      yieldQuantity: item.yieldQuantity,
      linkedEquipmentId: item.linkedEquipmentId ?? "",
      linkedEquipmentName: item.linkedEquipmentName ?? "",
      totalPurchaseValue: item.totalPurchaseValue,
      costPrice: item.costPrice,
      investimento: item.investimento,
      unitCost: item.unitCost,
      unitValue: item.unitValue,
      computedRecipeTotalCost: item.computedRecipeTotalCost,
      totalConsumedUnitsAcquired: item.totalConsumedUnitsAcquired,
      minQuantity: item.minQuantity,
      criticalLimit: item.criticalLimit,
      availableAsAddon: Boolean(item.availableAsAddon),
      addonSalePrice: item.addonSalePrice,
      isActive: true,
      companyId: item.companyId,
      quantity: 0,
    };

    setSelectedItem(null);
    setEditingComponente(draft);
    setIsDuplicatingComponente(true);
    setIsModalOpen(true);
  };

  const getItemActionMenuItems = (item: Componente): OrderActionMenuItem[] => {
    const isItemActive = item.isActive !== false;
    const isManufactured = isManufacturedComponent(item);
    const prodMode = getComponentProductionMode(item);
    const canMoveStock = isItemActive && !(isManufactured && prodMode === "sob_encomenda");

    return [
      ...(canMoveStock
        ? [
            {
              id: "entrada",
              label: "Registrar entrada",
              icon: <ArrowUpRight size={14} strokeWidth={1.7} className="text-emerald-700" />,
              action: () => setQuickAction({ type: "entrada", item }),
            },
            {
              id: "saida",
              label: "Registrar saída",
              icon: <ArrowDownLeft size={14} strokeWidth={1.7} className="text-rose-700" />,
              action: () => setQuickAction({ type: "saida", item }),
            },
          ]
        : []),
      {
        id: "editar",
        label: "Editar dados",
        icon: <Edit size={14} strokeWidth={1.7} />,
        dividerBefore: canMoveStock,
        action: () => {
          setIsDuplicatingComponente(false);
          setEditingComponente(item);
          setIsModalOpen(true);
        },
      },
      {
        id: "duplicar",
        label: "Duplicar item",
        icon: <Copy size={14} strokeWidth={1.7} />,
        action: () => handleDuplicateItem(item),
      },
      {
        id: "toggle-active",
        label: isItemActive ? "Inativar item" : "Reativar item",
        icon: isItemActive ? (
          <Power size={14} strokeWidth={1.7} className="text-amber-700" />
        ) : (
          <RotateCcw size={14} strokeWidth={1.7} className="text-teal-700" />
        ),
        action: () => handleToggleActive(item),
      },
      {
        id: "excluir",
        label: "Excluir item",
        icon: <Trash2 size={14} strokeWidth={1.7} />,
        danger: true,
        dividerBefore: true,
        action: () => handleDeleteItem(item),
      },
    ];
  };

  const getEquipmentActionMenuItems = (eq: Equipment): OrderActionMenuItem[] => {
    const items: OrderActionMenuItem[] = [];
    if (onRegisterEquipmentMaintenance) {
      items.push({
        id: "manutencao",
        label: "Registrar manutenção",
        icon: <Wrench size={14} strokeWidth={1.7} />,
        action: () => setMaintenanceTarget(eq),
      });
    }
    if (onRecordEquipmentManualUsage) {
      items.push({
        id: "uso-manual",
        label: "Registrar uso manual",
        icon: <Gauge size={14} strokeWidth={1.7} />,
        action: () => {
          setManualUsageTarget(eq);
          setManualUsageDeltaStr("1");
        },
      });
    }
    if (onSaveEquipment) {
      items.push({
        id: "editar",
        label: "Editar equipamento",
        icon: <Edit size={14} strokeWidth={1.7} />,
        dividerBefore: items.length > 0,
        action: () => {
          setEditingEquipment(eq);
          setIsEquipmentModalOpen(true);
        },
      });
    }
    if (onDeleteEquipment) {
      items.push({
        id: "excluir",
        label: "Excluir equipamento",
        icon: <Trash2 size={14} strokeWidth={1.7} />,
        danger: true,
        dividerBefore: items.length > 0,
        action: () => handleDeleteEquipment(eq),
      });
    }
    return items;
  };

  // Get status color & label
  const getStatus = (item: Componente) => {
    if (item.isActive === false) {
      return { label: "Inativo", color: "bg-slate-100 text-slate-500 border-slate-200", led: "bg-slate-400" };
    }
    if (isMadeToOrderOnly(item)) {
      return { label: "Sob encomenda", color: "bg-[#FCF9F3] text-[#8B6B1E] border-[#D4AF37]/45", led: "bg-[#A88334]" };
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

  const handleDeleteEquipment = async (eq: Equipment) => {
    if (!onDeleteEquipment) return;
    const confirmed = await appConfirm({
      title: "Excluir Equipamento?",
      message: `Deseja realmente excluir "${eq.name}" (${eq.code || "EQP"})? Produtos vinculados deixarão de calcular este desgaste.`,
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await onDeleteEquipment(eq.id);
      if (selectedEquipment?.id === eq.id) {
        setSelectedEquipment(null);
      }
      appToast("Equipamento excluído com sucesso!", "success");
    } catch (err) {
      console.error("Error deleting equipment:", err);
      appToast("Erro ao excluir equipamento.", "error");
    }
  };

  if (isEquipmentModalOpen && editingEquipment) {
    return (
      <EquipmentFormModal
        companyId={companyId}
        editing={editingEquipment}
        existingEquipments={safeEquipments}
        onClose={() => {
          setIsEquipmentModalOpen(false);
          setEditingEquipment(null);
        }}
        onSave={async (data) => {
          if (onSaveEquipment) {
            await onSaveEquipment(data);
          }
          setIsEquipmentModalOpen(false);
          setEditingEquipment(null);
          appToast(
            data.id ? "Equipamento atualizado com sucesso!" : "Equipamento cadastrado com sucesso!",
            "success"
          );
        }}
      />
    );
  }

  if (isModalOpen && editingComponente) {
    return (
      <InsumoFormModal
        isPage={true}
        companyId={companyId}
        editing={editingComponente}
        isDuplicate={isDuplicatingComponente}
        existingInsumos={safeComponentes}
        equipments={safeEquipments}
        onClose={() => {
          setIsModalOpen(false);
          setEditingComponente(null);
          setIsDuplicatingComponente(false);
        }}
        onSave={async (data) => {
          await onSaveComponente(data);
          setIsModalOpen(false);
          setEditingComponente(null);
          setIsDuplicatingComponente(false);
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
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
              <div>
                <label htmlFor="comp-move-qty" className="admin-form-label">
                  Quantidade ({quickAction.item.unit}) <span className="text-rose-500">*</span>
                </label>
                <NumericInput
                  id="comp-move-qty"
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
                  <NumericInput
                    id="comp-move-cost"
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
                  <div className="h-[42px] px-3 rounded-[10px] border border-slate-200/80 bg-slate-50/70 flex items-center text-[14px] font-semibold text-[#1B2537] tabular-nums">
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
    <div className="space-y-4">
      {/* KPIs Grid */}
      <div className="admin-grid-kpi">
        {[
          {
            label: "Total de Insumos",
            value: totalInsumosCount,
            subtitle: "Itens catalogados",
            color: "text-[#0F2C59]",
            icon: <Layers size={20} strokeWidth={1.75} className="text-[#0F2C59]" />,
          },
          {
            label: "Estoque Baixo",
            value: lowStockCount,
            subtitle: "Abaixo do ponto de reposição",
            color: "text-amber-700",
            icon: <AlertTriangle size={20} strokeWidth={1.75} className="text-amber-600" />,
          },
          {
            label: "Sem Estoque (Crítico)",
            value: criticalStockCount,
            subtitle: "Exige reposição imediata",
            color: "text-rose-700",
            icon: <AlertCircle size={20} strokeWidth={1.75} className="text-rose-600" />,
          },
          {
            label: "Investimento em Estoque",
            value: formatCurrency(totalStockValue),
            subtitle: "Valor patrimonial ativo",
            color: "text-emerald-700",
            icon: <DollarSign size={20} strokeWidth={1.75} className="text-emerald-600" />,
          },
        ].map((ind, idx) => (
          <div
            key={idx}
            className="relative overflow-hidden rounded-[14px] border border-[#0F2C59]/12 bg-white/75 backdrop-blur-xl p-3.5 sm:p-4 flex flex-col justify-between gap-2 shadow-[0_10px_28px_-12px_rgba(15,44,89,0.12),inset_0_1px_0_rgba(255,255,255,0.92)]"
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px]"
              style={{
                background:
                  "linear-gradient(90deg, transparent 6%, rgba(15,44,89,0.55) 35%, rgba(212,175,55,0.65) 70%, transparent 94%)",
              }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 inset-x-6 h-4 rounded-full blur-[8px] opacity-40"
              style={{
                background:
                  "linear-gradient(90deg, rgba(15,44,89,0.22) 0%, rgba(212,175,55,0.38) 100%)",
              }}
            />
            <div className="relative z-10 flex justify-between items-start gap-2">
              <span className="text-[12px] font-medium text-[#64748B] leading-snug">
                {ind.label}
              </span>
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0 inline-flex items-center justify-center">
                {ind.icon}
              </div>
            </div>
            <div className="relative z-10">
              <span className={`text-[20px] font-semibold ${ind.color} tracking-tight block tabular-nums leading-tight`}>
                {ind.value}
              </span>
              <span className="text-[12px] text-[#64748B] block mt-0.5">
                {ind.subtitle}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* SEARCH, ADD & QUICK FILTERS */}
      <div className="relative overflow-hidden rounded-[14px] border border-[#0F2C59]/12 bg-white/75 backdrop-blur-xl p-3.5 sm:p-4 flex flex-col gap-3 shadow-[0_10px_28px_-12px_rgba(15,44,89,0.10),inset_0_1px_0_rgba(255,255,255,0.92)]">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 inset-x-0 h-[1.5px]"
          style={{
            background:
              "linear-gradient(90deg, transparent 5%, rgba(15,44,89,0.35) 35%, rgba(212,175,55,0.45) 70%, transparent 95%)",
          }}
        />
        {/* Top bar with search input and Novo Item + Novo Equipamento buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
              size={16}
            />
            <input
              type="text"
              placeholder="Pesquisar insumos, componentes ou equipamentos por nome, código ou categoria..."
              className="admin-form-input !pl-10"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSaveEquipment && (
              <button
                type="button"
                onClick={() => {
                  setEditingEquipment({});
                  setIsEquipmentModalOpen(true);
                }}
                className="admin-btn-secondary shrink-0 flex items-center justify-center gap-2"
              >
                <Wrench size={16} className="text-[#0F2C59]" />
                <span>Novo Equipamento</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (onNavigateNewItem) {
                  onNavigateNewItem();
                } else {
                  setEditingComponente({});
                  setIsModalOpen(true);
                }
              }}
              className="admin-btn-primary shrink-0 flex items-center justify-center gap-2"
            >
              <Plus size={16} />
              <span>Novo Insumo / Componente</span>
            </button>
          </div>
        </div>

        {/* Horizontal tabs and complementary filters (without numeric counters) */}
        <div className="relative z-10 border-t border-slate-200/70 pt-3">
          <div className="flex flex-wrap gap-2">
            {[
              { id: "all", label: "Todos" },
              { id: "insumo", label: "Insumos" },
              { id: "componente", label: "Componentes" },
              { id: "equipamento", label: "Equipamentos" },
              { id: "manutencao_pendente", label: "Manutenção pendente" },
              { id: "fabricados", label: "Fabricados (Receita)" },
              { id: "adicionais", label: "Adicionais" },
              { id: "baixo_minimo", label: "Abaixo do Mínimo" },
              { id: "critico", label: "Estoque Crítico" },
            ].map((f) => {
              const active = filterType === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  data-admin-selected={active ? "true" : undefined}
                  onClick={() => setFilterType(f.id as any)}
                  className={`admin-filter-chip ${active ? "admin-filter-chip-active" : ""}`}
                >
                  <span>{f.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* EQUIPMENT MAINTENANCE ALERT BANNER */}
      {maintenanceAlertsCount > 0 && (
        <div className="bg-rose-50/90 border border-rose-200/80 p-3 sm:p-4 rounded-[12px] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-rose-100 text-rose-700 inline-flex items-center justify-center shrink-0">
              <Wrench size={20} strokeWidth={1.75} />
            </div>
            <div>
              <h4 className="text-[13px] font-semibold text-rose-900">
                Alerta de Manutenção de Equipamentos
              </h4>
              <p className="text-[12px] text-rose-800 mt-0.5">
                Existem <strong className="font-semibold">{maintenanceAlertsCount} equipamento(s)</strong>{" "}
                com manutenção preventiva próxima ou vencida.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFilterType("manutencao_pendente")}
            className="admin-btn-secondary shrink-0 border-rose-300 bg-white text-rose-900 hover:bg-rose-50 self-start sm:self-center"
          >
            Ver Equipamentos em Alerta
          </button>
        </div>
      )}

      {/* ACTIVE CRITICAL ALERTS BANNER */}
      {(lowStockCount > 0 || criticalStockCount > 0) && filterType !== "equipamento" && filterType !== "manutencao_pendente" && (
        <div className="bg-amber-50/90 border border-amber-200/80 p-3 sm:p-4 rounded-[12px] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-[10px] bg-amber-100 text-amber-700 inline-flex items-center justify-center shrink-0">
              <AlertTriangle size={20} strokeWidth={1.75} />
            </div>
            <div>
              <h4 className="text-[13px] font-semibold text-amber-900">
                Atenção ao Ponto de Reposição
              </h4>
              <p className="text-[12px] text-amber-800 mt-0.5">
                Há <strong className="font-semibold">{criticalStockCount} itens zerados</strong> e{" "}
                <strong className="font-semibold">{lowStockCount} itens abaixo do estoque mínimo</strong>. Complete
                compras ou registre entradas para manter a produção estável.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setFilterType("baixo_minimo")}
            className="admin-btn-secondary shrink-0 border-amber-300 bg-white text-amber-900 hover:bg-amber-50 self-start sm:self-center"
          >
            Ver Itens Críticos
          </button>
        </div>
      )}

      {/* EQUIPAMENTOS SECTION (shown on 'equipamento', 'manutencao_pendente', or 'all' when equipments exist) */}
      {(filterType === "equipamento" ||
        filterType === "manutencao_pendente" ||
        (filterType === "all" && filteredEquipments.length > 0)) && (
        <div className="relative overflow-hidden rounded-[14px] border border-[#0F2C59]/12 bg-white/75 backdrop-blur-xl shadow-[0_12px_32px_-12px_rgba(15,44,89,0.12),inset_0_1px_0_rgba(255,255,255,0.92)]">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px]"
            style={{
              background:
                "linear-gradient(90deg, transparent 5%, rgba(15,44,89,0.45) 35%, rgba(212,175,55,0.55) 70%, transparent 95%)",
            }}
          />

          {filteredEquipments.length === 0 ? (
            <div className="p-6 text-center text-[#64748B]">
              <Wrench size={28} className="mx-auto text-[#94A3B8] mb-2" />
              <p className="text-[13px] font-semibold text-[#1B2537]">
                Nenhum equipamento encontrado
              </p>
              <p className="text-[12px] mt-1">
                Cadastre impressoras, plotters ou prensas para calcular desgaste e manutenção nos produtos.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAF8F5]/85 border-b border-slate-200/80">
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] whitespace-nowrap">Equipamento</th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] whitespace-nowrap">Categoria</th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] whitespace-nowrap w-[1%]">Desgaste / Manut.</th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] whitespace-nowrap w-[1%]">Vida útil & Uso</th>
                    <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] text-center whitespace-nowrap w-[1%]">Status</th>
                    <th className="px-3 py-2.5 text-[12px] font-medium text-[#64748B] text-right whitespace-nowrap w-[56px]">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/90">
                  {filteredEquipments.map(({ eq, metrics }) => {
                    const unitMeta = getEquipmentUsageUnitMeta(eq.usageUnit);
                    const statusMeta = getEquipmentStatusMeta(eq.status);
                    const catLabel = [eq.category, eq.subcategory].filter(Boolean).join(" › ");
                    const equipmentMenuItems = getEquipmentActionMenuItems(eq);

                    return (
                      <tr
                        key={eq.id}
                        onClick={() => setSelectedEquipment(eq)}
                        className="hover:bg-[#FAF8F5]/75 cursor-pointer transition-colors"
                      >
                        <td className="px-3.5 py-2.5 min-w-[200px]">
                          <span className="font-semibold text-[13px] text-[#1B2537] block leading-snug">
                            {eq.name}
                          </span>
                          {(eq.code || eq.brand || eq.model) && (
                            <span className="block text-[11px] text-[#64748B] mt-0.5 leading-snug">
                              {eq.code && (
                                <span className="font-mono text-[#64748B]/90">{eq.code}</span>
                              )}
                              {eq.code && (eq.brand || eq.model) ? " · " : ""}
                              {[eq.brand, eq.model].filter(Boolean).join(" • ")}
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-[12px] text-[#475569] min-w-[120px]">
                          {catLabel || "---"}
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <span className="font-mono text-[12px] font-semibold text-[#0F2C59] block tabular-nums whitespace-nowrap">
                            Desgaste: {formatCurrencyPerUnit(metrics.wearRatePerUnit, unitMeta.shortLabel)}
                          </span>
                          <span className="font-mono text-[11px] text-[#64748B] block tabular-nums whitespace-nowrap">
                            Manut.: {formatCurrencyPerUnit(metrics.maintenanceRatePerUnit, unitMeta.shortLabel)}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 whitespace-nowrap">
                          <div className="flex items-center justify-between text-[11.5px] font-mono tabular-nums mb-1 gap-3 whitespace-nowrap">
                            <span className="text-[#1B2537]">
                              {formatMeasureQuantity(metrics.accumulatedUsage)} /{" "}
                              {formatMeasureQuantity(metrics.estimatedUsefulLife)} {unitMeta.shortLabel}
                            </span>
                            <span className="text-[#64748B]">{metrics.usefulLifeUsedPercent}%</span>
                          </div>
                          <div className="w-full min-w-[130px] max-w-[180px] h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                metrics.usefulLifeUsedPercent >= 90
                                  ? "bg-rose-500"
                                  : metrics.usefulLifeUsedPercent >= 70
                                  ? "bg-amber-500"
                                  : "bg-[#0F2C59]"
                              }`}
                              style={{ width: `${metrics.usefulLifeUsedPercent}%` }}
                            />
                          </div>
                          {metrics.maintenanceAlertMessage && (
                            <span
                              className={`inline-block mt-1 text-[11px] font-medium whitespace-nowrap ${
                                metrics.maintenanceAlertLevel === "overdue"
                                  ? "text-rose-700"
                                  : "text-amber-700"
                              }`}
                            >
                              {metrics.maintenanceAlertMessage}
                            </span>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-center whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium border inline-flex items-center gap-1.5 whitespace-nowrap ${statusMeta.badgeClass}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusMeta.dotClass}`} />
                            {statusMeta.label}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap w-[56px]" onClick={(e) => e.stopPropagation()}>
                          {equipmentMenuItems.length > 0 && (
                            <div className="inline-flex items-center justify-end">
                              <OrderActionMenu
                                items={equipmentMenuItems}
                                ariaLabel={`Ações de ${eq.name}`}
                                title="Ações"
                              />
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* RESPONSIVE LISTING: MOBILE CARDS + DESKTOP TABLE (hidden when viewing only equipments) */}
      {filterType !== "equipamento" && filterType !== "manutencao_pendente" && (
        <>
          <div className="md:hidden space-y-2.5">
        {filtered.length === 0 ? (
          <div className="admin-glass-surface rounded-[12px] p-6 text-center text-[#64748B]">
            <Package size={28} className="mx-auto text-[#94A3B8] mb-2" />
            <p className="text-[13px] font-semibold text-[#1B2537]">Nenhum item encontrado</p>
            <p className="text-[12px] mt-1">
              Experimente mudar o filtro ou cadastrar novos insumos.
            </p>
          </div>
        ) : (
          filtered.map((item) => {
            const statusInfo = getStatus(item);
            const isItemActive = item.isActive !== false;
            const unitShort = getUnitShortLabel(item.unit);
            const isManufactured = isManufacturedComponent(item);
            const prodMode = getComponentProductionMode(item);

            return (
              <div
                key={item.id}
                onClick={() => setSelectedItem(item)}
                className={`relative overflow-hidden rounded-[14px] border border-[#0F2C59]/12 bg-white/75 backdrop-blur-xl p-3 space-y-2.5 cursor-pointer transition-colors shadow-[0_8px_22px_-12px_rgba(15,44,89,0.12),inset_0_1px_0_rgba(255,255,255,0.92)] ${
                  !isItemActive ? "opacity-65" : ""
                }`}
              >
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 inset-x-0 h-[1.5px]"
                  style={{
                    background:
                      "linear-gradient(90deg, transparent 8%, rgba(15,44,89,0.35) 40%, rgba(212,175,55,0.45) 75%, transparent 94%)",
                  }}
                />
                <div className="relative z-10 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[13px] font-semibold text-[#0F2C59] leading-snug block truncate">
                      {item.name}
                    </span>
                    {item.code && (
                      <span className="font-mono text-[11px] text-[#64748B] block mt-0.5 truncate">
                        {item.code}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium border inline-flex items-center gap-1 shrink-0 whitespace-nowrap ${statusInfo.color}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusInfo.led}`} />
                      {statusInfo.label}
                    </span>
                    <OrderActionMenu
                      items={getItemActionMenuItems(item)}
                      ariaLabel={`Ações de ${item.name}`}
                      title="Ações"
                    />
                  </div>
                </div>

                <div className="relative z-10 flex items-center justify-between gap-3 pt-2 border-t border-slate-100 text-[12px]">
                  <span
                    className={`inline-block px-2 py-0.5 rounded-[8px] text-[11px] font-medium whitespace-nowrap ${
                      isManufactured
                        ? "bg-[#0F2C59]/8 text-[#0F2C59] border border-[#0F2C59]/20"
                        : item.classification === "componente"
                        ? "bg-blue-50 text-blue-700 border border-blue-200/60"
                        : "bg-teal-50 text-teal-700 border border-teal-200/60"
                    }`}
                  >
                    {isManufactured
                      ? `Fabricado`
                      : item.classification === "componente"
                      ? "Componente"
                      : "Insumo"}
                  </span>
                  <div className="text-right min-w-0">
                    {isManufactured && prodMode === "sob_encomenda" ? (
                      <span className="font-medium text-[#8B6B1E] whitespace-nowrap">
                        Receita ({formatMeasureQuantity(asNumber(item.recipeYield, 1))} {unitShort})
                      </span>
                    ) : (
                      <span className="font-mono font-semibold text-[#1B2537] tabular-nums whitespace-nowrap">
                        {formatMeasureQuantity(item.quantity)} {unitShort}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* DESKTOP TABLE */}
      <div className="hidden md:block relative overflow-hidden rounded-[14px] border border-[#0F2C59]/12 bg-white/75 backdrop-blur-xl shadow-[0_12px_32px_-12px_rgba(15,44,89,0.12),inset_0_1px_0_rgba(255,255,255,0.92)]">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px]"
          style={{
            background:
              "linear-gradient(90deg, transparent 5%, rgba(15,44,89,0.45) 35%, rgba(212,175,55,0.55) 70%, transparent 95%)",
          }}
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left border-collapse">
            <thead>
              <tr className="bg-[#FAF8F5]/85 border-b border-slate-200/80">
                <th className="px-3.5 py-2.5 text-[12px] font-medium text-[#64748B] whitespace-nowrap">Item</th>
                <th className="px-3 py-2.5 text-[12px] font-medium text-[#64748B] whitespace-nowrap w-[1%]">Tipo</th>
                <th className="px-3 py-2.5 text-[12px] font-medium text-[#64748B] text-center whitespace-nowrap w-[1%]">Quantidade atual</th>
                <th className="px-3 py-2.5 text-[12px] font-medium text-[#64748B] text-center whitespace-nowrap w-[1%]">Status</th>
                <th className="px-3 py-2.5 text-[12px] font-medium text-[#64748B] text-right whitespace-nowrap w-[56px]">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/90">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-[#64748B]">
                    <Package size={32} className="mx-auto text-[#94A3B8] mb-2" />
                    <p className="text-[13px] font-semibold text-[#1B2537]">Nenhum item encontrado</p>
                    <p className="text-[12px] text-[#64748B] mt-1">
                      Experimente mudar o filtro ou cadastrar novos insumos.
                    </p>
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const statusInfo = getStatus(item);
                  const isItemActive = item.isActive !== false;
                  const unitShort = getUnitShortLabel(item.unit);
                  const isManufactured = isManufacturedComponent(item);
                  const prodMode = getComponentProductionMode(item);
                  const compCount = asArray(item.composition).length;

                  return (
                    <tr
                      key={item.id}
                      onClick={() => setSelectedItem(item)}
                      className={`hover:bg-[#FAF8F5]/75 cursor-pointer transition-colors ${
                        !isItemActive ? "opacity-60 bg-slate-50/40" : ""
                      }`}
                    >
                      {/* Item */}
                      <td className="px-3.5 py-2.5 min-w-[230px]">
                        <div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-[13px] text-[#1B2537] hover:text-[#0F2C59] transition-colors">
                              {item.name}
                            </span>
                            {isManufactured && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] bg-[#0F2C59]/8 text-[#0F2C59] border border-[#0F2C59]/15 text-[11px] font-medium whitespace-nowrap">
                                {prodMode === "sob_encomenda" ? "Sob encomenda" : "Estoque"}
                                {compCount > 0 ? ` • ${compCount} ${compCount === 1 ? "item" : "itens"}` : ""}
                              </span>
                            )}
                            {item.availableAsAddon && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] bg-[#D4AF37]/15 text-[#8B6B1E] border border-[#D4AF37]/30 text-[11px] font-medium whitespace-nowrap">
                                <Sparkles size={11} className="shrink-0" />
                                Adicional
                              </span>
                            )}
                          </div>
                          {item.code && (
                            <span className="block font-mono text-[11px] text-[#64748B] mt-0.5 whitespace-nowrap">
                              {item.code}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Tipo */}
                      <td className="px-3 py-2.5 whitespace-nowrap w-[1%]">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[8px] text-[11px] font-medium whitespace-nowrap ${
                            isManufactured
                              ? "bg-[#0F2C59]/8 text-[#0F2C59] border border-[#0F2C59]/20"
                              : item.classification === "componente"
                              ? "bg-blue-50 text-blue-700 border border-blue-200/60"
                              : "bg-teal-50 text-teal-700 border border-teal-200/60"
                          }`}
                        >
                          {isManufactured ? "Fabricado" : item.classification === "componente" ? "Componente" : "Insumo"}
                        </span>
                      </td>

                      {/* Quantidade atual */}
                      <td className="px-3 py-2.5 text-center whitespace-nowrap w-[1%]">
                        {isManufactured && prodMode === "sob_encomenda" ? (
                          <span className="text-[12px] font-medium text-[#8B6B1E] whitespace-nowrap">
                            Receita ({formatMeasureQuantity(asNumber(item.recipeYield, 1))} {unitShort})
                          </span>
                        ) : (
                          <>
                            <span className="font-mono text-[13px] font-semibold text-[#1B2537] block tabular-nums whitespace-nowrap">
                              {formatMeasureQuantity(item.quantity)}{" "}
                              <span className="text-[11px] text-[#64748B] font-normal">{unitShort}</span>
                            </span>
                            {asNumber(item.reservedQuantity, 0) > 0 && (
                              <span className="inline-block mt-0.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5 font-mono whitespace-nowrap">
                                Res: {formatMeasureQuantity(asNumber(item.reservedQuantity, 0))} • Livre:{" "}
                                {formatMeasureQuantity(
                                  Math.max(0, asNumber(item.quantity, 0) - asNumber(item.reservedQuantity, 0))
                                )}
                              </span>
                            )}
                          </>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-3 py-2.5 text-center whitespace-nowrap w-[1%]">
                        <div className="flex items-center justify-center">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium border inline-flex items-center gap-1.5 whitespace-nowrap ${statusInfo.color}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusInfo.led}`} />
                            {statusInfo.label}
                          </span>
                        </div>
                      </td>

                      {/* Ações */}
                      <td className="px-3 py-2.5 text-right whitespace-nowrap w-[56px]" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex items-center justify-end">
                          <OrderActionMenu
                            items={getItemActionMenuItems(item)}
                            ariaLabel={`Ações de ${item.name}`}
                            title="Ações"
                          />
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
        </>
      )}

      {/* MAINTENANCE MODAL */}
      {maintenanceTarget && onRegisterEquipmentMaintenance && (
        <EquipmentMaintenanceModal
          equipment={maintenanceTarget}
          onClose={() => setMaintenanceTarget(null)}
          onSubmit={async (payload) => {
            await onRegisterEquipmentMaintenance(payload);
            appToast("Manutenção registrada e histórico atualizado!", "success");
          }}
        />
      )}

      {/* MANUAL EQUIPMENT USAGE MODAL */}
      {manualUsageTarget && onRecordEquipmentManualUsage && (
        <div className="fixed inset-0 z-[165] flex items-center justify-center p-3 bg-slate-900/45 backdrop-blur-xs">
          <div className="admin-glass-surface admin-glass-elevated bg-white w-full max-w-md rounded-[12px] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-[#0F2C59] truncate">
                Registrar uso manual — {manualUsageTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setManualUsageTarget(null)}
                className="w-8 h-8 rounded-[8px] flex items-center justify-center hover:bg-slate-100 text-[#64748B] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-[12px] text-[#64748B]">
              Soma ao contador de utilização acumulada do equipamento (sem descontar estoque de insumos).
            </p>
            <div>
              <label htmlFor="manual-eq-delta" className="admin-form-label">
                Quantidade utilizada ({getEquipmentUsageUnitMeta(manualUsageTarget.usageUnit).label})
              </label>
              <NumericInput
                id="manual-eq-delta"
                step="any"
                min="0.0001"
                value={manualUsageDeltaStr}
                onChange={(e) => setManualUsageDeltaStr(e.target.value)}
                className="admin-form-input tabular-nums"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setManualUsageTarget(null)}
                className="admin-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isSavingManualUsage}
                onClick={async () => {
                  const delta = Number(String(manualUsageDeltaStr).replace(",", "."));
                  if (!Number.isFinite(delta) || delta <= 0) {
                    appToast("Informe uma quantidade maior que zero.", "warning");
                    return;
                  }
                  setIsSavingManualUsage(true);
                  try {
                    await onRecordEquipmentManualUsage({
                      equipmentId: manualUsageTarget.id,
                      usageDelta: delta,
                    });
                    setManualUsageTarget(null);
                    appToast("Utilização acumulada atualizada!", "success");
                  } finally {
                    setIsSavingManualUsage(false);
                  }
                }}
                className="admin-btn-primary"
              >
                Confirmar uso
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EQUIPMENT SUMMARY DRAWER */}
      <AnimatePresence>
        {selectedEquipment && (
          <div className="admin-drawer-root admin-drawer-backdrop fixed inset-0 z-[155] flex items-center justify-end">
            <motion.div
              initial={{ x: "100%", opacity: 0.9 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0.9 }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="admin-drawer-panel admin-glow-side-medium w-full lg:max-w-3xl h-[100dvh] flex flex-col overflow-hidden"
            >
              {(() => {
                const metrics = calculateEquipmentMetrics(selectedEquipment);
                const unitMeta = getEquipmentUsageUnitMeta(selectedEquipment.usageUnit);
                const statusMeta = getEquipmentStatusMeta(selectedEquipment.status);
                const linkedProducts = safeProducts.filter((p) =>
                  asArray<NonNullable<Product["linkedEquipments"]>[number]>(p.linkedEquipments).some(
                    (le) => le.equipmentId === selectedEquipment.id
                  )
                );
                const relatedInsumos = safeComponentes.filter(
                  (c) => c.linkedEquipmentId === selectedEquipment.id
                );

                return (
                  <>
                    <div className="p-3 sm:p-4 bg-white border-b border-slate-200 flex justify-between items-center gap-3 shrink-0">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0 inline-flex items-center justify-center text-[#0F2C59]">
                          <Wrench size={20} strokeWidth={1.75} />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-[16px] font-semibold text-[#0F2C59] leading-tight truncate whitespace-nowrap">
                            {selectedEquipment.name}
                          </h3>
                          <p className="text-[12px] text-[#64748B] font-mono">
                            {selectedEquipment.code} • {[selectedEquipment.brand, selectedEquipment.model].filter(Boolean).join(" ") || "Equipamento"}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {onRegisterEquipmentMaintenance && (
                          <button
                            type="button"
                            onClick={() => setMaintenanceTarget(selectedEquipment)}
                            className="admin-btn-secondary flex items-center gap-2"
                          >
                            <Wrench size={16} />
                            <span>Manutenção</span>
                          </button>
                        )}
                        {onSaveEquipment && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEquipment(selectedEquipment);
                              setSelectedEquipment(null);
                              setIsEquipmentModalOpen(true);
                            }}
                            className="admin-btn-secondary flex items-center gap-2"
                          >
                            <Edit size={16} />
                            <span>Editar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedEquipment(null)}
                          className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center hover:bg-slate-100 text-[#64748B] cursor-pointer"
                        >
                          <X size={18} />
                        </button>
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="admin-glass-surface p-3 rounded-[12px] space-y-1.5 text-[12px]">
                          <span className="text-[13px] font-semibold text-[#0F2C59] block">
                            Desgaste & Aquisição
                          </span>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Aquisição:</span>
                            <span className="font-mono font-semibold text-[#1B2537]">
                              {formatCurrency(selectedEquipment.acquisitionValue)}
                            </span>
                          </div>
                          {metrics.residualValue > 0 && (
                            <div className="flex justify-between">
                              <span className="text-[#64748B]">Valor residual:</span>
                              <span className="font-mono font-medium text-[#475569]">
                                {formatCurrency(metrics.residualValue)}
                              </span>
                            </div>
                          )}
                          {metrics.residualValue > 0 && (
                            <div className="flex justify-between">
                              <span className="text-[#64748B]">Base depreciável:</span>
                              <span className="font-mono font-medium text-[#1B2537]">
                                {formatCurrency(metrics.depreciableBase)}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Vida útil est.:</span>
                            <span className="font-mono font-medium">
                              {formatMeasureQuantity(metrics.estimatedUsefulLife)} {unitMeta.shortLabel}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Taxa desgaste:</span>
                            <span className="font-mono font-semibold text-[#0F2C59]">
                              {formatCurrencyPerUnit(metrics.wearRatePerUnit, unitMeta.shortLabel)}
                            </span>
                          </div>
                        </div>

                        <div className="admin-glass-surface p-3 rounded-[12px] space-y-1.5 text-[12px]">
                          <span className="text-[13px] font-semibold text-[#0F2C59] block">
                            Utilização & Restante
                          </span>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Acumulado:</span>
                            <span className="font-mono font-semibold text-[#1B2537]">
                              {formatMeasureQuantity(metrics.accumulatedUsage)} {unitMeta.shortLabel}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Vida restante:</span>
                            <span className="font-mono font-semibold text-emerald-700">
                              {formatMeasureQuantity(metrics.remainingUsefulLife)} {unitMeta.shortLabel}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Custo combinado:</span>
                            <span className="font-mono font-semibold text-[#0F2C59]">
                              {formatCurrencyPerUnit(metrics.totalRatePerUnit, unitMeta.shortLabel)}
                            </span>
                          </div>
                          <div className="flex justify-between items-center">
                            <span className="text-[#64748B]">Status:</span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${statusMeta.badgeClass}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                        </div>

                        <div className="admin-glass-surface p-3 rounded-[12px] space-y-1.5 text-[12px]">
                          <span className="text-[13px] font-semibold text-[#0F2C59] block">
                            Manutenção Preventiva
                          </span>
                          <div className="flex justify-between gap-2">
                            <span className="text-[#64748B]">
                              Taxa manut.
                              {metrics.maintenanceRateSource === "historico" ? " (hist.)" : ""}:
                            </span>
                            <span className="font-mono font-semibold text-[#0F2C59]">
                              {formatCurrencyPerUnit(metrics.maintenanceRatePerUnit, unitMeta.shortLabel)}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Intervalo:</span>
                            <span className="font-mono">
                              {metrics.maintenanceInterval > 0
                                ? `${formatMeasureQuantity(metrics.maintenanceInterval)} ${unitMeta.shortLabel}`
                                : "Não definido"}
                            </span>
                          </div>
                          {metrics.registeredMaintenanceTotal > 0 && (
                            <div className="flex justify-between">
                              <span className="text-[#64748B]">
                                Registrado ({metrics.registeredMaintenanceCount}):
                              </span>
                              <span className="font-mono font-medium text-[#1B2537]">
                                {formatCurrency(metrics.registeredMaintenanceTotal)}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span className="text-[#64748B]">Última:</span>
                            <span>{selectedEquipment.lastMaintenanceAt || "---"}</span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div className="admin-glass-surface p-3 rounded-[12px]">
                          <span className="text-[13px] font-semibold text-[#0F2C59] block mb-2">
                            Produtos e serviços vinculados ({linkedProducts.length})
                          </span>
                          {linkedProducts.length === 0 ? (
                            <p className="text-[12px] text-[#64748B]">
                              Nenhum produto ou serviço utiliza este equipamento ainda.
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {linkedProducts.map((p) => (
                                <div
                                  key={p.id}
                                  className="px-2.5 py-1.5 rounded-[8px] bg-white border border-slate-200/75 text-[12px] flex justify-between"
                                >
                                  <span className="font-medium text-[#1B2537] truncate">
                                    {p.product_name}
                                  </span>
                                  <span className="font-mono text-[#64748B] shrink-0">
                                    {p.code}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="admin-glass-surface p-3 rounded-[12px]">
                          <span className="text-[13px] font-semibold text-[#0F2C59] block mb-2">
                            Insumos relacionados ({relatedInsumos.length})
                          </span>
                          {relatedInsumos.length === 0 ? (
                            <p className="text-[12px] text-[#64748B]">
                              Nenhum insumo vinculado como referência técnica.
                            </p>
                          ) : (
                            <div className="space-y-1.5">
                              {relatedInsumos.map((ins) => (
                                <div
                                  key={ins.id}
                                  className="px-2.5 py-1.5 rounded-[8px] bg-white border border-slate-200/75 text-[12px] flex justify-between"
                                >
                                  <span className="font-medium text-[#1B2537] truncate">
                                    {ins.name}
                                  </span>
                                  <span className="font-mono text-[#0F2C59] shrink-0">
                                    {formatCurrencyPerUnit(ins.unitCost, getUnitShortLabel(ins.unit))}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ITEM SUMMARY DETAIL MODAL (RESUMO DO ITEM) */}
      <AnimatePresence>
        {selectedItem && (
          <div className="admin-drawer-root admin-drawer-backdrop fixed inset-0 z-[150] flex items-center justify-end">
            <motion.div
              initial={{ x: "100%", opacity: 0.9 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0.9 }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="admin-drawer-panel admin-glow-side-medium w-full lg:max-w-4xl h-[100dvh] flex flex-col overflow-hidden"
            >
              {/* Header */}
              <div className="admin-drawer-header p-3 sm:p-4 flex justify-between items-center gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0 inline-flex items-center justify-center text-[#0F2C59]">
                    <Package size={20} strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-semibold text-[#0F2C59] leading-tight truncate whitespace-nowrap">
                      {selectedItem.name}
                    </h3>
                    <div className="flex items-center gap-2 mt-0.5 text-[12px] text-[#64748B]">
                      <span className="font-mono">Código: {selectedItem.code || "Não informado"}</span>
                      <span>•</span>
                      <span className="font-medium text-[#0F2C59]">
                        {selectedItem.classification === "componente" ? "Componente" : "Insumo"}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDuplicateItem(selectedItem)}
                    className="admin-btn-secondary flex items-center gap-2"
                  >
                    <Copy size={16} />
                    <span>Duplicar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsDuplicatingComponente(false);
                      setEditingComponente(selectedItem);
                      setSelectedItem(null);
                      setIsModalOpen(true);
                    }}
                    className="admin-btn-secondary flex items-center gap-2"
                  >
                    <Edit size={16} />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedItem(null)}
                    aria-label="Fechar"
                    className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center hover:bg-slate-100 text-[#64748B] hover:text-[#1B2537] transition-colors cursor-pointer"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              {/* CARDS CONTENT */}
              <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* CARD 1: DADOS GERAIS */}
                  <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] flex flex-col justify-between">
                    <div>
                      <span className="text-[13px] font-semibold text-[#0F2C59] block mb-2">
                        Dados Gerais
                      </span>
                      <div className="space-y-1.5 text-[12px]">
                        <div className="flex justify-between py-1 border-b border-slate-100 gap-2">
                          <span className="text-[#64748B]">Categoria:</span>
                          <span className="text-[#1B2537] font-medium text-right">
                            {[selectedItem.category, selectedItem.subcategory].filter(Boolean).join(" › ") || "---"}
                          </span>
                        </div>
                        {selectedItem.description && (
                          <div className="flex justify-between py-1 border-b border-slate-100 gap-2">
                            <span className="text-[#64748B]">Descrição:</span>
                            <span className="text-[#1B2537] text-right line-clamp-2 max-w-[170px]">
                              {selectedItem.description}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between py-1 border-b border-slate-100 gap-2">
                          <span className="text-[#64748B]">Embalagem:</span>
                          <span className="text-[#1B2537] font-medium text-right">
                            {getPurchasePackageLabel(selectedItem.purchasePackageType)}
                            {selectedItem.quantityPerPackage
                              ? ` (${formatMeasureQuantity(selectedItem.quantityPerPackage)} ${getUnitShortLabel(
                                  selectedItem.packageContentUnit || selectedItem.unit
                                )})`
                              : ""}
                          </span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-slate-100">
                          <span className="text-[#64748B]">Consumo:</span>
                          <span className="text-[#1B2537] font-medium">{getUnitShortLabel(selectedItem.unit)}</span>
                        </div>
                        {!isMadeToOrderOnly(selectedItem) && (
                          <div className="flex justify-between py-1 border-b border-slate-100">
                            <span className="text-[#64748B]">Localização:</span>
                            <span className="text-[#1B2537] font-medium">
                              {selectedItem.location || "Não informada"}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between py-1">
                          <span className="text-[#64748B]">Fornecedor:</span>
                          <span className="text-[#1B2537] font-medium max-w-[140px] truncate text-right">
                            {selectedItem.supplier || "Nenhum"}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* CARD 2: ESTOQUE ATUAL OU MODO RECEITA */}
                  <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] flex flex-col justify-between">
                    {isMadeToOrderOnly(selectedItem) ? (
                      <div>
                        <span className="text-[13px] font-semibold text-[#0F2C59] block mb-2">
                          Receita Sob Encomenda
                        </span>
                        <div className="py-2 space-y-2 text-[12px]">
                          <div className="px-2.5 py-2 rounded-[8px] bg-[#FCF9F3] border border-[#D4AF37]/35 text-[#8B6B1E] font-medium">
                            Sem estoque físico próprio
                          </div>
                          <div className="flex justify-between pt-1">
                            <span className="text-[#64748B]">Rendimento:</span>
                            <span className="font-mono font-semibold text-[#1B2537] tabular-nums">
                              {formatMeasureQuantity(asNumber(selectedItem.recipeYield, 1))}{" "}
                              {getUnitShortLabel(selectedItem.unit)}
                            </span>
                          </div>
                          <p className="text-[11.5px] text-[#64748B] leading-snug">
                            Na produção dos pedidos, o consumo é expandido diretamente para os insumos da receita.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <span className="text-[13px] font-semibold text-[#0F2C59] block mb-2">
                          Estoque Atual
                        </span>
                        <div className="text-center py-2">
                          <span className="text-[22px] font-semibold text-[#1B2537] tabular-nums">
                            {formatMeasureQuantity(selectedItem.quantity)}
                            <span className="text-[13px] font-medium text-[#64748B] ml-1">
                              {getUnitShortLabel(selectedItem.unit)}
                            </span>
                          </span>

                          <div className="mt-3 w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                selectedItem.quantity === 0
                                  ? "bg-rose-500"
                                  : selectedItem.quantity <= selectedItem.minQuantity
                                  ? "bg-amber-500"
                                  : "bg-emerald-500"
                              }`}
                              style={{
                                width: `${Math.min(
                                  100,
                                  (selectedItem.quantity / (selectedItem.minQuantity || 1)) * 100
                                )}%`,
                              }}
                            />
                          </div>
                          <div className="flex justify-between text-[12px] text-[#64748B] mt-2">
                            <span>Mínimo: {formatMeasureQuantity(selectedItem.minQuantity)}</span>
                            <span className="font-medium text-[#1B2537]">
                              {selectedItem.quantity === 0
                                ? "Esgotado"
                                : selectedItem.quantity <= selectedItem.minQuantity
                                ? "Abaixo do Mínimo"
                                : "Seguro"}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* CARD 3: FINANCEIRO & ADICIONAL */}
                  <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] flex flex-col justify-between">
                    <div>
                      <span className="text-[13px] font-semibold text-[#0F2C59] block mb-2">
                        Financeiro & Adicional
                      </span>
                      <div className="space-y-2 text-[12px]">
                        <div className="flex justify-between items-center">
                          <span className="text-[#64748B]">Custo / Consumo:</span>
                          <span className="text-[13px] font-semibold text-[#0F2C59] font-mono tabular-nums">
                            {formatCurrencyPerUnit(
                              getEffectiveInsumoUnitCost(selectedItem, safeComponentes),
                              getUnitShortLabel(selectedItem.unit)
                            )}
                          </span>
                        </div>
                        {isManufacturedComponent(selectedItem) && (
                          <div className="flex justify-between items-center">
                            <span className="text-[#64748B]">Produção:</span>
                            <span className="font-medium text-[#0F2C59]">
                              {getComponentProductionMode(selectedItem) === "sob_encomenda"
                                ? "Sob encomenda"
                                : "Estoque antecipado"}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between items-center">
                          <span className="text-[#64748B]">Venda Adicional:</span>
                          <span
                            className={`font-semibold font-mono ${
                              selectedItem.availableAsAddon ? "text-[#0F2C59]" : "text-[#64748B]"
                            }`}
                          >
                            {selectedItem.availableAsAddon
                              ? formatCurrency(selectedItem.addonSalePrice || 0)
                              : "Não ativo"}
                          </span>
                        </div>
                        <div className="flex justify-between items-center pt-2 border-t border-slate-100">
                          <span className="text-[#64748B]">Consumo Médio:</span>
                          <span className="text-[#1B2537] font-semibold tabular-nums">
                            {averageConsumption} {getUnitShortLabel(selectedItem.unit)} / ação
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Composição multinível */}
                {isManufacturedComponent(selectedItem) &&
                  (() => {
                    const recipe = calculateComponentRecipeCost(
                      selectedItem.composition,
                      asNumber(selectedItem.recipeYield, 1),
                      safeComponentes,
                      { rootComponentId: selectedItem.id }
                    );
                    return (
                      <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <div>
                            <span className="text-[14px] font-semibold text-[#0F2C59] block">
                              Composição do Componente Fabricado
                            </span>
                            <span className="text-[12px] text-[#64748B]">
                              Rendimento:{" "}
                              {formatMeasureQuantity(recipe.recipeYield || asNumber(selectedItem.recipeYield, 1))}{" "}
                              {getUnitShortLabel(selectedItem.unit)} por receita • Total:{" "}
                              <strong className="text-[#1B2537]">{formatCurrency(recipe.totalCompositionCost)}</strong>
                            </span>
                          </div>
                          <span className="px-2.5 py-1 rounded-[8px] bg-[#0F2C59]/8 text-[#0F2C59] border border-[#0F2C59]/15 text-[12px] font-mono font-semibold tabular-nums">
                            {formatCurrencyPerUnit(
                              recipe.isValid
                                ? recipe.unitCost
                                : getEffectiveInsumoUnitCost(selectedItem, safeComponentes),
                              getUnitShortLabel(selectedItem.unit)
                            )}
                          </span>
                        </div>

                        {recipe.lines.length > 0 ? (
                          <div className="divide-y divide-slate-100 border border-slate-200/80 rounded-[10px] overflow-hidden bg-white">
                            {recipe.lines.map((line, idx) => (
                              <div
                                key={`${line.insumoId}-${idx}`}
                                className="px-3 py-2 flex items-center justify-between gap-3 text-[12px]"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-[#1B2537] truncate">{line.name}</span>
                                    {line.code && (
                                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-[#475569]">
                                        {line.code}
                                      </span>
                                    )}
                                    {line.isManufactured && (
                                      <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[#0F2C59]/8 text-[#0F2C59]">
                                        Subcomponente
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[12px] text-[#64748B]">
                                    {formatMeasureQuantity(line.quantity)} {getUnitShortLabel(line.unit)}
                                    {line.unit !== line.targetUnit && line.convertedQuantity !== null
                                      ? ` (${formatMeasureQuantity(line.convertedQuantity)} ${getUnitShortLabel(line.targetUnit)})`
                                      : ""}{" "}
                                    × {formatCurrencyPerUnit(line.unitCost, getUnitShortLabel(line.targetUnit))}
                                  </span>
                                </div>
                                <span className="font-mono font-semibold text-[#1B2537] shrink-0 tabular-nums">
                                  {formatCurrency(line.subtotal)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[12px] text-[#64748B]">
                            Nenhum item cadastrado nesta composição.
                          </p>
                        )}
                      </div>
                    );
                  })()}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4">
                  {/* HISTÓRICO DE MOVIMENTAÇÕES */}
                  <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] md:col-span-7 flex flex-col max-h-[380px]">
                    <span className="text-[14px] font-semibold text-[#0F2C59] block mb-3">
                      Histórico de Movimentações
                    </span>

                    <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                      {loadingMovements ? (
                        <div className="text-center py-8 text-[12px] text-[#64748B]">
                          Carregando movimentações...
                        </div>
                      ) : itemMovements.length === 0 ? (
                        <div className="text-center py-8 text-[12px] text-[#64748B]">
                          <History size={28} className="mx-auto text-[#94A3B8] mb-2" />
                          Nenhuma movimentação registrada para este item.
                        </div>
                      ) : (
                        itemMovements.map((move) => (
                          <div
                            key={move.id}
                            className="p-2.5 bg-white rounded-[10px] border border-slate-200/75 flex justify-between items-start gap-2 text-[12px]"
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              <div
                                className={`w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 ${
                                  move.type === "entrada"
                                    ? "bg-emerald-50 text-emerald-600"
                                    : "bg-rose-50 text-rose-600"
                                }`}
                              >
                                {move.type === "entrada" ? <ArrowUpRight size={14} /> : <ArrowDownLeft size={14} />}
                              </div>
                              <div className="min-w-0">
                                <span className="font-semibold text-[#1B2537] block capitalize truncate">
                                  {move.reason}
                                </span>
                                <span className="text-[11px] text-[#64748B] flex items-center gap-1 mt-0.5">
                                  <Clock size={11} />
                                  {(() => {
                                    const d = safeToDate(move?.date);
                                    return d ? safeFormat(d, "dd/MM/yyyy HH:mm") || "Agora" : "Agora";
                                  })()}
                                </span>
                              </div>
                            </div>

                            <span
                              className={`font-mono font-semibold shrink-0 tabular-nums ${
                                move.type === "entrada" ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              {move.type === "entrada" ? "+" : "-"}
                              {asNumber(move.quantity, 0)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* PRODUTOS VINCULADOS */}
                  <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] md:col-span-5 flex flex-col max-h-[380px]">
                    <span className="text-[14px] font-semibold text-[#0F2C59] block mb-3">
                      Produtos Vinculados
                    </span>

                    <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                      {productsUsingSelectedItem.length === 0 ? (
                        <div className="text-center py-8 text-[12px] text-[#64748B]">
                          <ShoppingBag size={28} className="mx-auto text-[#94A3B8] mb-2" />
                          Este item não está associado à ficha técnica de nenhum produto.
                        </div>
                      ) : (
                        productsUsingSelectedItem.map((p) => {
                          const quantityNeeded =
                            asArray<any>(p?.insumos).find((i) => i && i.insumoId === selectedItem.id)?.quantity || 1;

                          return (
                            <div
                              key={p.id}
                              className="p-2.5 bg-white border border-slate-200/75 rounded-[10px] flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <img
                                  src={
                                    p.image ||
                                    "https://images.unsplash.com/photo-1513151233558-d860c5398176?w=200"
                                  }
                                  className="w-9 h-9 object-cover rounded-[8px] bg-slate-100 border border-slate-200 shrink-0"
                                  alt=""
                                  referrerPolicy="no-referrer"
                                />
                                <div className="min-w-0">
                                  <span className="text-[12px] font-semibold text-[#1B2537] block truncate">
                                    {p.product_name}
                                  </span>
                                  <span className="text-[11px] font-mono text-[#64748B] block">Código: {p.code}</span>
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <span className="text-[12px] font-semibold text-[#0F2C59] block tabular-nums">
                                  {quantityNeeded} {selectedItem.unit}
                                </span>
                                <span className="text-[11px] text-[#64748B] block">p/ unidade</span>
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
