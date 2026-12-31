import { buildApiUrl } from "@lapallyra/api-client";
import React, { useState, useMemo, useEffect } from "react";
import {
  Order,
  Product,
  Insumo,
  Equipment,
  OrderPayment,
  OrderTimelineEvent,
  CheckoutAddon,
  OrderChangeLogEntry,
  OrderVersion,
} from "@lapallyra/contracts";
import { collection, getDocs, orderBy, query } from "../../services/backendDataStore";
import { db } from "../../lib/firebase";
import { formatCurrency } from "@lapallyra/domain-rules";
import { calculateProductCost } from "../../lib/finance";
import { formatOrderDateBR, safeFormatISO, safeParseDate, safeToISODate } from "@lapallyra/domain-rules";
import {
  computeMultiPersonalizationSummary,
  ensureOrderItemUnits,
  extractEmbeddedProductionDate,
  resolveInternalOrderObservations,
  resolvePublicOrderObservations,
  resolveUnitPersonalizationValue,
} from "@lapallyra/domain-rules";
import { formatPhone, formatCPFOrCNPJ } from "@lapallyra/domain-rules";
import { 
  ArrowLeft, Edit, FileText, MessageSquare, History, 
  Plus, Trash2, Paperclip, Upload, File as FileIcon, CreditCard, 
  Package, Calendar, CalendarClock, Check, X, Clock, MapPin, User, ChevronRight, Save, Eye, Download, Activity, FilePlus, Copy,
  Link2, ExternalLink, Loader2, AlertTriangle, CheckCircle2, Printer, Tag, QrCode
} from "lucide-react";
import { OrderActionMenu, OrderActionMenuItem } from "./OrderActionMenu";
import { OrderRescheduleModal } from "./OrderRescheduleModal";
import {
  formatDateKeyBR,
  getOrderRescheduleHistory,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
} from "@lapallyra/domain-rules";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useAuth } from "../AuthProvider";
import { resolveActorDisplayName } from "@lapallyra/domain-rules";
import { appConfirm, appToast } from "../AppDialogProvider";
import { openExternalUrl } from "../../lib/openExternal";
import { buildWhatsappUrl } from "@lapallyra/domain-rules";
import { asArray, asNumber, asString, formatSafeISODate } from "@lapallyra/domain-rules";
import {
  computeOrderItemTotals,
  getAddonChargeModeLabel,
} from "@lapallyra/domain-rules";
import { computeOrderFinancials, isLegacySignalOrder } from "@lapallyra/domain-rules";
import { OrderProductionSheet } from "./OrderProductionSheet";
import { OrderLossesPanel } from "./OrderLossesPanel";
import { OrderUnitChecklist } from "./OrderUnitChecklist";
import { OrderMaterialSummaryPanel } from "./OrderMaterialSummaryPanel";
import { extractOrderChecklistUnits } from "@lapallyra/domain-rules";
import { calculateOrderMaterialRequirements } from "@lapallyra/domain-rules";
import { subscribeToAddons } from "../../services/firebaseService";
import { orderTrackingService } from "../../services/orderTrackingService";
import { orderReviewService } from "../../services/orderReviewService";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { OrderPixPaymentPanel } from "../OrderPixPaymentPanel";
import { PersonalizationImagePreview } from "../shared/PersonalizationImagePreview";
import { isPersonalizationImageRef } from "../../utils/personalizationFiles";
import { formatServicePersonalizationLines, isServiceProduct } from "@lapallyra/domain-rules";
import {
  formatPercentBR,
  resolveOrderPriorityLabelPT,
  resolveOrderSourceLabelPT,
  resolveOrderStatusLabelPT,
  resolvePaymentMethodLabelPT,
} from "@lapallyra/domain-rules";

interface OrderDetailsViewProps {
  order: Order;
  products: Product[];
  insumos: Insumo[];
  equipments?: Equipment[];
  onBack: () => void;
  onEdit: (order: Order) => void;
  onSave?: (order: Partial<Order>) => void;
  onUpdateStatus?: (id: string, status: Order["status"]) => void;
  onPrintQuote?: (order: Order) => void;
  onPrint?: (order: Order) => void;
  onGenerateLabel?: (order: Order) => void;
  onDelete?: (id: string) => void;
  onDuplicate?: (order: Order) => void;
  initialTab?: "geral" | "cliente" | "produtos" | "financeiro" | "producao" | "arquivos" | "historico";
  openPaymentModalOnMount?: boolean;
}

