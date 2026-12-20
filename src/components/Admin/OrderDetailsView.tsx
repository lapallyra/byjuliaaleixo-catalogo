import React, { useState, useMemo, useEffect } from "react";
import { Order, Product, Insumo, OrderPayment, OrderTimelineEvent } from "../../types";
import { formatCurrency } from "../../lib/currencyUtils";
import { calculateProductCost } from "../../lib/finance";
import { safeFormatISO, safeParseDate, safeToISODate } from "../../lib/dateUtils";
import { formatPhone, formatCPFOrCNPJ } from "../../utils/masks";
import { 
  ArrowLeft, Edit, FileText, MoreVertical, MessageSquare, History, 
  Plus, Trash2, Paperclip, Upload, File as FileIcon, CreditCard, 
  Package, Calendar, Check, X, Clock, MapPin, User, ChevronRight, Save, Eye, Download, Activity, FilePlus, Copy,
  Link2, ExternalLink, Loader2
} from "lucide-react";
import { OrderPrintA6Modal } from "./OrderPrintA6Modal";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { useAuth } from "../AuthProvider";
import { appConfirm, appToast } from "../AppDialogProvider";
import { openExternalUrl } from "../../lib/openExternal";
import { buildWhatsappUrl } from "../../lib/whatsapp";
import { asArray, asNumber, asString, formatSafeISODate } from "../../utils/safeData";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
  getAddonChargeModeLabel,
} from "../../utils/addons";
import { OrderProductionSheet } from "./OrderProductionSheet";
import { orderTrackingService } from "../../services/orderTrackingService";
import { PersonalizationImagePreview } from "../shared/PersonalizationImagePreview";
import { isPersonalizationImageRef } from "../../utils/personalizationFiles";

interface OrderDetailsViewProps {
  order: Order;
  products: Product[];
  insumos: Insumo[];
  onBack: () => void;
  onEdit: (order: Order) => void;
  onSave?: (order: Partial<Order>) => void;
  onUpdateStatus?: (id: string, status: Order["status"]) => void;
  onPrint?: (order: Order) => void;
  onDelete?: (id: string) => void;
  onDuplicate?: (order: Order) => void;
  initialTab?: "geral" | "cliente" | "produtos" | "financeiro" | "producao" | "arquivos" | "historico";
  openPaymentModalOnMount?: boolean;
}

