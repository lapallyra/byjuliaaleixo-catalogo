import React, { useState } from "react";
import { Order } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatOrderDateBR } from "@lapallyra/domain-rules";
import { formatPhone } from "@lapallyra/domain-rules";
import { computeOrderFinancials } from "@lapallyra/domain-rules";
import { resolvePaymentMethodLabelPT } from "@lapallyra/domain-rules";
import {
  formatDateKeyBR,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
} from "@lapallyra/domain-rules";
import {
  Printer,
  Copy,
  Tag,
  Eye,
  RefreshCw,
  Calendar,
  CalendarClock,
  Clock,
  Layers,
  Link2,
  Phone,
  MapPin,
  Trash2,
  CreditCard,
  Edit,
  FileText,
} from "lucide-react";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { appConfirm, appToast } from "../AppDialogProvider";
import { OrderActionMenu, OrderActionMenuItem } from "./OrderActionMenu";

export type OrderStatusTone = "neutral" | "sky" | "amber" | "lilac" | "rose" | "emerald" | "danger";

export interface OrderStatusPresentation {
  label: string;
  tone: OrderStatusTone;
  dotClass: string;
}

interface OrderCardProps {
  order: Order;
  productInfo: { image: string | null | undefined; name: string; count: number };
  statusInfo: OrderStatusPresentation;
  onViewDetails: (id: string) => void;
  onChangeStatusRequest: (order: Order) => void;
  onUpdateStatus: (id: string, status: Order["status"]) => void;
  onDuplicate: (order: Order) => void;
  onPrintQuote?: (order: Order) => void;
  onPrint: (order: Order) => void;
  onGenerateLabel: (order: Order) => void;
  isSelected: boolean;
  onToggleSelect: () => void;
  onDelete?: (id: string) => Promise<void> | void;
  onRegisterPayment?: (id: string) => void;
  onViewProduction?: (id: string) => void;
  onCopyTrackingLink?: (order: Order) => void;
  canEdit?: boolean;
  canCreate?: boolean;
  canFinancial?: boolean;
  canDelete?: boolean;
  canViewProduction?: boolean;
}

const PRIORITY_BADGE_MAP: Record<string, { label: string; className: string }> = {
  baixa: {
    label: "Baixa",
    className: "bg-slate-50 text-slate-600 border-slate-200/80",
  },
  alta: {
    label: "Alta",
    className: "bg-amber-50/90 text-amber-700 border-amber-200/80",
  },
  urgente: {
    label: "Urgente",
    className: "bg-rose-50/90 text-rose-700 border-rose-200/80",
  },
};

