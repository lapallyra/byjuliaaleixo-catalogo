import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState, useEffect, useMemo } from "react";
import {
  Plus,
  Search,
  Calendar,
  Package,
  Clock,
  Truck,
  Trash2,
  Printer,
  ScanBarcode,
  ChevronDown,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  X,
} from "lucide-react";
import { Order, CompanyId, Product, Insumo, Equipment, Customer, PendingDebtReviewAlert } from "@lapallyra/contracts";
import { OrderCard, OrderStatusPresentation } from "./OrderCard";
import { OrderDetailsView } from "./OrderDetailsView";
import { OrderFormModal } from "./OrderFormModal";
import { OrderWizardModal } from "./OrderWizardModal";
import { OrderReceiptModal } from "./OrderReceiptModal";
import { OrderPrintA6Modal } from "./OrderPrintA6Modal";
import { appConfirm, appToast } from "../AppDialogProvider";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import {
  buildOrderDraftFromSource,
  detectOrderPersonalizationAssets,
  formatCurrency,
  resolveOrderStatusLabelPT,
  type BuiltOrderDraftResult,
} from "@lapallyra/domain-rules";
import { subscribeToAddons } from "../../services/firebaseService";
import { orderTrackingService } from "../../services/orderTrackingService";
import { useAuth } from "../AuthProvider";
import type { CheckoutAddon } from "@lapallyra/contracts";

interface OrdersTabProps {
  orders: Order[];
  products: Product[];
  insumos: Insumo[];
  equipments?: Equipment[];
  customers: Customer[];
  companyId?: CompanyId;
  onUpdateStatus: (id: string, status: Order["status"]) => void;
  onSaveOrder: (order: Partial<Order>) => Promise<string | void>;
  onDeleteOrder: (id: string) => Promise<void> | void;
  initialOrderId?: string | null;
  onClearInitialOrder?: () => void;
  initialCustomerId?: string | null;
  onNavigateNewOrder?: () => void;
}

const ORDER_FILTER_TABS = [
  { id: "all", label: "Todos" },
  { id: "quote", label: "Orçamentos" },
  { id: "today", label: "Hoje" },
  { id: "week", label: "Esta semana" },
  { id: "month", label: "Este mês" },
  { id: "production", label: "Produção" },
  { id: "pending_payment", label: "Pagamento pendente" },
  { id: "shipped", label: "Enviado" },
  { id: "completed", label: "Concluído" },
  { id: "cancelled", label: "Cancelados" },
] as const;