export const OrderDetailsView: React.FC<OrderDetailsViewProps> = ({ 
  order, products, insumos, onBack, onEdit, onSave, onUpdateStatus, onPrint, onDelete, onDuplicate,
  initialTab, openPaymentModalOnMount
}) => {
  const orchestrator = useAdminOrchestrator();
  const { user } = useAuth();
  const [observations, setObservations] = useState(order.observations || "");
  const [isSaving, setIsSaving] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(openPaymentModalOnMount || false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isLabelModalOpen, setIsLabelModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"geral" | "cliente" | "produtos" | "financeiro" | "producao" | "arquivos" | "historico">(initialTab || "geral");
  const [livePatch, setLivePatch] = useState<Partial<Order>>({});
  useEffect(() => { setLivePatch({}); }, [order.id]);
  const effectiveOrder = useMemo(() => ({ ...order, ...livePatch }), [order, livePatch]);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
    if (openPaymentModalOnMount !== undefined) {
      setIsPaymentModalOpen(openPaymentModalOnMount);
    }
  }, [initialTab, openPaymentModalOnMount, order.id]);

  useEffect(() => {
    const handlePrintCoupon = () => { if(onPrint) onPrint(order); };
    const handlePrintEtiqueta = () => setIsLabelModalOpen(true);
    window.addEventListener('trigger-print-coupon', handlePrintCoupon);
    window.addEventListener('trigger-print-etiqueta', handlePrintEtiqueta);
    return () => {
        window.removeEventListener('trigger-print-coupon', handlePrintCoupon);
        window.removeEventListener('trigger-print-etiqueta', handlePrintEtiqueta);
    };
  }, [order, onPrint]);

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
  const subtotal = computeOrderSubtotalFromItems(items);
  const discount = asNumber(order?.discount, 0);
  const shipping = asNumber(order?.shippingCost, 0);
  const pickupFee = asNumber((order as any)?.pickupFee, 0);
  const total =
    order?.total !== undefined && order?.total !== null
      ? asNumber(order.total, 0)
      : Math.max(0, subtotal + (order?.deliveryType === "retirada" ? pickupFee : shipping) - discount);

  const paymentsList = useMemo(() => {
    const rawPayments = asArray<OrderPayment>(order?.payments).filter(Boolean);
    if (rawPayments.length > 0) {
      return rawPayments.map((p) => ({
        ...p,
        amount: asNumber(p.amount, 0),
        method: asString(p.method, "Não informado"),
      }));
    }
    const list: OrderPayment[] = [];
    const fallbackOrderDate = safeToISODate(order?.createdAt);
    const signalVal = asNumber(order?.signalValue, 0);
    const payAmt = asNumber(order?.payAmount, 0);
    if (order?.hasSignal && signalVal > 0) {
      list.push({
        id: 'initial',
        date: fallbackOrderDate,
        amount: signalVal,
        method: asString(order?.paymentMethod, 'Não informado'),
        notes: 'Sinal Pago (Legado)'
      });
    } else if (order?.paymentStatus === "paid" || order?.status === "fully_paid") {
      list.push({
        id: 'initial',
        date: fallbackOrderDate,
        amount: total,
        method: asString(order?.paymentMethod, 'Não informado'),
        notes: 'Pagamento Integral (Legado)'
      });
    } else if (payAmt > 0) {
      list.push({
        id: 'initial',
        date: fallbackOrderDate,
        amount: payAmt,
        method: asString(order?.paymentMethod, 'Não informado'),
        notes: 'Pagamento (Legado)'
      });
    }
    return list;
  }, [order, total]);

  const paid = useMemo(() => {
    const rawPayments = asArray<OrderPayment>(order?.payments).filter(Boolean);
    if (rawPayments.length > 0) {
      return rawPayments.reduce((sum, p) => sum + asNumber(p.amount, 0), 0);
    }
    const signalVal = asNumber(order?.signalValue, 0);
    return order?.hasSignal
      ? (signalVal > 0 ? signalVal : subtotal * 0.5)
      : (order?.paymentStatus === "paid" || order?.status === "fully_paid" ? total : 0);
  }, [order, subtotal, total]);

  const remaining = Math.max(0, total - paid);

  const [paymentMethod, setPaymentMethod] = useState("pix");
  const [paymentValue, setPaymentValue] = useState("");
  const [barterDescription, setBarterDescription] = useState("");
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().split('T')[0]);
  const [paymentNotes, setPaymentNotes] = useState("");
  const [selectedInstallments, setSelectedInstallments] = useState<number[]>([]);
  const [isGeneratingMpLink, setIsGeneratingMpLink] = useState(false);
  const [generatedMpLink, setGeneratedMpLink] = useState<string>(
    () => (order as any)?.mpInitPoint || ""
  );
  const [isGeneratingTrackingLink, setIsGeneratingTrackingLink] = useState(false);
  const [trackingLinkCopied, setTrackingLinkCopied] = useState(false);

  const activeTrackingToken = String(effectiveOrder.trackingToken || "").trim();
  const trackingLinks = useMemo(() => {
    if (!activeTrackingToken || !(effectiveOrder.code || effectiveOrder.id)) return null;
    return orderTrackingService.buildLocalLinksFromOrder(
      effectiveOrder.code || effectiveOrder.id,
      activeTrackingToken,
      effectiveOrder.contact
    );
  }, [activeTrackingToken, effectiveOrder.code, effectiveOrder.id, effectiveOrder.contact]);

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

  const handleGenerateFullMpLink = async () => {
    if (!order?.id || isGeneratingMpLink) return;
    setIsGeneratingMpLink(true);
    try {
      const response = await fetch("/api/payment/create-preference", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          paymentPhase: "initial",
          paymentModality: "full",
          forceNewPreference: false,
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

  useEffect(() => {
    if (isPaymentModalOpen) {
      setPaymentMethod("pix");
      setPaymentValue(asNumber(remaining, 0).toFixed(2).replace(".", ","));
      setBarterDescription("");
      setSelectedInstallments([]);
      setPaymentDate(new Date().toISOString().split('T')[0]);
      setPaymentNotes("");
    }
  }, [isPaymentModalOpen, remaining]);

  const handleToggleInstallment = (index: number) => {
    const isSelected = selectedInstallments.includes(index);
    let newSelected: number[];
    if (isSelected) {
      newSelected = selectedInstallments.filter(i => i !== index);
    } else {
      newSelected = [...selectedInstallments, index];
    }
    setSelectedInstallments(newSelected);
    
    const installmentValue = asNumber(order?.remainingInstallmentValue, 0);
    const totalSelectedValue = newSelected.length * installmentValue;
    setPaymentValue(totalSelectedValue.toFixed(2).replace(".", ","));
  };

  const costTotal = useMemo(() => {
    return items.reduce((sum, item) => {
      const product = safeProducts.find(p => p && (p.id === item.productId || p.id === item.id));
      if (!product) return sum;
      const prodCost = calculateProductCost(product, safeInsumos);
      return sum + prodCost * asNumber(item.quantity, 1);
    }, 0);
  }, [items, safeProducts, safeInsumos]);

  const profit = total - costTotal;
  const margin = total > 0 ? (profit / total) * 100 : 0;

  const formatTimelineDate = (dateStr: unknown) => {
    return formatSafeISODate(dateStr, "");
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
          time: formattedTime !== "---" ? formattedTime : new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }),
          description: "Pedido importado para o novo sistema de Timeline",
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
        await onSave({ ...order, observations, updatedBy: user?.email || user?.displayName || "Membro da Equipe" });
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
    const map: Record<string, { label: string; color: string; border: string }> = {
      "novo pedido": { label: "NOVO PEDIDO", color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "quote": { label: "ORÇAMENTO", color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "orçamento": { label: "ORÇAMENTO", color: "bg-slate-100 text-slate-700", border: "border-slate-200" },
      "waiting_payment": { label: "SINAL", color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "waiting_deposit": { label: "SINAL", color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "aguardando sinal": { label: "SINAL", color: "bg-amber-100 text-amber-700", border: "border-amber-200" },
      "approval": { label: "APROVAÇÃO", color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "aguardando aprovação cliente": { label: "APROVAÇÃO", color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "production": { label: "EM PRODUÇÃO", color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "em produção": { label: "EM PRODUÇÃO", color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "assembly": { label: "MONTAGEM", color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "montagem": { label: "MONTAGEM", color: "bg-blue-100 text-blue-700", border: "border-blue-200" },
      "conferência": { label: "CONFERÊNCIA", color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "conferencing": { label: "CONFERÊNCIA", color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "embalagem": { label: "EMBALAGEM", color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "packaging": { label: "EMBALAGEM", color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "ready": { label: "PRONTO PARA ENTREGAR", color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "pronto para entregar": { label: "PRONTO PARA ENTREGAR", color: "bg-purple-100 text-purple-700", border: "border-purple-200" },
      "waiting_delivery_release": { label: "AGUARDANDO LIBERAÇÃO DE ENTREGA", color: "bg-amber-100 text-amber-800", border: "border-amber-200" },
      "aguardando liberação de entrega": { label: "AGUARDANDO LIBERAÇÃO DE ENTREGA", color: "bg-amber-100 text-amber-800", border: "border-amber-200" },
      "delivery": { label: "À CAMINHO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "à caminho": { label: "À CAMINHO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "enviado": { label: "À CAMINHO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "delivered": { label: "ENTREGUE/RECEBIDO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "recebido": { label: "ENTREGUE/RECEBIDO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "fully_paid": { label: "ENTREGUE/RECEBIDO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "concluído (pagamento completo)": { label: "ENTREGUE/RECEBIDO", color: "bg-emerald-100 text-emerald-700", border: "border-emerald-200" },
      "cancelled": { label: "CANCELADO", color: "bg-rose-100 text-rose-700", border: "border-rose-200" }
    };
    return map[s] || { label: status, color: "bg-slate-100 text-slate-700", border: "border-slate-200" };
  };

  const getStatusBadge = (status: string) => {
    const info = getStatusInfo(status);
    return (
      <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded border ${info.color} ${info.border}`}>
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
  const timelineSteps = ["Pedido", "Pagamento", "Produção", "Pronto / Liberação", "À Caminho", "Entregue"];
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
        user: h.updatedBy || "Membro da Equipe",
        text: `Status alterado para ${getStatusInfo(h.status).label}` + (h.notes ? ` (${h.notes})` : "")
      }));
    }
    return defaultEntries;
  }, [order, currentStatusInfo.label]);

  return (
    <div className="flex flex-col h-full bg-[#FDF8F5] animate-in fade-in duration-200 relative z-0">
      
      {/* HEADER OPERACIONAL */}
      <div className="bg-white/80 backdrop-blur-md border-b border-white/90 px-6 py-4 flex flex-wrap items-center justify-between sticky top-0 z-20 shrink-0 gap-3">
        <div className="flex items-center gap-3">
          <button 
            onClick={onBack}
            className="p-2 hover:bg-pink-50 rounded-full transition-colors text-gray-500 hover:text-pink-600"
            title="Voltar"
          >
            <ArrowLeft size={18} />
          </button>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-bold text-gray-400 tracking-wider">PEDIDO</span>
              <h1 className="text-base font-black text-gray-800 tracking-tight">#{order.code}</h1>
              {getStatusBadge(order.status)}
              {(() => {
                const op = order.operationType || 'sale';
                if (op === 'investment') {
                  return (
                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 border border-purple-200 flex items-center gap-1">
                      🎁 Investimento
                    </span>
                  );
                }
                if (op === 'barter') {
                  return (
                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200">
                      Permuta
                    </span>
                  );
                }
                return (
                  <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                    Venda
                  </span>
                );
              })()}
            </div>
            <div className="flex items-center gap-3 text-xs text-gray-500 mt-0.5">
              <span className="font-semibold">{order.customerName}</span>
              <span className="w-1 h-1 rounded-full bg-pink-200" />
              <span>{order.operationType === 'investment' ? 'Valor Ref.: ' : 'Total: '}<strong className="text-gray-800">{formatCurrency(total)}</strong></span>
              <span className="w-1 h-1 rounded-full bg-pink-200" />
              <span>Entrega: <strong className="text-gray-800">{order.deliveryDate ? safeFormatISO(order.deliveryDate, "dd/MM/yyyy") : "A combinar"}</strong></span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 relative">
          <button 
            onClick={() => onEdit(order)}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white/80 border border-white/90 hover:bg-pink-50 text-gray-700 rounded-xl text-xs font-bold transition-all shadow-sm"
          >
            <Edit size={14} /> <span>Editar</span>
          </button>
          {statusSequence.includes(order.status) && order.status !== 'delivered' && (
            <button 
              onClick={advanceStatus}
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl text-xs font-bold transition-all shadow-sm"
            >
              <ChevronRight size={14} /> <span>Avançar Status</span>
            </button>
          )}
          
          <button 
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            className="p-1.5 bg-white/80 border border-white/90 hover:bg-pink-50 text-gray-700 rounded-xl transition-all shadow-sm"
            title="Mais Opções"
          >
            <MoreVertical size={16} />
          </button>

          {/* DROPDOWN MENU ⋮ */}
          {isMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setIsMenuOpen(false)} />
              <div className="absolute right-0 top-full mt-1 w-56 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-50 animate-in fade-in slide-in-from-top-1 duration-150">
                <button 
                  onClick={() => { setIsMenuOpen(false); setIsPaymentModalOpen(true); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <CreditCard size={14} className="text-emerald-500" />
                  <span>Registrar pagamento</span>
                </button>
                <button 
                  onClick={() => { setIsMenuOpen(false); onEdit(order); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <Edit size={14} className="text-blue-500" />
                  <span>Editar pedido</span>
                </button>
                {onPrint && (
                  <button 
                    onClick={() => { setIsMenuOpen(false); onPrint(order); }}
                    className="w-full text-left px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                  >
                    <FileText size={14} className="text-slate-500" />
                    <span>Orçamento (A4) / Cupom 58mm</span>
                  </button>
                )}
                <button 
                  onClick={() => { setIsMenuOpen(false); setIsLabelModalOpen(true); }}
                  className="w-full text-left px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                >
                  <Package size={14} className="text-purple-500" />
                  <span>Imprimir Etiqueta</span>
                </button>
                {onDuplicate && (
                  <button 
                    onClick={() => { setIsMenuOpen(false); onDuplicate(order); }}
                    className="w-full text-left px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-2 border-t border-slate-100 pt-1.5"
                  >
                    <FilePlus size={14} className="text-amber-500" />
                    <span>Duplicar pedido</span>
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    onClick={async () => {
                      setIsMenuOpen(false);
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
                    }}
                    className="w-full text-left px-4 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2 border-t border-slate-100 pt-1.5 cursor-pointer"
                  >
                    <Trash2 size={14} />
                    <span>Excluir pedido</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ABAS OPERACIONAIS (PILLS) */}
      <div className="bg-white/40 backdrop-blur-md border-b border-white/80 px-6 py-2.5 flex gap-1 overflow-x-auto scrollbar-hide shrink-0">
        {(["geral", "cliente", "produtos", "financeiro", "producao", "arquivos", "historico"] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition-all capitalize whitespace-nowrap ${
              activeTab === tab 
                ? "bg-gradient-to-b from-pink-400 to-pink-500 text-white shadow-md" 
                : "text-gray-500 hover:text-gray-900 hover:bg-pink-50/50"
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      {/* ÁREA DE CONTEÚDO DENSE */}
      <div className="flex-1 overflow-y-auto p-4 md:p-6">
        <div className="max-w-4xl mx-auto space-y-4">
          
          {/* TAB: GERAL */}
          {activeTab === "geral" && (
            <div className="space-y-4 animate-in fade-in duration-150">
              
              {/* TIMELINE DE STATUS */}
              <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm overflow-x-auto">
                <div className="flex items-center min-w-[500px]">
                  {timelineSteps.map((step, idx) => {
                    const isCompleted = idx < currentStepIndex;
                    const isCurrent = idx === currentStepIndex;

                    return (
                      <React.Fragment key={idx}>
                        <div className="flex items-center gap-2">
                          <div className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] transition-all duration-300 shrink-0 ${
                            isCompleted ? "bg-pink-500 text-white" :
                            isCurrent ? "bg-white border-2 border-pink-500 text-pink-600" :
                            "bg-gray-100 border border-gray-200 text-gray-400"
                          }`}>
                            {isCompleted ? <Check size={12} /> : (idx + 1)}
                          </div>
                          <span className={`text-[10px] font-bold uppercase tracking-wider ${
                            isCurrent ? "text-pink-600 font-extrabold" : "text-gray-400"
                          }`}>
                            {step}
                          </span>
                        </div>
                        {idx < timelineSteps.length - 1 && (
                          <div className="flex-1 h-0.5 mx-3 bg-pink-100" />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>

              {/* INFO CENTRAL */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* DADOS PRINCIPAIS */}
                <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-3">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2">Ficha do Pedido</h3>
                  
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="text-gray-400 font-medium block">Origem</span>
                      <span className="font-bold text-gray-700 capitalize">{order.source || "admin"}</span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-medium block">Tipo de Operação</span>
                      <span className="font-bold text-gray-700 capitalize flex items-center gap-1">
                        {(order.operationType === 'investment')
                          ? '🎁 Investimento'
                          : (order.operationType === 'barter')
                          ? 'Permuta'
                          : 'Venda'}
                      </span>
                    </div>
                    {order.operationType === 'investment' && (
                      <div className="col-span-2 bg-purple-50/80 border border-purple-200 rounded-xl p-3 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-purple-950 font-black text-xs flex items-center gap-1">
                            Finalidade do investimento:
                          </span>
                          <span className="text-[10px] bg-purple-200 text-purple-900 font-bold px-2 py-0.5 rounded-full">
                            Sem receita em caixa
                          </span>
                        </div>
                        <span className="text-purple-900 font-bold block text-sm">
                          {order.investmentPurpose || "Não informada"}
                        </span>
                        <p className="text-[10px] text-purple-700 font-medium leading-relaxed">
                          Produtos ou materiais utilizados estrategicamente para divulgação, presentes, parcerias ou campanhas promocionais.
                        </p>
                      </div>
                    )}
                    <div>
                      <span className="text-gray-400 font-medium block">Criado em</span>
                      <span className="font-bold text-gray-700">
                        {order.createdAt ? safeFormatISO(order.createdAt, "dd/MM/yyyy HH:mm") : "--"}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-medium block">Tipo de Entrega</span>
                      <span className="font-bold text-gray-700">
                        {order.deliveryType === 'retirada'
                          ? `Retirada no ateliê${order.retiradaDate && order.retiradaTime ? ` (${safeFormatISO(order.retiradaDate, "dd/MM/yyyy")} às ${order.retiradaTime})` : ''}${pickupFee > 0 ? ` · + ${formatCurrency(pickupFee)}` : ''}`
                          : order.deliveryType === 'delivery'
                            ? 'Entrega Local'
                            : 'Correios/Envio'}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-medium block">Previsão</span>
                      <span className="font-bold text-gray-700">
                        {order.deliveryDate ? safeFormatISO(order.deliveryDate, "dd/MM/yyyy") : "A combinar"}
                      </span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-medium block">Responsável</span>
                      <span className="font-bold text-gray-700">{order.responsible || order.assignee || "Não designado"}</span>
                    </div>
                    <div>
                      <span className="text-gray-400 font-medium block">Prioridade</span>
                      <span className="font-bold text-gray-700 capitalize">{order.priority || order.productionPriority || "Normal"}</span>
                    </div>
                    {(order.roulettePrize || order.giftInfo) && (
                      <div className="col-span-2 bg-amber-50/80 border border-amber-200 rounded-xl p-2.5">
                        <span className="text-amber-800 font-bold text-[10px] uppercase block">Brinde Cards Surpresa</span>
                        <span className="font-bold text-amber-950">{order.roulettePrize || order.giftInfo}</span>
                      </div>
                    )}
                    <div className="col-span-2 bg-white border border-slate-200/80 rounded-xl p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-[#0F2C59] flex items-center gap-1.5">
                          <Link2 size={12} className="text-[#A88334]" />
                          Acompanhamento Público do Pedido
                        </span>
                        <span className="text-[10px] font-semibold text-[#A88334] font-mono">
                          {effectiveOrder.code || effectiveOrder.id}
                        </span>
                      </div>

                      {trackingLinks ? (
                        <>
                          <code className="block text-[11px] font-mono text-slate-600 bg-slate-50 border border-slate-200/70 rounded-lg px-2.5 py-1.5 truncate">
                            {trackingLinks.trackingUrl}
                          </code>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={handleEnsureAndCopyTrackingLink}
                              className="px-3 py-1.5 rounded-lg bg-[#0F2C59] hover:bg-[#163B75] text-white text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              {trackingLinkCopied ? <Check size={12} /> : <Copy size={12} />}
                              <span>{trackingLinkCopied ? "Link copiado!" : "Copiar link"}</span>
                            </button>
                            <a
                              href={trackingLinks.whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5 transition-colors"
                            >
                              <MessageSquare size={12} />
                              <span>Compartilhar pelo WhatsApp</span>
                            </a>
                            <a
                              href={trackingLinks.trackingUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-1.5 rounded-lg bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/40 text-[#0F2C59] text-[11px] font-bold flex items-center gap-1.5 transition-colors"
                            >
                              <ExternalLink size={12} className="text-[#A88334]" />
                              <span>Visualizar acompanhamento</span>
                            </a>
                          </div>
                        </>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-500">
                            Pedido anterior sem link seguro gerado.
                          </span>
                          <button
                            type="button"
                            onClick={handleEnsureAndCopyTrackingLink}
                            disabled={isGeneratingTrackingLink}
                            className="px-3 py-1.5 rounded-lg bg-[#0F2C59] hover:bg-[#163B75] text-white text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            {isGeneratingTrackingLink ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Link2 size={12} />
                            )}
                            <span>
                              {isGeneratingTrackingLink ? "Gerando..." : "Gerar e copiar link"}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                    {order.remainingPaymentUrl && remaining > 0 && (
                      <div className="col-span-2 bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                        <span className="text-[10px] font-bold uppercase text-amber-700 block">
                          Link Público de Pagamento Restante — Legado ({formatCurrency(remaining)})
                        </span>
                        <div className="flex items-center justify-between gap-2">
                          <code className="text-[11px] font-mono text-slate-700 truncate">
                            {`${window.location.origin}${order.remainingPaymentUrl}`}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(`${window.location.origin}${order.remainingPaymentUrl}`);
                              orchestrator.dispatchEvent({
                                type: 'FEEDBACK',
                                message: "Link de pagamento restante copiado!",
                                priority: 'HIGH',
                                customerName: '',
                                productName: '',
                                companyId: (order.companyId || 'madrinha') as any,
                                data: { success: true, title: 'Link Copiado' }
                              });
                            }}
                            className="px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-[10px] font-bold text-slate-700 hover:bg-slate-100 shrink-0 flex items-center gap-1"
                          >
                            <Copy size={11} /> Copiar
                          </button>
                        </div>
                      </div>
                    )}
                    {!order.remainingPaymentUrl && remaining > 0 && order.paymentStatus !== "paid" && (
                      <div className="col-span-2 bg-[#FAF8F5] border border-[#D4AF37]/30 rounded-xl p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase text-[#0F2C59]">
                            Pagamento Integral Mercado Pago ({formatCurrency(remaining)})
                          </span>
                          <button
                            type="button"
                            onClick={handleGenerateFullMpLink}
                            disabled={isGeneratingMpLink}
                            className="px-3 py-1.5 bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-50 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider shrink-0 cursor-pointer"
                          >
                            {isGeneratingMpLink ? "Gerando..." : generatedMpLink ? "Copiar / Atualizar Link" : "Gerar Link Integral"}
                          </button>
                        </div>
                        {generatedMpLink && (
                          <div className="flex items-center justify-between gap-2 bg-white border border-[#D4AF37]/25 rounded-lg px-2.5 py-1.5">
                            <code className="text-[11px] font-mono text-[#1B2537] truncate">
                              {generatedMpLink}
                            </code>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(generatedMpLink);
                                orchestrator.dispatchEvent({
                                  type: 'FEEDBACK',
                                  message: "Link de pagamento integral copiado!",
                                  priority: 'HIGH',
                                  customerName: '',
                                  productName: '',
                                  companyId: (order.companyId || 'madrinha') as any,
                                  data: { success: true, title: 'Link Copiado' }
                                });
                              }}
                              className="px-2 py-1 bg-[#F3ECDF] rounded-md text-[10px] font-bold text-[#0F2C59] hover:bg-[#EAE0CC] shrink-0 flex items-center gap-1 cursor-pointer"
                            >
                              <Copy size={11} /> Copiar
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* OBSERVACAO BOX COM AUTO SAVE */}
                <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm flex flex-col justify-between">
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2">Observações Operacionais</h3>
                    <textarea
                      value={observations}
                      onChange={(e) => setObservations(e.target.value)}
                      placeholder="Instruções de produção, embalagem, cores específicas..."
                      className="w-full bg-white/50 border border-white/60 rounded-xl p-3 text-xs outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700 resize-none h-24 shadow-inner"
                    />
                  </div>
                  <div className="flex justify-end mt-2">
                    <button 
                      onClick={handleSave}
                      disabled={isSaving}
                      className="flex items-center gap-1.5 px-4 py-2 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl text-xs font-bold shadow-md transition-all disabled:opacity-50"
                    >
                      <Save size={12} /> {isSaving ? "Salvando..." : "Salvar Notas"}
                    </button>
                  </div>
                </div>

              </div>

              {/* SEÇÃO: PERSONALIZAÇÃO */}
              <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4">
                <h3 className="text-xs font-bold text-pink-600 uppercase tracking-widest block border-b border-white pb-2">
                  Personalização
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 text-xs">
                  <div>
                    <span className="text-gray-400 font-medium block mb-0.5">Nome para Personalização</span>
                    <p className="font-bold text-gray-700">{order.customizationName || "--"}</p>
                  </div>
                  <div>
                    <span className="text-gray-400 font-medium block mb-0.5">Tema</span>
                    <p className="font-bold text-gray-700">{order.customizationTheme || "--"}</p>
                  </div>
                  <div>
                    <span className="text-gray-400 font-medium block mb-0.5">Cores</span>
                    <p className="font-bold text-gray-700">{order.customizationColors || "--"}</p>
                  </div>
                  <div>
                    <span className="text-gray-400 font-medium block mb-0.5">Texto da Arte</span>
                    <p className="font-bold text-gray-700">{order.customizationArtText || "--"}</p>
                  </div>
                  <div>
                    <span className="text-gray-400 font-medium block mb-0.5">Data do Evento</span>
                    <p className="font-bold text-gray-700">
                      {formatSafeISODate(order.customizationEventDate, "--")}
                    </p>
                  </div>
                  <div className="sm:col-span-2 md:col-span-3">
                    <span className="text-gray-400 font-medium block mb-0.5">Observações da Personalização</span>
                    <p className="font-medium text-gray-600 bg-white/50 border border-white/60 rounded-xl p-3 whitespace-pre-wrap">
                      {order.customizationNotes || "Sem observações adicionais para personalização."}
                    </p>
                  </div>
                </div>
              </div>

              {/* SEÇÃO: TIMELINE DO PEDIDO */}
              <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4">
                <div className="border-b border-white pb-2 flex items-center justify-between">
                  <h3 className="text-xs font-bold text-pink-600 uppercase tracking-widest flex items-center gap-1.5">
                    <Activity size={14} /> Timeline do Pedido
                  </h3>
                </div>
                
                <div className="relative pl-3 space-y-4 before:absolute before:inset-y-0 before:left-[15px] before:w-0.5 before:bg-pink-100">
                  {timelineEvents.map((event) => (
                    <div key={event.id} className="relative flex gap-3 text-xs">
                      <div className="w-2 h-2 rounded-full bg-pink-500 border-2 border-white shrink-0 mt-1 z-10 -ml-1" />
                      <div>
                        <p className="font-semibold text-gray-700">{event.description}</p>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-medium text-gray-400">
                          <span>{formatTimelineDate(event.date)}</span>
                          <span className="w-1 h-1 rounded-full bg-pink-100" />
                          <span>{event.time}</span>
                          <span className="w-1 h-1 rounded-full bg-pink-100" />
                          <span className="text-gray-500">{event.user}</span>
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
            <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4 animate-in fade-in duration-150">
              <div className="flex items-center justify-between border-b border-white pb-2">
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block">Dados Cadastrais do Cliente</h3>
                <button 
                  onClick={handleWhatsApp}
                  className="flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-600 hover:bg-emerald-100/80 border border-emerald-200/50 rounded-xl text-xs font-bold transition-all"
                >
                  <MessageSquare size={12} /> WhatsApp
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-400 font-medium block mb-0.5">Nome Completo</span>
                  <p className="font-bold text-gray-700">{order.customerName}</p>
                </div>
                <div>
                  <span className="text-gray-400 font-medium block mb-0.5">CPF / CNPJ</span>
                  <p className="font-semibold text-gray-700">{order.customerCpfCnpj ? formatCPFOrCNPJ(order.customerCpfCnpj) : "Não cadastrado"}</p>
                </div>
                <div>
                  <span className="text-gray-400 font-medium block mb-0.5">Telefone de Contato</span>
                  <p className="font-semibold text-gray-700">{order.contact ? formatPhone(order.contact) : "Não informado"}</p>
                </div>
                <div>
                  <span className="text-gray-400 font-medium block mb-0.5">E-mail</span>
                  <p className="font-semibold text-gray-700">{order.customerEmail || "Não cadastrado"}</p>
                </div>
                <div className="md:col-span-2">
                  <span className="text-gray-400 font-medium block mb-0.5">Endereço de Entrega</span>
                  <div className="bg-white/50 border border-white/60 rounded-xl p-3 flex items-center justify-between gap-4">
                    <p className="font-medium text-gray-600">{order.customerAddress || order.address || "Sem endereço (Retirada no Madrinha)"}</p>
                    {(order.customerAddress || order.address) && (
                      <button 
                        onClick={() => {
                          navigator.clipboard.writeText(order.customerAddress || order.address || "");
                          orchestrator.dispatchEvent({
                            type: 'FEEDBACK',
                            message: "Endereço copiado para a área de transferência!",
                            priority: 'HIGH',
                            customerName: '',
                            productName: '',
                            companyId: (order.companyId || 'madrinha') as any,
                            data: { success: true, title: 'Sucesso' }
                          });
                        }}
                        className="p-1.5 hover:bg-pink-100 rounded-lg text-gray-400 hover:text-pink-600 shrink-0 transition-all"
                        title="Copiar Endereço"
                      >
                        <Copy size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: PRODUTOS */}
          {activeTab === "produtos" && (
            <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4 animate-in fade-in duration-150">
              <div className="border-b border-white pb-2">
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block">Itens e Detalhes do Pedido</h3>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white">
                      <th className="pb-2 text-[10px] font-bold text-gray-400 uppercase tracking-wider">Produto</th>
                      <th className="pb-2 text-[10px] font-bold text-gray-400 uppercase tracking-wider text-center">Qtd</th>
                      <th className="pb-2 text-[10px] font-bold text-gray-400 uppercase tracking-wider text-right">Valor Un.</th>
                      <th className="pb-2 text-[10px] font-bold text-gray-400 uppercase tracking-wider text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/40 text-xs">
                    {items.map((item, idx) => {
                      const totals = computeOrderItemTotals(item);
                      const price = totals.baseUnitPrice;
                      const qty = totals.itemQty;
                      return (
                        <tr key={idx} className="hover:bg-pink-50/20 align-top">
                          <td className="py-2.5">
                            <div className="flex items-start gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-white border border-white overflow-hidden shrink-0 flex items-center justify-center">
                                {item.image ? (
                                  <img src={item.image} alt={item.product_name} className="w-full h-full object-cover" />
                                ) : (
                                  <Package size={14} className="text-gray-400" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="font-bold text-gray-700">{item.product_name}</p>
                                {item.appliedWholesaleTierLabel && (
                                  <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-bold uppercase tracking-wider">
                                    Faixa: {item.appliedWholesaleTierLabel}
                                  </span>
                                )}
                                {item.selectedVariation && <p className="text-[10px] text-gray-400 mt-0.5">{item.selectedVariation}</p>}
                                {totals.selectedAddons.length > 0 && (
                                  <div className="mt-1 space-y-0.5">
                                    {totals.selectedAddons.map((addon) => (
                                      <p key={addon.addonId} className="text-[10px] text-[#0F2C59] flex flex-wrap items-center gap-1.5">
                                        <span>
                                          + {addon.quantity > 1 ? `${addon.quantity}x ` : ""}{addon.name}
                                        </span>
                                        <span className="text-[9px] text-slate-500">
                                          ({addon.sourceType === "stock" ? "Físico" : "Serviço"} • {getAddonChargeModeLabel(addon.chargeMode, true)})
                                        </span>
                                        <span className="font-bold text-emerald-700">
                                          {formatCurrency(addon.totalPrice)}
                                        </span>
                                      </p>
                                    ))}
                                  </div>
                                )}
                                {Array.isArray(item.personalizationList) && item.personalizationList.length > 0 && (
                                  <div className="mt-1.5 p-2 rounded-lg bg-[#FCF9F3] border border-[#D4AF37]/30 space-y-0.5">
                                    <p className="text-[9px] font-bold uppercase tracking-wider text-[#0F2C59]">
                                      Personalizações ({item.personalizationList.length} / {qty})
                                    </p>
                                    <ol className="text-[10px] text-[#1B2537] pl-4 list-decimal space-y-0.5">
                                      {item.personalizationList.map((entry: string, pIdx: number) => (
                                        <li key={pIdx} className="break-words">{entry}</li>
                                      ))}
                                    </ol>
                                  </div>
                                )}
                                {item.personalizationValues && typeof item.personalizationValues === "object" && Object.keys(item.personalizationValues).length > 0 && (() => {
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
                                              <span className="text-[9px] font-bold uppercase tracking-wider text-gray-400">
                                                {label}:
                                              </span>
                                              {parts.map((url, imgIdx) => (
                                                <PersonalizationImagePreview
                                                  key={imgIdx}
                                                  refValue={url}
                                                  alt={`Referência ${imgIdx + 1}`}
                                                  isAdmin={true}
                                                  asLink
                                                  linkClassName="w-10 h-10 rounded-lg border border-[#D4AF37]/30 overflow-hidden block bg-white hover:scale-105 transition-transform"
                                                  className="w-full h-full object-cover"
                                                />
                                              ))}
                                            </div>
                                          );
                                        }
                                        return (
                                          <p key={key} className="text-[10px] text-gray-600">
                                            <span className="font-bold text-gray-400 uppercase text-[9px] mr-1">
                                              {label}:
                                            </span>
                                            {val}
                                          </p>
                                        );
                                      })}
                                    </div>
                                  );
                                })()}
                                {item.observations && <p className="text-[10px] text-amber-600 italic mt-0.5">Obs: {item.observations}</p>}
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 text-center">
                            <span className="inline-block px-1.5 py-0.5 bg-pink-100/50 rounded font-bold text-[11px] text-pink-600">
                              {qty}
                            </span>
                          </td>
                          <td className="py-2.5 text-right font-medium text-gray-500">{formatCurrency(price)}</td>
                          <td className="py-2.5 text-right font-bold text-gray-700">
                            {formatCurrency(totals.totalItem)}
                            {totals.addonsTotal > 0 && (
                              <span className="block text-[9px] font-normal text-emerald-700">
                                +{formatCurrency(totals.addonsTotal)} adic.
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {items.length === 0 && (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-gray-400 italic">Nenhum produto adicionado.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* PERSONALIZAÇÃO EXTRA (IF EXIST) */}
              {(order.giftName || order.giftTheme || order.giftColors) && (
                <div className="bg-white/50 border border-white/60 rounded-xl p-4 space-y-2">
                  <h4 className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Informações de Personalização</h4>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    {order.giftName && (
                      <div>
                        <span className="text-gray-400 block">Nome</span>
                        <span className="font-bold text-gray-700">{order.giftName}</span>
                      </div>
                    )}
                    {order.giftTheme && (
                      <div>
                        <span className="text-gray-400 block">Tema</span>
                        <span className="font-bold text-gray-700">{order.giftTheme}</span>
                      </div>
                    )}
                    {order.giftColors && (
                      <div>
                        <span className="text-gray-400 block">Cores</span>
                        <span className="font-bold text-gray-700">{order.giftColors}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB: FINANCEIRO */}
          {activeTab === "financeiro" && (
            <div className="space-y-4 animate-in fade-in duration-150">
              
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                
                {/* FLUXO DE PAGAMENTO */}
                <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2">Resumo do Faturamento</h3>
                    {order.operationType === 'investment' && (
                      <div className="bg-purple-50 border border-purple-200 rounded-xl p-3 text-xs text-purple-900 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-black flex items-center gap-1">🎁 Operação de Investimento</span>
                          <span className="text-[10px] bg-purple-200 text-purple-900 font-bold px-2 py-0.5 rounded-full">
                            Sem receita em caixa
                          </span>
                        </div>
                        <p className="text-[11px] text-purple-800 leading-snug">
                          O valor deste pedido representa o <strong>Valor Comercial de Referência</strong> dos produtos investidos estrategicamente.
                        </p>
                      </div>
                    )}

                    <div className="space-y-2 text-xs">
                      <div className="flex justify-between items-center pb-1 border-b border-white">
                        <span className="text-gray-500">Subtotal</span>
                        <span className="font-bold text-gray-700">{formatCurrency(subtotal)}</span>
                      </div>
                      {discount > 0 && (
                        <div className="flex justify-between items-center pb-1 border-b border-white text-rose-500">
                          <span>Desconto</span>
                          <span className="font-bold">-{formatCurrency(discount)}</span>
                        </div>
                      )}
                      {order.deliveryType !== 'retirada' && shipping > 0 && (
                        <div className="flex justify-between items-center pb-1 border-b border-white">
                          <span className="text-gray-500">Frete</span>
                          <span className="font-bold text-gray-700">{formatCurrency(shipping)}</span>
                        </div>
                      )}
                      {order.deliveryType === 'retirada' && pickupFee > 0 && (
                        <div className="flex justify-between items-center pb-1 border-b border-white text-amber-700">
                          <span>
                            Taxa de Retirada
                            {(order as any).pickupHolidayName ? ` (${(order as any).pickupHolidayName})` : ' (Fim de semana/feriado)'}
                          </span>
                          <span className="font-bold">+{formatCurrency(pickupFee)}</span>
                        </div>
                      )}
                      <div className="flex justify-between items-center text-sm pt-1.5">
                        <span className="font-bold text-slate-800">
                          {order.operationType === 'investment' ? 'Valor Comercial Ref.' : 'Total do Pedido'}
                        </span>
                        <span className="font-black text-gray-800">{formatCurrency(total)}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-white/60">
                      <div>
                        <span className="text-gray-400 block">Total Quitado</span>
                        <span className="font-bold text-emerald-600">{formatCurrency(paid)}</span>
                        {barterPaid > 0 && (
                          <div className="text-[10px] text-gray-500 font-medium mt-0.5 space-y-0.5">
                            {cashPaid > 0 && <span>Recebido em caixa: {formatCurrency(cashPaid)}</span>}
                            <span className="text-amber-700 font-semibold block">Permuta: {formatCurrency(barterPaid)}</span>
                          </div>
                        )}
                      </div>
                      <div>
                        <span className="text-gray-400 block">Saldo Restante</span>
                        <span className="font-bold text-amber-600">{formatCurrency(remaining)}</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-white/60 flex items-center justify-between gap-4">
                    <div className="text-xs">
                      <span className="text-gray-400 block">Método</span>
                      <span className="font-bold text-gray-700 capitalize">{order.paymentMethod || "Não informado"}</span>
                    </div>
                    <button 
                      onClick={() => setIsPaymentModalOpen(true)}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl text-xs font-bold shadow-md transition-all"
                    >
                      <CreditCard size={12} /> Registrar Pagamento
                    </button>
                  </div>
                </div>

                {/* LUCRATIVIDADE */}
                <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block border-b border-white pb-2">Auditoria de Lucratividade</h3>
                  
                  <div className="grid grid-cols-2 gap-4 text-xs">
                    <div className="bg-white/50 border border-white/60 rounded-xl p-3">
                      <span className="text-gray-400 block">
                        {order.operationType === 'investment' ? 'Valor Comercial Ref.' : 'Receita Bruta'}
                      </span>
                      <span className="text-sm font-bold text-gray-700">{formatCurrency(total)}</span>
                      {order.operationType === 'investment' && (
                        <span className="text-[10px] text-purple-700 font-bold block mt-0.5">
                          (Sem receita financeira)
                        </span>
                      )}
                    </div>
                    <div className="bg-white/50 border border-white/60 rounded-xl p-3">
                      <span className="text-gray-400 block">Custo de Insumos</span>
                      <span className="text-sm font-bold text-rose-500">{formatCurrency(costTotal)}</span>
                    </div>
                    <div className="bg-white/50 border border-white/60 rounded-xl p-3">
                      <span className="text-gray-400 block">Margem Bruta %</span>
                      <span className="text-sm font-bold text-emerald-500">{margin.toFixed(1)}%</span>
                    </div>
                    <div className="bg-white/50 border border-white/60 rounded-xl p-3">
                      <span className="text-gray-400 block">Lucro Líquido Est.</span>
                      <span className="text-sm font-bold text-emerald-500">{formatCurrency(profit)}</span>
                    </div>
                  </div>
                </div>

              </div>

              {/* HISTÓRICO DE PAGAMENTOS */}
              <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4">
                <div className="flex justify-between items-center border-b border-white pb-2 mb-4">
                  <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest">Histórico de Pagamentos</h3>
                </div>
                
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-pink-100/50 text-[#8E8E93] font-bold uppercase tracking-wider text-[10px]">
                        <th className="py-2.5">Data</th>
                        <th className="py-2.5">Forma de Pagamento</th>
                        <th className="py-2.5 text-right">Valor</th>
                        <th className="py-2.5 pl-4">Observação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pink-50/30 text-gray-700">
                      {paymentsList.map((pay, idx) => {
                        const isBarter = pay.method === 'barter' || asString(pay.method).toLowerCase() === 'permuta';
                        return (
                          <tr key={pay.id || idx} className="hover:bg-white/30 transition-colors">
                            <td className="py-2.5 font-medium">
                              {formatSafeISODate(pay.date, "--")}
                            </td>
                            <td className="py-2.5">
                              {isBarter ? (
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                      Permuta
                                    </span>
                                    <span className="font-bold text-gray-800 text-xs">
                                      — {formatCurrency(pay.amount)}
                                    </span>
                                  </div>
                                  {pay.description && (
                                    <p className="text-[11px] font-medium text-amber-950/80 bg-amber-50/70 border border-amber-100 rounded-md px-2 py-0.5 inline-block">
                                      {pay.description}
                                    </p>
                                  )}
                                </div>
                              ) : (
                                <span className="font-semibold capitalize">{pay.method}</span>
                              )}
                            </td>
                            <td className={`py-2.5 text-right font-bold ${isBarter ? 'text-amber-700' : 'text-emerald-600'}`}>
                              {formatCurrency(pay.amount)}
                            </td>
                            <td className="py-2.5 pl-4 text-gray-500 max-w-xs truncate" title={pay.notes}>
                              {pay.notes || "--"}
                            </td>
                          </tr>
                        );
                      })}
                      {paymentsList.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-gray-400 italic">Nenhum pagamento registrado.</td>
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
            <div className="w-full animate-in fade-in duration-150">
              <OrderProductionSheet
                order={effectiveOrder}
                products={safeProducts}
                insumos={safeInsumos}
                currentUserLabel={user?.email || user?.displayName || "Membro da Equipe"}
                onOrderUpdated={(patch) => {
                  setLivePatch((prev) => ({ ...prev, ...patch }));
                }}
              />
            </div>
          )}

          {/* TAB: ARQUIVOS */}
          {activeTab === "arquivos" && (
            <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4 animate-in fade-in duration-150 text-xs">
              <div className="border-b border-white pb-2 flex items-center justify-between">
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block">Centro de Documentação e Anexos</h3>
                <span className="text-[10px] text-gray-400 font-bold uppercase">Arquivos Anexados</span>
              </div>

              {/* Categorized file listing and tools */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                
                {/* CUPOM NÃO FISCAL DOCUMENT ROW */}
                <div className="p-3 border border-white/60 rounded-xl bg-white/50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-white border border-white flex items-center justify-center text-gray-400">
                      <FileText size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-gray-700">Orçamento (A4) / Cupom 58mm</p>
                      <p className="text-[10px] text-gray-400">Visualize, baixe em PDF ou imprima o resumo térmico</p>
                    </div>
                  </div>
                  {onPrint ? (
                    <button 
                      onClick={() => onPrint(order)}
                      className="p-1.5 hover:bg-pink-100 rounded-lg text-gray-700 transition-colors"
                      title="Abrir Orçamento (A4) e Cupom 58mm"
                    >
                      <Download size={14} />
                    </button>
                  ) : (
                    <span className="text-[10px] text-gray-400">Indisponível</span>
                  )}
                </div>

                {/* ETIQUETA DOCUMENT ROW */}
                <div className="p-3 border border-white/60 rounded-xl bg-white/50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-white border border-white flex items-center justify-center text-gray-400">
                      <Package size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-gray-700">Etiqueta de Envio (A6)</p>
                      <p className="text-[10px] text-gray-400">Etiqueta de identificação da caixa</p>
                    </div>
                  </div>
                  <button 
                    onClick={() => setIsLabelModalOpen(true)}
                    className="p-1.5 hover:bg-pink-100 rounded-lg text-gray-700 transition-colors"
                    title="Gerar/Imprimir"
                  >
                    <Download size={14} />
                  </button>
                </div>

                {/* COMPROVANTE PIX ROW */}
                <div className="p-3 border border-white/60 rounded-xl bg-white/50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-white border border-white flex items-center justify-center text-gray-400">
                      <CreditCard size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-gray-700">Comprovante de Pagamento</p>
                      <p className="text-[10px] text-gray-400">Comprovante do PIX ou depósito</p>
                    </div>
                  </div>
                  <span className="text-[10px] text-gray-400 italic">Pendente</span>
                </div>

                {/* IMAGENS DA PRODUÇÃO OR CUSTOM PHOTOS */}
                <div className="p-3 border border-white/60 rounded-xl bg-white/50 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-white border border-white flex items-center justify-center text-gray-400">
                      <Paperclip size={16} />
                    </div>
                    <div>
                      <p className="font-bold text-gray-700">Fotos da Produção</p>
                      <p className="text-[10px] text-gray-400">{(order.photos?.length || 0)} fotos anexadas</p>
                    </div>
                  </div>
                  <span className="text-[10px] text-gray-400 italic">--</span>
                </div>

              </div>

              {/* UPLOAD ZONE */}
              <div className="border border-dashed border-pink-200 rounded-[22px] p-6 flex flex-col items-center justify-center gap-2 bg-white/40 hover:bg-white/60 transition-all cursor-pointer">
                <Upload size={18} className="text-pink-400" />
                <p className="text-xs font-bold text-gray-700">Anexar Novo Arquivo</p>
                <p className="text-[10px] text-gray-400">Arraste comprovantes, fotos ou PDFs para cá</p>
              </div>
            </div>
          )}

          {/* TAB: HISTÓRICO */}
          {activeTab === "historico" && (
            <div className="bg-white/75 backdrop-blur-md border border-white/80 rounded-[22px] p-6 shadow-sm space-y-4 animate-in fade-in duration-150">
              <div className="border-b border-white pb-2">
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-widest block">Histórico de Eventos e Auditoria</h3>
              </div>

              <div className="relative pl-3 space-y-4 before:absolute before:inset-y-0 before:left-[15px] before:w-0.5 before:bg-pink-100">
                {timelineEvents.map((event) => (
                  <div key={event.id} className="relative flex gap-3 text-xs">
                    <div className="w-2 h-2 rounded-full bg-pink-500 border-2 border-white shrink-0 mt-1 z-10 -ml-1" />
                    <div>
                      <p className="font-semibold text-gray-700">{event.description}</p>
                      <div className="flex items-center gap-1.5 mt-0.5 text-[10px] font-medium text-gray-400">
                        <span>{formatTimelineDate(event.date)}</span>
                        <span className="w-1 h-1 rounded-full bg-pink-100" />
                        <span>{event.time}</span>
                        <span className="w-1 h-1 rounded-full bg-pink-100" />
                        <span>{event.user}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

        </div>
      </div>

      {/* RODAPÉ OPERACIONAL FIXO */}
      <div className="bg-white/80 backdrop-blur-md border-t border-white/90 p-4 flex items-center justify-end gap-2 shrink-0 z-30 shadow-[0_-10px_30px_rgba(0,0,0,0.02)]">
        <button 
          onClick={onBack}
          className="px-4 py-2 bg-white/80 border border-white/90 text-gray-700 hover:bg-pink-50 rounded-xl font-bold text-xs transition-all shadow-sm"
        >
          Voltar
        </button>
        <button 
          onClick={handleSave}
          disabled={isSaving}
          className="flex items-center gap-1.5 px-5 py-2 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl font-bold text-xs shadow-md transition-all disabled:opacity-50"
        >
          {isSaving ? "Salvando..." : (
            <>
              <Save size={14} /> Salvar Alterações
            </>
          )}
        </button>
      </div>

      {/* MODAL DE REGISTRAR PAGAMENTO */}
      {isPaymentModalOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/35 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-[#FDF8F5]/95 backdrop-blur-lg border border-white/80 w-full max-w-sm rounded-[24px] p-6 shadow-2xl animate-in zoom-in-95 duration-150">
            <div className="flex justify-between items-center mb-4 border-b border-pink-100 pb-2">
              <h3 className="text-sm font-bold text-gray-800 tracking-tight">Registrar Pagamento</h3>
              <button onClick={() => setIsPaymentModalOpen(false)} className="text-gray-400 hover:text-pink-600 transition-colors">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">Forma de pagamento</label>
                <select 
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                >
                  <option value="pix">PIX</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="credito">Cartão de Crédito</option>
                  <option value="debito">Cartão de Débito</option>
                  <option value="transferencia">Transferência</option>
                  <option value="boleto">Boleto</option>
                  <option value="barter">Permuta</option>
                  <option value="outro">Outro</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">
                  {paymentMethod === 'barter' ? "Valor da Permuta (R$)" : "Valor pago"}
                </label>
                <input 
                  type="text" 
                  placeholder="R$ 0,00"
                  value={paymentValue}
                  onChange={(e) => setPaymentValue(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                />
              </div>

              {paymentMethod === 'barter' && (
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-amber-800 block">
                    Descrição do que foi recebido <span className="text-pink-500">*</span>
                  </label>
                  <input 
                    type="text" 
                    placeholder="Ex: Divulgação no Instagram, Ensaio fotográfico..."
                    value={barterDescription}
                    onChange={(e) => setBarterDescription(e.target.value)}
                    className="w-full bg-white border border-amber-200 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:border-amber-400 transition-all text-gray-800"
                    required
                  />
                  <p className="text-[10px] text-amber-700/80">
                    Obrigatório: especifique o serviço ou produto recebido em troca.
                  </p>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">Data do pagamento</label>
                <input 
                  type="date" 
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-bold text-gray-400 block">Observação (opcional)</label>
                <input 
                  type="text" 
                  placeholder="Ex: Pagamento integral via Pix..."
                  value={paymentNotes}
                  onChange={(e) => setPaymentNotes(e.target.value)}
                  className="w-full bg-white/60 border border-pink-100/85 rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none focus:bg-white focus:border-pink-300 transition-all text-gray-700"
                />
              </div>

              {order.paymentMode === 'planned' && order.remainingInstallments && (
                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-gray-400 block">Parcelas</label>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {Array.from({ length: order.remainingInstallments }).map((_, idx) => {
                      const isChecked = selectedInstallments.includes(idx);
                      return (
                        <label key={idx} className="flex items-center gap-2 p-2 rounded-xl bg-white/60 border border-pink-100/50 cursor-pointer hover:bg-white transition-all">
                          <input 
                            type="checkbox" 
                            checked={isChecked}
                            onChange={() => handleToggleInstallment(idx)}
                            className="w-3.5 h-3.5 rounded text-pink-600 border-pink-200 focus:ring-pink-500 focus:ring-offset-0" 
                          />
                          <span className="text-[11px] font-medium text-gray-700">Parcela {idx + 1} de {order.remainingInstallments} - {formatCurrency(order.remainingInstallmentValue || 0)}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-6 flex gap-2">
               <button onClick={() => setIsPaymentModalOpen(false)} className="flex-1 py-2.5 bg-white border border-white/90 text-gray-600 hover:bg-pink-50 rounded-xl font-bold text-xs transition-all shadow-sm">
                 Cancelar
               </button>
               <button 
                 onClick={() => {
                   const parsedValue = parseFloat(paymentValue.replace(",", "."));
                   if (isNaN(parsedValue) || parsedValue <= 0) return;
                   if (paymentMethod === 'barter' && !barterDescription.trim()) return;
                   if (order.paymentMode === 'planned' && order.remainingInstallments) {
                     const instVal = order.remainingInstallmentValue || 0;
                     if (selectedInstallments.length === 0) return;
                     if (parsedValue < (selectedInstallments.length * instVal)) return;
                   }
                   if (onSave) {
                     const isInstallmentPayment = order.paymentMode === 'planned' && order.remainingInstallments;
                     const newRemainingInstallments = isInstallmentPayment
                       ? Math.max(0, order.remainingInstallments - selectedInstallments.length)
                       : undefined;
                     
                     const preservedPayments = [...paymentsList];
                     const basePayments = order.payments && order.payments.length > 0 
                       ? [...order.payments]
                       : (preservedPayments.length > 0 ? [...preservedPayments] : []);
                     
                     const newPayment: OrderPayment = {
                       id: Date.now().toString(),
                       date: paymentDate || new Date().toISOString().split('T')[0],
                       amount: parsedValue,
                       method: paymentMethod,
                       description: paymentMethod === 'barter' ? barterDescription.trim() : undefined,
                       notes: paymentNotes || ""
                     };
                     
                     const updatedPayments = [...basePayments, newPayment];
                     const totalPaid = updatedPayments.reduce((sum, p) => sum + p.amount, 0);
                     const isFullyPaid = totalPaid >= total - 0.01;
                     
                     onSave({
                       id: order.id,
                       payments: updatedPayments,
                       paymentStatus: isFullyPaid ? 'paid' : 'partial',
                       remainingInstallments: newRemainingInstallments,
                       updatedBy: user?.email || user?.displayName || "Membro da Equipe"
                     });
                   }
                   setIsPaymentModalOpen(false);
                 }}
                 disabled={
                   (() => {
                     const valNum = parseFloat(paymentValue.replace(",", "."));
                     if (isNaN(valNum) || valNum <= 0) return true;
                     if (paymentMethod === 'barter' && !barterDescription.trim()) return true;
                     if (order.paymentMode === 'planned' && order.remainingInstallments) {
                       const instVal = order.remainingInstallmentValue || 0;
                       if (selectedInstallments.length === 0) return true;
                       if (valNum < (selectedInstallments.length * instVal)) return true;
                     }
                     return false;
                   })()
                 }
                 className="flex-1 py-2.5 bg-gradient-to-b from-pink-400 to-pink-500 hover:from-pink-500 hover:to-pink-600 text-white rounded-xl font-bold text-xs shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed"
               >
                 Confirmar Pagamento
               </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE ETIQUETA A6 */}
      {isLabelModalOpen && (
        <OrderPrintA6Modal order={order} onClose={() => setIsLabelModalOpen(false)} />
      )}

    </div>
  );
};