export const OrderCard: React.FC<OrderCardProps> = ({
  order,
  productInfo,
  statusInfo,
  onViewDetails,
  onChangeStatusRequest,
  onDuplicate,
  onPrintQuote,
  onPrint,
  onGenerateLabel,
  isSelected,
  onToggleSelect,
  onDelete,
  onRegisterPayment,
  onViewProduction,
  onCopyTrackingLink,
  canEdit = true,
  canCreate = true,
  canFinancial = true,
  canDelete = true,
  canViewProduction = true,
}) => {
  const orchestrator = useAdminOrchestrator();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const menuItems: OrderActionMenuItem[] = [
    {
      id: "view-details",
      label: "Abrir resumo",
      icon: <Eye size={14} strokeWidth={1.7} />,
      action: () => onViewDetails(order.id),
    },
    ...(canViewProduction && onViewProduction
      ? [
          {
            id: "production",
            label: "Consultar produção",
            icon: <Layers size={14} strokeWidth={1.7} />,
            action: () => onViewProduction(order.id),
          },
        ]
      : []),
    ...(canFinancial && onRegisterPayment
      ? [
          {
            id: "financial",
            label: "Registrar pagamento / Link MP",
            icon: <CreditCard size={14} strokeWidth={1.7} />,
            action: () => onRegisterPayment(order.id),
          },
        ]
      : []),
    ...(onCopyTrackingLink
      ? [
          {
            id: "copy-tracking",
            label: "Copiar link de acompanhamento",
            icon: <Link2 size={14} strokeWidth={1.7} />,
            action: () => onCopyTrackingLink(order),
          },
        ]
      : []),
    ...(canEdit
      ? [
          {
            id: "change-status",
            label: "Alterar status",
            icon: <RefreshCw size={14} strokeWidth={1.7} />,
            action: () => onChangeStatusRequest(order),
          },
        ]
      : []),
    ...(onPrintQuote
      ? [
          {
            id: "quote-a4",
            label: "Orçamento A4",
            icon: <FileText size={14} strokeWidth={1.7} />,
            action: () => onPrintQuote(order),
          },
        ]
      : []),
    {
      id: "coupon-58mm",
      label: "Cupom 58 mm",
      icon: <Printer size={14} strokeWidth={1.7} />,
      action: () => onPrint(order),
    },
    {
      id: "label-58mm",
      label: "Etiqueta A6",
      icon: <Tag size={14} strokeWidth={1.7} />,
      action: () => onGenerateLabel(order),
    },
    ...(canCreate
      ? [
          {
            id: "duplicate",
            label: "Duplicar como rascunho",
            icon: <Copy size={14} strokeWidth={1.7} />,
            action: () => onDuplicate(order),
          },
        ]
      : []),
    ...(canEdit
      ? [
          {
            id: "edit",
            label: "Editar pedido",
            icon: <Edit size={14} strokeWidth={1.7} />,
            action: () => onChangeStatusRequest(order),
          },
        ]
      : []),
    ...(canDelete && onDelete
      ? [
          {
            id: "delete",
            label: "Excluir",
            icon: <Trash2 size={14} strokeWidth={1.7} />,
            danger: true,
            action: async () => {
              const confirmed = await appConfirm({
                title: "Excluir pedido?",
                message: `Deseja realmente excluir o pedido #${order.code || order.id}? Esta ação não pode ser desfeita.`,
                confirmLabel: "Sim, excluir",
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

  const priorityMeta =
    order.priority && order.priority !== "normal"
      ? PRIORITY_BADGE_MAP[order.priority.toLowerCase()]
      : null;

  const formattedCreatedAt = formatOrderDateBR(order.createdAt);
  const activeDeliveryKey = resolveOrderActiveDeliveryDate(order);
  const originalDeliveryKey = resolveOrderOriginalDeliveryDate(order);
  const isRescheduled = hasOrderDeliveryReschedule(order);
  const formattedDeliveryDate = activeDeliveryKey
    ? formatDateKeyBR(activeDeliveryKey)
    : formatOrderDateBR(order.deliveryDate);

  return (
    <div
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest("input, button, [data-order-menu]")) return;
        orchestrator.registerInteraction();
        onViewDetails(order.id!);
      }}
      className={`admin-orders-card relative p-3 sm:p-4 cursor-pointer flex flex-col justify-between ${
        isMenuOpen ? "z-50" : "z-10"
      } ${isSelected ? "admin-orders-card-selected" : ""}`}
    >
      {/* Top Row: Selection + Code + Tags + Status + Actions */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <input
            type="checkbox"
            checked={isSelected}
            aria-label={`Selecionar pedido #${order.code || order.id}`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              e.stopPropagation();
              onToggleSelect();
            }}
            className="w-4 h-4 rounded border-slate-300 cursor-pointer shrink-0"
          />

          <span className="inline-flex items-center px-2 py-0.5 rounded-[7px] bg-slate-100/85 border border-slate-200/75 text-[11px] font-medium font-mono text-[#475569] tabular-nums shrink-0">
            #{order.code}
          </span>

          {order.operationType === "investment" && (
            <>
              <span className="inline-flex items-center px-2 py-0.5 rounded-[7px] text-[11px] font-medium bg-violet-50/90 text-violet-700 border border-violet-200/75 shrink-0">
                Investimento
              </span>
              {order.investmentPurpose && (
                <span
                  className="inline-flex items-center px-2 py-0.5 rounded-[7px] text-[11px] font-normal bg-violet-50/60 text-violet-700 truncate max-w-[140px]"
                  title={order.investmentPurpose}
                >
                  {order.investmentPurpose}
                </span>
              )}
            </>
          )}

          {order.operationType === "barter" && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-[7px] text-[11px] font-medium bg-amber-50/90 text-amber-700 border border-amber-200/75 shrink-0">
              Permuta
            </span>
          )}

          {priorityMeta && (
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-[7px] text-[11px] font-medium border shrink-0 ${priorityMeta.className}`}
            >
              {priorityMeta.label}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0" data-order-menu>
          <span
            className={`admin-order-status admin-order-status-${statusInfo.tone}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusInfo.dotClass}`} />
            {statusInfo.label}
          </span>

          <OrderActionMenu
            items={menuItems}
            ariaLabel={`Ações do pedido #${order.code || order.id}`}
            menuWidthPx={212}
            onOpenChange={setIsMenuOpen}
          />
        </div>
      </div>

      {/* Middle Row: Customer & Product (Left) + Value & Payment (Right) */}
      <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-[#1E293B] truncate leading-snug">
            {order.customerName || "Cliente não informado"}
          </div>
          <p className="text-[13px] text-[#64748B] truncate mt-0.5 leading-snug">
            {productInfo.name}
            {productInfo.count > 1 ? ` (${productInfo.count}x)` : ""}
          </p>
        </div>

        <div className="flex sm:flex-col items-baseline sm:items-end justify-between sm:justify-center gap-1 shrink-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-[15px] font-semibold text-[#1E293B] tabular-nums tracking-[-0.01em]">
              {formatCurrency(computeOrderFinancials(order).total)}
            </span>
            {order.operationType === "investment" && (
              <span className="text-[11px] font-medium text-violet-600">Ref.</span>
            )}
          </div>
          <span className="text-[12px] font-normal text-[#64748B] truncate max-w-[160px]">
            {resolvePaymentMethodLabelPT(order.paymentMethod)}
          </span>
        </div>
      </div>

      {/* Bottom Meta Row: Contact, City, Created Date, Deadline */}
      <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[12px] text-[#64748B]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
          <span className="inline-flex items-center gap-1.5 shrink-0 tabular-nums">
            <Phone size={12} strokeWidth={1.65} className="text-[#94A3B8] shrink-0" />
            {order.contact ? formatPhone(order.contact) : "Sem contato"}
          </span>
          {order.customerCity && (
            <span className="inline-flex items-center gap-1 min-w-0 truncate max-w-[160px]">
              <MapPin size={12} strokeWidth={1.65} className="text-[#94A3B8] shrink-0" />
              <span className="truncate">{order.customerCity}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 shrink-0 tabular-nums">
          <span className="inline-flex items-center gap-1" title="Data do pedido">
            <Calendar size={12} strokeWidth={1.65} className="text-[#94A3B8] shrink-0" />
            Pedido: {formattedCreatedAt || "Não informado"}
          </span>
          {formattedDeliveryDate && (
            <span
              className="inline-flex items-center gap-1 text-[#475569] font-medium"
              title={
                isRescheduled && originalDeliveryKey
                  ? `Entrega reagendada (previsão original: ${formatDateKeyBR(originalDeliveryKey)})`
                  : "Prazo de entrega"
              }
            >
              {isRescheduled ? (
                <CalendarClock size={12} strokeWidth={1.75} className="text-[#A88334] shrink-0" />
              ) : (
                <Clock size={12} strokeWidth={1.7} className="text-pink-500 shrink-0" />
              )}
              Prazo: {formattedDeliveryDate}
            </span>
          )}
          {isRescheduled && (
            <span
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] bg-[#FAF8F5] border border-[#D4AF37]/55 text-[10.5px] font-semibold text-[#0F2C59]"
              title={
                originalDeliveryKey
                  ? `Previsão original: ${formatDateKeyBR(originalDeliveryKey)}`
                  : "Entrega reagendada"
              }
            >
              <CalendarClock size={10} className="text-[#A88334]" />
              Entrega reagendada
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
