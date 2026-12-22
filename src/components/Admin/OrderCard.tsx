import React, { useState } from "react";
import { Order } from "../../types";
import { formatCurrency } from "../../lib/currencyUtils";
import { formatOrderDateBR } from "../../lib/dateUtils";
import { formatPhone } from "../../utils/masks";
import { computeOrderFinancials } from "../../utils/orderRules";
import {
  MoreVertical,
  Printer,
  Copy,
  Tag,
  Eye,
  RefreshCw,
  Calendar,
  Clock,
  Phone,
  MapPin,
  Trash2,
  CreditCard,
  Edit,
  FileText,
} from "lucide-react";
import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { appConfirm, appToast } from "../AppDialogProvider";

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
}) => {
  const orchestrator = useAdminOrchestrator();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const menuItems = [
    {
      label: "Abrir resumo",
      icon: <Eye size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => onViewDetails(order.id),
    },
    {
      label: "Financeiro / Link MP",
      icon: <CreditCard size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => {
        if (onRegisterPayment) onRegisterPayment(order.id);
      },
    },
    {
      label: "Alterar status",
      icon: <RefreshCw size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => onChangeStatusRequest(order),
    },
    ...(onPrintQuote
      ? [
          {
            label: "Orçamento A4",
            icon: <FileText size={14} strokeWidth={1.7} />,
            danger: false,
            action: () => onPrintQuote(order),
          },
        ]
      : []),
    {
      label: "Cupom 58 mm",
      icon: <Printer size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => onPrint(order),
    },
    {
      label: "Etiqueta 58 mm",
      icon: <Tag size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => onGenerateLabel(order),
    },
    {
      label: "Duplicar pedido",
      icon: <Copy size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => onDuplicate(order),
    },
    {
      label: "Editar",
      icon: <Edit size={14} strokeWidth={1.7} />,
      danger: false,
      action: () => onChangeStatusRequest(order),
    },
    {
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
        if (confirmed && onDelete) {
          try {
            await onDelete(order.id);
            appToast("Pedido excluído com sucesso!", "success");
          } catch {
            appToast("Erro ao excluir o pedido.", "error");
          }
        }
      },
    },
  ];

  const priorityMeta =
    order.priority && order.priority !== "normal"
      ? PRIORITY_BADGE_MAP[order.priority.toLowerCase()]
      : null;

  const formattedCreatedAt = formatOrderDateBR(order.createdAt);
  const formattedDeliveryDate = formatOrderDateBR(order.deliveryDate);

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

          <div className="relative">
            <button
              type="button"
              aria-label={`Ações do pedido #${order.code || order.id}`}
              onClick={(e) => {
                e.stopPropagation();
                setIsMenuOpen((prev) => !prev);
              }}
              className="admin-btn-compact admin-orders-menu-trigger inline-flex items-center justify-center cursor-pointer"
            >
              <MoreVertical size={16} strokeWidth={1.7} />
            </button>

            {isMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsMenuOpen(false);
                  }}
                />
                <div className="absolute right-0 top-full mt-1.5 w-52 bg-white/98 backdrop-blur-xl border border-slate-200/90 rounded-[12px] shadow-xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                  {menuItems.map((item, idx) => (
                    <button
                      type="button"
                      key={idx}
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsMenuOpen(false);
                        void item.action();
                      }}
                      className={`admin-btn-compact admin-orders-menu-item w-full flex items-center gap-2.5 px-2.5 py-2 text-left cursor-pointer ${
                        item.danger ? "admin-orders-menu-item-danger" : ""
                      }`}
                    >
                      <span className="shrink-0 opacity-80">{item.icon}</span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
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
            {order.paymentMethod || "Pgto não informado"}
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
              title="Prazo de entrega"
            >
              <Clock size={12} strokeWidth={1.7} className="text-pink-500 shrink-0" />
              Prazo: {formattedDeliveryDate}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