export const OrdersTab: React.FC<OrdersTabProps> = React.memo(({
  orders,
  products,
  insumos,
  equipments = [],
  customers,
  companyId,
  onUpdateStatus,
  onSaveOrder,
  onDeleteOrder,
  initialOrderId,
  onClearInitialOrder,
  initialCustomerId,
  onNavigateNewOrder,
}) => {
  // View States
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(initialOrderId || null);
  const prevInitialOrderIdRef = React.useRef<string | null | undefined>(initialOrderId);

  useEffect(() => {
    if (initialOrderId) {
      setSelectedOrderId(initialOrderId);
    } else if (prevInitialOrderIdRef.current && !initialOrderId) {
      setSelectedOrderId(null);
    }
    prevInitialOrderIdRef.current = initialOrderId;
  }, [initialOrderId]);

  const [detailsTab, setDetailsTab] = useState<
    "geral" | "cliente" | "produtos" | "financeiro" | "producao" | "arquivos" | "historico"
  >("geral");
  const [autoOpenPayment, setAutoOpenPayment] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedFilter, setSelectedFilter] = useState("all");
  const [sortOption, setSortOption] = useState("newest");
  const [filterResponsible, setFilterResponsible] = useState("all");
  const [filterPriority, setFilterPriority] = useState("all");

  // Modal States
  const { can } = useAuth();
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);
  const [isWizardOpen, setIsWizardOpen] = useState(!!initialCustomerId);
  const [draftSeed, setDraftSeed] = useState<BuiltOrderDraftResult | null>(null);
  const [editingOrder, setEditingOrder] = useState<Partial<Order> | null>(null);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [receiptType, setReceiptType] = useState<"quote" | "coupon">("quote");
  const [labelOrder, setLabelOrder] = useState<Order | null>(null);
  const [batchLabelOrders, setBatchLabelOrders] = useState<Order[] | null>(null);

  useEffect(() => {
    const unsub = subscribeToAddons((data) => {
      setAllAddons(Array.isArray(data) ? data : []);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    const handleNewOrder = () => {
      if (onNavigateNewOrder) onNavigateNewOrder();
      else setIsWizardOpen(true);
    };
    const handleClose = () => {
      setIsWizardOpen(false);
      setIsFormModalOpen(false);
      setReceiptOrder(null);
      setLabelOrder(null);
      setBatchLabelOrders(null);
    };
    window.addEventListener("trigger-new-order", handleNewOrder);
    window.addEventListener("trigger-close-modals", handleClose);
    return () => {
      window.removeEventListener("trigger-new-order", handleNewOrder);
      window.removeEventListener("trigger-close-modals", handleClose);
    };
  }, [onNavigateNewOrder]);

  // Legacy customer (no-CPF) pending balance review alerts
  const [legacyAlerts, setLegacyAlerts] = useState<PendingDebtReviewAlert[]>([]);
  const [legacyAlertsExpanded, setLegacyAlertsExpanded] = useState(true);
  const [updatingAlertId, setUpdatingAlertId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadAlerts = async () => {
      try {
        const headers = (await getAdminAuthHeaders()) as Record<string, string>;
        if (!headers.Authorization) return;
        const res = await fetch(buildApiUrl("/api/admin/pending-debt-alerts"), { headers });
        const data = await res.json().catch(() => null);
        if (active && res.ok && data?.success && Array.isArray(data.alerts)) {
          setLegacyAlerts(data.alerts.filter((a: PendingDebtReviewAlert) => a.status === "pending_review"));
        }
      } catch {
        // non-blocking admin banner
      }
    };
    loadAlerts();
    return () => {
      active = false;
    };
  }, [orders.length]);

  const handleUpdateLegacyAlert = async (alertId: string, status: "resolved" | "dismissed") => {
    setUpdatingAlertId(alertId);
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch(buildApiUrl(`/api/admin/pending-debt-alerts/${encodeURIComponent(alertId)}`), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...headers,
        },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        setLegacyAlerts((prev) => prev.filter((a) => a.id !== alertId));
        appToast(
          status === "resolved" ? "Alerta marcado como conferido." : "Alerta dispensado.",
          "success"
        );
      } else {
        appToast("Não foi possível atualizar o alerta.", "error");
      }
    } catch {
      appToast("Erro ao atualizar alerta de conferência.", "error");
    } finally {
      setUpdatingAlertId(null);
    }
  };

  // Selection Logic
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const toggleOrder = (id: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };
  const clearSelection = () => setSelectedOrderIds([]);

  // Barcode Scanner State
  const [isScanning, setIsScanning] = useState(false);
  const [barcode, setBarcode] = useState("");

  useEffect(() => {
    if (!isScanning) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === "INPUT" || activeTag === "TEXTAREA") return;

      if (e.key === "Enter") {
        const found = orders.find((o) => o.code === barcode);
        if (found) {
          setSelectedOrderId(found.id);
        } else {
          appToast("Produto não localizado.", "error");
        }
        setBarcode("");
        setIsScanning(false);
      } else if (e.key.length === 1) {
        setBarcode((prev) => prev + e.key);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isScanning, barcode, orders]);

  // Batch Handlers
  const [isDeletingBatch, setIsDeletingBatch] = useState(false);
  const handleBatchDelete = async () => {
    if (selectedOrderIds.length === 0 || isDeletingBatch) return;
    const count = selectedOrderIds.length;
    const confirmed = await appConfirm({
      title: `Excluir ${count} ${count === 1 ? "pedido" : "pedidos"}?`,
      message: `Deseja realmente excluir ${
        count === 1 ? "o pedido selecionado" : `os ${count} pedidos selecionados`
      }? Esta ação removerá o registro permanentemente.`,
      confirmLabel: "Sim, excluir",
      destructive: true,
    });
    if (!confirmed) return;

    setIsDeletingBatch(true);
    try {
      await Promise.all(selectedOrderIds.map((id) => Promise.resolve(onDeleteOrder(id))));
      clearSelection();
      appToast(
        `${count} ${count === 1 ? "pedido excluído" : "pedidos excluídos"} com sucesso!`,
        "success"
      );
    } catch (error) {
      console.error("Erro ao excluir pedidos selecionados:", error);
      appToast("Não foi possível excluir alguns pedidos. Tente novamente.", "error");
    } finally {
      setIsDeletingBatch(false);
    }
  };

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);

  // Filtering Logic
  const { filteredOrders, paginatedOrders, totalPages } = useMemo(() => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const weekAgo = today - 7 * 24 * 60 * 60 * 1000;
    const monthAgo = today - 30 * 24 * 60 * 60 * 1000;

    const result = orders.filter((o) => {
      const term = searchTerm.toLowerCase().trim();

      const codeMatch = String(o.code || "").toLowerCase().includes(term);
      const customerMatch = String(o.customerName || "").toLowerCase().includes(term);
      const contactMatch = String(o.contact || "").toLowerCase().includes(term);
      const cityMatch = String(o.customerCity || "").toLowerCase().includes(term);
      const observationsMatch = String(o.observations || "").toLowerCase().includes(term);
      const purposeMatch = String(o.investmentPurpose || "").toLowerCase().includes(term);

      const safeItems = Array.isArray(o.items) ? o.items : [];
      const productsMatch = safeItems.some((item) => {
        const nameMatch = String(item?.product_name || "").toLowerCase().includes(term);
        const categoryMatch = String(item?.category || "").toLowerCase().includes(term);
        return nameMatch || categoryMatch;
      });

      const searchMatch =
        codeMatch ||
        customerMatch ||
        contactMatch ||
        cityMatch ||
        observationsMatch ||
        productsMatch ||
        purposeMatch;

      if (!searchMatch) return false;

      if (filterResponsible !== "all") {
        const resp = (o.responsible || o.assignee || "").toLowerCase().trim();
        if (resp !== filterResponsible.toLowerCase().trim()) return false;
      }

      if (filterPriority !== "all") {
        const prio = (o.priority || o.productionPriority || "normal").toLowerCase().trim();
        if (prio !== filterPriority.toLowerCase().trim()) return false;
      }

      const time =
        o.createdAt?.toMillis?.() ||
        (o.createdAt as any)?.seconds * 1000 ||
        new Date(o.createdAt).getTime() ||
        Date.now();
      const s = (o.status || "").toLowerCase();

      switch (selectedFilter) {
        case "today":
          return time >= today;
        case "week":
          return time >= weekAgo;
        case "month":
          return time >= monthAgo;
        case "production":
          return ["production", "assembly", "approval"].includes(s);
        case "pending_payment":
          return ["waiting_payment", "waiting_deposit", "waiting_delivery_release"].includes(s);
        case "shipped":
          return ["delivery"].includes(s);
        case "completed":
          return ["delivered", "fully_paid"].includes(s);
        case "cancelled":
          return ["cancelled", "cancelado"].includes(s);
        case "quote":
          return ["quote", "orcamento", "orçamento"].includes(s);
        case "all":
        default:
          return true;
      }
    });

    // Sorting
    result.sort((a, b) => {
      const isCancelledA = ["cancelled", "cancelado"].includes((a.status || "").toLowerCase()) ? 1 : 0;
      const isCancelledB = ["cancelled", "cancelado"].includes((b.status || "").toLowerCase()) ? 1 : 0;

      if (isCancelledA !== isCancelledB) {
        return isCancelledA - isCancelledB;
      }

      const isCompletedA = ["delivered", "fully_paid"].includes((a.status || "").toLowerCase()) ? 1 : 0;
      const isCompletedB = ["delivered", "fully_paid"].includes((b.status || "").toLowerCase()) ? 1 : 0;

      if (isCompletedA !== isCompletedB) {
        return isCompletedA - isCompletedB;
      }

      const timeA =
        a.createdAt?.toMillis?.() ||
        (a.createdAt as any)?.seconds * 1000 ||
        new Date(a.createdAt).getTime() ||
        Date.now();
      const timeB =
        b.createdAt?.toMillis?.() ||
        (b.createdAt as any)?.seconds * 1000 ||
        new Date(b.createdAt).getTime() ||
        Date.now();
      const totalA = Number(a.total) || 0;
      const totalB = Number(b.total) || 0;
      const dDateA = a.deliveryDate ? new Date(a.deliveryDate).getTime() : Infinity;
      const dDateB = b.deliveryDate ? new Date(b.deliveryDate).getTime() : Infinity;

      switch (sortOption) {
        case "newest":
          return timeB - timeA;
        case "oldest":
          return timeA - timeB;
        case "highest_value":
          return totalB - totalA;
        case "lowest_value":
          return totalA - totalB;
        case "deadline":
          return dDateA - dDateB;
        default:
          return timeB - timeA;
      }
    });

    const totalPagesCount = Math.max(1, Math.ceil(result.length / rowsPerPage));
    const paginated = result.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);

    return { filteredOrders: result, paginatedOrders: paginated, totalPages: totalPagesCount };
  }, [
    orders,
    searchTerm,
    selectedFilter,
    sortOption,
    currentPage,
    rowsPerPage,
    filterResponsible,
    filterPriority,
  ]);

  const toggleSelectAll = () => {
    if (selectedOrderIds.length === filteredOrders.length && filteredOrders.length > 0) {
      setSelectedOrderIds([]);
    } else {
      setSelectedOrderIds(filteredOrders.map((o) => o.id!));
    }
  };

  const uniqueResponsibles = useMemo(() => {
    return Array.from(
      new Set(orders.map((o) => o.responsible || o.assignee).filter(Boolean))
    ) as string[];
  }, [orders]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedFilter, sortOption, filterResponsible, filterPriority, rowsPerPage]);

  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
      selectedFilter !== "all" ||
      filterResponsible !== "all" ||
      filterPriority !== "all"
  );

  const handleClearFilters = () => {
    setSearchTerm("");
    setSelectedFilter("all");
    setFilterResponsible("all");
    setFilterPriority("all");
  };

  const getProductInfo = (order: Order) => {
    const safeItems = Array.isArray(order?.items) ? order.items : [];
    if (safeItems.length > 0) {
      const firstItem = safeItems[0];
      const matchedProduct = products.find(
        (p) => p && (p.id === firstItem?.productId || p.id === firstItem?.id)
      );
      return {
        image: matchedProduct?.image || firstItem?.image,
        name: matchedProduct?.product_name || firstItem?.product_name || "Produto personalizado",
        count: safeItems.reduce((acc, i) => acc + (Number(i?.quantity) || 1), 0),
      };
    }
    return { image: null, name: "Produto personalizado", count: 1 };
  };

  const getStatusInfo = (status: string): OrderStatusPresentation => {
    const s = (status || "").toLowerCase();
    const label = resolveOrderStatusLabelPT(status);
    const toneMap: Record<string, { tone: OrderStatusPresentation["tone"]; dotClass: string }> = {
      "orçamento": { tone: "neutral", dotClass: "bg-slate-400" },
      quote: { tone: "neutral", dotClass: "bg-slate-400" },
      "novo pedido": { tone: "rose", dotClass: "bg-pink-500" },
      "aguardando sinal": { tone: "amber", dotClass: "bg-amber-500" },
      pending: { tone: "amber", dotClass: "bg-amber-500" },
      waiting_payment: { tone: "amber", dotClass: "bg-amber-500" },
      waiting_deposit: { tone: "amber", dotClass: "bg-amber-500" },
      "aguardando aprovação cliente": { tone: "lilac", dotClass: "bg-violet-500" },
      approval: { tone: "lilac", dotClass: "bg-violet-500" },
      adjustments_requested: { tone: "amber", dotClass: "bg-amber-500" },
      waiting_production: { tone: "amber", dotClass: "bg-amber-500" },
      "aguardando produção": { tone: "amber", dotClass: "bg-amber-500" },
      "em produção": { tone: "lilac", dotClass: "bg-violet-500" },
      production: { tone: "lilac", dotClass: "bg-violet-500" },
      montagem: { tone: "lilac", dotClass: "bg-violet-500" },
      assembly: { tone: "lilac", dotClass: "bg-violet-500" },
      "conferência": { tone: "sky", dotClass: "bg-sky-500" },
      conferencing: { tone: "sky", dotClass: "bg-sky-500" },
      embalagem: { tone: "sky", dotClass: "bg-sky-500" },
      packaging: { tone: "sky", dotClass: "bg-sky-500" },
      "pronto para entregar": { tone: "sky", dotClass: "bg-sky-500" },
      ready: { tone: "sky", dotClass: "bg-sky-500" },
      "aguardando o pagamento restante": { tone: "amber", dotClass: "bg-amber-500" },
      waiting_delivery_release: { tone: "amber", dotClass: "bg-amber-500" },
      enviado: { tone: "sky", dotClass: "bg-sky-500" },
      delivery: { tone: "sky", dotClass: "bg-sky-500" },
      out_for_delivery: { tone: "sky", dotClass: "bg-sky-500" },
      "em entrega": { tone: "sky", dotClass: "bg-sky-500" },
      recebido: { tone: "emerald", dotClass: "bg-emerald-500" },
      delivered: { tone: "emerald", dotClass: "bg-emerald-500" },
      fully_paid: { tone: "emerald", dotClass: "bg-emerald-500" },
      "concluído (pagamento completo)": { tone: "emerald", dotClass: "bg-emerald-500" },
      cancelled: { tone: "danger", dotClass: "bg-rose-500" },
      cancelado: { tone: "danger", dotClass: "bg-rose-500" },
    };

    const style = toneMap[s] || { tone: "neutral", dotClass: "bg-slate-400" };
    return { label, tone: style.tone, dotClass: style.dotClass };
  };

  // Real KPI calculations (preserved)
  const todayCount = useMemo(() => {
    const today = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
    return orders.filter((o) => {
      const time =
        o.createdAt?.toMillis?.() ||
        (o.createdAt as any)?.seconds * 1000 ||
        new Date(o.createdAt).getTime() ||
        Date.now();
      return time >= today;
    }).length;
  }, [orders]);

  const productionCount = orders.filter((o) =>
    ["production", "assembly", "approval"].includes((o.status || "").toLowerCase())
  ).length;

  const pendingPaymentCount = orders.filter((o) =>
    ["waiting_payment", "waiting_deposit", "waiting_delivery_release"].includes(
      (o.status || "").toLowerCase()
    )
  ).length;

  const shippedCount = orders.filter((o) =>
    ["delivery"].includes((o.status || "").toLowerCase())
  ).length;

  const handleDuplicate = async (order: Order) => {
    if (!can("orders", "create")) {
      appToast("Você não tem permissão para duplicar pedidos.", "error");
      return;
    }

    const assets = detectOrderPersonalizationAssets(order);
    let includeIndividualNames = false;
    let includeIndividualFiles = false;

    if (assets.hasIndividualNames) {
      includeIndividualNames = await appConfirm({
        title: "Reaproveitar nomes individuais?",
        message: `O pedido original #${order.code || order.id} possui ${assets.totalNamesCount} nome(s)/texto(s) individual(is). Deseja copiá-los para o novo rascunho?`,
        confirmLabel: "Reaproveitar nomes",
        cancelLabel: "Deixar em branco",
      });
    }

    if (assets.hasIndividualFiles) {
      includeIndividualFiles = await appConfirm({
        title: "Reaproveitar arquivos individuais?",
        message: `O pedido original #${order.code || order.id} possui arquivos anexados nas personalizações. Deseja reaproveitá-los no novo rascunho?`,
        confirmLabel: "Reaproveitar arquivos",
        cancelLabel: "Não copiar arquivos",
      });
    }

    const built = buildOrderDraftFromSource(order, products, allAddons, {
      includeIndividualNames,
      includeIndividualFiles,
      includeSharedFiles: true,
      useCurrentCatalogPrices: true,
    });

    setSelectedOrderId(null);
    onClearInitialOrder?.();
    setDraftSeed(built);
    setIsWizardOpen(true);
    appToast(
      `Rascunho criado a partir do pedido #${order.code || order.id}. Revise os preços vigentes antes de salvar.`,
      "info"
    );
  };

  const handleCopyOrderTrackingLink = async (order: Order) => {
    try {
      const result = await orderTrackingService.ensureAdminTrackingLink(
        order.id || order.code,
        order.contact
      );
      try {
        await navigator.clipboard.writeText(result.trackingUrl);
        appToast("Link de acompanhamento copiado!", "success");
      } catch {
        appToast("Link de acompanhamento gerado.", "success");
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao copiar link de acompanhamento.", "error");
    }
  };

  const selectedOrder = orders.find(
    (o) => o.id === selectedOrderId || o.code === selectedOrderId
  );

  const handleOpenOrderQuote = (order: Order) => {
    setLabelOrder(null);
    setBatchLabelOrders(null);
    setReceiptType("quote");
    setReceiptOrder(order);
  };

  const handleOpenOrderCoupon = (order: Order) => {
    setLabelOrder(null);
    setBatchLabelOrders(null);
    setReceiptType("coupon");
    setReceiptOrder(order);
  };

  const handleOpenOrderLabel = (order: Order) => {
    setReceiptOrder(null);
    setBatchLabelOrders(null);
    setLabelOrder(order);
  };

  const handleOpenBatchLabels = (targetOrders: Order[]) => {
    setReceiptOrder(null);
    setLabelOrder(null);
    setBatchLabelOrders(targetOrders);
  };

  const renderDocumentModals = () => (
    <>
      {receiptOrder && (
        <OrderReceiptModal
          key={`${receiptType}-${receiptOrder.id || receiptOrder.code || "doc"}`}
          order={receiptOrder}
          initialView={receiptType}
          onClose={() => setReceiptOrder(null)}
        />
      )}

      {labelOrder && (
        <OrderPrintA6Modal
          key={`label-a6-${labelOrder.id || labelOrder.code || "doc"}`}
          mode="single"
          order={labelOrder}
          companyId={companyId}
          onClose={() => setLabelOrder(null)}
        />
      )}

      {batchLabelOrders && (
        <OrderPrintA6Modal
          key={`batch-a6-${batchLabelOrders.length}`}
          mode="batch"
          orders={batchLabelOrders}
          companyId={companyId}
          onClose={() => setBatchLabelOrders(null)}
        />
      )}
    </>
  );

  if (isFormModalOpen) {
    return (
      <>
        <OrderFormModal
          isPage={true}
          editingOrder={editingOrder}
          products={products}
          insumos={insumos}
          customers={customers}
          companyId={companyId}
          onClose={() => {
            setIsFormModalOpen(false);
            setEditingOrder(null);
          }}
          onSave={async (data) => {
            await onSaveOrder({ id: editingOrder?.id, ...data });
            setIsFormModalOpen(false);
            setEditingOrder(null);
          }}
        />
        {renderDocumentModals()}
      </>
    );
  }

  if (isWizardOpen) {
    return (
      <>
        <OrderWizardModal
          isPage={true}
          products={products}
          insumos={insumos}
          customers={customers}
          companyId={companyId}
          initialCustomerId={initialCustomerId}
          initialDraft={draftSeed}
          onClose={() => {
            setIsWizardOpen(false);
            setDraftSeed(null);
          }}
          onSave={async (data) => {
            await onSaveOrder(data);
            setIsWizardOpen(false);
            setDraftSeed(null);
          }}
        />
        {renderDocumentModals()}
      </>
    );
  }

  if (selectedOrder) {
    return (
      <div className="h-full relative z-0">
        <OrderDetailsView
          order={selectedOrder}
          products={products}
          insumos={insumos}
          equipments={equipments}
          onBack={() => {
            setSelectedOrderId(null);
            onClearInitialOrder?.();
            setDetailsTab("geral");
            setAutoOpenPayment(false);
          }}
          onEdit={(o) => {
            setEditingOrder(o);
            setIsFormModalOpen(true);
          }}
          onSave={onSaveOrder}
          onUpdateStatus={onUpdateStatus}
          onPrintQuote={handleOpenOrderQuote}
          onPrint={handleOpenOrderCoupon}
          onGenerateLabel={handleOpenOrderLabel}
          onDelete={(id) => {
            onDeleteOrder(id);
            setSelectedOrderId(null);
            onClearInitialOrder?.();
          }}
          onDuplicate={async (o) => {
            await handleDuplicate(o);
            setSelectedOrderId(null);
            onClearInitialOrder?.();
          }}
          initialTab={detailsTab}
          openPaymentModalOnMount={autoOpenPayment}
        />
        {renderDocumentModals()}
      </div>
    );
  }

  const kpiCards = [
    {
      label: "Pedidos hoje",
      value: todayCount,
      icon: Calendar,
      toneClass: "admin-orders-kpi-rose",
      iconClass: "text-pink-600",
    },
    {
      label: "Em produção",
      value: productionCount,
      icon: Package,
      toneClass: "admin-orders-kpi-lilac",
      iconClass: "text-violet-600",
    },
    {
      label: "Aguardando pagamento",
      value: pendingPaymentCount,
      icon: Clock,
      toneClass: "admin-orders-kpi-babypink",
      iconClass: "text-rose-500",
    },
    {
      label: "Enviados",
      value: shippedCount,
      icon: Truck,
      toneClass: "admin-orders-kpi-sky",
      iconClass: "text-sky-600",
    },
  ];

  const allFilteredSelected =
    filteredOrders.length > 0 && selectedOrderIds.length === filteredOrders.length;

  return (
    <div className="w-full flex flex-col gap-3.5 animate-in fade-in duration-200 relative z-0">
      {/* Compact Header */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 shrink-0">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold not-italic text-[#1E293B] tracking-[-0.02em] leading-tight whitespace-nowrap">
            Centro de pedidos
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsScanning(!isScanning)}
              className={`admin-filter-chip inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer ${
                isScanning ? "admin-filter-chip-active" : ""
              }`}
            >
              <ScanBarcode size={16} strokeWidth={1.65} />
              <span>{isScanning ? "Aguardando leitura..." : "Bipar código"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const active = orders.filter(
                  (o) =>
                    ![
                      "delivered",
                      "cancelled",
                      "fully_paid",
                      "finalized",
                      "concluído (pagamento completo)",
                    ].includes((o.status || "").toLowerCase())
                );
                handleOpenBatchLabels(active);
              }}
              className="admin-filter-chip inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
              title="Abrir Conferência de Pedidos Ativos em formato A6"
            >
              <Printer size={16} strokeWidth={1.65} />
              <span>Conferência de ativos</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (onNavigateNewOrder) onNavigateNewOrder();
                else setIsWizardOpen(true);
              }}
              className="admin-orders-cta-rose inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Plus size={16} strokeWidth={2} />
              <span>Novo pedido</span>
            </button>
          </div>
        </div>

        {isScanning && (
          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <input
              type="text"
              autoFocus
              placeholder="Digite ou bipe o código do pedido e pressione Enter..."
              className="admin-orders-search w-full sm:max-w-sm px-3 text-[13px] outline-none"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const found = orders.find((o) => o.code === barcode.trim());
                  if (found) {
                    setSelectedOrderId(found.id);
                  } else {
                    appToast("Produto não localizado.", "error");
                  }
                  setBarcode("");
                  setIsScanning(false);
                }
              }}
              onChange={(e) => setBarcode(e.target.value)}
              value={barcode}
            />
            <button
              type="button"
              onClick={() => {
                setBarcode("");
                setIsScanning(false);
              }}
              className="admin-filter-chip inline-flex items-center justify-center cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        )}
      </div>

      {/* 4 Compact Horizontal KPI Mini Cards */}
      <div className="admin-grid-kpi">
        {kpiCards.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className={`admin-orders-kpi ${item.toneClass} px-3 sm:px-4 flex items-center justify-between gap-2.5 min-w-0`}
            >
              <div className="min-w-0 flex flex-col justify-center">
                <span className="text-[12px] font-medium text-[#64748B] truncate leading-snug">
                  {item.label}
                </span>
                <span className="text-[20px] font-semibold text-[#1E293B] tabular-nums leading-tight mt-0.5">
                  {item.value}
                </span>
              </div>
              <div className="w-9 h-9 rounded-[10px] admin-icon-orb inline-flex items-center justify-center shrink-0">
                <Icon size={20} strokeWidth={1.75} className={item.iconClass} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Search & Filters Card */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col gap-2.5 shrink-0">
        {/* Linha 1: Pesquisar pedido | Ordenação | Responsável | Prioridade */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2 w-full">
          <div className="relative flex-1 min-w-0">
            <Search
              size={16}
              strokeWidth={1.65}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
            />
            <input
              type="text"
              placeholder="Pesquisar pedido por código, cliente, produto..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="admin-orders-search w-full pl-9 pr-3 outline-none text-[#1E293B] placeholder:text-[#94A3B8]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:items-center gap-2 shrink-0">
            <div className="relative min-w-0 lg:w-[168px]">
              <select
                value={sortOption}
                onChange={(e) => setSortOption(e.target.value)}
                aria-label="Ordenação"
                className="admin-filter-select w-full appearance-none pl-3 pr-8 cursor-pointer outline-none"
              >
                <option value="newest">Mais recente</option>
                <option value="oldest">Mais antigo</option>
                <option value="highest_value">Maior valor</option>
                <option value="lowest_value">Menor valor</option>
                <option value="deadline">Prazo de entrega</option>
              </select>
              <ChevronDown
                size={16}
                strokeWidth={1.65}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
              />
            </div>

            <div className="relative min-w-0 lg:w-[178px]">
              <select
                value={filterResponsible}
                onChange={(e) => setFilterResponsible(e.target.value)}
                aria-label="Responsável"
                className="admin-filter-select w-full appearance-none pl-3 pr-8 cursor-pointer outline-none"
              >
                <option value="all">Responsável: Todos</option>
                {uniqueResponsibles.map((resp) => (
                  <option key={resp} value={resp}>
                    {resp}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                strokeWidth={1.65}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
              />
            </div>

            <div className="relative min-w-0 lg:w-[168px]">
              <select
                value={filterPriority}
                onChange={(e) => setFilterPriority(e.target.value)}
                aria-label="Prioridade"
                className="admin-filter-select w-full appearance-none pl-3 pr-8 cursor-pointer outline-none"
              >
                <option value="all">Prioridade: Todas</option>
                <option value="baixa">Baixa</option>
                <option value="normal">Normal</option>
                <option value="alta">Alta</option>
                <option value="urgente">Urgente</option>
              </select>
              <ChevronDown
                size={16}
                strokeWidth={1.65}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
              />
            </div>
          </div>
        </div>

        {/* Linha 2: Filtros de período e status (sem barra de rolagem horizontal) */}
        <div className="flex flex-wrap items-center gap-2 w-full">
          {ORDER_FILTER_TABS.map((f) => {
            const isActive = selectedFilter === f.id;
            return (
              <button
                type="button"
                key={f.id}
                onClick={() => setSelectedFilter(f.id)}
                className={`admin-filter-chip inline-flex items-center justify-center whitespace-nowrap cursor-pointer ${
                  isActive ? "admin-filter-chip-active" : ""
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Alertas de possível vínculo com cadastro antigo sem CPF/CNPJ (não cobrado automaticamente) */}
      {legacyAlerts.length > 0 && (
        <div className="rounded-[12px] border border-amber-300 bg-amber-50/90 p-3 sm:p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-950">
              <AlertTriangle size={16} className="text-amber-700 shrink-0" />
              <span className="text-[13px] font-semibold">
                Conferência manual de pendências ({legacyAlerts.length}{" "}
                {legacyAlerts.length === 1 ? "alerta" : "alertas"})
              </span>
              <span className="text-[12px] text-amber-800 hidden sm:inline">
                · Cadastros antigos ou CNPJs compartilhados não são vinculados/cobrados automaticamente no checkout
              </span>
            </div>
            <button
              type="button"
              onClick={() => setLegacyAlertsExpanded((v) => !v)}
              className="text-[12px] font-medium text-amber-900 hover:underline cursor-pointer"
            >
              {legacyAlertsExpanded ? "Recolher" : "Ver detalhes"}
            </button>
          </div>

          {legacyAlertsExpanded && (
            <div className="space-y-2">
              {legacyAlerts.map((alert) => (
                <div
                  key={alert.id}
                  className="bg-white rounded-[10px] border border-amber-200/80 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-[12px]"
                >
                  <div className="space-y-1 min-w-0">
                    <p className="text-[#1E293B] font-semibold">
                      Checkout: {alert.checkoutCustomerName} ({alert.checkoutCustomerCpfCnpj} ·{" "}
                      {alert.checkoutCustomerPhone})
                      {alert.checkoutOrderCode ? ` · Pedido #${alert.checkoutOrderCode}` : ""}
                    </p>
                    <p className="text-amber-900">
                      {alert.matchedBy === "shared_cnpj_ambiguous" ? (
                        <>
                          Vínculo ambíguo:{" "}
                          <strong>{alert.matchedCustomerName}</strong> —{" "}
                          <strong className="tabular-nums">
                            {formatCurrency(alert.pendingTotalAmount)}
                          </strong>{" "}
                          em aberto no CNPJ{" "}
                          {(alert.pendingOrders || []).length > 0
                            ? `(${(alert.pendingOrders || []).map((p) => `#${p.code}`).join(", ")})`
                            : ""}
                          . Vincule manualmente à secretaria correta.
                        </>
                      ) : (
                        <>
                          Possível vínculo com cadastro antigo sem CPF:{" "}
                          <strong>{alert.matchedCustomerName}</strong>
                          {alert.matchedCustomerPhone ? ` (${alert.matchedCustomerPhone})` : ""} —{" "}
                          <strong className="tabular-nums">
                            {formatCurrency(alert.pendingTotalAmount)}
                          </strong>{" "}
                          em aberto ({(alert.pendingOrders || []).map((p) => `#${p.code}`).join(", ")})
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {alert.checkoutOrderId && (
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(alert.checkoutOrderId!)}
                        className="admin-btn-secondary admin-btn-compact px-3 rounded-[8px] text-[12px] font-medium cursor-pointer"
                      >
                        Abrir pedido
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={updatingAlertId === alert.id}
                      onClick={() => handleUpdateLegacyAlert(alert.id, "resolved")}
                      className="admin-btn-primary admin-btn-compact px-3 rounded-[8px] text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 size={14} />
                      <span>Conferido</span>
                    </button>
                    <button
                      type="button"
                      disabled={updatingAlertId === alert.id}
                      onClick={() => handleUpdateLegacyAlert(alert.id, "dismissed")}
                      title="Dispensar alerta"
                      className="admin-btn-secondary admin-btn-compact w-[34px] p-0 rounded-[8px] hover:bg-rose-50 text-slate-500 hover:text-rose-600 cursor-pointer disabled:opacity-50"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Orders List Area */}
      <div className="w-full relative z-0">
        {filteredOrders.length === 0 ? (
          <div className="admin-glass-surface rounded-[12px] py-8 px-4 flex flex-col items-center justify-center text-center">
            <div className="w-9 h-9 rounded-[10px] admin-icon-orb inline-flex items-center justify-center mb-2.5 shrink-0">
              {orders.length === 0 ? (
                <Package size={20} strokeWidth={1.75} className="text-[#64748B]" />
              ) : (
                <Search size={20} strokeWidth={1.75} className="text-[#64748B]" />
              )}
            </div>
            <p className="text-[13px] font-medium text-[#1E293B]">
              {orders.length === 0 ? "Nenhum pedido cadastrado." : "Nenhum pedido encontrado."}
            </p>
            {orders.length > 0 && hasActiveFilters && (
              <>
                <p className="text-[12px] text-[#64748B] mt-1">
                  Ajuste os critérios de busca ou remova os filtros aplicados.
                </p>
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="admin-filter-chip mt-3 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw size={16} strokeWidth={1.65} />
                  <span>Limpar filtros</span>
                </button>
              </>
            )}
          </div>
        ) : (
          <div className={`flex flex-col gap-3 w-full ${selectedOrderIds.length > 0 ? "pb-16" : "pb-2"}`}>
            {/* Repositioned Select-All Toolbar above Orders List */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <label className="inline-flex items-center gap-2 text-[13px] font-medium text-[#475569] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded border-slate-300 cursor-pointer"
                />
                <span>Selecionar todos ({filteredOrders.length})</span>
              </label>

              <span className="text-[12px] text-[#64748B] tabular-nums">
                {selectedOrderIds.length > 0
                  ? `${selectedOrderIds.length} ${
                      selectedOrderIds.length === 1 ? "selecionado" : "selecionados"
                    }`
                  : `Exibindo ${(currentPage - 1) * rowsPerPage + 1}–${Math.min(
                      currentPage * rowsPerPage,
                      filteredOrders.length
                    )} de ${filteredOrders.length}`}
              </span>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {paginatedOrders.map((order) => (
                <OrderCard
                  key={order.id}
                  order={order}
                  productInfo={getProductInfo(order)}
                  statusInfo={getStatusInfo(order.status)}
                  onViewDetails={(id) => {
                    setDetailsTab("geral");
                    setSelectedOrderId(id);
                  }}
                  onChangeStatusRequest={(o) => {
                    setEditingOrder(o);
                    setIsFormModalOpen(true);
                  }}
                  onUpdateStatus={onUpdateStatus}
                  onDuplicate={handleDuplicate}
                  onPrintQuote={handleOpenOrderQuote}
                  onPrint={handleOpenOrderCoupon}
                  onGenerateLabel={handleOpenOrderLabel}
                  onViewProduction={(id) => {
                    setDetailsTab("producao");
                    setSelectedOrderId(id);
                  }}
                  onCopyTrackingLink={handleCopyOrderTrackingLink}
                  canEdit={can("orders", "update")}
                  canCreate={can("orders", "create")}
                  canFinancial={can("finance", "financial") || can("orders", "financial")}
                  canDelete={can("orders", "soft_delete")}
                  canViewProduction={can("production", "read") || can("orders", "read")}
                  isSelected={selectedOrderIds.includes(order.id!)}
                  onToggleSelect={() => toggleOrder(order.id!)}
                  onDelete={(id) => {
                    onDeleteOrder(id);
                  }}
                  onRegisterPayment={(id) => {
                    setSelectedOrderId(id);
                    setDetailsTab("financeiro");
                    setAutoOpenPayment(false);
                  }}
                />
              ))}
            </div>

            {/* Pagination Controls */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:px-4 flex flex-wrap items-center justify-between gap-2.5">
              <div className="text-[12px] text-[#64748B] tabular-nums">
                Exibindo {(currentPage - 1) * rowsPerPage + 1}–
                {Math.min(currentPage * rowsPerPage, filteredOrders.length)} de{" "}
                {filteredOrders.length} pedidos
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <select
                    value={rowsPerPage}
                    onChange={(e) => setRowsPerPage(Number(e.target.value))}
                    aria-label="Itens por página"
                    className="admin-filter-select appearance-none pl-3 pr-8 cursor-pointer outline-none"
                  >
                    {[10, 25, 50].map((v) => (
                      <option key={v} value={v}>
                        {v} por página
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={15}
                    strokeWidth={1.65}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] pointer-events-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="admin-filter-chip inline-flex items-center justify-center disabled:opacity-45 cursor-pointer"
                >
                  Anterior
                </button>

                <span className="text-[12px] font-medium text-[#475569] px-1 tabular-nums">
                  {currentPage} de {totalPages}
                </span>

                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="admin-filter-chip inline-flex items-center justify-center disabled:opacity-45 cursor-pointer"
                >
                  Próximo
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Batch Action Bar */}
      {selectedOrderIds.length > 0 && (
        <div className="admin-batch-bar fixed bottom-5 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center justify-center gap-2 bg-[#1E293B] text-white px-4 py-2.5 rounded-[14px] shadow-xl max-w-[calc(100vw-24px)] animate-in slide-in-from-bottom-4">
          <span className="text-[12px] font-medium text-slate-200 px-1 tabular-nums">
            {selectedOrderIds.length}{" "}
            {selectedOrderIds.length === 1 ? "selecionado" : "selecionados"}
          </span>

          <button
            type="button"
            onClick={() => {
              const selectedOrders = orders.filter((o) => selectedOrderIds.includes(o.id!));
              handleOpenBatchLabels(selectedOrders);
            }}
            className="admin-btn-compact admin-batch-btn admin-batch-btn-ghost px-3.5 inline-flex items-center gap-2 cursor-pointer"
            title="Abrir Conferência A6 para os pedidos selecionados"
          >
            <Printer size={16} strokeWidth={1.7} />
            <span>Conferência</span>
          </button>

          <button
            type="button"
            onClick={handleBatchDelete}
            disabled={isDeletingBatch}
            className="admin-btn-compact admin-batch-btn admin-btn-danger px-3.5 inline-flex items-center gap-2 disabled:opacity-60 cursor-pointer"
            title="Excluir pedidos selecionados"
          >
            <Trash2 size={16} strokeWidth={1.7} />
            <span>{isDeletingBatch ? "Excluindo..." : "Excluir"}</span>
          </button>

          <button
            type="button"
            onClick={clearSelection}
            className="admin-btn-compact admin-batch-btn admin-batch-btn-ghost px-3 inline-flex items-center cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      )}

      {renderDocumentModals()}
    </div>
  );
});
