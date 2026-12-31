import React, { useState, useMemo, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Search,
  Filter,
  Package,
  Calendar,
  CalendarClock,
  Clock,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  MoreVertical,
  Zap,
  AlertCircle,
  ArrowRight,
  Activity,
  ShoppingBag,
  User,
  MapPin,
  Check,
  Edit,
  X,
  FileText,
  Save,
  Trash2,
  Eye,
  Settings,
  Flame,
  UserCheck,
  Building,
  ArrowUpRight,
  ArrowDownLeft,
  Briefcase,
  AlertOctagon,
  TrendingUp,
  RotateCcw,
  Wrench
} from "lucide-react";
import { Order, Product, Insumo, Equipment, OrderEquipmentUsageItem, ProductionBatch, Componente, CompanyId } from "@lapallyra/contracts";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import { calculateOrderPriority, getPriorityStyles, PriorityResult } from "@lapallyra/domain-rules";
import { createProductionBatch, updateProductionBatch, subscribeToProductionBatches } from "../../services/firebaseService";
import { suggestBatches, consolidateBatchInsumos } from "../../utils/batchUtils";
import { calculateOrderMaterialRequirements } from "@lapallyra/domain-rules";
import {
  calculateEquipmentMetrics,
  calculateOrderEstimatedEquipmentUsage,
  getEquipmentStatusMeta,
  getEquipmentUsageUnitMeta,
  normalizeEquipmentUsageUnit,
} from "@lapallyra/domain-rules";
import { formatMeasureQuantity, roundDecimalPrecision } from "@lapallyra/domain-rules";
import { asArray, asNumber } from "@lapallyra/domain-rules";
import { startProductionAPI, cancelProductionAPI, recordOrderEquipmentUsageAPI } from "../../services/productionService";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatOrderDateBR } from "@lapallyra/domain-rules";
import {
  resolveBatchStatusLabelPT,
  resolveOrderPriorityLabelPT,
  resolveOrderStatusLabelPT,
} from "@lapallyra/domain-rules";
import {
  formatDateKeyBR,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
} from "@lapallyra/domain-rules";
import { OrderUnitChecklist } from "./OrderUnitChecklist";
import { OrderLossesPanel } from "./OrderLossesPanel";
import { extractOrderChecklistUnits } from "@lapallyra/domain-rules";
import {
  classifyOperationalOrders,
  resolveOrderUnitProgress,
} from "@lapallyra/domain-rules";
import { db } from "../../lib/firebase";
import { doc, updateDoc, serverTimestamp } from "../../services/backendDataStore";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useAuth } from "../AuthProvider";
import { appToast } from "../AppDialogProvider";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { NumericInput } from "../ui/NumericInput";

interface InventoryTabProps {
  companyId?: CompanyId;
  orders: Order[];
  products: Product[];
  insumos: Insumo[];
  equipments?: Equipment[];
  onUpdateOrder: (id: string, data: Partial<Order>) => Promise<void>;
}

type KanbanStage = "waiting_production" | "production" | "conferencing" | "ready";

const STAGES: { id: KanbanStage; label: string; color: string; border: string; bg: string; led: string; text: string }[] = [
  {
    id: "waiting_production",
    label: resolveOrderStatusLabelPT("waiting_production"),
    color: "text-orange-600 bg-orange-50 border-orange-200/60",
    border: "border-orange-200/30",
    bg: "bg-orange-50/50",
    led: "bg-orange-500",
    text: "text-orange-700"
  },
  {
    id: "production",
    label: resolveOrderStatusLabelPT("production"),
    color: "text-blue-600 bg-blue-50 border-blue-200/60",
    border: "border-blue-200/30",
    bg: "bg-blue-50/50",
    led: "bg-blue-500",
    text: "text-blue-700"
  },
  {
    id: "conferencing",
    label: resolveOrderStatusLabelPT("conferencing"),
    color: "text-purple-600 bg-purple-50 border-purple-200/60",
    border: "border-purple-200/30",
    bg: "bg-purple-50/50",
    led: "bg-purple-500",
    text: "text-purple-700"
  },
  {
    id: "ready",
    label: resolveOrderStatusLabelPT("ready"),
    color: "text-emerald-600 bg-emerald-50 border-emerald-200/60",
    border: "border-emerald-200/30",
    bg: "bg-emerald-50/50",
    led: "bg-emerald-500",
    text: "text-emerald-700"
  },
];

