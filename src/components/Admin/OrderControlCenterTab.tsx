import React, { useState, useMemo, useEffect } from "react";
import {
  Clock,
  ArrowRight,
  Package,
  Search,
  CheckCircle2,
  Zap,
  MoreVertical,
  AlertTriangle,
  ArrowUpRight,
} from "lucide-react";
import { Order, CompanyId } from "../../types";
import { HorizontalScroll } from "../shared/HorizontalScroll";
import { db, auth } from "../../lib/firebase";
import { handleFirestoreError, OperationType } from "../../services/firebaseService";
import { collection, query, where, onSnapshot, limit } from "firebase/firestore";
import { getAdminAuthHeaders } from "../../utils/adminAuthHeader";
import { formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";
import { calculateOrderPriority, getPriorityStyles, PriorityResult } from "../../utils/priorityUtils";
import { formatCurrency } from "../../lib/currencyUtils";

interface OrderControlCenterTabProps {
  companyId?: CompanyId;
  onOpenOrder: (order: Order) => void;
  onViewProductionPlan?: () => void;
}

const STAGES = [
  {
    id: "pending_prod",
    label: "Aguardando produção",
    statuses: ["waiting_payment", "novo pedido", "pending", "approval", "waiting_production"],
    dotClass: "bg-orange-500",
  },
  {
    id: "in_production",
    label: "Em produção",
    statuses: ["production"],
    dotClass: "bg-blue-500",
  },
  {
    id: "finishing",
    label: "Em acabamento",
    statuses: ["assembly", "conferencing", "packaging"],
    dotClass: "bg-indigo-500",
  },
  {
    id: "ready",
    label: "Pronto",
    statuses: ["ready"],
    dotClass: "bg-amber-500",
  },
  {
    id: "waiting_delivery",
    label: "Aguardando retirada / envio",
    statuses: ["waiting_delivery_release", "delivery"],
    dotClass: "bg-emerald-500",
  },
];

const STATUS_FLOW: Record<string, string> = {
  waiting_payment: "waiting_production",
  "novo pedido": "waiting_production",
  pending: "waiting_production",
  approval: "waiting_production",
  waiting_production: "production",
  production: "assembly",
  assembly: "ready",
  conferencing: "ready",
  packaging: "ready",
  ready: "waiting_delivery_release",
  waiting_delivery_release: "delivery",
  delivery: "delivered",
};

export const OrderControlCenterTab: React.FC<OrderControlCenterTabProps> = React.memo(
  ({ onOpenOrder, onViewProductionPlan }) => {
    const [orders, setOrders] = useState<(Order & { priorityInfo: PriorityResult })[]>([]);
    const [searchTerm, setSearchTerm] = useState("");

    useEffect(() => {
      if (!auth.currentUser) {
        return;
      }
      const q = query(
        collection(db, "orders"),
        where("status", "not-in", ["delivered", "cancelled"]),
        limit(200)
      );

      const unsub = onSnapshot(
        q,
        (snap) => {
          const ordersData = snap.docs.map((docSnap) => {
            const data = { id: docSnap.id, ...docSnap.data() } as Order;
            return {
              ...data,
              priorityInfo: calculateOrderPriority(data),
            };
          });
          setOrders(ordersData);
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, "orders", false);
        }
      );

      return () => unsub();
    }, []);

    const handleMoveStatus = async (order: Order) => {
      const nextStatus = STATUS_FLOW[order.status];
      if (!nextStatus) return;

      try {
        await fetch(`/api/orders/${order.id}/update`, {
          method: "POST",
          headers: await getAdminAuthHeaders(true),
          body: JSON.stringify({
            updateData: {
              status: nextStatus as any,
              updatedAt: new Date(),
              history: {
                status: nextStatus,
                timestamp: new Date(),
                description: `Movimentação rápida via Centro de Controle`,
              },
            },
          }),
        });
      } catch (error) {
        console.error("Error moving order:", error);
      }
    };

    const filteredOrders = orders.filter(
      (o) =>
        o.code?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        o.customerName?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const recommendedProductionOrder = useMemo(() => {
      return [...orders]
        .filter((o) => ["waiting_production", "production", "assembly"].includes(o.status))
        .sort((a, b) => b.priorityInfo.score - a.priorityInfo.score)
        .slice(0, 5);
    }, [orders]);

    const urgentAlerts = useMemo(() => {
      return orders.filter(
        (o) =>
          o.priorityInfo.priority === "URGENTE" &&
          ["waiting_production", "pending"].includes(o.status)
      );
    }, [orders]);

    return (
      <div className="w-full flex flex-col gap-4 animate-in fade-in duration-200">
        {/* Top Bar */}
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-amber-500 flex items-center justify-center shrink-0">
              <Zap size={16} className="fill-amber-400" />
            </div>
            <div className="min-w-0">
              <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1E293B] truncate">
                Centro de controle
              </h1>
              <p className="text-[12px] text-[#64748B] truncate">
                Priorização operacional em tempo real
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            <div className="relative flex-1 md:w-64 min-w-0">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
              />
              <input
                type="text"
                placeholder="Buscar por código ou cliente..."
                className="w-full h-[42px] pl-9 pr-3 rounded-[10px] text-[14px]"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>
            <div className="inline-flex items-center gap-1.5 h-[38px] px-3 bg-rose-50/85 border border-rose-200/80 rounded-[10px] shrink-0">
              <div className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
              <span className="text-[12px] font-medium text-rose-700 tabular-nums whitespace-nowrap">
                {orders.length} ativos
              </span>
            </div>
          </div>
        </div>

        {/* Main Content: Responsive Board + Side Panel */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-4 items-start">
          {/* Kanban Board */}
          <HorizontalScroll className="gap-3 pb-2 items-start">
            {STAGES.map((stage) => {
              const stageOrders = filteredOrders.filter((o) =>
                stage.statuses.includes(o.status)
              );

              return (
                <div
                  key={stage.id}
                  className="admin-glass-surface rounded-[12px] p-3 min-w-[260px] w-[260px] sm:min-w-[275px] sm:w-[275px] shrink-0 flex flex-col gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className={`w-2 h-2 rounded-full shrink-0 ${stage.dotClass}`} />
                      <h3 className="text-[13px] font-semibold text-[#1E293B] truncate">
                        {stage.label}
                      </h3>
                    </div>
                    <span className="text-[12px] font-semibold text-[#64748B] bg-slate-50 px-2 py-0.5 rounded-[8px] border border-slate-200/70 tabular-nums shrink-0">
                      {stageOrders.length}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {stageOrders.length === 0 ? (
                      <div className="flex flex-col items-center justify-center py-8 text-center opacity-60">
                        <Package size={24} className="text-slate-300 mb-1.5" />
                        <p className="text-[12px] text-[#94A3B8]">Nenhum pedido</p>
                      </div>
                    ) : (
                      stageOrders.map((order) => {
                        const styles = getPriorityStyles(order.priorityInfo.priority);
                        const timeInStatus = order.updatedAt?.toDate
                          ? formatDistanceToNow(order.updatedAt.toDate(), { locale: ptBR })
                          : "Não informado";

                        return (
                          <div
                            key={order.id}
                            className={`bg-white p-3 rounded-[10px] border border-slate-200/80 border-l-4 transition-all hover:shadow-sm group ${
                              order.priorityInfo.priority === "URGENTE"
                                ? "border-l-rose-500"
                                : order.priorityInfo.priority === "ALTA"
                                ? "border-l-orange-500"
                                : order.priorityInfo.priority === "NORMAL"
                                ? "border-l-blue-500"
                                : "border-l-slate-300"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-[11px] font-semibold font-mono text-[#64748B] tabular-nums">
                                  #{order.code}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[6px] text-[11px] font-medium ${styles.bg} ${styles.text}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${styles.dot}`} />
                                  {order.priorityInfo.priority}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => onOpenOrder(order)}
                                aria-label={`Detalhes pedido #${order.code}`}
                                className="admin-btn-compact admin-btn-ghost w-7 h-7 rounded-[8px] flex items-center justify-center text-[#94A3B8] hover:text-[#1E293B] cursor-pointer"
                              >
                                <MoreVertical size={14} />
                              </button>
                            </div>

                            <p
                              onClick={() => onOpenOrder(order)}
                              className="text-[13px] font-semibold text-[#1E293B] hover:text-[#DB2777] transition-colors truncate cursor-pointer"
                            >
                              {order.customerName}
                            </p>

                            <div className="flex items-center gap-1.5 mt-1 mb-2.5">
                              <Package size={12} className="text-[#94A3B8] shrink-0" />
                              <p className="text-[12px] text-[#64748B] truncate">
                                {order.items?.[0]?.product_name || "Personalizado"}
                              </p>
                            </div>

                            <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                              <div className="flex flex-col min-w-0">
                                <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                                  <Clock size={11} />
                                  Há {timeInStatus}
                                </span>
                                <span
                                  className={`text-[12px] font-semibold mt-0.5 ${
                                    order.priorityInfo.isDelayed ? "text-rose-600" : "text-[#1E293B]"
                                  }`}
                                >
                                  {order.priorityInfo.remainingTime}
                                </span>
                              </div>

                              {STATUS_FLOW[order.status] && (
                                <button
                                  type="button"
                                  onClick={() => handleMoveStatus(order)}
                                  aria-label="Avançar pedido"
                                  className="admin-btn-primary h-[32px] min-h-[32px] w-[32px] p-0 rounded-[8px] flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <ArrowRight size={14} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </HorizontalScroll>

          {/* Side Intelligence Panel */}
          <div className="flex flex-col gap-3 min-w-0">
            {urgentAlerts.length > 0 && (
              <div className="admin-glass-surface admin-glass-tint-rose rounded-[12px] p-3 sm:p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-rose-700">
                  <AlertTriangle size={16} />
                  <h2 className="whitespace-nowrap text-[16px] font-semibold">Alertas críticos</h2>
                </div>
                <div className="space-y-2">
                  {urgentAlerts.map((o) => (
                    <div
                      key={o.id}
                      className="p-2.5 bg-white/90 border border-rose-200/80 rounded-[10px] space-y-1.5"
                    >
                      <p className="text-[12px] font-semibold text-rose-700 truncate">
                        #{o.code} · {o.customerName}
                      </p>
                      <p className="text-[12px] text-[#475569]">
                        Pedido urgente sem produção iniciada.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleMoveStatus(o)}
                        className="admin-btn-danger w-full h-[34px] min-h-[34px] rounded-[8px] text-[12px] font-medium cursor-pointer"
                      >
                        Iniciar agora
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="admin-glass-surface admin-glass-tint-lilac rounded-[12px] p-3 sm:p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                  Ordem recomendada
                </h2>
                <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-[6px] text-[11px] font-semibold shrink-0">
                  Top prioridade
                </span>
              </div>

              <div className="space-y-2">
                {recommendedProductionOrder.length === 0 ? (
                  <div className="py-6 text-center text-[#64748B]">
                    <CheckCircle2 size={20} className="mx-auto mb-1.5 text-emerald-500" />
                    <p className="text-[12px]">Tudo em dia!</p>
                  </div>
                ) : (
                  recommendedProductionOrder.map((o, idx) => (
                    <div
                      key={o.id}
                      onClick={() => onOpenOrder(o)}
                      className="flex items-start gap-2.5 p-2 rounded-[10px] bg-white/80 border border-slate-200/70 hover:border-pink-200 cursor-pointer transition-colors"
                    >
                      <div className="w-5 h-5 bg-slate-100 text-[#1E293B] rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 mt-0.5">
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[13px] font-semibold text-[#1E293B] truncate">
                            {o.customerName}
                          </p>
                          <span
                            className={`text-[11px] font-medium px-1.5 py-0.5 rounded-[6px] shrink-0 ${
                              getPriorityStyles(o.priorityInfo.priority).bg
                            } ${getPriorityStyles(o.priorityInfo.priority).text}`}
                          >
                            {o.priorityInfo.priority}
                          </span>
                        </div>
                        <div className="flex items-center justify-between mt-0.5 text-[12px] text-[#64748B] tabular-nums">
                          <span>{o.priorityInfo.remainingTime}</span>
                          <span className="font-medium text-[#1E293B]">
                            {formatCurrency(o.total)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <button
                type="button"
                onClick={() => onViewProductionPlan?.()}
                className="admin-btn-secondary w-full h-[38px] rounded-[10px] text-[13px] font-medium flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Ver plano de produção</span>
                <ArrowUpRight size={16} />
              </button>
            </div>

            <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                Gargalos agora
              </h2>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#64748B]">Atrasados</span>
                  <span className="font-semibold text-rose-600 tabular-nums">
                    {orders.filter((o) => o.priorityInfo.isDelayed).length}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[13px]">
                  <span className="text-[#64748B]">Ticket médio ativo</span>
                  <span className="font-semibold text-[#1E293B] tabular-nums">
                    {formatCurrency(orders.reduce((acc, o) => acc + o.total, 0) / (orders.length || 1))}
                  </span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden flex">
                  <div
                    className="h-full bg-rose-500"
                    style={{
                      width: `${
                        (orders.filter((o) => o.priorityInfo.priority === "URGENTE").length /
                          (orders.length || 1)) *
                        100
                      }%`,
                    }}
                  />
                  <div
                    className="h-full bg-orange-500"
                    style={{
                      width: `${
                        (orders.filter((o) => o.priorityInfo.priority === "ALTA").length /
                          (orders.length || 1)) *
                        100
                      }%`,
                    }}
                  />
                  <div
                    className="h-full bg-blue-500"
                    style={{
                      width: `${
                        (orders.filter((o) => o.priorityInfo.priority === "NORMAL").length /
                          (orders.length || 1)) *
                        100
                      }%`,
                    }}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-[#64748B]">
                  <span>Urgente</span>
                  <span>Alta</span>
                  <span>Normal</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
);