export const OrderDetailsView: React.FC<OrderDetailsViewProps> = ({ 
  order, products, insumos, equipments = [], onBack, onEdit, onSave, onUpdateStatus, onPrintQuote, onPrint, onGenerateLabel, onDelete, onDuplicate,
  initialTab,
}) => {
  const orchestrator = useAdminOrchestrator();
  const { adminUsers, displayName, can } = useAuth();
  const canEditOrder = can("orders", "update");
  const canCreateOrder = can("orders", "create");
  const canFinancial = can("finance", "financial") || can("orders", "financial");
  const canViewProduction = can("production", "read") || can("orders", "read");
  const canDeleteOrder = can("orders", "soft_delete");
  const canRecordLoss = can("losses_reworks", "create");
  const [openLossFormRequested, setOpenLossFormRequested] = useState(false);
  const [observations, setObservations] = useState(() => resolvePublicOrderObservations(order));
  const [internalObservations, setInternalObservations] = useState(() => resolveInternalOrderObservations(order));
  const [isSaving, setIsSaving] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isRescheduleModalOpen, setIsRescheduleModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"geral" | "cliente" | "produtos" | "financeiro" | "producao" | "arquivos" | "historico">(initialTab || "geral");
  const [livePatch, setLivePatch] = useState<Partial<Order>>({});
  const [allAddons, setAllAddons] = useState<CheckoutAddon[]>([]);
  const [showPixPanel, setShowPixPanel] = useState(false);
  useEffect(() => { setLivePatch({}); setShowPixPanel(false); }, [order.id]);
  useEffect(() => {
    const unsub = subscribeToAddons((data) => {
      setAllAddons(asArray<CheckoutAddon>(data));
    });
    return () => unsub();
  }, []);
  const effectiveOrder = useMemo(() => ({ ...order, ...livePatch }), [order, livePatch]);
  const isDeliveryRescheduled = useMemo(() => hasOrderDeliveryReschedule(effectiveOrder), [effectiveOrder]);
  const activeDeliveryDateKey = useMemo(() => resolveOrderActiveDeliveryDate(effectiveOrder), [effectiveOrder]);
  const originalDeliveryDateKey = useMemo(() => resolveOrderOriginalDeliveryDate(effectiveOrder), [effectiveOrder]);
  const rescheduleHistory = useMemo(() => getOrderRescheduleHistory(effectiveOrder), [effectiveOrder]);
  const activeDeliveryLabel = activeDeliveryDateKey
    ? formatDateKeyBR(activeDeliveryDateKey)
    : formatOrderDateBR(effectiveOrder.deliveryDate) || "A combinar";
  const originalDeliveryLabel = originalDeliveryDateKey ? formatDateKeyBR(originalDeliveryDateKey) : "";
  const hasChecklistUnits = useMemo(
    () => extractOrderChecklistUnits(effectiveOrder).length > 0,
    [effectiveOrder]
  );
  const handleChecklistOrderUpdated = (updatedOrder: Order) => {
    setLivePatch((prev) => ({
      ...prev,
      productionUnitChecklist: updatedOrder.productionUnitChecklist,
      productionChecklistHistory: updatedOrder.productionChecklistHistory,
      productionChecklistUpdatedAt: updatedOrder.productionChecklistUpdatedAt,
      producedUnits: updatedOrder.producedUnits,
      totalUnits: updatedOrder.totalUnits,
      unitProductionProgress: updatedOrder.unitProductionProgress,
    }));
  };

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, order.id]);

  useEffect(() => {
    const handlePrintCoupon = () => {
      if (onPrint) onPrint(order);
    };
    const handlePrintEtiqueta = () => {
      if (onGenerateLabel) onGenerateLabel(order);
    };
    window.addEventListener("trigger-print-coupon", handlePrintCoupon);
    window.addEventListener("trigger-print-etiqueta", handlePrintEtiqueta);
    return () => {
      window.removeEventListener("trigger-print-coupon", handlePrintCoupon);
      window.removeEventListener("trigger-print-etiqueta", handlePrintEtiqueta);
    };
  }, [order, onPrint, onGenerateLabel]);

  const statusSequence: Order["status"][] = [
    'waiting_production',
    'production',
    'conferencing',
    'packaging',
    'ready',
    'waiting_delivery_release',
    'delivery',
    'delivered'
  ];

  const advanceStatus = () => {
    if (!onUpdateStatus) return;
    const currentIndex = statusSequence.indexOf(order.status);
    if (currentIndex >= 0 && currentIndex < statusSequence.length - 1) {
      onUpdateStatus(order.id, statusSequence[currentIndex + 1]);
    }
  };

  // Parse items
  const items = asArray<any>(order?.items).filter(Boolean);
  const safeProducts = asArray<Product>(products);
  const safeInsumos = asArray<Insumo>(insumos);
  const orderFinancials = useMemo(
    () => computeOrderFinancials(effectiveOrder),
    [effectiveOrder]
  );
  const subtotal = orderFinancials.subtotal;
  const discount = orderFinancials.discount;
  const shipping = orderFinancials.shippingCost;
  const pickupFee = orderFinancials.pickupFee;
  const total = orderFinancials.total;
  const paid = orderFinancials.paidAmount;
  const remaining = orderFinancials.remainingValue;

  const paymentsList = useMemo(() => {
    const rawPayments = asArray<OrderPayment>(effectiveOrder?.payments).filter(Boolean);
    if (rawPayments.length > 0) {
      return rawPayments.map((p) => ({
        ...p,
        amount: asNumber(p.amount, 0),
        method: asString(p.method, "Não informado"),
      }));
    }
    const list: OrderPayment[] = [];
    const fallbackOrderDate = safeToISODate(effectiveOrder?.createdAt);
    const signalVal = asNumber(effectiveOrder?.signalValue, 0);
    const payAmt = asNumber(effectiveOrder?.payAmount, 0);
    if (effectiveOrder?.hasSignal && signalVal > 0) {
      list.push({
        id: 'initial',
        date: fallbackOrderDate,
        amount: signalVal,
        method: asString(effectiveOrder?.paymentMethod, 'Não informado'),
        notes: 'Pagamento anterior (legado)'
      });
    } else if (effectiveOrder?.paymentStatus === "paid" || effectiveOrder?.status === "fully_paid") {
      if (effectiveOrder?.operationType !== "investment") {
        list.push({
          id: 'initial',
          date: fallbackOrderDate,
          amount: total,
          method: asString(effectiveOrder?.paymentMethod, 'Não informado'),
          notes: 'Pagamento Integral (Legado)'
        });
      }
    } else if (payAmt > 0) {
      list.push({
        id: 'initial',
        date: fallbackOrderDate,
        amount: payAmt,
        method: asString(effectiveOrder?.paymentMethod, 'Não informado'),
        notes: 'Pagamento (Legado)'
      });
    }
    return list;
  }, [effectiveOrder, total]);

  const [isGeneratingMpLink, setIsGeneratingMpLink] = useState(false);
  const [generatedMpLink, setGeneratedMpLink] = useState<string>(
    () => (effectiveOrder as any)?.mpInitPoint || ""
  );
  useEffect(() => {
    setGeneratedMpLink(String((effectiveOrder as any)?.mpInitPoint || ""));
  }, [(effectiveOrder as any)?.mpInitPoint, effectiveOrder.id]);
  const [isGeneratingTrackingLink, setIsGeneratingTrackingLink] = useState(false);
  const [trackingLinkCopied, setTrackingLinkCopied] = useState(false);
  const [isGeneratingReviewLink, setIsGeneratingReviewLink] = useState(false);
  const [reviewLinkCopied, setReviewLinkCopied] = useState(false);
  const [isGeneratingCheckoutLink, setIsGeneratingCheckoutLink] = useState(false);
  const [checkoutLinkUrl, setCheckoutLinkUrl] = useState("");
  const [checkoutLinkCopied, setCheckoutLinkCopied] = useState(false);
  const [isGeneratingRemainingLink, setIsGeneratingRemainingLink] = useState(false);
  const [orderVersions, setOrderVersions] = useState<OrderVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);

  const activeTrackingToken = String(effectiveOrder.trackingToken || "").trim();
  const trackingLinks = useMemo(() => {
    if (!activeTrackingToken || !(effectiveOrder.code || effectiveOrder.id)) return null;
    return orderTrackingService.buildLocalLinksFromOrder(
      effectiveOrder.code || effectiveOrder.id,
      activeTrackingToken,
      effectiveOrder.contact
    );
  }, [activeTrackingToken, effectiveOrder.code, effectiveOrder.id, effectiveOrder.contact]);

  const activeReviewToken = String(effectiveOrder.reviewToken || "").trim();
  const reviewLinks = useMemo(() => {
    if (!activeReviewToken || !(effectiveOrder.code || effectiveOrder.id)) return null;
    return orderReviewService.buildLocalReviewLinksFromOrder(
      effectiveOrder.code || effectiveOrder.id,
      activeReviewToken,
      effectiveOrder.customerName,
      effectiveOrder.contact
    );
  }, [
    activeReviewToken,
    effectiveOrder.code,
    effectiveOrder.id,
    effectiveOrder.customerName,
    effectiveOrder.contact,
  ]);

  useEffect(() => {
    if (activeTab !== "historico" || !effectiveOrder.id) return;
    let cancelled = false;
    setLoadingVersions(true);
    const versionsQ = query(
      collection(db, "orders", effectiveOrder.id, "versions"),
      orderBy("version", "desc")
    );
    getDocs(versionsQ)
      .then((snap) => {
        if (cancelled) return;
        const rows = snap.docs.map(
          (docSnap) => ({ id: docSnap.id, ...(docSnap.data() as any) } as OrderVersion)
        );
        setOrderVersions(rows);
      })
      .catch(() => {
        if (!cancelled) setOrderVersions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingVersions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, effectiveOrder.id, effectiveOrder.currentVersion]);

  const handleEnsureAndCopyReviewLink = async () => {
    if (isGeneratingReviewLink) return;
    if (reviewLinks?.reviewUrl) {
      try {
        await navigator.clipboard.writeText(reviewLinks.reviewUrl);
        setReviewLinkCopied(true);
        setTimeout(() => setReviewLinkCopied(false), 2200);
        appToast("Link do pedido copiado!", "success");
      } catch {
        appToast("Não foi possível copiar automaticamente. Selecione o link exibido.", "error");
      }
      return;
    }

    setIsGeneratingReviewLink(true);
    try {
      const result = await orderReviewService.ensureAdminReviewLink(
        effectiveOrder.id || effectiveOrder.code,
        effectiveOrder.contact
      );
      setLivePatch((prev) => ({ ...prev, reviewToken: result.reviewToken }));
      try {
        await navigator.clipboard.writeText(result.reviewUrl);
        setReviewLinkCopied(true);
        setTimeout(() => setReviewLinkCopied(false), 2200);
        appToast("Link de conferência gerado e copiado!", "success");
      } catch {
        appToast("Link de conferência gerado com sucesso!", "success");
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao gerar link de conferência do pedido.", "error");
    } finally {
      setIsGeneratingReviewLink(false);
    }
  };

  const handleShareReviewWhatsapp = async () => {
    if (reviewLinks?.whatsappUrl) {
      openExternalUrl(reviewLinks.whatsappUrl);
      return;
    }
    if (isGeneratingReviewLink) return;
    setIsGeneratingReviewLink(true);
    try {
      const result = await orderReviewService.ensureAdminReviewLink(
        effectiveOrder.id || effectiveOrder.code,
        effectiveOrder.contact
      );
      setLivePatch((prev) => ({ ...prev, reviewToken: result.reviewToken }));
      openExternalUrl(result.whatsappUrl);
    } catch (err: any) {
      appToast(err?.message || "Erro ao preparar compartilhamento via WhatsApp.", "error");
    } finally {
      setIsGeneratingReviewLink(false);
    }
  };

  const handlePreviewReviewSummary = async () => {
    if (reviewLinks?.reviewUrl) {
      openExternalUrl(reviewLinks.reviewUrl);
      return;
    }
    if (isGeneratingReviewLink) return;
    setIsGeneratingReviewLink(true);
    try {
      const result = await orderReviewService.ensureAdminReviewLink(
        effectiveOrder.id || effectiveOrder.code,
        effectiveOrder.contact
      );
      setLivePatch((prev) => ({ ...prev, reviewToken: result.reviewToken }));
      openExternalUrl(result.reviewUrl);
    } catch (err: any) {
      appToast(err?.message || "Erro ao abrir resumo do pedido.", "error");
    } finally {
      setIsGeneratingReviewLink(false);
    }
  };

  const handleEnsureAndCopyTrackingLink = async () => {
    if (isGeneratingTrackingLink) return;
    if (trackingLinks?.trackingUrl) {
      try {
        await navigator.clipboard.writeText(trackingLinks.trackingUrl);
        setTrackingLinkCopied(true);
        setTimeout(() => setTrackingLinkCopied(false), 2200);
        appToast("Link de acompanhamento copiado!", "success");
      } catch {
        appToast("Não foi possível copiar automaticamente. Selecione o link exibido.", "error");
      }
      return;
    }

    setIsGeneratingTrackingLink(true);
    try {
      const result = await orderTrackingService.ensureAdminTrackingLink(
        effectiveOrder.id || effectiveOrder.code,
        effectiveOrder.contact
      );
      setLivePatch((prev) => ({ ...prev, trackingToken: result.trackingToken }));
      try {
        await navigator.clipboard.writeText(result.trackingUrl);
        setTrackingLinkCopied(true);
        setTimeout(() => setTrackingLinkCopied(false), 2200);
        appToast("Link exclusivo gerado e copiado!", "success");
      } catch {
        appToast("Link exclusivo de acompanhamento gerado!", "success");
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao gerar link de acompanhamento.", "error");
    } finally {
      setIsGeneratingTrackingLink(false);
    }
  };

  const handleGenerateAndCopyCheckoutLink = async () => {
    if (!effectiveOrder?.id || isGeneratingCheckoutLink) return;
    setIsGeneratingCheckoutLink(true);
    try {
      const authHeaders = await getAdminAuthHeaders(true);
      const response = await fetch(buildApiUrl(`/api/admin/orders/${encodeURIComponent(effectiveOrder.id)}/checkout-link`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
        }
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success || !data?.checkoutPath) {
        throw new Error(data?.error || "Não foi possível gerar o link seguro de checkout.");
      }
      const fullUrl = `${window.location.origin}${data.checkoutPath}`;
      setCheckoutLinkUrl(fullUrl);
      try {
        await navigator.clipboard.writeText(fullUrl);
        setCheckoutLinkCopied(true);
        setTimeout(() => setCheckoutLinkCopied(false), 2200);
        appToast("Link seguro de checkout gerado e copiado!", "success");
      } catch {
        appToast("Link seguro de checkout gerado!", "success");
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao gerar link seguro de checkout.", "error");
    } finally {
      setIsGeneratingCheckoutLink(false);
    }
  };

  const handleRegenerateRemainingLink = async () => {
    if (!effectiveOrder?.id || isGeneratingRemainingLink) return;
    setIsGeneratingRemainingLink(true);
    try {
      const authHeaders = await getAdminAuthHeaders(true);
      const response = await fetch(buildApiUrl(`/api/admin/orders/${encodeURIComponent(effectiveOrder.id)}/remaining-link`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...authHeaders,
          },
        }
      );
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success || !data?.remainingPaymentUrl) {
        throw new Error(data?.error || "Não foi possível atualizar o link de pagamento restante.");
      }
      setLivePatch((prev) => ({
        ...prev,
        remainingPaymentSlug: data.remainingPaymentSlug,
        remainingPaymentUrl: data.remainingPaymentUrl,
      }));
      const fullUrl = `${window.location.origin}${data.remainingPaymentUrl}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
        appToast("Link seguro de pagamento restante gerado e copiado!", "success");
      } catch {
        appToast("Link seguro de pagamento restante gerado!", "success");
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao gerar link de pagamento restante.", "error");
    } finally {
      setIsGeneratingRemainingLink(false);
    }
  };

  const handleGenerateFullMpLink = async () => {
    if (!effectiveOrder?.id || isGeneratingMpLink) return;
    setIsGeneratingMpLink(true);
    try {
      const isLegacyRemaining =
        isLegacySignalOrder(effectiveOrder) &&
        effectiveOrder.paymentStatus === "partial" &&
        remaining > 0.01;
      const authHeaders = await getAdminAuthHeaders(true);
      const response = await fetch(buildApiUrl("/api/payment/create-preference"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          orderId: effectiveOrder.id,
          paymentPhase: isLegacyRemaining ? "remaining" : "initial",
          paymentModality: "full",
          forceNewPreference: !((effectiveOrder as any)?.mpInitPoint),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success || !data?.initPoint) {
        throw new Error(data?.error || "Não foi possível gerar o link de pagamento integral.");
      }
      setGeneratedMpLink(data.initPoint);
      try {
        await navigator.clipboard.writeText(data.initPoint);
      } catch {
        // ignore clipboard permission errors
      }
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Link de pagamento integral (Mercado Pago) gerado e copiado!",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: (order.companyId || "madrinha") as any,
        data: { success: true, title: "Link Gerado" },
      });
    } catch (err: any) {
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: err?.message || "Erro ao gerar link do Mercado Pago.",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: (order.companyId || "madrinha") as any,
        data: { success: false, title: "Erro ao Gerar Link" },
      });
    } finally {
      setIsGeneratingMpLink(false);
    }
  };

  const barterPaid = useMemo(() => {
    return paymentsList
      .filter((p) => p.method === 'barter' || asString(p.method).toLowerCase() === 'permuta')
      .reduce((sum, p) => sum + asNumber(p.amount, 0), 0);
  }, [paymentsList]);

  const cashPaid = useMemo(() => {
    return paymentsList
      .filter((p) => p.method !== 'barter' && asString(p.method).toLowerCase() !== 'permuta')
      .reduce((sum, p) => sum + asNumber(p.amount, 0), 0);
  }, [paymentsList]);

  const costTotal = useMemo(() => {
    return items.reduce((sum, item) => {
      const product = safeProducts.find(p => p && (p.id === item.productId || p.id === item.id));
      if (!product) return sum;
      const prodCost = calculateProductCost(product, safeInsumos);
      return sum + prodCost * asNumber(item.quantity, 1);
    }, 0);
  }, [items, safeProducts, safeInsumos]);

  const materialEvaluation = useMemo(
    () =>
      calculateOrderMaterialRequirements(effectiveOrder, {
        products: safeProducts,
        insumos: safeInsumos,
        addons: allAddons,
      }),
    [effectiveOrder, safeProducts, safeInsumos, allAddons]
  );

  const profit = total - costTotal;
  const margin = total > 0 ? (profit / total) * 100 : 0;

  const formatTimelineDate = (dateStr: unknown) => {
    return formatOrderDateBR(dateStr) || formatSafeISODate(dateStr, "");
  };

  const timelineEvents = useMemo(() => {
    let list = order.timeline || [];
    if (!Array.isArray(list) || list.length === 0) {
      const parsedCreated = safeParseDate(order.createdAt);
      const createdTime = parsedCreated ? parsedCreated.getTime() : Date.now();
      const formattedDate = parsedCreated ? safeFormatISO(parsedCreated, "yyyy-MM-dd") : "---";
      const formattedTime = parsedCreated ? safeFormatISO(parsedCreated, "HH:mm") : "---";
      list = [
        {
          id: 'imported_fallback',
          date: formattedDate !== "---" ? formattedDate : safeToISODate(new Date()),
          time: formattedTime !== "---" ? formattedTime : safeFormatISO(new Date(), "HH:mm"),
          description: "Pedido importado para a nova linha do tempo",
          user: "Sistema",
          timestamp: createdTime
        }
      ];
    }
    return [...list].sort((a, b) => {
      const timeA = safeParseDate(a.timestamp)?.getTime() ?? 0;
      const timeB = safeParseDate(b.timestamp)?.getTime() ?? 0;
      return timeB - timeA;
    });
  }, [order.timeline, order.createdAt]);

  const handleSave = async () => {
    if (onSave) {
      setIsSaving(true);
      try {
        const cleanPublic = observations.trim();
        const cleanInternal = internalObservations.trim();
        await onSave({
          ...order,
          observations: cleanPublic,
          customerObservations: cleanPublic,
          internalObservations: cleanInternal,
          updatedBy: displayName || "Administrador",
        });
        onBack();
      } catch (err) {
        console.error(err);
      } finally {
        setIsSaving(false);
      }
    }
  };

  const getStatusInfo = (status: string) => {
    const s = (status || "").toLowerCase();
    const label = resolveOrderStatusLabelPT(status);
    const styleMap: Record<string, { color: string; border: string }> = {
      "novo pedido": { color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "new": { color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "quote": { color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "orçamento": { color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "pending": { color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "pending_payment": { color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "waiting_payment": { color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "waiting_deposit": { color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "aguardando sinal": { color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "approval": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "aguardando aprovação cliente": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "adjustments_requested": { color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "waiting_production": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "production": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "in_production": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "em produção": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "assembly": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "montagem": { color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "conferência": { color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "conferencing": { color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "embalagem": { color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "packaging": { color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "ready": { color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "pronto para entregar": { color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "waiting_delivery_release": { color: "bg-amber-100 text-amber-800", border: "border-amber-200" },
      "aguardando liberação de entrega": { color: "bg-amber-100 text-amber-800", border: "border-amber-200" },
      "delivery": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "out_for_delivery": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "em entrega": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "à caminho": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "shipped": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "enviado": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "delivered": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "recebido": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "fully_paid": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "concluído (pagamento completo)": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "paid": { color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "cancelled": { color: "bg-rose-100 text-rose-700", border: "border-rose-200" }
    };
    const style = styleMap[s] || { color: "bg-slate-100 text-slate-700", border: "border-slate-200" };
    return { label, color: style.color, border: style.border };
  };

  const getStatusBadge = (status: string) => {
    const info = getStatusInfo(status);
    return (
      <span className={`px-2 py-0.5 text-[10px] font-bold tracking-wider rounded border ${info.color} ${info.border}`}>
        {info.label}
      </span>
    );
  };

  const handleWhatsApp = () => {
    const url = buildWhatsappUrl(
      order.contact,
      `Olá ${order.customerName}, sobre o seu pedido #${order.code}...`,
      { fallbackToOfficial: false }
    );
    if (url) openExternalUrl(url);
  };

  // Chronological timeline steps derived from order status
  const timelineSteps = ["Pedido", "Pagamento", "Produção", "Pronto / Liberação", "Em entrega", "Entregue"];
  let currentStepIndex = 0;
  if (["delivered", "fully_paid"].includes(order.status)) currentStepIndex = 5;
  else if (["delivery"].includes(order.status)) currentStepIndex = 4;
  else if (["ready", "waiting_delivery_release"].includes(order.status)) currentStepIndex = 3;
  else if (["production", "assembly", "approval", "waiting_production", "conferencing", "packaging"].includes(order.status)) currentStepIndex = 2;
  else if (["paid"].includes(order.status) || order.paymentStatus === "paid" || order.paymentStatus === "partial") currentStepIndex = 1;

  const currentStatusInfo = getStatusInfo(order.status);

  // Chronological log
  const historyEntries = useMemo(() => {
    const defaultEntries = [
      { date: order.createdAt ? safeFormatISO(order.createdAt, "dd/MM/yyyy") : "--", time: order.createdAt ? safeFormatISO(order.createdAt, "HH:mm") : "--", user: "Sistema", text: "Pedido criado" },
      { date: order.createdAt ? safeFormatISO(order.createdAt, "dd/MM/yyyy") : "--", time: "14:40", user: "Sistema", text: "Status atualizado para: " + currentStatusInfo.label }
    ];
    if (order.history && order.history.length > 0) {
      return order.history.map(h => ({
        date: h.timestamp ? safeFormatISO(h.timestamp, "dd/MM/yyyy") : "--",
        time: h.timestamp ? safeFormatISO(h.timestamp, "HH:mm") : "--",
        user: resolveActorDisplayName(h.updatedBy, {
          adminDirectory: adminUsers,
          customerName: order.customerName,
          fallback: "Administrador",
        }),
        text: `Status alterado para ${getStatusInfo(h.status).label}` + (h.notes ? ` (${h.notes})` : "")
      }));
    }
    return defaultEntries;
  }, [order, currentStatusInfo.label]);

  const detailsMenuItems: OrderActionMenuItem[] = [
    ...(canFinancial
      ? [
          {
            id: "financial",
            label: "Registrar pagamento / Link MP",
            icon: <CreditCard size={15} className="text-emerald-600" />,
            action: () => setActiveTab("financeiro"),
          },
        ]
      : []),
    ...(canViewProduction
      ? [
          {
            id: "production",
            label: "Consultar produção",
            icon: <Package size={15} className="text-[#0F2C59]" />,
            action: () => setActiveTab("producao"),
          },
        ]
      : []),
    ...(canRecordLoss
      ? [
          {
            id: "register-loss",
            label: "Registrar perda",
            icon: <AlertTriangle size={15} className="text-[#A88334]" />,
            action: () => {
              setOpenLossFormRequested(true);
              setActiveTab("producao");
            },
          },
        ]
      : []),
    {
      id: "copy-tracking",
      label: "Copiar link de acompanhamento",
      icon: <Link2 size={15} className="text-[#0F2C59]" />,
      action: () => handleEnsureAndCopyTrackingLink(),
    },
    ...(canEditOrder
      ? [
          {
            id: "reschedule-delivery",
            label: "Reagendar entrega",
            icon: <CalendarClock size={15} className="text-[#A88334]" />,
            action: () => setIsRescheduleModalOpen(true),
          },
          {
            id: "edit",
            label: "Editar pedido",
            icon: <Edit size={15} className="text-blue-600" />,
            action: () => onEdit(order),
          },
        ]
      : []),
    ...(onPrintQuote
      ? [
          {
            id: "quote-a4",
            label: "Orçamento A4",
            icon: <FileText size={15} className="text-[#0F2C59]" />,
            action: () => onPrintQuote(order),
          },
        ]
      : []),
    ...(onPrint
      ? [
          {
            id: "coupon-58mm",
            label: "Cupom 58 mm",
            icon: <Printer size={15} className="text-[#64748B]" />,
            action: () => onPrint(order),
          },
        ]
      : []),
    ...(onGenerateLabel
      ? [
          {
            id: "label-58mm",
            label: "Etiqueta A6",
            icon: <Tag size={15} className="text-purple-600" />,
            action: () => onGenerateLabel(order),
          },
        ]
      : []),
    ...(canCreateOrder && onDuplicate
      ? [
          {
            id: "duplicate",
            label: "Duplicar como rascunho",
            icon: <FilePlus size={15} className="text-amber-600" />,
            dividerBefore: true,
            action: () => onDuplicate(order),
          },
        ]
      : []),
    ...(canDeleteOrder && onDelete
      ? [
          {
            id: "delete",
            label: "Excluir pedido",
            icon: <Trash2 size={15} />,
            danger: true,
            dividerBefore: true,
            action: async () => {
              const confirmed = await appConfirm({
                title: "Excluir Pedido?",
                message: "Deseja realmente excluir este pedido permanentemente?",
                confirmLabel: "Sim, Excluir",
                destructive: true,
              });
              if (confirmed) {
                try {
                  await onDelete(order.id);
                  appToast("Pedido excluído com sucesso!", "success");
                } catch {
                  appToast("Erro ao excluir o pedido.", "error");
                }
              }
            },
          },
        ]
      : []),
  ];

  return (
    <div className="flex flex-col w-full space-y-4 animate-in fade-in duration-200 relative z-0">
      {/* HEADER OPERACIONAL */}
      <div
        className={`admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3 relative ${
          isMenuOpen ? "z-30" : "z-10"
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-[38px] px-3 bg-white border border-slate-200/85 hover:bg-slate-50 rounded-[10px] inline-flex items-center gap-1.5 text-[13px] font-medium text-[#334155] transition-colors cursor-pointer shrink-0"
            title="Voltar"
          >
            <ArrowLeft size={16} />
            <span className="hidden sm:inline">Voltar</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1E293B] tracking-[-0.02em] whitespace-nowrap">
                Pedido #{order.code}
              </h1>
              {getStatusBadge(order.status)}
              {(() => {
                const op = order.operationType || "sale";
                if (op === "investment") {
                  return (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[8px] bg-purple-50 text-purple-700 border border-purple-200/80">
                      Investimento
                    </span>
                  );
                }
                if (op === "barter") {
                  return (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[8px] bg-amber-50 text-amber-800 border border-amber-200/80">
                      Permuta
                    </span>
                  );
                }
                return (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[8px] bg-slate-100 text-slate-700 border border-slate-200/80">
                    Venda
                  </span>
                );
              })()}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#64748B] mt-0.5">
              <span className="font-medium text-[#334155]">{order.customerName}</span>
              <span aria-hidden="true">·</span>
              <span>
                {order.operationType === "investment" ? "Valor ref.: " : "Total: "}
                <strong className="text-[#1E293B] tabular-nums">{formatCurrency(total)}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Pedido:{" "}
                <strong className="text-[#1E293B] tabular-nums">
                  {formatOrderDateBR(order.createdAt) || "Não informado"}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Prazo:{" "}
                <strong className="text-[#1E293B] tabular-nums">
                  {activeDeliveryLabel}
                </strong>
              </span>
              {isDeliveryRescheduled && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[7px] bg-[#FAF8F5] border border-[#D4AF37]/60 text-[11px] font-semibold text-[#0F2C59]"
                  title={originalDeliveryLabel ? `Previsão original: ${originalDeliveryLabel}` : "Entrega reagendada"}
                >
                  <CalendarClock size={12} className="text-[#A88334]" />
                  Entrega reagendada
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          {canCreateOrder && onDuplicate && (
            <button
              type="button"
              onClick={() => onDuplicate(order)}
              className="h-[38px] px-3 bg-[#FCF9F3] border border-[#D4AF37]/50 hover:bg-[#F3ECDF] text-[#0F2C59] rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              title="Duplicar como rascunho"
            >
              <Copy size={15} className="text-[#A88334]" />
              <span>Duplicar</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleEnsureAndCopyTrackingLink}
            disabled={isGeneratingTrackingLink}
            className="h-[38px] px-3 bg-white border border-slate-200/85 hover:bg-slate-50 text-[#0F2C59] rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            title="Copiar link de acompanhamento"
          >
            <Link2 size={15} />
            <span className="hidden sm:inline">
              {trackingLinkCopied ? "Copiado!" : "Link"}
            </span>
          </button>
          {canEditOrder && (
            <button
              type="button"
              onClick={() => setIsRescheduleModalOpen(true)}
              className="h-[38px] px-3.5 bg-[#FAF8F5] border border-[#D4AF37]/55 hover:bg-[#F3ECDF] text-[#0F2C59] rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <CalendarClock size={16} className="text-[#A88334]" />
              <span>Reagendar entrega</span>
            </button>
          )}
          {canEditOrder && (
            <button
              type="button"
              onClick={() => onEdit(order)}
              className="h-[38px] px-3.5 bg-white border border-slate-200/85 hover:bg-slate-50 text-[#1E293B] rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Edit size={16} />
              <span>Editar</span>
            </button>
          )}
          {canEditOrder && statusSequence.includes(order.status) && order.status !== "delivered" && (
            <button
              type="button"
              onClick={advanceStatus}
              className="h-[38px] px-3.5 bg-[#0F2C59] hover:bg-[#163B75] text-white rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors shadow-sm cursor-pointer"
            >
              <ChevronRight size={16} />
              <span>Avançar status</span>
            </button>
          )}

          <OrderActionMenu
            items={detailsMenuItems}
            ariaLabel={`Mais opções do pedido #${order.code || order.id}`}
            title="Mais opções"
            menuWidthPx={236}
            onOpenChange={setIsMenuOpen}
            triggerClassName="h-[38px] w-[38px] bg-white border border-slate-200/85 hover:bg-slate-50 text-[#334155] rounded-[10px] inline-flex items-center justify-center transition-colors cursor-pointer"
          />
        </div>
      </div>

      {/* ABAS OPERACIONAIS */}
      <div
        role="tablist"
        className="admin-tabs-rail rounded-[12px] p-1 flex items-center gap-1 overflow-x-auto scrollbar-hide"
      >
        {(["geral", "cliente", "produtos", "financeiro", "producao", "arquivos", "historico"] as const).map((tab) => {
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-admin-selected={isActive ? "true" : undefined}
              onClick={() => setActiveTab(tab)}
              className={`admin-btn-compact h-[36px] px-3.5 text-[13px] font-medium rounded-[10px] transition-all capitalize whitespace-nowrap cursor-pointer ${
                isActive
                  ? "admin-tab-item-active text-[#0F2C59]"
                  : "admin-tab-item-idle text-[#64748B] hover:text-[#1E293B]"
              }`}
            >
              {tab === "producao" ? "Produção" : tab === "historico" ? "Histórico" : tab}
            </button>
          );
        })}
      </div>

      {/* ÁREA DE CONTEÚDO */}
      <div className="w-full space-y-4">
        {/* TAB: GERAL */}
        {activeTab === "geral" && (
          <div className="space-y-4 animate-in fade-in duration-150">
            {/* TIMELINE DE STATUS */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 overflow-x-auto">
              <div className="flex items-center min-w-[520px]">
                {timelineSteps.map((step, idx) => {
                  const isCompleted = idx < currentStepIndex;
                  const isCurrent = idx === currentStepIndex;
                  return (
                    <React.Fragment key={idx}>
                      <div className="flex items-center gap-2 shrink-0">
                        <div
                          className={`w-6 h-6 rounded-full flex items-center justify-center font-semibold text-[11px] transition-all shrink-0 ${
                            isCompleted
                              ? "bg-[#0F2C59] text-white"
                              : isCurrent
                              ? "bg-white border-2 border-[#0F2C59] text-[#0F2C59]"
                              : "bg-slate-100 border border-slate-200 text-[#64748B]"
                          }`}
                        >
                          {isCompleted ? <Check size={12} /> : idx + 1}
                        </div>
                        <span
                          className={`text-[12px] font-medium whitespace-nowrap ${
                            isCurrent ? "text-[#0F2C59] font-semibold" : "text-[#64748B]"
                          }`}
                        >
                          {step}
                        </span>
                      </div>
                      {idx < timelineSteps.length - 1 && (
                        <div className="flex-1 h-0.5 mx-2.5 bg-slate-200/80" />
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            {/* ALERTAS DE PENDÊNCIAS CONSOLIDADAS / QUITAÇÃO / CONFERÊNCIA LEGADA */}
            {order.possibleLegacyMatchAlert && (
              <div className="rounded-[12px] border border-amber-300 bg-amber-50/90 p-3 sm:p-4 flex items-start gap-2.5 text-[12px] text-amber-950">
                <AlertTriangle size={16} className="text-amber-700 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {order.possibleLegacyMatchAlert.matchedBy === "shared_cnpj_ambiguous"
                      ? "CNPJ compartilhado entre múltiplas secretarias (aguardando vínculo manual)"
                      : "Possível vínculo com cadastro antigo sem CPF/CNPJ (não cobrado automaticamente)"}
                  </p>
                  <p>
                    {order.possibleLegacyMatchAlert.matchedBy === "shared_cnpj_ambiguous" ? (
                      <>
                        Referência: <strong>{order.possibleLegacyMatchAlert.matchedCustomerName}</strong> ·{" "}
                        <strong className="tabular-nums">
                          {formatCurrency(order.possibleLegacyMatchAlert.pendingTotalAmount)}
                        </strong>{" "}
                        em aberto no CNPJ
                        {order.possibleLegacyMatchAlert.pendingOrderCodes.length > 0
                          ? ` (${order.possibleLegacyMatchAlert.pendingOrderCodes.map((c) => `#${c}`).join(", ")})`
                          : ""}
                        . Nenhuma pendência de outra unidade foi cobrada — confira e vincule este pedido à secretaria correta.
                      </>
                    ) : (
                      <>
                        Cadastro legado: <strong>{order.possibleLegacyMatchAlert.matchedCustomerName}</strong> ·{" "}
                        <strong className="tabular-nums">
                          {formatCurrency(order.possibleLegacyMatchAlert.pendingTotalAmount)}
                        </strong>{" "}
                        em aberto ({order.possibleLegacyMatchAlert.pendingOrderCodes.map((c) => `#${c}`).join(", ")}).
                        Verifique manualmente a titularidade antes de realizar qualquer cobrança.
                      </>
                    )}
                  </p>
                </div>
              </div>
            )}

            {order.settledByOrderCode && (
              <div className="rounded-[12px] border border-emerald-200 bg-emerald-50/90 p-3 sm:p-4 flex items-start gap-2.5 text-[12px] text-emerald-950">
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
                <p>
                  Saldo pendente quitado automaticamente via pagamento consolidado no pedido{" "}
                  <strong>#{order.settledByOrderCode}</strong>
                  {order.settledByMpPaymentId ? ` (Mercado Pago #${order.settledByMpPaymentId})` : ""}.
                </p>
              </div>
            )}

            {((Array.isArray(order.pendingBalanceOrders) && order.pendingBalanceOrders.length > 0) ||
              (Array.isArray(order.settledPendingOrders) && order.settledPendingOrders.length > 0)) && (
              <div
                className={`rounded-[12px] border p-3 sm:p-4 space-y-2 text-[12px] ${
                  order.pendingBalanceSettlementStatus === "settled"
                    ? "border-emerald-200 bg-emerald-50/80 text-emerald-950"
                    : "border-[#FF1E38]/60 bg-[#FFF5F6] text-[#7A0014]"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {order.pendingBalanceSettlementStatus === "settled"
                      ? "Pendências anteriores somadas e quitadas neste pagamento"
                      : "Pendências anteriores vinculadas a esta cobrança"}
                  </span>
                  <span className="font-bold tabular-nums">
                    Total consolidado:{" "}
                    {formatCurrency(
                      Number(order.consolidatedTotal ?? (total + Number(order.pendingBalanceAmount || 0)))
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(order.pendingBalanceSettlementStatus === "settled" && Array.isArray(order.settledPendingOrders)
                    ? order.settledPendingOrders.map((item) => (
                        <span
                          key={item.orderId}
                          className="px-2.5 py-1 rounded-[8px] bg-white border border-emerald-200 text-emerald-900 font-medium tabular-nums"
                        >
                          #{item.code} · {formatCurrency(item.settledAmount)} (quitado)
                        </span>
                      ))
                    : (order.pendingBalanceOrders || []).map((item) => (
                        <span
                          key={item.orderId}
                          className="px-2.5 py-1 rounded-[8px] bg-white border border-[#FF1E38]/30 text-[#7A0014] font-medium tabular-nums"
                        >
                          #{item.code} · {formatCurrency(item.remainingAmount)} em aberto
                        </span>
                      )))}
                </div>
              </div>
            )}

            {/* INFO CENTRAL */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* DADOS PRINCIPAIS */}
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-200/75 pb-2 whitespace-nowrap">
                  Ficha do pedido
                </h2>

                <div className="grid grid-cols-2 gap-3 text-[13px]">
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Origem</span>
                    <span className="font-medium text-[#1E293B]">{resolveOrderSourceLabelPT(order.source)}</span>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Tipo de operação</span>
                    <span className="font-medium text-[#1E293B] capitalize">
                      {order.operationType === "investment"
                        ? "Investimento"
                        : order.operationType === "barter"
                        ? "Permuta"
                        : "Venda"}
                    </span>
                  </div>
                  {order.operationType === "investment" && (
                    <div className="col-span-2 bg-purple-50/80 border border-purple-200/80 rounded-[10px] p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-purple-950 font-semibold text-[13px]">
                          Finalidade do investimento
                        </span>
                        <span className="text-[11px] bg-purple-100 text-purple-900 font-medium px-2 py-0.5 rounded-[8px]">
                          Sem receita em caixa
                        </span>
                      </div>
                      <span className="text-purple-900 font-medium block text-[13px]">
                        {order.investmentPurpose || "Não informada"}
                      </span>
                      <p className="text-[12px] text-purple-800/85 leading-relaxed">
                        Produtos ou materiais utilizados estrategicamente para divulgação, presentes, parcerias ou campanhas.
                      </p>
                    </div>
                  )}
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Data do pedido</span>
                    <span className="font-medium text-[#1E293B] tabular-nums">
                      {formatOrderDateBR(order.createdAt) || "Não informado"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Tipo de entrega</span>
                    <span className="font-medium text-[#1E293B]">
                      {order.deliveryType === "retirada"
                        ? `Retirada no ateliê${
                            order.retiradaDate && order.retiradaTime
                              ? ` (${formatOrderDateBR(order.retiradaDate) || order.retiradaDate} às ${order.retiradaTime})`
                              : ""
                          }${pickupFee > 0 ? ` · + ${formatCurrency(pickupFee)}` : ""}`
                        : order.deliveryType === "delivery"
                        ? "Entrega local"
                        : "Correios / Envio"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Prazo de entrega</span>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5">
                      <span className="font-medium text-[#1E293B] tabular-nums">
                        {activeDeliveryLabel}
                      </span>
                      {isDeliveryRescheduled && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] bg-[#FAF8F5] border border-[#D4AF37]/55 text-[10.5px] font-semibold text-[#0F2C59]">
                          <CalendarClock size={11} className="text-[#A88334]" />
                          Entrega reagendada
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setIsRescheduleModalOpen(true)}
                        className="text-[11.5px] font-semibold text-[#0F2C59] hover:text-[#A88334] underline underline-offset-2 cursor-pointer"
                      >
                        Reagendar
                      </button>
                    </div>
                    {isDeliveryRescheduled && originalDeliveryLabel && (
                      <span className="text-[11px] text-[#64748B] block mt-0.5 tabular-nums">
                        Previsão original (15 dias): {originalDeliveryLabel}
                      </span>
                    )}
                  </div>
                  {isDeliveryRescheduled && rescheduleHistory.length > 0 && (
                    <div className="col-span-2 bg-[#FAF8F5] border border-[#D4AF37]/45 rounded-[10px] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-[#0F2C59] flex items-center gap-1.5">
                          <CalendarClock size={15} className="text-[#A88334]" />
                          Entrega reagendada ({rescheduleHistory.length}{" "}
                          {rescheduleHistory.length === 1 ? "alteração" : "alterações"})
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveTab("historico")}
                          className="text-[11.5px] font-semibold text-[#0F2C59] hover:text-[#A88334] underline underline-offset-2 cursor-pointer"
                        >
                          Ver histórico completo
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[12px]">
                        <div className="rounded-lg bg-white border border-slate-200/75 px-2.5 py-1.5">
                          <span className="text-[11px] text-[#64748B] block">Previsão original</span>
                          <span className="font-semibold text-[#1B2537] tabular-nums">
                            {originalDeliveryLabel || "—"}
                          </span>
                        </div>
                        <div className="rounded-lg bg-white border border-[#D4AF37]/40 px-2.5 py-1.5">
                          <span className="text-[11px] text-[#A88334] block">Nova previsão</span>
                          <span className="font-semibold text-[#0F2C59] tabular-nums">
                            {activeDeliveryLabel}
                          </span>
                        </div>
                      </div>
                      {(() => {
                        const latest = rescheduleHistory[rescheduleHistory.length - 1];
                        const latestDt = safeParseDate(latest.changedAt);
                        return (
                          <div className="text-[12px] text-[#1B2537] bg-white/80 rounded-lg border border-slate-200/70 px-2.5 py-2 space-y-0.5">
                            <span className="text-[11px] font-semibold text-[#64748B] block">
                              Última justificativa (uso interno)
                            </span>
                            <p className="break-words">{latest.reason}</p>
                            <p className="text-[11px] text-[#64748B]">
                              Por <strong className="text-[#0F2C59]">{latest.changedBy}</strong>
                              {latestDt
                                ? ` em ${latestDt.toLocaleString("pt-BR", {
                                    day: "2-digit",
                                    month: "2-digit",
                                    year: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}`
                                : ""}
                            </p>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                  {(() => {
                    const prodDateLabel = formatOrderDateBR(
                      order.productionDate || extractEmbeddedProductionDate(order.observations)
                    );
                    if (!prodDateLabel) return null;
                    return (
                      <div>
                        <span className="text-[12px] text-[#64748B] block">Previsão de produção</span>
                        <span className="font-medium text-[#0F2C59] tabular-nums">
                          {prodDateLabel}
                        </span>
                      </div>
                    );
                  })()}
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Responsável</span>
                    <span className="font-medium text-[#1E293B]">
                      {order.responsible || order.assignee || "Não designado"}
                    </span>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#64748B] block">Prioridade</span>
                    <span className="font-medium text-[#1E293B]">
                      {resolveOrderPriorityLabelPT(order.priority || order.productionPriority)}
                    </span>
                  </div>
                  {(order.roulettePrize || order.giftInfo) && (
                    <div className="col-span-2 bg-amber-50/80 border border-amber-200/80 rounded-[10px] p-3">
                      <span className="text-amber-800 font-medium text-[12px] block">
                        Brinde Cards Surpresa
                      </span>
                      <span className="font-semibold text-amber-950 text-[13px]">
                        {order.roulettePrize || order.giftInfo}
                      </span>
                    </div>
                  )}

                  {/* CONFERÊNCIA DO PEDIDO PELO CLIENTE */}
                  <div className="col-span-2 bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-[10px] p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#0F2C59] flex items-center gap-1.5">
                        <CheckCircle2 size={16} className="text-[#A88334]" />
                        Conferência do pedido pelo cliente
                      </span>
                      {effectiveOrder.approvalStatus === "approved" || effectiveOrder.customerConfirmedAt ? (
                        <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-[6px]">
                          Confirmado pelo cliente
                          {effectiveOrder.customerConfirmedAt
                            ? ` · ${safeFormatISO(effectiveOrder.customerConfirmedAt, "dd/MM/yyyy HH:mm")}`
                            : ""}
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-[#A88334] bg-white border border-[#D4AF37]/40 px-2 py-0.5 rounded-[6px]">
                          Aguardando conferência
                        </span>
                      )}
                    </div>

                    {reviewLinks ? (
                      <>
                        <code className="block text-[12px] font-mono text-slate-600 bg-white border border-slate-200/80 rounded-[8px] px-2.5 py-1.5 truncate">
                          {reviewLinks.reviewUrl}
                        </code>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleEnsureAndCopyReviewLink}
                            className="h-[38px] px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#163B75] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            {reviewLinkCopied ? <Check size={16} /> : <Copy size={16} />}
                            <span>{reviewLinkCopied ? "Link copiado!" : "Copiar link do pedido"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleShareReviewWhatsapp}
                            className="h-[38px] px-3 rounded-[10px] bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <MessageSquare size={16} />
                            <span>Compartilhar pelo WhatsApp</span>
                          </button>
                          <button
                            type="button"
                            onClick={handlePreviewReviewSummary}
                            className="h-[38px] px-3 rounded-[10px] bg-white hover:bg-slate-50 border border-slate-200/85 text-[#0F2C59] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <ExternalLink size={16} className="text-[#A88334]" />
                            <span>Visualizar resumo</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] text-[#64748B]">
                          Gere o link individual para o cliente conferir, ajustar e confirmar o pedido.
                        </span>
                        <button
                          type="button"
                          onClick={handleEnsureAndCopyReviewLink}
                          disabled={isGeneratingReviewLink}
                          className="h-[38px] px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#163B75] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {isGeneratingReviewLink ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : (
                            <Link2 size={16} />
                          )}
                          <span>{isGeneratingReviewLink ? "Gerando..." : "Gerar link do pedido"}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* ACOMPANHAMENTO PÚBLICO */}
                  <div className="col-span-2 bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-[#0F2C59] flex items-center gap-1.5">
                        <Link2 size={16} className="text-[#A88334]" />
                        Acompanhamento público do pedido
                      </span>
                      <span className="text-[12px] font-medium text-[#A88334] font-mono">
                        {effectiveOrder.code || effectiveOrder.id}
                      </span>
                    </div>

                    {trackingLinks ? (
                      <>
                        <code className="block text-[12px] font-mono text-slate-600 bg-white border border-slate-200/80 rounded-[8px] px-2.5 py-1.5 truncate">
                          {trackingLinks.trackingUrl}
                        </code>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={handleEnsureAndCopyTrackingLink}
                            className="h-[38px] px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#163B75] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            {trackingLinkCopied ? <Check size={16} /> : <Copy size={16} />}
                            <span>{trackingLinkCopied ? "Link copiado!" : "Copiar link"}</span>
                          </button>
                          <a
                            href={trackingLinks.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-[38px] px-3 rounded-[10px] bg-emerald-600 hover:bg-emerald-700 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
                          >
                            <MessageSquare size={16} />
                            <span>WhatsApp</span>
                          </a>
                          <a
                            href={trackingLinks.trackingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="h-[38px] px-3 rounded-[10px] bg-white hover:bg-slate-50 border border-slate-200/85 text-[#0F2C59] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
                          >
                            <ExternalLink size={16} className="text-[#A88334]" />
                            <span>Visualizar</span>
                          </a>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] text-[#64748B]">
                          Pedido anterior sem link seguro gerado.
                        </span>
                        <button
                          type="button"
                          onClick={handleEnsureAndCopyTrackingLink}
                          disabled={isGeneratingTrackingLink}
                          className="h-[38px] px-3 rounded-[10px] bg-[#0F2C59] hover:bg-[#163B75] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {isGeneratingTrackingLink ? (
                            <Loader2 size={16} className="animate-spin" />
                          ) : (
                            <Link2 size={16} />
                          )}
                          <span>{isGeneratingTrackingLink ? "Gerando..." : "Gerar e copiar link"}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* LINK INDIVIDUAL DO CHECKOUT SEGURO */}
                  <div className="col-span-2 bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] font-medium text-[#0F2C59]">
                        Link individual do checkout (com chave de acesso)
                      </span>
                      <button
                        type="button"
                        onClick={handleGenerateAndCopyCheckoutLink}
                        disabled={isGeneratingCheckoutLink}
                        className="h-[34px] px-3 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-60 text-white rounded-[8px] text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        {isGeneratingCheckoutLink ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : checkoutLinkCopied ? (
                          <Check size={14} />
                        ) : (
                          <Copy size={14} />
                        )}
                        <span>
                          {isGeneratingCheckoutLink
                            ? "Gerando..."
                            : checkoutLinkCopied
                              ? "Link copiado!"
                              : "Gerar / Reemitir link"}
                        </span>
                      </button>
                    </div>
                    {checkoutLinkUrl && (
                      <code className="block text-[11px] font-mono text-slate-600 bg-white border border-slate-200/80 rounded-[8px] px-2.5 py-1.5 truncate">
                        {checkoutLinkUrl}
                      </code>
                    )}
                  </div>

                  {remaining > 0 && effectiveOrder.paymentStatus !== "paid" && (effectiveOrder.remainingPaymentUrl || isLegacySignalOrder(effectiveOrder)) && (
                    <div className="col-span-2 bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-amber-800 block">
                          Link público de pagamento restante — legado ({formatCurrency(remaining)})
                        </span>
                        <button
                          type="button"
                          onClick={handleRegenerateRemainingLink}
                          disabled={isGeneratingRemainingLink}
                          className="h-[32px] px-2.5 bg-white border border-slate-200 rounded-[8px] text-[11px] font-medium text-[#0F2C59] hover:bg-slate-100 shrink-0 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                        >
                          {isGeneratingRemainingLink ? "Atualizando..." : "Emitir / Atualizar link seguro"}
                        </button>
                      </div>
                      {effectiveOrder.remainingPaymentUrl && (
                        <div className="flex items-center justify-between gap-2">
                          <code className="text-[12px] font-mono text-slate-700 truncate">
                            {`${window.location.origin}${effectiveOrder.remainingPaymentUrl}`}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(`${window.location.origin}${effectiveOrder.remainingPaymentUrl}`);
                              orchestrator.dispatchEvent({
                                type: "FEEDBACK",
                                message: "Link de pagamento restante copiado!",
                                priority: "HIGH",
                                customerName: "",
                                productName: "",
                                companyId: (order.companyId || "madrinha") as any,
                                data: { success: true, title: "Link Copiado" },
                              });
                            }}
                            className="h-[34px] px-2.5 bg-white border border-slate-200 rounded-[8px] text-[12px] font-medium text-slate-700 hover:bg-slate-100 shrink-0 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy size={14} /> Copiar
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {!order.remainingPaymentUrl && remaining > 0 && order.paymentStatus !== "paid" && (
                    <div className="col-span-2 bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-[10px] p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-[#0F2C59]">
                          Pagamento integral Mercado Pago ({formatCurrency(remaining)})
                        </span>
                        <button
                          type="button"
                          onClick={handleGenerateFullMpLink}
                          disabled={isGeneratingMpLink}
                          className="h-[36px] px-3 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white rounded-[10px] text-[12px] font-medium shrink-0 cursor-pointer"
                        >
                          {isGeneratingMpLink ? "Gerando..." : generatedMpLink ? "Copiar / Atualizar link" : "Gerar link integral"}
                        </button>
                      </div>
                      {generatedMpLink && (
                        <div className="flex items-center justify-between gap-2 bg-white border border-[#D4AF37]/30 rounded-[8px] px-2.5 py-1.5">
                          <code className="text-[12px] font-mono text-[#1B2537] truncate">
                            {generatedMpLink}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(generatedMpLink);
                              orchestrator.dispatchEvent({
                                type: "FEEDBACK",
                                message: "Link de pagamento integral copiado!",
                                priority: "HIGH",
                                customerName: "",
                                productName: "",
                                companyId: (order.companyId || "madrinha") as any,
                                data: { success: true, title: "Link Copiado" },
                              });
                            }}
                            className="h-[32px] px-2.5 bg-[#F3ECDF] rounded-[8px] text-[12px] font-medium text-[#0F2C59] hover:bg-[#EAE0CC] shrink-0 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Copy size={14} /> Copiar
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* OBSERVAÇÕES SEPARADAS */}
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-3">
                <div className="space-y-3">
                  <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-200/75 pb-2 whitespace-nowrap">
                    Observações do pedido
                  </h2>
                  <div>
                    <label className="text-[12px] font-medium text-[#475569] block mb-1">
                      Observações comerciais <span className="font-normal text-[#64748B]">(visíveis ao cliente)</span>
                    </label>
                    <textarea
                      value={observations}
                      onChange={(e) => setObservations(e.target.value)}
                      placeholder="Condições combinadas ou recados destinados ao cliente..."
                      className="admin-form-textarea w-full min-h-[78px] text-[13px]"
                    />
                  </div>
                  <div>
                    <label className="text-[12px] font-medium text-[#0F2C59] block mb-1">
                      Observações internas <span className="font-normal text-[#64748B]">(apenas Admin / Produção)</span>
                    </label>
                    <textarea
                      value={internalObservations}
                      onChange={(e) => setInternalObservations(e.target.value)}
                      placeholder="Instruções de produção, fornecedor, lote ou equipe..."
                      className="admin-form-textarea w-full min-h-[78px] text-[13px]"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={isSaving}
                    className="h-[38px] px-4 bg-[#0F2C59] hover:bg-[#163B75] text-white rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Save size={16} />
                    <span>{isSaving ? "Salvando..." : "Salvar notas"}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* ANÁLISE DE MATERIAIS, REPOSIÇÃO E CAPACIDADE REAL */}
            <OrderMaterialSummaryPanel
              evaluation={materialEvaluation}
              variant="full"
              onNavigateToProduction={() => setActiveTab("producao")}
            />

            {/* PERSONALIZAÇÃO */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-200/75 pb-2 whitespace-nowrap">
                Personalização
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[13px]">
                <div>
                  <span className="text-[12px] text-[#64748B] block mb-0.5">Nome para personalização</span>
                  <p className="font-medium text-[#1E293B]">{order.customizationName || "--"}</p>
                </div>
                <div>
                  <span className="text-[12px] text-[#64748B] block mb-0.5">Tema</span>
                  <p className="font-medium text-[#1E293B]">{order.customizationTheme || "--"}</p>
                </div>
                <div>
                  <span className="text-[12px] text-[#64748B] block mb-0.5">Cores</span>
                  <p className="font-medium text-[#1E293B]">{order.customizationColors || "--"}</p>
                </div>
                <div>
                  <span className="text-[12px] text-[#64748B] block mb-0.5">Texto da arte</span>
                  <p className="font-medium text-[#1E293B]">{order.customizationArtText || "--"}</p>
                </div>
                <div>
                  <span className="text-[12px] text-[#64748B] block mb-0.5">Data do evento</span>
                  <p className="font-medium text-[#1E293B] tabular-nums">
                    {formatSafeISODate(order.customizationEventDate, "--")}
                  </p>
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <span className="text-[12px] text-[#64748B] block mb-1">Observações da personalização</span>
                  <p className="text-[13px] text-[#334155] bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3 whitespace-pre-wrap">
                    {order.customizationNotes || "Sem observações adicionais para personalização."}
                  </p>
                </div>
              </div>
            </div>

            {/* TIMELINE DO PEDIDO */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="border-b border-slate-200/75 pb-2 flex items-center justify-between">
                <h2 className="text-[16px] font-semibold text-[#1E293B] flex items-center gap-2 whitespace-nowrap">
                  <Activity size={16} className="text-[#0F2C59]" />
                  <span>Linha do tempo do pedido</span>
                </h2>
              </div>

              <div className="relative pl-3 space-y-3 before:absolute before:inset-y-0 before:left-[15px] before:w-0.5 before:bg-slate-200">
                {timelineEvents.map((event) => (
                  <div key={event.id} className="relative flex gap-3 text-[13px]">
                    <div className="w-2.5 h-2.5 rounded-full bg-[#0F2C59] border-2 border-white shrink-0 mt-1 z-10 -ml-1" />
                    <div>
                      <p className="font-medium text-[#1E293B]">{event.description}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[12px] text-[#64748B]">
                        <span className="tabular-nums">{formatTimelineDate(event.date)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{event.time}</span>
                        <span aria-hidden="true">·</span>
                        <span>{event.user}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB: CLIENTE */}
        {activeTab === "cliente" && (
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4 animate-in fade-in duration-150">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 pb-2">
              <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                Dados cadastrais do cliente
              </h2>
              <button
                type="button"
                onClick={handleWhatsApp}
                className="h-[38px] px-3.5 inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/80 rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer"
              >
                <MessageSquare size={16} />
                <span>WhatsApp</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[13px]">
              <div>
                <span className="text-[12px] text-[#64748B] block mb-0.5">Nome completo</span>
                <p className="font-medium text-[#1E293B]">{order.customerName}</p>
              </div>
              <div>
                <span className="text-[12px] text-[#64748B] block mb-0.5">CPF / CNPJ</span>
                <p className="font-medium text-[#1E293B] tabular-nums">
                  {order.customerCpfCnpj ? formatCPFOrCNPJ(order.customerCpfCnpj) : "Não cadastrado"}
                </p>
              </div>
              <div>
                <span className="text-[12px] text-[#64748B] block mb-0.5">Telefone de contato</span>
                <p className="font-medium text-[#1E293B] tabular-nums">
                  {order.contact ? formatPhone(order.contact) : "Não informado"}
                </p>
              </div>
              <div>
                <span className="text-[12px] text-[#64748B] block mb-0.5">E-mail</span>
                <p className="font-medium text-[#1E293B]">{order.customerEmail || "Não cadastrado"}</p>
              </div>
              <div className="md:col-span-2">
                <span className="text-[12px] text-[#64748B] block mb-1">Endereço de entrega</span>
                <div className="bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3 flex items-center justify-between gap-3">
                  <p className="font-medium text-[#334155]">
                    {order.customerAddress || order.address || "Sem endereço (Retirada no ateliê)"}
                  </p>
                  {(order.customerAddress || order.address) && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(order.customerAddress || order.address || "");
                        orchestrator.dispatchEvent({
                          type: "FEEDBACK",
                          message: "Endereço copiado para a área de transferência!",
                          priority: "HIGH",
                          customerName: "",
                          productName: "",
                          companyId: (order.companyId || "madrinha") as any,
                          data: { success: true, title: "Sucesso" },
                        });
                      }}
                      className="h-[34px] w-[34px] hover:bg-slate-200/60 rounded-[8px] text-[#64748B] hover:text-[#1E293B] shrink-0 inline-flex items-center justify-center transition-colors cursor-pointer"
                      title="Copiar endereço"
                    >
                      <Copy size={16} />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB: PRODUTOS */}
        {activeTab === "produtos" && (
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4 animate-in fade-in duration-150">
            <div className="border-b border-slate-200/75 pb-2">
              <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                Itens e detalhes do pedido
              </h2>
            </div>

            {items.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-[#64748B]">
                Nenhum produto adicionado neste pedido.
              </p>
            ) : (
              <>
                {/* Mobile Card View */}
                <div className="space-y-3 md:hidden">
                  {items.map((item, idx) => {
                    const totals = computeOrderItemTotals(item);
                    const price = totals.baseUnitPrice;
                    const qty = totals.itemQty;
                    return (
                      <div key={idx} className="rounded-[10px] border border-slate-200/80 bg-white p-3 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <div className="w-10 h-10 rounded-[10px] bg-slate-50 border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center">
                            {item.image ? (
                              <img src={item.image} alt={item.product_name} className="w-full h-full object-cover" />
                            ) : (
                              <Package size={16} className="text-[#94A3B8]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-[13px] font-semibold text-[#1E293B]">{item.product_name}</p>
                            {isServiceProduct(item) && (
                              <span className="inline-flex items-center mt-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/60 text-[10px] font-semibold text-[#0F2C59]">
                                Serviço · Produto do cliente
                              </span>
                            )}
                            {Array.isArray(item.selectedVariationDetails) && item.selectedVariationDetails.length > 0 ? (
                              <div className="mt-1 space-y-0.5 text-[11px] text-[#475569]">
                                {item.selectedVariationDetails.map((d: any, dIdx: number) => (
                                  <p key={`${d.variationId || d.variationName || dIdx}-${dIdx}`}>
                                    <span className="font-medium text-[#1E293B]">{d.variationName || d.groupName}:</span>{" "}
                                    {d.optionName}
                                    {d.description ? ` (${d.description})` : ""}
                                    {d.unit && d.unit !== "nenhuma" ? ` [${d.unit}]` : ""}
                                  </p>
                                ))}
                              </div>
                            ) : item.selectedVariation ? (
                              <p className="text-[11px] text-[#64748B] mt-0.5">{item.selectedVariation}</p>
                            ) : null}
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-[12px] text-[#64748B] tabular-nums">
                              <span>Qtd: <strong className="text-[#1E293B]">{qty}</strong></span>
                              <span>·</span>
                              <span>Unit.: {formatCurrency(price)}</span>
                              <span>·</span>
                              <span className="font-semibold text-[#1E293B]">Total: {formatCurrency(totals.totalItem)}</span>
                            </div>
                          </div>
                        </div>
                        {isServiceProduct(item) && (() => {
                          const srvLines = formatServicePersonalizationLines(item);
                          if (srvLines.length === 0) return null;
                          return (
                            <div className="pt-1.5 border-t border-[#D4AF37]/25 space-y-0.5 text-[11px] text-[#0F2C59] bg-[#FCF9F3] rounded-md p-2">
                              {srvLines.map((line, sIdx) => (
                                <p key={`ms-${sIdx}`} className="break-words">{line}</p>
                              ))}
                            </div>
                          );
                        })()}
                        {totals.selectedAddons.length > 0 && (
                          <div className="pt-1.5 border-t border-slate-100 space-y-0.5 text-[12px]">
                            {totals.selectedAddons.map((addon) => (
                              <p key={addon.addonId} className="text-[#0F2C59] flex items-center justify-between gap-2">
                                <span>+ {addon.quantity > 1 ? `${addon.quantity}x ` : ""}{addon.name}</span>
                                <span className="font-medium text-emerald-700 tabular-nums">{formatCurrency(addon.totalPrice)}</span>
                              </p>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table View */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200/80">
                        <th className="pb-2 text-[12px] font-medium text-[#64748B]">Produto</th>
                        <th className="pb-2 text-[12px] font-medium text-[#64748B] text-center">Qtd</th>
                        <th className="pb-2 text-[12px] font-medium text-[#64748B] text-right">Valor un.</th>
                        <th className="pb-2 text-[12px] font-medium text-[#64748B] text-right">Subtotal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[13px]">
                      {items.map((item, idx) => {
                        const totals = computeOrderItemTotals(item);
                        const price = totals.baseUnitPrice;
                        const qty = totals.itemQty;
                        return (
                          <tr key={idx} className="hover:bg-slate-50/60 align-top">
                            <td className="py-2.5 pr-3">
                              <div className="flex items-start gap-2.5">
                                <div className="w-9 h-9 rounded-[10px] bg-slate-50 border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center">
                                  {item.image ? (
                                    <img src={item.image} alt={item.product_name} className="w-full h-full object-cover" />
                                  ) : (
                                    <Package size={16} className="text-[#94A3B8]" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-semibold text-[#1E293B]">{item.product_name}</p>
                                  {isServiceProduct(item) && (
                                    <span className="inline-flex items-center mt-0.5 mr-1.5 px-1.5 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/60 text-[10px] font-semibold text-[#0F2C59]">
                                      Serviço · Produto do cliente
                                    </span>
                                  )}
                                  {item.appliedWholesaleTierLabel && (
                                    <span className="inline-block mt-0.5 px-2 py-0.5 rounded-[8px] bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-medium">
                                      Faixa: {item.appliedWholesaleTierLabel}
                                    </span>
                                  )}
                                  {Array.isArray(item.selectedVariationDetails) && item.selectedVariationDetails.length > 0 ? (
                                    <div className="mt-1 space-y-0.5 text-[12px] text-[#475569]">
                                      {item.selectedVariationDetails.map((d: any, dIdx: number) => (
                                        <p key={`${d.variationId || d.variationName || dIdx}-${dIdx}`}>
                                          <span className="font-medium text-[#1E293B]">{d.variationName || d.groupName}:</span>{" "}
                                          {d.optionName}
                                          {d.description ? ` (${d.description})` : ""}
                                          {d.unit && d.unit !== "nenhuma" ? ` [${d.unit}]` : ""}
                                        </p>
                                      ))}
                                    </div>
                                  ) : item.selectedVariation ? (
                                    <p className="text-[12px] text-[#64748B] mt-0.5">{item.selectedVariation}</p>
                                  ) : null}
                                  {isServiceProduct(item) && (() => {
                                    const srvLines = formatServicePersonalizationLines(item);
                                    if (srvLines.length === 0) return null;
                                    return (
                                      <div className="mt-1.5 p-2 rounded-[8px] bg-[#FCF9F3] border border-[#D4AF37]/30 space-y-0.5 text-[12px] text-[#0F2C59]">
                                        {srvLines.map((line, sIdx) => (
                                          <p key={`ds-${sIdx}`} className="break-words">{line}</p>
                                        ))}
                                      </div>
                                    );
                                  })()}
                                  {totals.selectedAddons.length > 0 && (
                                    <div className="mt-1 space-y-0.5">
                                      {totals.selectedAddons.map((addon) => (
                                        <p key={addon.addonId} className="text-[12px] text-[#0F2C59] flex flex-wrap items-center gap-1.5">
                                          <span>
                                            + {addon.quantity > 1 ? `${addon.quantity}x ` : ""}
                                            {addon.name}
                                            {typeof addon.appliedUnitCount === "number" &&
                                            addon.appliedUnitCount < qty
                                              ? ` (${addon.appliedUnitCount}/${qty} un.)`
                                              : ""}
                                          </span>
                                          <span className="text-[11px] text-[#64748B]">
                                            ({addon.sourceType === "stock" ? "Físico" : "Serviço"} ·{" "}
                                            {getAddonChargeModeLabel(addon.chargeMode, true)})
                                          </span>
                                          <span className="font-semibold text-emerald-700 tabular-nums">
                                            {formatCurrency(addon.totalPrice)}
                                          </span>
                                        </p>
                                      ))}
                                    </div>
                                  )}
                                  {Array.isArray(item.personalizationList) && item.personalizationList.length > 0 && (
                                    <div className="mt-1.5 p-2 rounded-[8px] bg-[#FCF9F3] border border-[#D4AF37]/30 space-y-0.5">
                                      <p className="text-[11px] font-semibold text-[#0F2C59]">
                                        Personalizações ({item.personalizationList.length} / {qty})
                                      </p>
                                      <ol className="text-[12px] text-[#1B2537] pl-4 list-decimal space-y-0.5">
                                        {item.personalizationList.map((entry: string, pIdx: number) => (
                                          <li key={pIdx} className="break-words">{entry}</li>
                                        ))}
                                      </ol>
                                    </div>
                                  )}
                                  {item.personalizationValues &&
                                    typeof item.personalizationValues === "object" &&
                                    Object.keys(item.personalizationValues).length > 0 &&
                                    (() => {
                                      const prod = products.find(
                                        (p) =>
                                          p.id === item.productId ||
                                          p.id === item.id ||
                                          (item.code && p.code === item.code)
                                      );
                                      return (
                                        <div className="mt-1.5 space-y-1">
                                          {Object.entries(item.personalizationValues).map(([key, rawVal]) => {
                                            const val = String(rawVal || "").trim();
                                            if (!val) return null;
                                            const field = (prod?.personalizationSettings || item.personalizationSettings)?.find(
                                              (s: any) => s.id === key
                                            );
                                            const label = field?.label || key;
                                            const parts = val.split(",").map((p) => p.trim()).filter(Boolean);
                                            const isImageField =
                                              field?.type === "image" || parts.some(isPersonalizationImageRef);
                                            if (isImageField) {
                                              return (
                                                <div key={key} className="flex flex-wrap items-center gap-1.5">
                                                  <span className="text-[12px] font-medium text-[#64748B]">
                                                    {label}:
                                                  </span>
                                                  {parts.map((url, imgIdx) => (
                                                    <PersonalizationImagePreview
                                                      key={imgIdx}
                                                      refValue={url}
                                                      alt={`Referência ${imgIdx + 1}`}
                                                      isAdmin={true}
                                                      asLink
                                                      linkClassName="w-10 h-10 rounded-[8px] border border-[#D4AF37]/30 overflow-hidden block bg-white hover:scale-105 transition-transform"
                                                      className="w-full h-full object-cover"
                                                    />
                                                  ))}
                                                </div>
                                              );
                                            }
                                            return (
                                              <p key={key} className="text-[12px] text-[#334155]">
                                                <span className="font-medium text-[#64748B] mr-1">{label}:</span>
                                                {val}
                                              </p>
                                            );
                                          })}
                                        </div>
                                      );
                                    })()}
                                  {Array.isArray(item.multiPersonalizations) &&
                                    item.multiPersonalizations.length > 0 &&
                                    (() => {
                                      const mpUnits = ensureOrderItemUnits(
                                        item.personalizationUnits,
                                        qty,
                                        item
                                      );
                                      const mpSummary = computeMultiPersonalizationSummary(
                                        item.multiPersonalizations,
                                        mpUnits
                                      );
                                      return (
                                        <div className="mt-2 rounded-lg border border-[#D4AF37]/40 bg-[#FCF9F3] p-2 space-y-1.5">
                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#0F2C59]">
                                              Múltiplas Personalizações ({mpUnits.length} un. ·{" "}
                                              {item.multiPersonalizations.length} col.)
                                            </span>
                                            <span
                                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                                mpSummary.isComplete
                                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                                  : "bg-amber-50 text-amber-800 border border-amber-300"
                                              }`}
                                            >
                                              {mpSummary.totalFilled}/{mpSummary.totalExpected}
                                              {mpSummary.isComplete ? " completo" : " pendente"}
                                            </span>
                                          </div>
                                          <div className="overflow-x-auto">
                                            <table className="w-full text-[10px] border-collapse">
                                              <thead>
                                                <tr className="bg-[#F3ECDF] text-[#0F2C59]">
                                                  <th className="px-1.5 py-1 text-left font-bold border border-[#D4AF37]/25">
                                                    #
                                                  </th>
                                                  {item.multiPersonalizations.map((def: any) => (
                                                    <th
                                                      key={def.id}
                                                      className="px-1.5 py-1 text-left font-bold border border-[#D4AF37]/25 whitespace-nowrap"
                                                    >
                                                      {def.label}
                                                    </th>
                                                  ))}
                                                </tr>
                                              </thead>
                                              <tbody>
                                                {mpUnits.map((u) => (
                                                  <tr key={u.id} className="bg-white">
                                                    <td className="px-1.5 py-1 font-bold text-[#0F2C59] border border-gray-200 whitespace-nowrap">
                                                      #{u.unitIndex}
                                                      {u.color ? ` · ${u.color}` : ""}
                                                    </td>
                                                    {item.multiPersonalizations.map((def: any) => {
                                                      const resolved = resolveUnitPersonalizationValue(
                                                        def,
                                                        u.id
                                                      );
                                                      if (!resolved.applied) {
                                                        return (
                                                          <td
                                                            key={def.id}
                                                            className="px-1.5 py-1 border border-gray-200 text-gray-400"
                                                          >
                                                            —
                                                          </td>
                                                        );
                                                      }
                                                      if (def.kind === "addon") {
                                                        return (
                                                          <td
                                                            key={def.id}
                                                            className="px-1.5 py-1 border border-gray-200 font-semibold text-emerald-700"
                                                          >
                                                            ✓ Aplicado
                                                          </td>
                                                        );
                                                      }
                                                      if (def.fieldType === "image") {
                                                        const refVal =
                                                          resolved.fileRef || resolved.fileUrl;
                                                        return (
                                                          <td
                                                            key={def.id}
                                                            className="px-1.5 py-1 border border-gray-200"
                                                          >
                                                            {refVal ? (
                                                              <div className="flex items-center gap-1">
                                                                <PersonalizationImagePreview
                                                                  refValue={refVal}
                                                                  alt={resolved.fileName || def.label}
                                                                  isAdmin={true}
                                                                  asLink
                                                                  linkClassName="admin-checkerboard-bg w-6 h-6 rounded border border-[#D4AF37]/40 overflow-hidden block shrink-0"
                                                                  className="w-full h-full object-contain"
                                                                />
                                                                <span className="truncate max-w-[90px] text-[#1B2537]">
                                                                  {resolved.fileName || "Arquivo"}
                                                                </span>
                                                              </div>
                                                            ) : (
                                                              <span className="text-amber-700 font-semibold">
                                                                Pendente
                                                              </span>
                                                            )}
                                                          </td>
                                                        );
                                                      }
                                                      return (
                                                        <td
                                                          key={def.id}
                                                          className="px-1.5 py-1 border border-gray-200 text-[#1B2537]"
                                                        >
                                                          {resolved.text || (
                                                            <span className="text-amber-700 font-semibold">
                                                              Pendente
                                                            </span>
                                                          )}
                                                        </td>
                                                      );
                                                    })}
                                                  </tr>
                                                ))}
                                              </tbody>
                                            </table>
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  {item.observations && (
                                    <p className="text-[12px] text-amber-700 mt-0.5">Obs: {item.observations}</p>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 text-center">
                              <span className="inline-block px-2 py-0.5 bg-slate-100 rounded-[8px] font-semibold text-[12px] text-[#1E293B] tabular-nums">
                                {qty}
                              </span>
                            </td>
                            <td className="py-2.5 text-right font-medium text-[#64748B] tabular-nums">
                              {formatCurrency(price)}
                            </td>
                            <td className="py-2.5 text-right font-semibold text-[#1E293B] tabular-nums">
                              {formatCurrency(totals.totalItem)}
                              {totals.addonsTotal > 0 && (
                                <span className="block text-[11px] font-normal text-emerald-700">
                                  +{formatCurrency(totals.addonsTotal)} adic.
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {(order.giftName || order.giftTheme || order.giftColors) && (
              <div className="bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3 space-y-2">
                <h3 className="text-[13px] font-semibold text-[#334155]">Informações de personalização</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[13px]">
                  {order.giftName && (
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Nome</span>
                      <span className="font-medium text-[#1E293B]">{order.giftName}</span>
                    </div>
                  )}
                  {order.giftTheme && (
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Tema</span>
                      <span className="font-medium text-[#1E293B]">{order.giftTheme}</span>
                    </div>
                  )}
                  {order.giftColors && (
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Cores</span>
                      <span className="font-medium text-[#1E293B]">{order.giftColors}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
            {hasChecklistUnits && (
              <div className="pt-2 border-t border-slate-200/75">
                <OrderUnitChecklist
                  order={effectiveOrder}
                  onOrderUpdated={handleChecklistOrderUpdated}
                />
              </div>
            )}
          </div>
        )}

        {/* TAB: FINANCEIRO */}
        {activeTab === "financeiro" && (
          <div className="space-y-4 animate-in fade-in duration-150">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* FLUXO DE PAGAMENTO */}
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-200/75 pb-2 whitespace-nowrap">
                    Resumo do faturamento
                  </h2>
                  {order.operationType === "investment" && (
                    <div className="bg-purple-50 border border-purple-200/80 rounded-[10px] p-3 text-[12px] text-purple-900 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">Operação de investimento</span>
                        <span className="text-[11px] bg-purple-100 text-purple-900 font-medium px-2 py-0.5 rounded-[8px]">
                          Sem receita em caixa
                        </span>
                      </div>
                      <p className="text-purple-800 leading-snug">
                        O valor deste pedido representa o valor comercial de referência dos produtos investidos.
                      </p>
                    </div>
                  )}

                  <div className="space-y-2 text-[13px]">
                    <div className="flex justify-between items-center pb-1.5 border-b border-slate-100">
                      <span className="text-[#64748B]">Subtotal</span>
                      <span className="font-medium text-[#1E293B] tabular-nums">{formatCurrency(subtotal)}</span>
                    </div>
                    {discount > 0 && (
                      <div className="flex justify-between items-center pb-1.5 border-b border-slate-100 text-rose-600">
                        <span>Desconto</span>
                        <span className="font-medium tabular-nums">-{formatCurrency(discount)}</span>
                      </div>
                    )}
                    {order.deliveryType !== "retirada" && shipping > 0 && (
                      <div className="flex justify-between items-center pb-1.5 border-b border-slate-100">
                        <span className="text-[#64748B]">Frete</span>
                        <span className="font-medium text-[#1E293B] tabular-nums">{formatCurrency(shipping)}</span>
                      </div>
                    )}
                    {order.deliveryType === "retirada" && pickupFee > 0 && (
                      <div className="flex justify-between items-center pb-1.5 border-b border-slate-100 text-amber-700">
                        <span>
                          Taxa de retirada
                          {(order as any).pickupHolidayName
                            ? ` (${(order as any).pickupHolidayName})`
                            : " (Fim de semana/feriado)"}
                        </span>
                        <span className="font-medium tabular-nums">+{formatCurrency(pickupFee)}</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center pt-1 text-[14px]">
                      <span className="font-semibold text-[#1E293B]">
                        {order.operationType === "investment" ? "Valor comercial ref." : "Valor da compra atual"}
                      </span>
                      <span className="font-semibold text-[#1E293B] tabular-nums">{formatCurrency(total)}</span>
                    </div>
                    {Number(order.pendingBalanceAmount || 0) > 0 && (
                      <>
                        <div className="flex justify-between items-center pt-1 text-[13px] text-[#D90429]">
                          <span className="font-medium">
                            Pendências anteriores ({order.pendingBalanceSettlementStatus === "settled" ? "quitadas" : "em aberto"})
                          </span>
                          <span className="font-semibold tabular-nums">
                            +{formatCurrency(Number(order.pendingBalanceAmount || 0))}
                          </span>
                        </div>
                        <div className="flex justify-between items-center pt-1 text-[14px] border-t border-slate-100">
                          <span className="font-semibold text-[#0F2C59]">Total consolidado (Mercado Pago)</span>
                          <span className="font-bold text-[#0F2C59] tabular-nums">
                            {formatCurrency(
                              Number(order.consolidatedTotal ?? (total + Number(order.pendingBalanceAmount || 0)))
                            )}
                          </span>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-[13px] pt-2 border-t border-slate-100">
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Total quitado</span>
                      <span className="font-semibold text-emerald-700 tabular-nums">{formatCurrency(paid)}</span>
                      {barterPaid > 0 && (
                        <div className="text-[12px] text-[#64748B] mt-0.5 space-y-0.5">
                          {cashPaid > 0 && <span>Em caixa: {formatCurrency(cashPaid)}</span>}
                          <span className="text-amber-700 font-medium block">
                            Permuta: {formatCurrency(barterPaid)}
                          </span>
                        </div>
                      )}
                    </div>
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Saldo restante</span>
                      <span className="font-semibold text-amber-700 tabular-nums">{formatCurrency(remaining)}</span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                    <div>
                      <span className="text-[12px] text-[#64748B] block">Método oficial</span>
                      <span className="font-medium text-[#1E293B]">
                        {effectiveOrder.paymentStatus === "paid"
                          ? resolvePaymentMethodLabelPT(effectiveOrder.paymentMethod, "Mercado Pago (Integral)")
                          : "Mercado Pago (Pagamento integral)"}
                      </span>
                    </div>
                    {remaining > 0.01 &&
                      effectiveOrder.paymentStatus !== "paid" &&
                      effectiveOrder.status !== "cancelled" &&
                      effectiveOrder.status !== "quote" &&
                      effectiveOrder.operationType !== "investment" && (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setShowPixPanel((prev) => !prev)}
                            className="h-[38px] px-3.5 bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/50 text-[#0F2C59] rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                          >
                            <QrCode size={16} className="text-[#A88334]" />
                            <span>{showPixPanel ? "Ocultar QR Code PIX" : "Gerar QR Code PIX"}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleGenerateFullMpLink}
                            disabled={isGeneratingMpLink}
                            className="h-[38px] px-3.5 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                          >
                            {isGeneratingMpLink ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={16} />}
                            <span>
                              {isGeneratingMpLink
                                ? "Gerando..."
                                : generatedMpLink
                                  ? "Atualizar link Mercado Pago"
                                  : paid > 0
                                    ? `Cobrar restante (${formatCurrency(remaining)})`
                                    : `Gerar link integral (${formatCurrency(remaining)})`}
                            </span>
                          </button>
                        </div>
                      )}
                  </div>
                  {showPixPanel && remaining > 0.01 && effectiveOrder.paymentStatus !== "paid" && (
                    <OrderPixPaymentPanel
                      orderId={effectiveOrder.id}
                      orderCode={effectiveOrder.code}
                      isAdmin
                      onChargeUpdated={(next) => {
                        if (!next.available || !next.qrCode) return;
                        setLivePatch((prev) => ({
                          ...prev,
                          mpPixPaymentId: next.paymentId || prev.mpPixPaymentId,
                          mpPixQrCode: next.qrCode || prev.mpPixQrCode,
                          mpPixAmount: typeof next.amount === "number" ? next.amount : prev.mpPixAmount,
                          mpPixExpiresAt: next.expiresAt || prev.mpPixExpiresAt,
                          mpPixStatus: next.pixStatus || prev.mpPixStatus,
                        }));
                      }}
                      onPaymentApproved={(res) => {
                        setLivePatch((prev) => ({
                          ...prev,
                          paymentStatus: "paid",
                          paidAmount: Number(res.amount ?? effectiveOrder.total ?? prev.paidAmount ?? 0),
                          remainingAmount: 0,
                          mpPixStatus: "approved",
                        }));
                        appToast("Pagamento PIX confirmado pelo Mercado Pago!", "success");
                      }}
                    />
                  )}
                  {generatedMpLink && remaining > 0.01 && effectiveOrder.paymentStatus !== "paid" && (
                    <div className="flex items-center justify-between gap-2 bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-[8px] px-2.5 py-1.5">
                      <code className="text-[12px] font-mono text-[#1B2537] truncate">
                        {generatedMpLink}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(generatedMpLink);
                          appToast("Link do Mercado Pago copiado!", "success");
                        }}
                        className="h-[30px] px-2.5 bg-white border border-[#D4AF37]/35 rounded-[7px] text-[12px] font-medium text-[#0F2C59] hover:bg-[#F3ECDF] shrink-0 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Copy size={13} /> Copiar
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* LUCRATIVIDADE */}
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
                <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-200/75 pb-2 whitespace-nowrap">
                  Auditoria de lucratividade
                </h2>

                <div className="grid grid-cols-2 gap-3 text-[13px]">
                  <div className="bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3">
                    <span className="text-[12px] text-[#64748B] block">
                      {order.operationType === "investment" ? "Valor comercial ref." : "Receita bruta"}
                    </span>
                    <span className="text-[15px] font-semibold text-[#1E293B] tabular-nums">
                      {formatCurrency(total)}
                    </span>
                    {order.operationType === "investment" && (
                      <span className="text-[11px] text-purple-700 font-medium block mt-0.5">
                        Sem receita financeira
                      </span>
                    )}
                  </div>
                  <div className="bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3">
                    <span className="text-[12px] text-[#64748B] block">Custo de insumos</span>
                    <span className="text-[15px] font-semibold text-rose-600 tabular-nums">
                      {formatCurrency(costTotal)}
                    </span>
                  </div>
                  <div className="bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3">
                    <span className="text-[12px] text-[#64748B] block">Margem bruta %</span>
                    <span className="text-[15px] font-semibold text-emerald-700 tabular-nums">
                      {formatPercentBR(margin, 1)}
                    </span>
                  </div>
                  <div className="bg-slate-50/75 border border-slate-200/80 rounded-[10px] p-3">
                    <span className="text-[12px] text-[#64748B] block">Lucro líquido est.</span>
                    <span className="text-[15px] font-semibold text-emerald-700 tabular-nums">
                      {formatCurrency(profit)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* HISTÓRICO DE PAGAMENTOS */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="flex justify-between items-center border-b border-slate-200/75 pb-2">
                <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                  Histórico de pagamentos
                </h2>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 text-[#64748B] font-medium text-[12px]">
                      <th className="py-2 pr-3">Data</th>
                      <th className="py-2 pr-3">Forma de pagamento</th>
                      <th className="py-2 text-right">Valor</th>
                      <th className="py-2 pl-4">Observação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[#334155]">
                    {paymentsList.map((pay, idx) => {
                      const isBarter =
                        pay.method === "barter" || asString(pay.method).toLowerCase() === "permuta";
                      return (
                        <tr key={pay.id || idx} className="hover:bg-slate-50/60 transition-colors">
                          <td className="py-2.5 pr-3 font-medium tabular-nums">
                            {formatSafeISODate(pay.date, "--")}
                          </td>
                          <td className="py-2.5 pr-3">
                            {isBarter ? (
                              <div className="space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-[8px] bg-amber-100 text-amber-800 border border-amber-200">
                                    Permuta
                                  </span>
                                  <span className="font-semibold text-[#1E293B] tabular-nums">
                                    {formatCurrency(pay.amount)}
                                  </span>
                                </div>
                                {pay.description && (
                                  <p className="text-[12px] text-amber-900">{pay.description}</p>
                                )}
                              </div>
                            ) : (
                              <span className="font-medium">{resolvePaymentMethodLabelPT(pay.method)}</span>
                            )}
                          </td>
                          <td
                            className={`py-2.5 text-right font-semibold tabular-nums ${
                              isBarter ? "text-amber-700" : "text-emerald-700"
                            }`}
                          >
                            {formatCurrency(pay.amount)}
                          </td>
                          <td className="py-2.5 pl-4 text-[#64748B] max-w-xs truncate" title={pay.notes}>
                            {pay.notes || "--"}
                          </td>
                        </tr>
                      );
                    })}
                    {paymentsList.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-[#64748B]">
                          Nenhum pagamento registrado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB: PRODUÇÃO */}
        {activeTab === "producao" && (
          <div className="w-full space-y-3 animate-in fade-in duration-150">
            {hasChecklistUnits && (
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
                <OrderUnitChecklist
                  order={effectiveOrder}
                  onOrderUpdated={handleChecklistOrderUpdated}
                />
              </div>
            )}
            <OrderProductionSheet
              order={effectiveOrder}
              products={safeProducts}
              insumos={safeInsumos}
              equipments={equipments}
              addons={allAddons}
              currentUserLabel={displayName || "Administrador"}
              onOrderUpdated={(patch) => {
                setLivePatch((prev) => ({ ...prev, ...patch }));
              }}
            />
            <OrderLossesPanel
              order={effectiveOrder}
              insumos={safeInsumos}
              equipments={equipments}
              initialShowForm={openLossFormRequested}
            />
          </div>
        )}

        {/* TAB: ARQUIVOS */}
        {activeTab === "arquivos" && (
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4 animate-in fade-in duration-150 text-[13px]">
            <div className="border-b border-slate-200/75 pb-2 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                Documentação e anexos
              </h2>
              <span className="text-[12px] text-[#64748B]">Arquivos anexados</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="p-3 border border-slate-200/80 rounded-[10px] bg-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] bg-[#FAF8F5] border border-[#DFD2BA] flex items-center justify-center text-[#0F2C59] shrink-0">
                    <FileText size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-[#1E293B] truncate">Orçamento A4</p>
                    <p className="text-[12px] text-[#64748B] truncate">Proposta comercial sem valor fiscal</p>
                  </div>
                </div>
                {onPrintQuote ? (
                  <button
                    type="button"
                    data-order-file-action="quote-a4"
                    onClick={() => onPrintQuote(order)}
                    className="h-[36px] w-[36px] hover:bg-slate-100 rounded-[10px] text-[#0F2C59] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    title="Abrir Orçamento A4"
                    aria-label="Abrir Orçamento A4"
                  >
                    <Eye size={16} />
                  </button>
                ) : (
                  <span className="text-[12px] text-[#64748B]">Indisponível</span>
                )}
              </div>

              <div className="p-3 border border-slate-200/80 rounded-[10px] bg-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] bg-slate-50 border border-slate-200/80 flex items-center justify-center text-[#64748B] shrink-0">
                    <Printer size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-[#1E293B] truncate">Cupom 58 mm</p>
                    <p className="text-[12px] text-[#64748B] truncate">Resumo térmico contínuo 58 mm</p>
                  </div>
                </div>
                {onPrint ? (
                  <button
                    type="button"
                    data-order-file-action="coupon-58mm"
                    onClick={() => onPrint(order)}
                    className="h-[36px] w-[36px] hover:bg-slate-100 rounded-[10px] text-[#334155] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    title="Abrir Cupom 58 mm"
                    aria-label="Abrir Cupom 58 mm"
                  >
                    <Eye size={16} />
                  </button>
                ) : (
                  <span className="text-[12px] text-[#64748B]">Indisponível</span>
                )}
              </div>

              <div className="p-3 border border-slate-200/80 rounded-[10px] bg-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] bg-slate-50 border border-slate-200/80 flex items-center justify-center text-[#64748B] shrink-0">
                    <Tag size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-[#1E293B] truncate">Etiqueta A6</p>
                    <p className="text-[12px] text-[#64748B] truncate">Ficha de identificação 105 × 148 mm</p>
                  </div>
                </div>
                {onGenerateLabel ? (
                  <button
                    type="button"
                    data-order-file-action="label-58mm"
                    onClick={() => onGenerateLabel(order)}
                    className="h-[36px] w-[36px] hover:bg-slate-100 rounded-[10px] text-[#334155] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    title="Abrir Etiqueta A6"
                    aria-label="Abrir Etiqueta A6"
                  >
                    <Eye size={16} />
                  </button>
                ) : (
                  <span className="text-[12px] text-[#64748B]">Indisponível</span>
                )}
              </div>

              <div className="p-3 border border-slate-200/80 rounded-[10px] bg-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] bg-slate-50 border border-slate-200/80 flex items-center justify-center text-[#64748B] shrink-0">
                    <CreditCard size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-[#1E293B] truncate">Comprovante de pagamento</p>
                    <p className="text-[12px] text-[#64748B] truncate">Comprovante do PIX ou depósito</p>
                  </div>
                </div>
                <span className="text-[12px] text-[#64748B] shrink-0">Pendente</span>
              </div>

              <div className="p-3 border border-slate-200/80 rounded-[10px] bg-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-[10px] bg-slate-50 border border-slate-200/80 flex items-center justify-center text-[#64748B] shrink-0">
                    <Paperclip size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="font-medium text-[#1E293B] truncate">Fotos da produção</p>
                    <p className="text-[12px] text-[#64748B] truncate">
                      {order.photos?.length || 0} fotos anexadas
                    </p>
                  </div>
                </div>
                <span className="text-[12px] text-[#64748B] shrink-0">--</span>
              </div>
            </div>

            <div className="border border-dashed border-slate-300 rounded-[12px] p-4 flex flex-col items-center justify-center gap-1.5 bg-slate-50/60 hover:bg-slate-50 transition-colors cursor-pointer">
              <Upload size={16} className="text-[#0F2C59]" />
              <p className="text-[13px] font-medium text-[#1E293B]">Anexar novo arquivo</p>
              <p className="text-[12px] text-[#64748B]">Arraste comprovantes, fotos ou PDFs para cá</p>
            </div>
          </div>
        )}

        {/* TAB: HISTÓRICO */}
        {activeTab === "historico" && (
          <div className="space-y-4 animate-in fade-in duration-150">
            {/* HISTÓRICO DE REAGENDAMENTOS DE ENTREGA */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3 border border-[#D4AF37]/35">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 pb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CalendarClock size={17} className="text-[#A88334] shrink-0" />
                  <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
                    Histórico de reagendamentos
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {originalDeliveryLabel && (
                    <span className="text-[11.5px] text-[#64748B] tabular-nums">
                      Original (15 dias): <strong className="text-[#0F2C59]">{originalDeliveryLabel}</strong>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsRescheduleModalOpen(true)}
                    className="h-[34px] px-3 rounded-[9px] bg-[#0F2C59] hover:bg-[#163B75] text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <CalendarClock size={14} className="text-[#D4AF37]" />
                    <span>Reagendar entrega</span>
                  </button>
                </div>
              </div>

              {rescheduleHistory.length === 0 ? (
                <div className="text-[13px] text-[#64748B] bg-slate-50/80 border border-slate-200/75 rounded-[10px] p-3">
                  Nenhum reagendamento registrado. A previsão original de entrega permanece ativa ({activeDeliveryLabel}).
                </div>
              ) : (
                <div className="space-y-2.5">
                  {[...rescheduleHistory].reverse().map((entry, idx) => {
                    const parsedTs = safeParseDate(entry.changedAt);
                    const dateTimeLabel = parsedTs
                      ? parsedTs.toLocaleString("pt-BR", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : entry.changedAt || "—";
                    return (
                      <div
                        key={entry.id}
                        className="bg-[#FAF8F5] border border-[#D4AF37]/40 rounded-[10px] p-3 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-[6px] bg-[#0F2C59] text-[#D4AF37]">
                              #{rescheduleHistory.length - idx}
                            </span>
                            <span className="text-[13px] font-semibold text-[#0F2C59] tabular-nums">
                              {entry.previousDate ? formatDateKeyBR(entry.previousDate) : "—"} →{" "}
                              {formatDateKeyBR(entry.newDate)}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#64748B] tabular-nums">
                            {dateTimeLabel} ·{" "}
                            <strong className="text-[#1B2537]">{entry.changedBy}</strong>
                          </div>
                        </div>
                        <div className="bg-white border border-slate-200/80 rounded-[8px] px-2.5 py-2 text-[12.5px] text-[#1B2537]">
                          <span className="block text-[11px] font-medium text-[#64748B] mb-0.5">
                            Justificativa (uso interno)
                          </span>
                          <p className="whitespace-pre-wrap break-words">{entry.reason}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* HISTÓRICO DE ALTERAÇÕES (ADMIN E CLIENTE) */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/75 pb-2">
                <h2 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">
                  Histórico de alterações
                </h2>
                <span className="text-[12px] text-[#64748B]">
                  {asArray<OrderChangeLogEntry>(effectiveOrder.changeHistory).length} registro(s) · Versão atual{" "}
                  <strong className="text-[#0F2C59]">v{effectiveOrder.currentVersion || 1}</strong>
                </span>
              </div>

              {asArray<OrderChangeLogEntry>(effectiveOrder.changeHistory).length === 0 ? (
                <div className="text-[13px] text-[#64748B] bg-slate-50/80 border border-slate-200/75 rounded-[10px] p-3">
                  Nenhuma alteração registrada ainda para este pedido. Todas as edições feitas pelo Admin ou pelo Cliente pelo link de conferência serão preservadas aqui.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {[...asArray<OrderChangeLogEntry>(effectiveOrder.changeHistory)]
                    .reverse()
                    .map((entry) => {
                      const isCustomer = entry.actor === "customer";
                      const isAdminActor = entry.actor === "admin";
                      const actorBadgeLabel = isCustomer
                        ? "Cliente"
                        : isAdminActor
                          ? "Administrador"
                          : "Sistema";
                      const actorBadgeClass = isCustomer
                        ? "bg-[#FAF8F5] text-[#A88334] border-[#D4AF37]/45"
                        : isAdminActor
                          ? "bg-[#0F2C59]/10 text-[#0F2C59] border-[#0F2C59]/25"
                          : "bg-slate-100 text-slate-700 border-slate-200";
                      const parsedTs = safeParseDate(entry.timestamp);
                      const dateTimeLabel = parsedTs
                        ? parsedTs.toLocaleString("pt-BR", {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : entry.timestamp || "-";

                      return (
                        <div
                          key={entry.id}
                          className="bg-white border border-slate-200/85 rounded-[10px] p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span
                                className={`text-[11px] font-semibold px-2 py-0.5 rounded-[6px] border ${actorBadgeClass}`}
                              >
                                {actorBadgeLabel}
                              </span>
                              <span className="text-[13px] font-semibold text-[#1E293B]">
                                {entry.fieldLabel || entry.field}
                              </span>
                              {entry.version ? (
                                <span className="text-[11px] font-mono text-[#64748B] bg-slate-100 px-1.5 py-0.5 rounded-[6px]">
                                  v{entry.version}
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[12px] text-[#64748B] tabular-nums flex items-center gap-1.5">
                              <span>{dateTimeLabel}</span>
                              {(() => {
                                const resolvedActorName = resolveActorDisplayName(entry.actorName, {
                                  actorType: isCustomer ? "customer" : isAdminActor ? "admin" : "system",
                                  adminDirectory: adminUsers,
                                  customerName: effectiveOrder.customerName,
                                  fallback: isCustomer ? "Cliente" : isAdminActor ? "Administrador" : "Sistema",
                                });
                                return (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#334155] font-medium">{resolvedActorName}</span>
                                  </>
                                );
                              })()}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[12px]">
                            <div className="bg-slate-50/90 border border-slate-200/75 rounded-[8px] p-2">
                              <span className="block text-[11px] font-medium text-[#64748B] mb-0.5">
                                Informação anterior
                              </span>
                              <p className="text-[#334155] whitespace-pre-wrap break-words">
                                {entry.previousValue || "—"}
                              </p>
                            </div>
                            <div className="bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-[8px] p-2">
                              <span className="block text-[11px] font-medium text-[#A88334] mb-0.5">
                                Nova informação
                              </span>
                              <p className="text-[#0F2C59] font-medium whitespace-pre-wrap break-words">
                                {entry.newValue || "—"}
                              </p>
                            </div>
                          </div>

                          {entry.financialDelta && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] bg-slate-50 border border-slate-200/80 rounded-[8px] px-2.5 py-1.5">
                              <span className="font-medium text-[#334155]">
                                Alteração de valor: {formatCurrency(entry.financialDelta.previousTotal)} →{" "}
                                <strong className="text-[#0F2C59]">
                                  {formatCurrency(entry.financialDelta.newTotal)}
                                </strong>
                              </span>
                              <span
                                className={`font-semibold tabular-nums ${
                                  entry.financialDelta.difference > 0
                                    ? "text-emerald-700"
                                    : entry.financialDelta.difference < 0
                                      ? "text-rose-700"
                                      : "text-slate-600"
                                }`}
                              >
                                {entry.financialDelta.difference > 0 ? "+" : ""}
                                {formatCurrency(entry.financialDelta.difference)}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}
            </div>

            {/* VERSÕES PRESERVADAS DO PEDIDO */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 border-b border-slate-200/75 pb-2">
                <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                  Versões preservadas
                </h2>
                {loadingVersions && <Loader2 size={14} className="animate-spin text-[#64748B]" />}
              </div>

              {orderVersions.length === 0 ? (
                <p className="text-[12px] text-[#64748B]">
                  {loadingVersions
                    ? "Carregando versões salvas..."
                    : "As versões completas do pedido (da criação inicial até a confirmação final) aparecem aqui conforme forem registradas."}
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {orderVersions.map((ver) => {
                    const verDate = safeParseDate(ver.createdAt);
                    const verItemsCount = asArray<any>((ver.data as any)?.items).reduce<number>(
                      (acc, it) => acc + asNumber(it?.quantity, 0),
                      0
                    );
                    const verTotal = asNumber((ver.data as any)?.total, 0);
                    return (
                      <div
                        key={ver.id}
                        className="bg-white border border-slate-200/80 rounded-[10px] p-2.5 text-[12px] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F2C59]">Versão {ver.version}</span>
                          <span className="text-[11px] font-medium text-[#64748B]">
                            {resolveActorDisplayName((ver as any).actorName, {
                              actorType: ver.author === "customer" ? "customer" : "admin",
                              adminDirectory: adminUsers,
                              customerName: effectiveOrder.customerName,
                              fallback: ver.author === "customer" ? "Cliente" : "Administrador",
                            })}
                          </span>
                        </div>
                        <p className="text-[#334155] line-clamp-2">
                          {ver.comment || "Versão salva do pedido"}
                        </p>
                        <div className="flex items-center justify-between text-[11px] text-[#64748B] pt-1 border-t border-slate-100">
                          <span>{verItemsCount} un. · {formatCurrency(verTotal)}</span>
                          <span className="tabular-nums">
                            {verDate
                              ? verDate.toLocaleString("pt-BR", {
                                  day: "2-digit",
                                  month: "2-digit",
                                  year: "numeric",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : "-"}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* TIMELINE DE EVENTOS OPERACIONAIS */}
            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="border-b border-slate-200/75 pb-2">
                <h2 className="text-[16px] font-semibold text-[#1E293B] whitespace-nowrap">
                  Histórico de eventos e auditoria
                </h2>
              </div>

              <div className="relative pl-3 space-y-3 before:absolute before:inset-y-0 before:left-[15px] before:w-0.5 before:bg-slate-200">
                {timelineEvents.map((event) => (
                  <div key={event.id} className="relative flex gap-3 text-[13px]">
                    <div className="w-2.5 h-2.5 rounded-full bg-[#0F2C59] border-2 border-white shrink-0 mt-1 z-10 -ml-1" />
                    <div>
                      <p className="font-medium text-[#1E293B]">{event.description}</p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[12px] text-[#64748B]">
                        <span className="tabular-nums">{formatTimelineDate(event.date)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{event.time}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {resolveActorDisplayName(event.user, {
                            adminDirectory: adminUsers,
                            customerName: effectiveOrder.customerName,
                            fallback: "Administrador",
                          })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* RODAPÉ OPERACIONAL */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={onBack}
          className="h-[38px] px-4 bg-white border border-slate-200/85 text-[#334155] hover:bg-slate-50 rounded-[10px] font-medium text-[13px] transition-colors cursor-pointer"
        >
          Voltar
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className="h-[38px] px-4 bg-[#0F2C59] hover:bg-[#163B75] text-white rounded-[10px] font-medium text-[13px] inline-flex items-center gap-1.5 shadow-sm transition-colors disabled:opacity-50 cursor-pointer"
        >
          <Save size={16} />
          <span>{isSaving ? "Salvando..." : "Salvar alterações"}</span>
        </button>
      </div>
      {isRescheduleModalOpen && (
        <OrderRescheduleModal
          order={effectiveOrder}
          onClose={() => setIsRescheduleModalOpen(false)}
          onSuccess={(updatedOrder) => {
            setLivePatch((prev) => ({
              ...prev,
              ...updatedOrder,
            }));
            setIsRescheduleModalOpen(false);
          }}
        />
      )}
    </div>
  );
};