export const InventoryTab: React.FC<InventoryTabProps> = React.memo(({
  companyId,
  orders,
  products,
  insumos,
  equipments = [],
  onUpdateOrder,
}) => {
  const orchestrator = useAdminOrchestrator();
  const { user, displayName, can } = useAuth();
  const canViewLosses = can("losses_reworks", "read");
  const canCreateLoss = can("losses_reworks", "create");
  const [searchTerm, setSearchTerm] = useState("");
  const [activeFilter, setActiveFilter] = useState<"all" | "hoje" | "amanha" | "atrasados" | "alta_prioridade" | "meu_setor">("all");
  const [filterAtelier, setFilterAtelier] = useState<string>("all");
  const [filterResponsavel, setFilterResponsavel] = useState<string>("all");

  const [viewMode, setViewMode] = useState<'pedidos' | 'lotes'>('pedidos');
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [selectedOrders, setSelectedOrders] = useState<string[]>([]);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [newBatchName, setNewBatchName] = useState("");

  // Detailed selected views (Resumo da Produção)
  const [selectedItem, setSelectedItem] = useState<Order | null>(null);
  const [showLossModal, setShowLossModal] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<ProductionBatch | null>(null);
  const [tempObservations, setTempObservations] = useState("");
  const [isSavingObservations, setIsSavingObservations] = useState(false);
  const [eqActualDrafts, setEqActualDrafts] = useState<Record<string, string>>({});
  const [extraEqIds, setExtraEqIds] = useState<string[]>([]);
  const [extraEqToAdd, setExtraEqToAdd] = useState("");
  const [isSavingEqUsage, setIsSavingEqUsage] = useState(false);

  // Drag and drop states
  const [draggedOverColumn, setDraggedOverColumn] = useState<string | null>(null);
  const [qcAlertOrder, setQcAlertOrder] = useState<Order | null>(null);
  const [errorAlert, setErrorAlert] = useState<{ title: string; message: string; warnings?: string[] } | null>(null);

  // Subscribe to production batches
  useEffect(() => {
    return subscribeToProductionBatches(OFFICIAL_COMPANY_ID, (data) => {
      setBatches(data);
    });
  }, []);

  const todayStr = useMemo(() => new Date().toISOString().split('T')[0], []);
  const tomorrowStr = useMemo(() => {
    const t = new Date();
    t.setDate(t.getDate() + 1);
    return t.toISOString().split('T')[0];
  }, []);

  // Sync tempObservations & equipment usage drafts when selectedItem changes
  useEffect(() => {
    if (selectedItem) {
      setTempObservations(selectedItem.observations || "");
      setExtraEqIds([]);
      setExtraEqToAdd("");
    }
  }, [selectedItem?.id]);

  const selectedEstimatedEquipments = useMemo(
    () => (selectedItem ? calculateOrderEstimatedEquipmentUsage(selectedItem, products, equipments) : []),
    [selectedItem, products, equipments]
  );

  const selectedEquipmentRows = useMemo<OrderEquipmentUsageItem[]>(() => {
    if (!selectedItem) return [];
    const map = new Map<string, OrderEquipmentUsageItem>();
    for (const est of asArray<OrderEquipmentUsageItem>(selectedItem.equipmentUsageControl?.estimatedUsages)) {
      if (est?.equipmentId) map.set(est.equipmentId, { ...est });
    }
    for (const est of selectedEstimatedEquipments) {
      if (!est?.equipmentId) continue;
      const existing = map.get(est.equipmentId);
      if (existing) {
        existing.estimatedQuantity = est.estimatedQuantity;
        if (!selectedItem.equipmentUsageControl?.appliedToEquipment && existing.actualQuantity === 0) {
          existing.actualQuantity = est.estimatedQuantity;
        }
      } else {
        map.set(est.equipmentId, { ...est });
      }
    }
    for (const act of asArray<OrderEquipmentUsageItem>(selectedItem.equipmentUsageControl?.actualUsages)) {
      if (!act?.equipmentId) continue;
      const existing = map.get(act.equipmentId);
      if (existing) {
        existing.actualQuantity = asNumber(act.actualQuantity, existing.actualQuantity);
      } else {
        map.set(act.equipmentId, { ...act });
      }
    }
    for (const eqId of extraEqIds) {
      if (map.has(eqId)) continue;
      const eq = equipments.find((item) => item.id === eqId);
      if (!eq) continue;
      map.set(eqId, {
        equipmentId: eq.id,
        equipmentName: eq.name,
        equipmentCode: eq.code || "",
        usageUnit: normalizeEquipmentUsageUnit(eq.usageUnit),
        estimatedQuantity: 0,
        actualQuantity: 0,
      });
    }
    return Array.from(map.values());
  }, [selectedItem, selectedEstimatedEquipments, extraEqIds, equipments]);

  useEffect(() => {
    const drafts: Record<string, string> = {};
    for (const row of selectedEquipmentRows) {
      drafts[row.equipmentId] = String(asNumber(row.actualQuantity, 0));
    }
    setEqActualDrafts(drafts);
  }, [selectedItem?.id, selectedItem?.equipmentUsageControl?.lastUpdatedAt, selectedEquipmentRows.length]);

  const handleSaveSelectedOrderEquipmentUsage = async () => {
    if (!selectedItem || isSavingEqUsage || selectedEquipmentRows.length === 0) return;
    setIsSavingEqUsage(true);
    try {
      const actualUsages = selectedEquipmentRows.map((row) => {
        const raw = eqActualDrafts[row.equipmentId];
        const parsed =
          raw !== undefined
            ? Math.max(0, roundDecimalPrecision(Number(String(raw).replace(",", ".")) || 0, 4))
            : Math.max(0, row.actualQuantity);
        return {
          equipmentId: row.equipmentId,
          equipmentName: row.equipmentName,
          equipmentCode: row.equipmentCode,
          usageUnit: row.usageUnit,
          estimatedQuantity: row.estimatedQuantity,
          actualQuantity: parsed,
        };
      });

      const res = await recordOrderEquipmentUsageAPI({
        orderId: selectedItem.id,
        actualUsages,
        estimatedUsages: selectedEstimatedEquipments,
        userId: displayName || "Administrador",
      });

      appToast(
        res.message || "Utilização de equipamentos registrada com sucesso.",
        res.alreadyProcessed ? "info" : "success"
      );

      if (res.equipmentUsageControl) {
        setSelectedItem((prev) =>
          prev && prev.id === selectedItem.id
            ? { ...prev, equipmentUsageControl: res.equipmentUsageControl }
            : prev
        );
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao registrar uso de equipamentos.", "error");
    } finally {
      setIsSavingEqUsage(false);
    }
  };

  // Synchronized operational classification (single source of truth with Painel de Operação & Eficiência Operacional)
  const operationalSummary = useMemo(() => classifyOperationalOrders(orders), [orders]);

  // Priority and score calculation on all active orders
  const ordersWithCalculatedPriority = useMemo(() => {
    return operationalSummary.allClassified
      .filter((entry) => !entry.isFinishedOrCancelled)
      .map((entry) => {
        const o = entry.order;
        const status: Order['status'] =
          entry.canonicalStage === "waiting_production" ||
          entry.canonicalStage === "production" ||
          entry.canonicalStage === "conferencing" ||
          entry.canonicalStage === "ready"
            ? entry.canonicalStage
            : o.status;
        return { ...o, status, priorityInfo: entry.priorityInfo };
      }) as (Order & { priorityInfo: PriorityResult })[];
  }, [operationalSummary]);

  const handleAdjustProducedUnits = async (
    order: Order,
    delta: number,
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    const progress = resolveOrderUnitProgress(order);
    if (progress.totalUnits <= 0) return;
    const nextProduced = Math.max(0, Math.min(progress.totalUnits, progress.producedUnits + delta));
    if (nextProduced === progress.producedUnits) return;
    try {
      await onUpdateOrder(order.id, {
        producedUnits: nextProduced,
        totalUnits: progress.totalUnits,
      });
      if (selectedItem && selectedItem.id === order.id) {
        setSelectedItem({
          ...selectedItem,
          producedUnits: nextProduced,
          totalUnits: progress.totalUnits,
        });
      }
    } catch {
      appToast("Não foi possível atualizar o progresso de unidades.", "error");
    }
  };

  // Get list of expanded physical materials consumed by a given order (recursive multi-level)
  const getOrderComponents = (order: Order) => {
    const evaluation = calculateOrderMaterialRequirements(order, {
      products,
      insumos,
    });
    return evaluation.materials
      .map((m) => {
        const insumo = insumos.find((i) => i.id === m.insumoId);
        return {
          insumo:
            insumo ||
            ({
              id: m.insumoId,
              name: m.name,
              unit: m.unit,
              quantity: m.stockQty,
            } as Componente),
          quantityNeeded: m.requiredQty,
          shortageQty: m.shortageQty,
          effectiveAvailableQty: m.effectiveAvailableQty,
        };
      })
      .filter((entry) => entry.quantityNeeded > 0);
  };

  // Get active alerts for an order
  const getOrderAlerts = (order: Order) => {
    const alerts: { type: 'danger' | 'warning'; text: string; id: string }[] = [];

    // 1. Pedido atrasado
    const priorityInfo = calculateOrderPriority(order);
    if (priorityInfo?.isDelayed && order.status !== 'ready') {
      alerts.push({ type: 'danger', text: 'Pedido Atrasado!', id: 'delayed' });
    }

    // 2. Componentes / Estoque (com expansão recursiva sob encomenda)
    const evaluation = calculateOrderMaterialRequirements(order, {
      products,
      insumos,
    });
    const hasZeroStockShortage = evaluation.materials.some(
      (m) => m.status === "falta" && m.effectiveAvailableQty <= 0
    );

    if (hasZeroStockShortage) {
      alerts.push({ type: 'danger', text: 'Insumos Zerados', id: 'missing_components' });
    } else if (evaluation.hasShortage) {
      alerts.push({ type: 'warning', text: 'Estoque Insuficiente', id: 'insufficient_stock' });
    }

    // 3. Produção parada há muitos dias
    if (order.status === 'production') {
      const lastHistory = order.history && order.history.length > 0 ? order.history[order.history.length - 1] : null;
      if (lastHistory?.timestamp) {
        const lastUpdate = lastHistory.timestamp.toDate ? lastHistory.timestamp.toDate() : new Date(lastHistory.timestamp);
        const diffDays = (Date.now() - lastUpdate.getTime()) / (1000 * 60 * 60 * 24);
        if (diffDays >= 3) {
          alerts.push({ type: 'danger', text: `Parada há ${Math.floor(diffDays)} dias`, id: 'stalled_production' });
        }
      }
    }

    return alerts;
  };

  // Check if QC checklist is completely checked
  const isQCComplete = (order: Order) => {
    const qc = order.deliveryChecklist;
    if (!qc) return false;
    return qc.productsChecked && qc.personalizationChecked && qc.packagingApplied && qc.quantityCorrect;
  };

  // Filter and Sort orders
  const filteredOrders = useMemo(() => {
    return ordersWithCalculatedPriority.filter((o) => {
      // Must belong to one of our Kanban stages
      const isKanbanStage = STAGES.some((s) => s.id === o.status);
      if (!isKanbanStage) return false;

      // Search match
      const term = searchTerm.toLowerCase();
      const matchSearch =
        String(o.code || "").toLowerCase().includes(term) ||
        String(o.customerName || "").toLowerCase().includes(term) ||
        (Array.isArray(o.items) && o.items.some((i) => String(i?.product_name || "").toLowerCase().includes(term)));

      if (!matchSearch) return false;

      // Atelier & Assignee selects
      if (filterAtelier !== "all" && o.atelier !== filterAtelier) return false;
      if (filterResponsavel !== "all" && (o.responsible || o.assignee) !== filterResponsavel) return false;

      // Quick Filters
      const effectiveDate = resolveOrderActiveDeliveryDate(o);
      switch (activeFilter) {
        case "hoje":
          return effectiveDate === todayStr && o.status !== "ready";
        case "amanha":
          return effectiveDate === tomorrowStr && o.status !== "ready";
        case "atrasados":
          return o.priorityInfo.isDelayed && o.status !== "ready";
        case "alta_prioridade":
          return ["ALTA", "URGENTE"].includes(o.priorityInfo.priority);
        case "meu_setor":
          return o.atelier && o.atelier !== "";
        default:
          return true;
      }
    });
  }, [ordersWithCalculatedPriority, searchTerm, activeFilter, filterAtelier, filterResponsavel, todayStr, tomorrowStr]);

  // Sorted list according to the requested automatic order:
  // 1. Atrasados
  // 2. Urgentes
  // 3. Data de entrega mais próxima
  // 4. Demais pedidos
  const sortedFilteredOrders = useMemo(() => {
    return [...filteredOrders].sort((a, b) => {
      // 1. Atrasados
      const aDelayed = a.priorityInfo?.isDelayed || false;
      const bDelayed = b.priorityInfo?.isDelayed || false;
      if (aDelayed !== bDelayed) return aDelayed ? -1 : 1;

      // 2. Urgentes
      const aUrgent = a.priorityInfo?.priority === "URGENTE";
      const bUrgent = b.priorityInfo?.priority === "URGENTE";
      if (aUrgent !== bUrgent) return aUrgent ? -1 : 1;

      // 3. Data de entrega mais próxima (prioriza data reagendada quando houver)
      const aDate = resolveOrderActiveDeliveryDate(a);
      const bDate = resolveOrderActiveDeliveryDate(b);
      if (aDate && bDate) {
        return aDate.localeCompare(bDate);
      }
      if (aDate) return -1;
      if (bDate) return 1;

      // 4. Demais pedidos (by priority score)
      return b.priorityInfo.score - a.priorityInfo.score;
    });
  }, [filteredOrders]);

  // Automatic KPI Calculations (strictly synchronized with Painel de Operação & Eficiência Operacional)
  const waitingCount = operationalSummary.stageCounts.waiting_production;
  const productionCount = operationalSummary.stageCounts.production;
  const conferencingCount = operationalSummary.stageCounts.conferencing;
  const readyCount = operationalSummary.stageCounts.ready;
  const delayedCount = operationalSummary.delayedOrders.length;

  const batchSuggestions = useMemo(() => {
    return suggestBatches(orders, products);
  }, [orders, products]);

  // Format Dates Helper
  const formatFriendlyDate = (dateValue: any) => {
    return formatOrderDateBR(dateValue) || "Não def.";
  };

  // Drag and Drop implementation
  const handleDragStart = (e: React.DragEvent, orderId: string) => {
    e.dataTransfer.setData("orderId", orderId);
  };

  const handleDragOver = (e: React.DragEvent, stageId: string) => {
    e.preventDefault();
    setDraggedOverColumn(stageId);
  };

  const handleDragLeave = () => {
    setDraggedOverColumn(null);
  };

  const handleDrop = async (e: React.DragEvent, targetStage: KanbanStage) => {
    e.preventDefault();
    setDraggedOverColumn(null);
    const orderId = e.dataTransfer.getData("orderId");
    if (!orderId) return;

    const order = ordersWithCalculatedPriority.find(o => o.id === orderId);
    if (!order || order.status === targetStage) return;

    // Enforce QC complete check when moving to "Pronto para Entrega"
    if (targetStage === "ready" && !isQCComplete(order)) {
      setQcAlertOrder(order);
      return;
    }

    await updateOrderStatus(order, targetStage);
  };

  const updateOrderStatus = async (order: Order, newStatus: string) => {
    // If transitioning to production, call startProductionAPI to do validations & deduct stock!
    if (newStatus === 'production' && !order.insumosDeducted) {
      try {
        await startProductionAPI({
          orderId: order.id,
          userId: user?.uid || 'system'
        });
        
        // After successful API call, the backend transaction will have updated the order in Firestore.
        if (selectedItem?.id === order.id) {
          setSelectedItem({
            ...order,
            status: 'production',
            insumosDeducted: true,
            updatedAt: new Date()
          });
        }
        return;
      } catch (error: any) {
        console.error("Error starting production for order:", error);
        setErrorAlert({
          title: "Erro de Estoque",
          message: error.message || "Não foi possível iniciar a produção devido a estoque insuficiente de insumos.",
          warnings: error.warnings || (error.message ? [error.message] : [])
        });
        return; // Stop the state transition!
      }
    }

    // If transitioning FROM production back to waiting_production, call cancelProductionAPI to restore stock!
    if (order.status === 'production' && newStatus === 'waiting_production' && order.insumosDeducted) {
      try {
        await cancelProductionAPI({
          orderId: order.id,
          userId: user?.uid || 'system'
        });
        
        if (selectedItem?.id === order.id) {
          setSelectedItem({
            ...order,
            status: 'waiting_production',
            insumosDeducted: false,
            updatedAt: new Date()
          });
        }
        return;
      } catch (error: any) {
        console.error("Error cancelling production for order:", error);
        setErrorAlert({
          title: "Erro ao Cancelar Produção",
          message: error.message || "Não foi possível cancelar a produção e estornar o estoque.",
        });
        return;
      }
    }

    const newHistory = [
      ...(order.history || []),
      {
        status: newStatus as any,
        timestamp: new Date(),
        notes: `Movido para ${STAGES.find((s) => s.id === newStatus)?.label || newStatus}`,
      },
    ];

    await onUpdateOrder(order.id, {
      status: newStatus as any,
      history: newHistory,
    });

    // If the selected details pane is showing this order, update it in state too
    if (selectedItem?.id === order.id) {
      setSelectedItem({ ...order, status: newStatus as any, history: newHistory });
    }
  };

  // Toggle Checkbox for Quality Control
  const handleQCToggle = async (order: Order, field: keyof NonNullable<Order['deliveryChecklist']>) => {
    const currentList = order.deliveryChecklist || {
      productsChecked: false,
      quantityCorrect: false,
      packagingApplied: false,
      personalizationChecked: false,
      internalNoteValidated: false
    };

    const updatedChecklist = {
      ...currentList,
      [field]: !currentList[field]
    };

    await onUpdateOrder(order.id, {
      deliveryChecklist: updatedChecklist
    });

    // Mirror to local selected state
    const nextOrder = { ...order, deliveryChecklist: updatedChecklist };
    setSelectedItem(nextOrder);
    
    // If the alert modal is open for this order, refresh its state
    if (qcAlertOrder?.id === order.id) {
      setQcAlertOrder(nextOrder);
    }
  };

  // Save custom order observations
  const handleSaveObservations = async () => {
    if (!selectedItem) return;
    setIsSavingObservations(true);
    try {
      await onUpdateOrder(selectedItem.id, { observations: tempObservations });
      setSelectedItem({ ...selectedItem, observations: tempObservations });
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Observações salvas com sucesso!",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: true, title: 'Sucesso' }
    });
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao salvar observações.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setIsSavingObservations(false);
    }
  };

  // Create batch manually
  const handleCreateBatch = async (batchData: Partial<ProductionBatch>) => {
    const code = batchData.code || `LOTE-${Math.floor(1000 + Math.random() * 9000)}`;
    const orderIds = batchData.orderIds || selectedOrders;
    
    if (orderIds.length === 0) return;

    const batchOrders = orders.filter(o => orderIds.includes(o.id));
    const consolidated = consolidateBatchInsumos(batchOrders, products, insumos);
    
    const pNames = Array.from(new Set(batchOrders.flatMap(o => o.items.map(i => i.product_name))));
    const pIds = Array.from(new Set(batchOrders.flatMap(o => o.items.map(i => i.productId || i.id))));
    const totalQty = batchOrders.reduce((sum, o) => sum + o.items.reduce((s, i) => s + i.quantity, 0), 0);

    const newBatch: Omit<ProductionBatch, 'id'> = {
      code,
      companyId: OFFICIAL_COMPANY_ID,
      orderIds,
      productIds: pIds,
      productNames: pNames,
      totalQuantity: totalQty,
      status: 'aberto',
      createdAt: new Date(),
      updatedAt: new Date(),
      consolidatedInsumos: consolidated,
      history: [{
        status: 'aberto',
        timestamp: new Date(),
        notes: 'Lote criado manualmente.'
      }]
    };

    await createProductionBatch(newBatch);
    setSelectedOrders([]);
    setShowBatchModal(false);
    setViewMode('lotes');
  };

  const handleUpdateBatchStatus = async (batchId: string, newStatus: ProductionBatch['status']) => {
    const batch = batches.find(b => b.id === batchId);
    if (!batch) return;

    // Transitioning to 'em_producao' (Start Production) -> call startProductionAPI!
    if (newStatus === 'em_producao') {
      try {
        await startProductionAPI({
          batchId: batchId,
          userId: user?.uid || 'system'
        });

        if (selectedBatch?.id === batchId) {
          setSelectedBatch({
            ...batch,
            status: 'em_producao',
            startedAt: new Date(),
            updatedAt: new Date()
          });
        }
        return;
      } catch (error: any) {
        console.error("Error starting batch production:", error);
        setErrorAlert({
          title: "Estoque do Lote Insuficiente",
          message: error.message || "Não foi possível iniciar a produção do lote porque um ou mais insumos não possuem estoque suficiente.",
          warnings: error.warnings || (error.message ? [error.message] : [])
        });
        return;
      }
    }

    // Transitioning back to 'aberto' -> call cancelProductionAPI!
    if (batch.status === 'em_producao' && newStatus === 'aberto') {
      try {
        await cancelProductionAPI({
          batchId: batchId,
          userId: user?.uid || 'system'
        });

        if (selectedBatch?.id === batchId) {
          setSelectedBatch({
            ...batch,
            status: 'aberto',
            updatedAt: new Date()
          });
        }
        return;
      } catch (error: any) {
        console.error("Error cancelling batch production:", error);
        setErrorAlert({
          title: "Erro ao Cancelar Produção do Lote",
          message: error.message || "Ocorreu um erro ao cancelar a produção do lote e estornar o estoque.",
        });
        return;
      }
    }

    // Default manual update for other status changes (e.g., concluido, em_separacao)
    const updatedData: Partial<ProductionBatch> = {
      status: newStatus,
      updatedAt: new Date(),
      history: [...(batch.history || []), {
        status: newStatus,
        timestamp: new Date(),
        notes: `Status do lote alterado para ${resolveBatchStatusLabelPT(newStatus)}.`
      }]
    };

    if (newStatus === 'concluido') updatedData.finishedAt = new Date();

    await updateProductionBatch(batchId, updatedData);

    // Update all order statuses inside this batch
    const orderStatusMap: Record<string, Order['status']> = {
      'aberto': 'waiting_production',
      'em_separacao': 'waiting_production',
      'em_producao': 'production',
      'concluido': 'conferencing'
    };

    const newOrderStatus = orderStatusMap[newStatus];
    if (newOrderStatus) {
      for (const orderId of batch.orderIds) {
        await onUpdateOrder(orderId, { status: newOrderStatus });
      }
    }

    if (selectedBatch?.id === batchId) {
      setSelectedBatch({ ...batch, ...updatedData });
    }
  };

  // Group columns for Kanban
  const columns = STAGES.map((stage) => ({
    ...stage,
    items: sortedFilteredOrders.filter((o) => o.status === stage.id),
  }));

  const ateliers = Array.from(new Set(orders.map((o) => o.atelier).filter(Boolean)));
  const assignees = Array.from(new Set(orders.map((o) => o.responsible || o.assignee).filter(Boolean)));

  // Custom priority mapping styles
  const getPriorityLabelAndDot = (priority: string) => {
    const label = resolveOrderPriorityLabelPT(priority);
    switch (String(priority || "").toUpperCase()) {
      case "BAIXA":
        return { label, dot: "bg-emerald-500", text: "text-emerald-700", bg: "bg-emerald-50" };
      case "NORMAL":
        return { label, dot: "bg-[#0F2C59]", text: "text-[#0F2C59]", bg: "bg-[#0F2C59]/10" };
      case "ALTA":
        return { label, dot: "bg-[#D4AF37]", text: "text-[#A88334]", bg: "bg-[#FCF9F3]" };
      case "URGENTE":
        return { label, dot: "bg-rose-500", text: "text-rose-700", bg: "bg-rose-50" };
      default:
        return { label, dot: "bg-[#0F2C59]", text: "text-[#0F2C59]", bg: "bg-[#0F2C59]/10" };
    }
  };

  if (showBatchModal) {
    return (
      <AdminFormPageShell
        title="Novo Lote de Produção"
        subtitle={`Agrupamento de ${selectedOrders.length} pedidos selecionados`}
        breadcrumb="Produção / Novo Lote"
        onBack={() => setShowBatchModal(false)}
        icon={<Package size={18} />}
      >
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4">
          <div>
            <label className="admin-form-label">Identificação do Lote</label>
            <input
              type="text"
              placeholder="Ex: LOTE-COSTURA-JULHO"
              className="admin-form-input"
              value={newBatchName}
              onChange={(e) => setNewBatchName(e.target.value)}
            />
          </div>

          <div className="p-3 rounded-[10px] bg-slate-50 border border-slate-200/80 text-[12px]">
            <p className="font-semibold text-[#0F2C59] mb-0.5">
              Agrupamento Inteligente
            </p>
            <p className="text-[#475569] leading-relaxed">
              O sistema gerará uma ficha técnica única consolidando todas as matérias-primas necessárias para os {selectedOrders.length} pedidos selecionados.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-200/80">
            <button
              type="button"
              onClick={() => setShowBatchModal(false)}
              className="admin-btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => handleCreateBatch({ code: newBatchName })}
              className="admin-btn-primary"
            >
              Confirmar e Criar Lote
            </button>
          </div>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4">
      {/* TOP INDICATORS GRID */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 sm:gap-3">
        {[
          {
            label: resolveOrderStatusLabelPT("waiting_production"),
            value: waitingCount,
            color: "text-orange-700",
            led: "bg-orange-500",
            icon: <Clock size={20} strokeWidth={1.75} className="text-orange-600" />,
          },
          {
            label: resolveOrderStatusLabelPT("production"),
            value: productionCount,
            color: "text-blue-700",
            led: "bg-blue-500",
            icon: <Activity size={20} strokeWidth={1.75} className="text-blue-600" />,
          },
          {
            label: resolveOrderStatusLabelPT("conferencing"),
            value: conferencingCount,
            color: "text-purple-700",
            led: "bg-purple-500",
            icon: <CheckCircle2 size={20} strokeWidth={1.75} className="text-purple-600" />,
          },
          {
            label: resolveOrderStatusLabelPT("ready"),
            value: readyCount,
            color: "text-emerald-700",
            led: "bg-emerald-500",
            icon: <ShoppingBag size={20} strokeWidth={1.75} className="text-emerald-600" />,
          },
          {
            label: "Pedidos Atrasados",
            value: delayedCount,
            color: "text-rose-700",
            led: "bg-rose-500",
            icon: <AlertTriangle size={20} strokeWidth={1.75} className="text-rose-600" />,
          },
        ].map((ind, idx) => (
          <div
            key={idx}
            className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-2"
          >
            <div className="flex justify-between items-start gap-2">
              <span className="text-[12px] font-medium text-[#64748B] leading-snug">
                {ind.label}
              </span>
              <div className="admin-icon-orb w-9 h-9 rounded-[10px] shrink-0 inline-flex items-center justify-center">
                {ind.icon}
              </div>
            </div>
            <div className="flex items-baseline gap-2">
              <span className={`text-[20px] font-semibold tracking-tight tabular-nums ${ind.color}`}>
                {ind.value}
              </span>
              <span className={`w-1.5 h-1.5 rounded-full ${ind.led}`} />
            </div>
          </div>
        ))}
      </div>

      {/* SEARCH, MODE SWITCH, QUICK FILTERS AND DROPDOWNS */}
      <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200/70 pb-3">
          <div className="admin-view-switch w-fit">
            <button
              type="button"
              aria-pressed={viewMode === "pedidos"}
              data-admin-selected={viewMode === "pedidos" ? "true" : undefined}
              onClick={() => setViewMode("pedidos")}
              className={`admin-segmented-btn cursor-pointer ${
                viewMode === "pedidos" ? "admin-segmented-btn-active" : ""
              }`}
            >
              Pedidos Individuais
            </button>
            <button
              type="button"
              aria-pressed={viewMode === "lotes"}
              data-admin-selected={viewMode === "lotes" ? "true" : undefined}
              onClick={() => setViewMode("lotes")}
              className={`admin-segmented-btn cursor-pointer ${
                viewMode === "lotes" ? "admin-segmented-btn-active" : ""
              }`}
            >
              Lotes de Produção
            </button>
          </div>

          {viewMode === "pedidos" && selectedOrders.length > 0 && (
            <button
              type="button"
              onClick={() => setShowBatchModal(true)}
              className="admin-btn-primary flex items-center gap-2 shrink-0"
            >
              <Zap size={16} />
              <span>Criar Lote de Produção ({selectedOrders.length})</span>
            </button>
          )}
        </div>

        {/* Filters and search layout */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="relative sm:col-span-2">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
              size={16}
            />
            <input
              type="text"
              placeholder="Pesquisar por Código do Pedido, Cliente ou Produto..."
              className="admin-form-input !pl-10"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <select
            className="admin-form-select"
            value={filterAtelier}
            onChange={(e) => setFilterAtelier(e.target.value)}
          >
            <option value="all">Setor: Todos</option>
            {ateliers.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            className="admin-form-select"
            value={filterResponsavel}
            onChange={(e) => setFilterResponsavel(e.target.value)}
          >
            <option value="all">Funcionário: Todos</option>
            {assignees.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>

        {/* Quick Filter Buttons */}
        <div className="border-t border-slate-200/70 pt-3 flex flex-wrap gap-2">
          {[
            { id: "all", label: "Todos os Pedidos" },
            { id: "hoje", label: "Para Hoje" },
            { id: "amanha", label: "Para Amanhã" },
            { id: "atrasados", label: "Atrasados" },
            { id: "alta_prioridade", label: "Alta Prioridade" },
            { id: "meu_setor", label: "Meu Setor" },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setActiveFilter(pill.id as any)}
              className={`admin-filter-chip ${
                activeFilter === pill.id ? "admin-filter-chip-active" : ""
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* KANBAN BOARD OR BATCHES VIEW */}
      {viewMode === "pedidos" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 select-none">
          {columns.map((col) => {
            const isTargetColDraggedOver = draggedOverColumn === col.id;

            return (
              <div
                key={col.id}
                className="flex flex-col gap-2.5 min-w-0"
                onDragOver={(e) => handleDragOver(e, col.id)}
                onDragLeave={handleDragLeave}
                onDrop={(e) => handleDrop(e, col.id)}
              >
                {/* Column Title Header */}
                <div className="flex items-center justify-between px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${col.led}`} />
                    <h3 className="text-[14px] font-semibold text-[#0F2C59] truncate whitespace-nowrap">
                      {col.label}
                    </h3>
                  </div>
                  <span className={`px-2 py-0.5 rounded-[8px] text-[12px] font-semibold border ${col.color}`}>
                    {col.items.length}
                  </span>
                </div>

                {/* Column Cards Drop Area */}
                <div
                  className={`flex flex-col gap-2.5 min-h-[220px] lg:min-h-[380px] p-2.5 rounded-[12px] border transition-colors ${
                    isTargetColDraggedOver
                      ? "bg-[#0F2C59]/5 border-dashed border-[#0F2C59] ring-2 ring-[#0F2C59]/15"
                      : "admin-glass-surface"
                  }`}
                >
                  {col.items.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-4 border border-dashed border-slate-200 rounded-[10px] text-[#64748B] text-[12px] gap-1.5 bg-white/60">
                      <Package size={18} className="text-[#94A3B8]" />
                      <span>Arrastar pedidos aqui</span>
                    </div>
                  ) : (
                    <AnimatePresence>
                      {col.items.map((order) => {
                        const isOverdue = order.priorityInfo?.isDelayed && order.status !== "ready";
                        const isSelected = selectedOrders.includes(order.id);
                        const priorityStyle = getPriorityLabelAndDot(order.priorityInfo?.priority || "NORMAL");
                        const alerts = getOrderAlerts(order);

                        return (
                          <motion.div
                            layout
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{ duration: 0.18 }}
                            key={order.id}
                            draggable
                            onDragStart={(e: any) => handleDragStart(e, order.id)}
                            onClick={() => setSelectedItem(order)}
                            className={`bg-white p-3 rounded-[10px] shadow-xs border relative pl-4 transition-all cursor-grab active:cursor-grabbing hover:shadow-sm ${
                              isSelected
                                ? "border-[#0F2C59] ring-2 ring-[#0F2C59]/15"
                                : "border-slate-200/85 hover:border-[#0F2C59]/30"
                            }`}
                          >
                            {/* Color-coded vertical LED strip on left margin */}
                            <div className={`w-1 rounded-l-[10px] absolute left-0 top-0 bottom-0 ${col.led}`} />

                            <div className="flex items-start justify-between gap-2 mb-1.5">
                              <div className="flex items-start gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isSelected}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={() => {
                                    setSelectedOrders((prev) =>
                                      prev.includes(order.id)
                                        ? prev.filter((id) => id !== order.id)
                                        : [...prev, order.id]
                                    );
                                  }}
                                  className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#0F2C59] focus:ring-[#0F2C59] cursor-pointer shrink-0"
                                />
                                <div className="min-w-0">
                                  <span className="font-mono text-[11px] font-semibold text-[#0F2C59] block">
                                    #{order.code}
                                  </span>
                                  <span className="text-[13px] font-semibold text-[#1B2537] block leading-tight mt-0.5 truncate">
                                    {order.customerName}
                                  </span>
                                </div>
                              </div>

                              <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                                <select
                                  value={order.status}
                                  onChange={(e) => updateOrderStatus(order, e.target.value)}
                                  className="appearance-none text-[0px] w-7 h-7 bg-transparent cursor-pointer focus:outline-none"
                                  title="Mover de etapa"
                                >
                                  {STAGES.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.label}
                                    </option>
                                  ))}
                                </select>
                                <MoreVertical
                                  size={15}
                                  className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
                                />
                              </div>
                            </div>

                            {/* Products and quantity */}
                            <div className="text-[12px] text-[#64748B] line-clamp-2 leading-snug mb-2">
                              {order.items?.map((i) => `${i.quantity}x ${i.product_name}`).join(", ") || "Sem produtos"}
                            </div>

                            {/* Individual Unit Production Progress */}
                            {(() => {
                              const progress = resolveOrderUnitProgress(order);
                              if (progress.totalUnits <= 0) return null;
                              const isDone = progress.percent >= 100;
                              return (
                                <div
                                  className="mb-2 rounded-[8px] bg-[#FAF8F5] border border-slate-200/75 px-2 py-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                                    <span className="font-medium text-[#1B2537] tabular-nums">
                                      {progress.producedUnits}/{progress.totalUnits} · {progress.percentLabel}
                                    </span>
                                    {!progress.hasUnitChecklist && (
                                      <div className="flex items-center gap-1">
                                        <button
                                          type="button"
                                          aria-label="Diminuir unidade produzida"
                                          disabled={progress.producedUnits <= 0}
                                          onClick={(e) => handleAdjustProducedUnits(order, -1, e)}
                                          className="admin-btn-compact w-5 h-5 min-h-[20px] p-0 rounded-[5px] border border-slate-200 bg-white text-[#0F2C59] disabled:opacity-35 flex items-center justify-center text-[12px] font-semibold cursor-pointer"
                                        >
                                          -
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Aumentar unidade produzida"
                                          disabled={progress.producedUnits >= progress.totalUnits}
                                          onClick={(e) => handleAdjustProducedUnits(order, 1, e)}
                                          className="admin-btn-compact w-5 h-5 min-h-[20px] p-0 rounded-[5px] border border-[#0F2C59]/25 bg-white text-[#0F2C59] disabled:opacity-35 flex items-center justify-center text-[12px] font-semibold cursor-pointer"
                                        >
                                          +
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-[#F3ECDF] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all duration-200 ${
                                        isDone ? "bg-emerald-500" : "bg-[#0F2C59]"
                                      }`}
                                      style={{ width: `${progress.percent}%` }}
                                    />
                                  </div>
                                </div>
                              );
                            })()}

                            {/* Active Alerts List */}
                            {alerts.length > 0 && (
                              <div className="flex flex-wrap gap-1 mb-2">
                                {alerts.map((al, idx) => (
                                  <span
                                    key={idx}
                                    className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium flex items-center gap-1 border ${
                                      al.type === "danger"
                                        ? "bg-rose-50 text-rose-700 border-rose-200/70"
                                        : "bg-amber-50 text-amber-700 border-amber-200/70"
                                    }`}
                                  >
                                    <AlertCircle size={11} />
                                    {al.text}
                                  </span>
                                ))}
                              </div>
                            )}

                            {/* Date of delivery & Priority */}
                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-slate-100 mt-1.5">
                              <div className="flex items-center gap-1.5 text-[#64748B] text-[12px] min-w-0">
                                <Calendar size={12} className={isOverdue ? "text-rose-500 shrink-0" : "text-[#64748B] shrink-0"} />
                                <span className={isOverdue ? "text-rose-600 font-semibold" : ""}>
                                  {formatDateKeyBR(resolveOrderActiveDeliveryDate(order)) || formatFriendlyDate(order.deliveryDate)}
                                </span>
                                {hasOrderDeliveryReschedule(order) && (
                                  <span
                                    title={`Previsão original: ${formatDateKeyBR(resolveOrderOriginalDeliveryDate(order)) || "—"}`}
                                    className="inline-flex items-center gap-0.5 rounded-full bg-[#FCF9F3] border border-[#D4AF37]/50 px-1.5 py-px text-[10px] font-semibold text-[#A88334] shrink-0"
                                  >
                                    <CalendarClock size={10} />
                                    Reagendada
                                  </span>
                                )}
                              </div>

                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-medium border flex items-center gap-1 ${priorityStyle.bg} ${priorityStyle.text} border-slate-200/60 shrink-0`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${priorityStyle.dot}`} />
                                {priorityStyle.label}
                              </span>
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* LOTES DE PRODUÇÃO VIEW */
        <div className="space-y-4">
          {batchSuggestions.length > 0 && (
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
              <div className="flex items-center gap-2.5 mb-3">
                <div className="w-9 h-9 rounded-[10px] bg-[#D4AF37]/15 text-[#A88334] flex items-center justify-center shrink-0">
                  <Zap size={16} />
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
                    Sugestões de Agrupamento de Lote
                  </h3>
                  <p className="text-[12px] text-[#64748B]">
                    Otimização de setup automático baseada em itens pendentes idênticos
                  </p>
                </div>
              </div>
              <div className="admin-grid-cards">
                {batchSuggestions.map((suggestion, idx) => (
                  <div
                    key={idx}
                    className="bg-white p-3 rounded-[12px] border border-slate-200/80 shadow-xs flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-[11px] font-semibold text-[#A88334] bg-[#D4AF37]/12 px-2 py-0.5 rounded-[6px]">
                          Otimização
                        </span>
                        <span className="text-[12px] font-medium text-[#64748B]">
                          {suggestion.orderIds?.length} Pedidos
                        </span>
                      </div>
                      <h4 className="text-[13px] font-semibold text-[#1B2537] line-clamp-1 mb-0.5">
                        {suggestion.productNames?.[0]}
                      </h4>
                      <p className="text-[12px] font-medium text-emerald-700">Aproveitamento Máximo</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCreateBatch(suggestion)}
                      className="admin-btn-primary w-full"
                    >
                      Criar Lote Sugerido
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Batches list */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
            {batches.length === 0 ? (
              <div className="col-span-full py-10 text-center text-[#64748B] admin-glass-surface rounded-[12px] p-4">
                <Package size={32} className="mx-auto text-[#94A3B8] mb-2" />
                <p className="text-[14px] font-semibold text-[#1B2537]">Nenhum lote de produção aberto</p>
                <p className="text-[12px] text-[#64748B] mt-1 mb-3">
                  Selecione pedidos e agrupe-os ou clique para iniciar.
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode("pedidos")}
                  className="admin-btn-secondary"
                >
                  Voltar para Pedidos
                </button>
              </div>
            ) : (
              batches.map((batch) => (
                <div
                  key={batch.id}
                  onClick={() => setSelectedBatch(batch)}
                  className="admin-glass-surface rounded-[12px] hover:border-[#0F2C59]/35 transition-colors cursor-pointer p-3 sm:p-4 space-y-3"
                >
                  <div className="flex justify-between items-start border-b border-slate-100 pb-2.5 gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[12px] font-mono font-semibold text-[#0F2C59]">
                          LOTE #{batch.code}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium ${
                            batch.status === "concluido"
                              ? "bg-emerald-50 text-emerald-700"
                              : batch.status === "em_producao"
                              ? "bg-amber-50 text-amber-700"
                              : "bg-slate-100 text-[#475569]"
                          }`}
                        >
                          {resolveBatchStatusLabelPT(batch.status)}
                        </span>
                      </div>
                      <h3 className="text-[14px] font-semibold text-[#1B2537] line-clamp-1">
                        {batch.productNames.join(", ")}
                      </h3>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[18px] font-semibold text-[#0F2C59] tabular-nums">
                        {batch.totalQuantity}
                      </div>
                      <span className="text-[11px] text-[#64748B] block">Unidades</span>
                    </div>
                  </div>

                  <div>
                    <span className="text-[12px] font-medium text-[#64748B] block mb-1.5">
                      Pedidos Vinculados
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {batch.orderIds.map((orderId) => {
                        const order = orders.find((o) => o.id === orderId);
                        return (
                          <span
                            key={orderId}
                            className="px-2 py-0.5 bg-slate-50 border border-slate-200/80 rounded-[6px] text-[12px] font-mono font-medium text-[#1B2537]"
                          >
                            #{order?.code || "???"}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                    {batch.status === "aberto" && (
                      <button
                        type="button"
                        onClick={() => handleUpdateBatchStatus(batch.id, "em_producao")}
                        className="admin-btn-primary flex-1"
                      >
                        Iniciar Produção
                      </button>
                    )}
                    {batch.status === "em_producao" && (
                      <button
                        type="button"
                        onClick={() => handleUpdateBatchStatus(batch.id, "concluido")}
                        className="min-h-[38px] h-[38px] px-4 flex-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer"
                      >
                        Concluir Lote
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* DETAILED PRODUCTION DRAWER (RESUMO DA PRODUÇÃO) */}
      <AnimatePresence>
        {selectedItem && (
          <div className="admin-drawer-root admin-drawer-backdrop fixed inset-0 z-[150] flex items-center justify-end">
            <motion.div
              initial={{ x: "100%", opacity: 0.95 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="admin-drawer-panel admin-glow-side-medium w-full lg:max-w-4xl h-[100dvh] flex flex-col overflow-hidden"
            >
              {/* Header */}
              <div className="admin-drawer-header p-3 sm:p-4 flex justify-between items-center gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                    <Package size={20} strokeWidth={1.75} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[16px] font-semibold text-[#0F2C59] leading-tight whitespace-nowrap">
                      Resumo da Produção
                    </h3>
                    <div className="flex items-center gap-2 mt-0.5 text-[12px] text-[#64748B] truncate">
                      <span className="font-mono font-semibold text-[#0F2C59]">PEDIDO #{selectedItem.code}</span>
                      <span>•</span>
                      <span className="truncate">{selectedItem.customerName}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {canViewLosses && (
                    <button
                      type="button"
                      onClick={() => setShowLossModal(true)}
                      className="px-3 py-1.5 rounded-[10px] border border-[#D4AF37]/60 bg-[#FCF9F3] text-[#0F2C59] text-xs font-bold hover:bg-[#F3ECDF] transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <AlertTriangle size={14} className="text-[#A88334]" />
                      {canCreateLoss ? "Registrar perda" : "Ver perdas"}
                    </button>
                  )}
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

              {/* Drawer Scrollable Body */}
              <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
                {/* TIMELINE STATUS FLOW TRACKER */}
                <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                  <span className="text-[13px] font-semibold text-[#0F2C59] block mb-3">
                    Linha do Tempo de Execução
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {STAGES.map((st, sIdx) => {
                      const isActive = selectedItem.status === st.id;
                      const isPast = STAGES.findIndex((s) => s.id === selectedItem.status) >= sIdx;

                      return (
                        <div key={st.id} className="text-center flex flex-col items-center">
                          <div
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-all ${
                              isActive
                                ? `${st.led} text-white ring-4 ring-offset-2 ring-[#0F2C59]/15`
                                : isPast
                                ? `${st.led} text-white`
                                : "bg-slate-100 text-[#64748B]"
                            }`}
                          >
                            {isPast && !isActive ? (
                              <Check size={14} />
                            ) : (
                              <span className="text-[12px] font-semibold">{sIdx + 1}</span>
                            )}
                          </div>
                          <span
                            className={`text-[12px] font-medium mt-1.5 block ${
                              isActive ? st.text : "text-[#64748B]"
                            }`}
                          >
                            {st.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Individual Unit Checklist (when order has personalized units) */}
                {extractOrderChecklistUnits(selectedItem).length > 0 && (
                  <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px]">
                    <OrderUnitChecklist
                      order={selectedItem}
                      onOrderUpdated={(updatedOrder) => {
                        setSelectedItem((prev) =>
                          prev && prev.id === updatedOrder.id
                            ? {
                                ...prev,
                                productionUnitChecklist: updatedOrder.productionUnitChecklist,
                                productionChecklistHistory: updatedOrder.productionChecklistHistory,
                                productionChecklistUpdatedAt: updatedOrder.productionChecklistUpdatedAt,
                                producedUnits: updatedOrder.producedUnits,
                                totalUnits: updatedOrder.totalUnits,
                                unitProductionProgress: updatedOrder.unitProductionProgress,
                              }
                            : prev
                        );
                      }}
                    />
                  </div>
                )}

                {/* Grid Layout */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4">
                  {/* LEFT SECTION */}
                  <div className="md:col-span-6 space-y-4">
                    {/* INFORMAÇÕES DO PEDIDO */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                      <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                        Informações do Pedido
                      </span>
                      <div className="space-y-2 text-[12px]">
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#64748B]">Cliente:</span>
                          <span className="text-[#1B2537] font-semibold">{selectedItem.customerName}</span>
                        </div>
                        {selectedItem.contact && (
                          <div className="flex justify-between items-center gap-2">
                            <span className="text-[#64748B]">Contato:</span>
                            <span className="text-[#1B2537] font-medium">{selectedItem.contact}</span>
                          </div>
                        )}
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#64748B]">Data Prevista:</span>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            <span className="text-[#1B2537] font-mono font-medium">
                              {formatDateKeyBR(resolveOrderActiveDeliveryDate(selectedItem)) || formatFriendlyDate(selectedItem.deliveryDate)}
                            </span>
                            {hasOrderDeliveryReschedule(selectedItem) && (
                              <span
                                title={`Previsão original: ${formatDateKeyBR(resolveOrderOriginalDeliveryDate(selectedItem)) || "—"}`}
                                className="inline-flex items-center gap-1 rounded-full bg-[#FCF9F3] border border-[#D4AF37]/50 px-2 py-0.5 text-[10px] font-semibold text-[#A88334]"
                              >
                                <CalendarClock size={10} />
                                Entrega reagendada
                              </span>
                            )}
                          </div>
                        </div>
                        {hasOrderDeliveryReschedule(selectedItem) && resolveOrderOriginalDeliveryDate(selectedItem) && (
                          <div className="flex justify-between items-center gap-2 text-[11px]">
                            <span className="text-[#64748B]">Previsão Original:</span>
                            <span className="text-[#64748B] font-mono">
                              {formatDateKeyBR(resolveOrderOriginalDeliveryDate(selectedItem))}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#64748B]">Prioridade:</span>
                          {(() => {
                            const pResult = calculateOrderPriority(selectedItem);
                            const pStyle = getPriorityLabelAndDot(pResult.priority);
                            return (
                              <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${pStyle.bg} ${pStyle.text}`}>
                                {pStyle.label}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#64748B]">Setor/Madrinha:</span>
                          <span className="text-[#1B2537] font-medium">{selectedItem.atelier || "Não definido"}</span>
                        </div>
                        <div className="flex justify-between items-center gap-2">
                          <span className="text-[#64748B]">Responsável:</span>
                          <span className="text-[#1B2537] font-medium">
                            {selectedItem.responsible || selectedItem.assignee || "Livre"}
                          </span>
                        </div>
                        {(() => {
                          const progress = resolveOrderUnitProgress(selectedItem);
                          if (progress.totalUnits <= 0) return null;
                          return (
                            <div className="pt-2 border-t border-slate-100 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[#64748B]">Progresso de unidades:</span>
                                <span className="font-semibold text-[#0F2C59] tabular-nums">
                                  {progress.producedUnits}/{progress.totalUnits} ({progress.percentLabel})
                                </span>
                              </div>
                              <div className="h-2 w-full rounded-full bg-[#F3ECDF] overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all ${
                                    progress.percent >= 100 ? "bg-emerald-500" : "bg-[#0F2C59]"
                                  }`}
                                  style={{ width: `${progress.percent}%` }}
                                />
                              </div>
                              {!progress.hasUnitChecklist && (
                                <div className="flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={progress.producedUnits <= 0}
                                    onClick={() => handleAdjustProducedUnits(selectedItem, -1)}
                                    className="admin-btn-secondary h-[28px] min-h-[28px] px-2.5 rounded-[7px] text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                                  >
                                    -1 un.
                                  </button>
                                  <button
                                    type="button"
                                    disabled={progress.producedUnits >= progress.totalUnits}
                                    onClick={() => handleAdjustProducedUnits(selectedItem, 1)}
                                    className="admin-btn-primary h-[28px] min-h-[28px] px-2.5 rounded-[7px] text-[11px] font-medium disabled:opacity-40 cursor-pointer"
                                  >
                                    +1 un.
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    </div>

                    {/* HISTÓRICO DA PRODUÇÃO */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                      <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                        Histórico de Produção
                      </span>
                      <div className="space-y-2.5 max-h-[160px] overflow-y-auto pr-1 text-[12px]">
                        {!selectedItem.history || selectedItem.history.length === 0 ? (
                          <div className="text-[#64748B] text-center py-4">Nenhum registro de histórico.</div>
                        ) : (
                          selectedItem.history.map((log, lIdx) => (
                            <div key={lIdx} className="border-l-2 border-[#D4AF37]/60 pl-3 relative space-y-0.5 pb-1.5">
                              <span className="w-2 h-2 rounded-full bg-[#0F2C59] absolute -left-[5px] top-1.5" />
                              <div className="flex justify-between items-center gap-2">
                                <span className="font-semibold text-[#1B2537]">
                                  {resolveOrderStatusLabelPT(log.status)}
                                </span>
                                <span className="text-[11px] text-[#64748B]">
                                  {formatFriendlyDate(log.timestamp)}
                                </span>
                              </div>
                              <p className="text-[12px] text-[#64748B]">{log.notes || "Movimentação registrada"}</p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* OBSERVAÇÕES */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                      <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                        Observações da Produção
                      </span>
                      <textarea
                        value={tempObservations}
                        onChange={(e) => setTempObservations(e.target.value)}
                        placeholder="Insira notas de fabricação, especificações adicionais de material ou atrasos..."
                        className="admin-form-textarea"
                      />
                      <button
                        type="button"
                        onClick={handleSaveObservations}
                        disabled={isSavingObservations}
                        className="admin-btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <Save size={16} />
                        <span>{isSavingObservations ? "Salvando..." : "Salvar Observações"}</span>
                      </button>
                    </div>
                  </div>

                  {/* RIGHT SECTION */}
                  <div className="md:col-span-6 space-y-4">
                    {/* CONTROLE DE QUALIDADE */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                        <span className="text-[14px] font-semibold text-[#0F2C59]">
                          Controle de Qualidade
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-[6px] text-[11px] font-medium border ${
                            isQCComplete(selectedItem)
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-amber-50 text-amber-700 border-amber-200"
                          }`}
                        >
                          {isQCComplete(selectedItem) ? "Conferido & Liberado" : "Pendente"}
                        </span>
                      </div>

                      <div className="space-y-2">
                        {[
                          { field: "productsChecked" as const, label: "Produto conferido" },
                          { field: "personalizationChecked" as const, label: "Personalização conferida" },
                          { field: "packagingApplied" as const, label: "Embalagem conferida" },
                          { field: "quantityCorrect" as const, label: "Pedido liberado" },
                        ].map((qcItem) => {
                          const isChecked = selectedItem.deliveryChecklist?.[qcItem.field] || false;

                          return (
                            <button
                              key={qcItem.field}
                              type="button"
                              onClick={() => handleQCToggle(selectedItem, qcItem.field)}
                              className="w-full min-h-[42px] flex items-center justify-between px-3 py-2 bg-white border border-slate-200/80 hover:border-[#0F2C59]/30 rounded-[10px] transition-colors text-left cursor-pointer"
                            >
                              <span className="text-[13px] font-medium text-[#1B2537]">{qcItem.label}</span>
                              <div
                                className={`w-5 h-5 rounded-[6px] border flex items-center justify-center transition-colors ${
                                  isChecked
                                    ? "bg-emerald-500 border-transparent text-white"
                                    : "bg-white border-slate-300 text-transparent"
                                }`}
                              >
                                <Check size={14} className="stroke-[3]" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* PRODUTOS */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                      <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                        Produtos no Lote
                      </span>
                      <div className="space-y-2">
                        {selectedItem.items?.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 bg-white border border-slate-200/80 rounded-[10px] flex justify-between items-center text-[13px] gap-2"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-[#1B2537] block truncate">
                                {item.product_name}
                              </span>
                              {item.code && (
                                <span className="text-[11px] font-mono text-[#64748B]">SKU: {item.code}</span>
                              )}
                            </div>
                            <span className="font-mono font-semibold text-[#0F2C59] bg-[#0F2C59]/8 border border-[#0F2C59]/15 px-2 py-0.5 rounded-[6px] shrink-0">
                              x{item.quantity}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* FICHA TÉCNICA & CONSUMO DE ESTOQUE */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                      <div className="flex justify-between items-center border-b border-slate-100 pb-2">
                        <span className="text-[14px] font-semibold text-[#0F2C59]">
                          Ficha Técnica & Consumo
                        </span>
                        <span className="text-[12px] text-[#64748B]">Demanda Operacional</span>
                      </div>

                      <div className="space-y-2">
                        {getOrderComponents(selectedItem).length === 0 ? (
                          <div className="text-[12px] text-[#64748B] text-center py-4">
                            Nenhum componente cadastrado na receita destes produtos.
                          </div>
                        ) : (
                          getOrderComponents(selectedItem).map(({ insumo, quantityNeeded }) => {
                            const isInsufficient = insumo.quantity < quantityNeeded;
                            const isMissing = insumo.quantity === 0;

                            return (
                              <div
                                key={insumo.id}
                                className="p-2.5 bg-white border border-slate-200/80 rounded-[10px] space-y-1.5"
                              >
                                <div className="flex justify-between items-start gap-2">
                                  <div className="min-w-0">
                                    <span className="text-[13px] font-semibold text-[#1B2537] block truncate">
                                      {insumo.name}
                                    </span>
                                    <span className="text-[11px] text-[#64748B]">{insumo.category}</span>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="font-mono font-semibold text-[12px] text-[#1B2537] block tabular-nums">
                                      {quantityNeeded} {insumo.unit}
                                    </span>
                                    <span className="text-[11px] text-[#64748B] block tabular-nums">
                                      Estoque: {insumo.quantity} {insumo.unit}
                                    </span>
                                  </div>
                                </div>

                                {isMissing ? (
                                  <div className="text-[12px] font-medium text-rose-600 flex items-center gap-1">
                                    <AlertOctagon size={12} /> Componente em Falta (Estoque Zerado)
                                  </div>
                                ) : isInsufficient ? (
                                  <div className="text-[12px] font-medium text-amber-600 flex items-center gap-1">
                                    <AlertTriangle size={12} /> Estoque Insuficiente para Demanda
                                  </div>
                                ) : (
                                  <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-500 rounded-full"
                                      style={{
                                        width: `${Math.min(100, (insumo.quantity / quantityNeeded) * 100)}%`,
                                      }}
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* EQUIPAMENTOS NA PRODUÇÃO (ESTIMADO × EFETIVO) */}
                    <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-[14px] font-semibold text-[#0F2C59] flex items-center gap-1.5">
                          <Wrench size={14} className="text-[#A88334]" />
                          Equipamentos (Estimado × Efetivo)
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-[6px] text-[10px] font-bold border ${
                            selectedItem.equipmentUsageControl?.appliedToEquipment
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          }`}
                        >
                          {selectedItem.equipmentUsageControl?.appliedToEquipment
                            ? "Contabilizado"
                            : "Pendente"}
                        </span>
                      </div>

                      {(() => {
                        const usedIds = new Set(selectedEquipmentRows.map((r) => r.equipmentId));
                        const availableToAdd = equipments.filter((eq) => !usedIds.has(eq.id));
                        return availableToAdd.length > 0 ? (
                          <div className="flex items-center gap-1.5">
                            <select
                              value={extraEqToAdd}
                              onChange={(e) => setExtraEqToAdd(e.target.value)}
                              className="flex-1 h-[36px] px-2 text-[12px] bg-white border border-slate-200 rounded-[8px] text-[#1B2537] outline-none focus:border-[#0F2C59]"
                            >
                              <option value="">Incluir equipamento extra...</option>
                              {availableToAdd.map((eq) => (
                                <option key={eq.id} value={eq.id}>
                                  {eq.code ? `[${eq.code}] ` : ""}{eq.name} ({getEquipmentUsageUnitMeta(eq.usageUnit).shortLabel})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              disabled={!extraEqToAdd}
                              onClick={() => {
                                if (!extraEqToAdd) return;
                                setExtraEqIds((prev) =>
                                  prev.includes(extraEqToAdd) ? prev : [...prev, extraEqToAdd]
                                );
                                setExtraEqToAdd("");
                              }}
                              className="h-[36px] px-2.5 rounded-[8px] bg-[#0F2C59] text-white text-[12px] font-semibold disabled:opacity-40 cursor-pointer shrink-0"
                            >
                              + Add
                            </button>
                          </div>
                        ) : null;
                      })()}

                      {selectedEquipmentRows.length === 0 ? (
                        <div className="text-[12px] text-[#64748B] text-center py-3">
                          Nenhum equipamento vinculado aos produtos deste pedido.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {selectedEquipmentRows.map((row) => {
                            const eq = equipments.find((item) => item.id === row.equipmentId);
                            const metrics = eq ? calculateEquipmentMetrics(eq) : null;
                            const statusMeta = getEquipmentStatusMeta(eq?.status);
                            const unitMeta = getEquipmentUsageUnitMeta(eq?.usageUnit || row.usageUnit);
                            const draft = eqActualDrafts[row.equipmentId];
                            const actualQty =
                              draft !== undefined
                                ? Math.max(0, roundDecimalPrecision(Number(String(draft).replace(",", ".")) || 0, 4))
                                : Math.max(0, row.actualQuantity);
                            const effectiveCost = metrics
                              ? roundDecimalPrecision(actualQty * metrics.totalRatePerUnit, 4)
                              : 0;
                            return (
                              <div
                                key={row.equipmentId}
                                className="p-2.5 bg-white border border-slate-200/80 rounded-[10px] space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <span className="text-[13px] font-semibold text-[#1B2537] block truncate">
                                      {eq?.name || row.equipmentName}
                                    </span>
                                    <div className="flex items-center gap-1.5 mt-0.5">
                                      {(eq?.code || row.equipmentCode) && (
                                        <span className="text-[10px] font-mono text-[#64748B]">
                                          {eq?.code || row.equipmentCode}
                                        </span>
                                      )}
                                      {eq && (
                                        <span className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${statusMeta.badgeClass}`}>
                                          {statusMeta.label}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="text-right text-[11px] text-[#64748B] shrink-0">
                                    <span>Est.: </span>
                                    <strong className="font-mono text-[#0F2C59]">
                                      {formatMeasureQuantity(row.estimatedQuantity)} {unitMeta.shortLabel}
                                    </strong>
                                  </div>
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                                  <label className="text-[11px] font-medium text-[#64748B] flex items-center gap-1.5">
                                    Efetivo ({unitMeta.shortLabel}):
                                    <NumericInput
                                      min={0}
                                      step="any"
                                      value={eqActualDrafts[row.equipmentId] ?? String(actualQty)}
                                      onChange={(e) =>
                                        setEqActualDrafts((prev) => ({
                                          ...prev,
                                          [row.equipmentId]: e.target.value,
                                        }))
                                      }
                                      className="w-20 h-[32px] px-2 text-right font-mono text-[12px] bg-[#FAF8F5] border border-slate-200 rounded-[8px] text-[#1B2537] outline-none focus:border-[#0F2C59]"
                                    />
                                  </label>
                                  <span className="text-[12px] font-mono font-semibold text-[#0F2C59] tabular-nums">
                                    {formatCurrency(effectiveCost)}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                          <button
                            type="button"
                            disabled={isSavingEqUsage}
                            onClick={handleSaveSelectedOrderEquipmentUsage}
                            className="admin-btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            <CheckCircle2 size={16} />
                            <span>
                              {isSavingEqUsage
                                ? "Contabilizando..."
                                : selectedItem.equipmentUsageControl?.appliedToEquipment
                                ? "Atualizar Uso Efetivo"
                                : "Confirmar Uso Efetivo"}
                            </span>
                          </button>
                          <p className="text-[11px] text-[#64748B] text-center">
                            Não desconta estoque físico de insumos e evita duplicidade entre etapas.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* DETAILED BATCH SUMMARY DRAWER */}
      <AnimatePresence>
        {selectedBatch && (
          <div className="admin-drawer-root admin-drawer-backdrop fixed inset-0 z-[150] flex items-center justify-end">
            <motion.div
              initial={{ x: "100%", opacity: 0.95 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0.95 }}
              transition={{ type: "spring", damping: 25, stiffness: 220 }}
              className="admin-drawer-panel admin-glow-side-medium w-full lg:max-w-2xl h-[100dvh] flex flex-col overflow-hidden"
            >
              <div className="admin-drawer-header p-3 sm:p-4 flex justify-between items-center shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
                    <Zap size={20} strokeWidth={1.75} />
                  </div>
                  <div>
                    <h3 className="text-[16px] font-semibold text-[#0F2C59] leading-tight whitespace-nowrap">
                      Resumo do Lote
                    </h3>
                    <span className="text-[12px] font-mono font-medium text-[#0F2C59] block">
                      LOTE #{selectedBatch.code}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBatch(null)}
                  aria-label="Fechar"
                  className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center hover:bg-slate-100 text-[#64748B] hover:text-[#1B2537] cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
                <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                  <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                    Informações do Lote
                  </span>
                  <div className="grid grid-cols-2 gap-3 text-[12px]">
                    <div>
                      <span className="text-[#64748B] block">Total de Peças:</span>
                      <span className="text-[#1B2537] font-semibold text-[14px]">
                        {selectedBatch.totalQuantity} unidades
                      </span>
                    </div>
                    <div>
                      <span className="text-[#64748B] block">Status Operacional:</span>
                      <span className="text-[#1B2537] font-semibold">
                        {resolveBatchStatusLabelPT(selectedBatch.status)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                  <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                    Mix de Produtos
                  </span>
                  <div className="space-y-2">
                    {selectedBatch.productNames.map((name, index) => (
                      <div
                        key={index}
                        className="p-2.5 bg-white border border-slate-200/80 rounded-[10px] font-medium text-[13px] text-[#1B2537]"
                      >
                        {name}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                  <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                    Ficha Técnica Consolidada
                  </span>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {selectedBatch.consolidatedInsumos?.map((insumo, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 bg-white border border-slate-200/80 rounded-[10px] flex justify-between items-center text-[12px]"
                      >
                        <span className="font-medium text-[#1B2537]">{insumo.name}</span>
                        <span className="font-mono font-semibold text-[#0F2C59] tabular-nums">
                          {insumo.quantity} {insumo.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-2.5">
                  <span className="text-[14px] font-semibold text-[#0F2C59] block border-b border-slate-100 pb-2">
                    Pedidos Vinculados
                  </span>
                  <div className="space-y-2">
                    {selectedBatch.orderIds.map((orderId) => {
                      const order = orders.find((o) => o.id === orderId);
                      return (
                        <div
                          key={orderId}
                          onClick={() => {
                            if (order) {
                              setSelectedBatch(null);
                              setSelectedItem(order);
                            }
                          }}
                          className="p-2.5 bg-white border border-slate-200/80 hover:border-[#0F2C59]/30 rounded-[10px] flex justify-between items-center cursor-pointer transition-colors text-[12px]"
                        >
                          <div>
                            <span className="font-mono font-semibold text-[#0F2C59] block">
                              #{order?.code}
                            </span>
                            <span className="font-medium text-[#1B2537] block">{order?.customerName}</span>
                          </div>
                          <ChevronRight size={16} className="text-[#0F2C59]" />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* QC BLOCKING WARNING ALERT MODAL */}
      <AnimatePresence>
        {qcAlertOrder && (
          <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-[12px] w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden"
            >
              <div className="p-3 sm:p-4 bg-[#0F2C59] text-white flex items-center gap-2.5">
                <AlertOctagon size={18} className="text-[#D4AF37] shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold whitespace-nowrap">
                    Controle de Qualidade Pendente
                  </h3>
                  <span className="text-[12px] text-white/80 block truncate">
                    Pedido #{qcAlertOrder.code} - {qcAlertOrder.customerName}
                  </span>
                </div>
              </div>

              <div className="p-3 sm:p-4 space-y-3">
                <p className="text-[12px] text-[#475569] leading-relaxed">
                  Para avançar o pedido para <strong className="text-[#1B2537]">"Pronto para Entrega"</strong>, confira
                  e libere todos os itens do Controle de Qualidade primeiro.
                </p>

                <div className="space-y-2 p-2.5 bg-slate-50 border border-slate-200/80 rounded-[10px]">
                  {[
                    { field: "productsChecked" as const, label: "Produto conferido" },
                    { field: "personalizationChecked" as const, label: "Personalização conferida" },
                    { field: "packagingApplied" as const, label: "Embalagem conferida" },
                    { field: "quantityCorrect" as const, label: "Pedido liberado" },
                  ].map((qcItem) => {
                    const isChecked = qcAlertOrder.deliveryChecklist?.[qcItem.field] || false;

                    return (
                      <button
                        key={qcItem.field}
                        type="button"
                        onClick={() => handleQCToggle(qcAlertOrder, qcItem.field)}
                        className="w-full min-h-[38px] flex items-center justify-between px-3 py-2 bg-white hover:border-[#0F2C59]/30 rounded-[8px] border border-slate-200/80 transition-colors text-left cursor-pointer"
                      >
                        <span className="text-[12px] font-medium text-[#1B2537]">{qcItem.label}</span>
                        <div
                          className={`w-4 h-4 rounded-[4px] border flex items-center justify-center transition-colors ${
                            isChecked
                              ? "bg-emerald-500 border-transparent text-white"
                              : "bg-white border-slate-300 text-transparent"
                          }`}
                        >
                          <Check size={11} className="stroke-[3]" />
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="flex gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setQcAlertOrder(null)}
                    className="admin-btn-secondary flex-1"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedItem(qcAlertOrder);
                      setQcAlertOrder(null);
                    }}
                    className="admin-btn-primary flex-1"
                  >
                    Abrir Resumo
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* TRANSACTION STOCK ERROR WARNING MODAL */}
      <AnimatePresence>
        {errorAlert && (
          <div className="fixed inset-0 z-[250] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-[12px] w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden"
            >
              <div className="p-3 sm:p-4 bg-rose-600 text-white flex items-center gap-2.5">
                <AlertTriangle size={18} className="shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold whitespace-nowrap">{errorAlert.title}</h3>
                  <span className="text-[12px] text-white/85 block">
                    Ação bloqueada pelo controle de estoque
                  </span>
                </div>
              </div>

              <div className="p-3 sm:p-4 space-y-3">
                <p className="text-[13px] text-[#475569] leading-relaxed">{errorAlert.message}</p>

                {errorAlert.warnings && errorAlert.warnings.length > 0 && (
                  <div className="space-y-1.5 p-3 bg-amber-50 border border-amber-200/80 rounded-[10px] max-h-48 overflow-y-auto">
                    <span className="text-[12px] font-semibold text-amber-800 block mb-1">
                      Itens com Estoque Insuficiente:
                    </span>
                    {errorAlert.warnings.map((warning, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-[12px] text-[#1B2537]">
                        <span className="text-rose-500 mt-0.5">•</span>
                        <span>{warning}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setErrorAlert(null)}
                    className="admin-btn-secondary w-full"
                  >
                    Entendido, Voltar
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* MODAL DE PERDAS E RETRABALHOS DO PEDIDO (PRODUÇÃO) */}
      <AnimatePresence>
        {showLossModal && selectedItem && (
          <div className="fixed inset-0 z-[260] flex items-center justify-center p-2 sm:p-4 bg-slate-900/55 backdrop-blur-xs">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl shadow-2xl"
            >
              <OrderLossesPanel
                order={selectedItem}
                insumos={insumos}
                equipments={equipments}
                initialShowForm={canCreateLoss}
                onClose={() => setShowLossModal(false)}
              />
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
});
