import React, { useState, useMemo, useEffect } from "react";
import {
  ShoppingBag,
  Sparkles,
  CheckCircle2,
  Check,
  ChevronRight,
  ChevronLeft,
  Plus,
  Trash2,
  Eye,
  Target,
  Wallet,
} from "lucide-react";
import { startOfMonth, endOfMonth, isWithinInterval } from "date-fns";
import { Order, Product, Customer, CompanyId } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { db, auth } from "../../lib/firebase";
import {
  collection,
  query,
  onSnapshot,
  addDoc,
  deleteDoc,
  doc,
  updateDoc,
  serverTimestamp,
  limit,
} from "../../services/backendDataStore";
import { motion, AnimatePresence } from 'motion/react';
import { handleFirestoreError, OperationType } from "../../services/firebaseService";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import { DashboardQuickActions } from "./DashboardQuickActions";
import { computeOrderFinancials } from "@lapallyra/domain-rules";
import { formatPercentBR, resolveOrderStatusLabelPT } from "@lapallyra/domain-rules";
import { isConfirmedPurchaseOrder } from "@lapallyra/domain-rules";
import {
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
} from "@lapallyra/domain-rules";

interface DashboardTabProps {
  orders: Order[];
  products: Product[];
  customers: Customer[];
  companyId?: CompanyId;
  userName?: string;
  onAction: (action: any) => void;
  onOpenOrder: (order: Order) => void;
}

interface ChecklistItem {
  id: string;
  text: string;
  completed: boolean;
  companyId: string;
}

const ORDERS_PAGE_SIZE = 7;
const DEFAULT_MONTHLY_GOAL = 2500;

function toValidDate(value: any): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === "function") {
    try {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    } catch {
      return null;
    }
  }
  if (typeof value?.seconds === "number") {
    return new Date(value.seconds * 1000);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const d = new Date(`${trimmed}T12:00:00`);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value);
  }
  return null;
}

function formatDeadline(order: Order): { label: string; isOverdue: boolean; isRescheduled: boolean } {
  const raw = resolveOrderActiveDeliveryDate(order);
  const isRescheduled = hasOrderDeliveryReschedule(order);
  const date = toValidDate(raw);
  if (!date) return { label: "—", isOverdue: false, isRescheduled };

  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear());

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);

  return {
    label: `${day}/${month}/${year}`,
    isOverdue: target.getTime() < today.getTime(),
    isRescheduled,
  };
}

function getOrderProductSummary(order: Order): string {
  const items = Array.isArray(order.items) ? order.items : [];
  if (items.length === 0) return "—";
  const first = items[0] as any;
  const baseName = String(first?.product_name || first?.title || first?.name || "Produto").trim();
  if (items.length > 1) {
    return `${baseName} (+${items.length - 1})`;
  }
  return baseName;
}

function getOrderStatusPresentation(order: Order): {
  label: string;
  dotColor: string;
  textColor: string;
} {
  const status = String(order.status || "").toLowerCase().trim();
  const prodStage = String(order.productionStage || "").toLowerCase().trim();
  const label = resolveOrderStatusLabelPT(order.status);

  if (["delivered", "entregue", "concluido", "finalizado", "fully_paid"].includes(status) || prodStage === "entregue") {
    return { label, dotColor: "bg-emerald-500", textColor: "text-emerald-700" };
  }
  if (["delivery", "out_for_delivery", "em_entrega", "em entrega", "enviado", "shipped", "a caminho", "à caminho"].includes(status)) {
    return { label: resolveOrderStatusLabelPT("delivery"), dotColor: "bg-sky-500", textColor: "text-sky-700" };
  }
  if (
    ["ready", "pronto", "waiting_delivery_release"].includes(status) ||
    ["pronto", "aguardando_retirada_envio"].includes(prodStage)
  ) {
    return { label, dotColor: "bg-sky-500", textColor: "text-sky-700" };
  }
  if (
    ["conferencing", "packaging", "embalagem", "em acabamento", "em_acabamento"].includes(status) ||
    prodStage === "em_acabamento"
  ) {
    return { label, dotColor: "bg-violet-500", textColor: "text-violet-700" };
  }
  if (
    ["production", "in_production", "em produção", "em_producao", "assembly", "montagem"].includes(status) ||
    prodStage === "em_producao"
  ) {
    return { label, dotColor: "bg-amber-500", textColor: "text-amber-700" };
  }
  if (
    ["waiting_payment", "waiting_deposit", "aguardando sinal", "pending"].includes(status)
  ) {
    return { label, dotColor: "bg-rose-400", textColor: "text-rose-700" };
  }
  if (["paid", "pago", "waiting_production", "aguardando_producao"].includes(status)) {
    return { label, dotColor: "bg-pink-500", textColor: "text-pink-700" };
  }
  if (["approval", "aprovacao", "aprovação"].includes(status)) {
    return { label, dotColor: "bg-purple-500", textColor: "text-purple-700" };
  }
  if (["novo pedido", "new"].includes(status)) {
    return { label, dotColor: "bg-pink-500", textColor: "text-pink-700" };
  }
  return { label, dotColor: "bg-slate-400", textColor: "text-slate-600" };
}

function readConfiguredMonthlyGoal(): number {
  try {
    const saved = localStorage.getItem("finance_monthly_goal");
    if (!saved) return DEFAULT_MONTHLY_GOAL;
    const parsed = parseFloat(saved);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_MONTHLY_GOAL;
}

export const DashboardTab: React.FC<DashboardTabProps> = ({
  orders = [],
  userName,
  onAction,
  onOpenOrder,
}) => {
  const filteredOrders = useMemo(
    () => orders.filter((o) => isOfficialOperationRecord(o)),
    [orders]
  );

  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [newChecklistItem, setNewChecklistItem] = useState("");
  const [user, setUser] = useState(auth.currentUser);
  const [configuredGoal, setConfiguredGoal] = useState<number>(() => readConfiguredMonthlyGoal());
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    const unsubAuth = auth.onAuthStateChanged((currentUser) => {
      setUser(currentUser);
    });
    return () => unsubAuth();
  }, []);

  useEffect(() => {
    const syncGoal = () => setConfiguredGoal(readConfiguredMonthlyGoal());
    window.addEventListener("storage", syncGoal);
    window.addEventListener("focus", syncGoal);
    return () => {
      window.removeEventListener("storage", syncGoal);
      window.removeEventListener("focus", syncGoal);
    };
  }, []);

  const firstName = useMemo(() => {
    const rawName = (
      userName ||
      user?.displayName ||
      user?.email?.split("@")[0] ||
      "Júlia"
    ).trim();
    const firstPart = rawName.split(/\s+/)[0] || rawName;
    if (!firstPart) return "Júlia";
    if (firstPart.toLowerCase() === "julia" || firstPart.toLowerCase() === "juualleixo") {
      return "Júlia";
    }
    return firstPart.charAt(0).toUpperCase() + firstPart.slice(1);
  }, [userName, user]);

  // Real-time Checklist subscription (exact existing Firestore integration)
  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, "checklist"), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setChecklist(
          snap.docs
            .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() } as ChecklistItem))
            .filter((item) => isOfficialOperationRecord(item))
        );
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, "checklist", false);
      }
    );
    return () => unsub();
  }, [user]);

  const activeOrders = useMemo(() => {
    return filteredOrders
      .filter((o) => {
        const status = String(o.status || "").toLowerCase().trim();
        const prodStage = String(o.productionStage || "").toLowerCase().trim();
        if (["cancelled", "cancelado", "delivered", "entregue", "concluido", "finalizado"].includes(status)) {
          return false;
        }
        if (prodStage === "entregue" || prodStage === "cancelado") return false;
        return true;
      })
      .sort((a, b) => {
        const dateA = toValidDate(a.createdAt)?.getTime() || 0;
        const dateB = toValidDate(b.createdAt)?.getTime() || 0;
        return dateB - dateA;
      });
  }, [filteredOrders]);

  const inProductionCount = useMemo(() => {
    return activeOrders.filter((o) => {
      const status = String(o.status || "").toLowerCase().trim();
      const prodStage = String(o.productionStage || "").toLowerCase().trim();
      return (
        ["production", "in_production", "em produção", "em_producao", "assembly", "montagem", "conferencing", "packaging", "em acabamento", "em_acabamento"].includes(status) ||
        ["em_producao", "em_acabamento"].includes(prodStage)
      );
    }).length;
  }, [activeOrders]);

  const monthlyMetrics = useMemo(() => {
    const start = startOfMonth(new Date());
    const end = endOfMonth(new Date());

    const monthOrders = filteredOrders.filter((o) => {
      const date = toValidDate(o.createdAt);
      if (!date) return false;
      const status = String(o.status || "").toLowerCase().trim();
      return isWithinInterval(date, { start, end }) && status !== "cancelled" && status !== "cancelado";
    });

    const completedThisMonth = filteredOrders.filter((o) => {
      const status = String(o.status || "").toLowerCase().trim();
      const prodStage = String(o.productionStage || "").toLowerCase().trim();
      const deliveryStatus = String(o.deliveryStatus || "").toLowerCase().trim();
      const isDone =
        ["delivered", "entregue", "concluido", "finalizado"].includes(status) ||
        prodStage === "entregue" ||
        deliveryStatus === "entregue";
      if (!isDone) return false;
      const refDate =
        toValidDate((o as any).productionStatusUpdatedAt) ||
        toValidDate(o.updatedAt) ||
        toValidDate(o.createdAt);
      if (!refDate) return false;
      return isWithinInterval(refDate, { start, end });
    }).length;

    const reached = filteredOrders
      .filter((o) => {
        const status = String(o.status || "").toLowerCase().trim();
        const prodStage = String(o.productionStage || "").toLowerCase().trim();
        const deliveryStatus = String(o.deliveryStatus || "").toLowerCase().trim();
        const isDone =
          ["delivered", "entregue", "concluido", "finalizado"].includes(status) ||
          prodStage === "entregue" ||
          deliveryStatus === "entregue";
        if (!isDone) return false;
        const refDate =
          toValidDate((o as any).productionStatusUpdatedAt) ||
          toValidDate(o.updatedAt) ||
          toValidDate(o.createdAt);
        if (!refDate) return false;
        return isWithinInterval(refDate, { start, end });
      })
      .reduce((sum, o) => sum + computeOrderFinancials(o).total, 0);

    const receivables = activeOrders.reduce((sum, o) => sum + computeOrderFinancials(o).total, 0);

    const goal = configuredGoal > 0 ? configuredGoal : DEFAULT_MONTHLY_GOAL;
    const percent = Math.min(100, (reached / goal) * 100);
    const remaining = Math.max(0, goal - reached);

    return { reached, receivables, goal, percent, remaining, completedThisMonth };
  }, [filteredOrders, activeOrders, configuredGoal]);

  const totalPages = Math.max(1, Math.ceil(activeOrders.length / ORDERS_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const paginatedOrders = useMemo(() => {
    const startIdx = (safePage - 1) * ORDERS_PAGE_SIZE;
    return activeOrders.slice(startIdx, startIdx + ORDERS_PAGE_SIZE);
  }, [activeOrders, safePage]);

  const sortedChecklist = useMemo(() => {
    return [...checklist].sort((a, b) => Number(a.completed) - Number(b.completed));
  }, [checklist]);

  const completedChecklistCount = useMemo(
    () => checklist.filter((i) => i.completed).length,
    [checklist]
  );

  const handleAddChecklistItem = async () => {
    const text = newChecklistItem.trim();
    if (!text) return;
    await addDoc(collection(db, "checklist"), {
      text,
      completed: false,
      companyId: OFFICIAL_COMPANY_ID,
      createdAt: serverTimestamp(),
    });
    setNewChecklistItem("");
  };

  const toggleChecklistItem = async (item: ChecklistItem) => {
    await updateDoc(doc(db, "checklist", item.id), {
      completed: !item.completed,
    });
  };

  const deleteChecklistItem = async (id: string) => {
    await deleteDoc(doc(db, "checklist", id));
  };

  const kpiCards = [
    {
      id: "active",
      title: "Pedidos ativos",
      value: String(activeOrders.length),
      icon: ShoppingBag,
      iconColor: "text-[#0F2C59]",
      cardClass: "dashboard-kpi-rose",
      onClick: () => onAction("orders"),
    },
    {
      id: "production",
      title: "Em produção",
      value: String(inProductionCount),
      icon: Sparkles,
      iconColor: "text-[#A88334]",
      cardClass: "dashboard-kpi-lilac",
      onClick: () => onAction("orders"),
    },
    {
      id: "completed",
      title: "Concluídos no mês",
      value: String(monthlyMetrics.completedThisMonth),
      icon: CheckCircle2,
      iconColor: "text-[#0F2C59]",
      cardClass: "dashboard-kpi-sky",
      onClick: () => onAction("orders"),
    },
    {
      id: "revenue",
      title: "Faturamento mensal",
      value: formatCurrency(monthlyMetrics.reached),
      icon: Wallet,
      iconColor: "text-[#A88334]",
      cardClass: "dashboard-kpi-pink",
      onClick: () => onAction("finance"),
    },
  ];

  const pageStart = activeOrders.length === 0 ? 0 : (safePage - 1) * ORDERS_PAGE_SIZE + 1;
  const pageEnd = Math.min(safePage * ORDERS_PAGE_SIZE, activeOrders.length);

  return (
    <div className="w-full space-y-4 pb-4 overflow-x-clip">
      {/* 1. CABEÇALHO DO DASHBOARD */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 w-full">
        <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] tracking-[-0.02em] leading-tight">
          Olá, {firstName}!
        </h1>
        <DashboardQuickActions onSelect={(actionId) => onAction(actionId)} />
      </header>

      {/* 2. QUATRO MINI CARDS DE INDICADORES */}
      <section aria-label="Indicadores principais" className="admin-grid-kpi items-stretch w-full">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={card.onClick}
              className={`dashboard-glass-card ${card.cardClass} h-full min-h-[76px] p-4 rounded-[12px] flex items-center gap-3 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2C59]/25`}
            >
              <div className={`admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 ${card.iconColor}`}>
                <Icon size={20} strokeWidth={1.75} />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-medium text-[#64748B] truncate leading-snug">
                  {card.title}
                </p>
                <p className="text-[18px] sm:text-[20px] font-semibold text-[#1B2537] tabular-nums tracking-[-0.02em] leading-tight truncate mt-0.5">
                  {card.value}
                </p>
              </div>
            </button>
          );
        })}
      </section>

      {/* 3. ORGANIZAÇÃO PRINCIPAL: 65% PEDIDOS ATIVOS | 35% META + CHECKLIST */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,65fr)_minmax(0,35fr)] gap-4 items-start w-full">
        {/* COLUNA ESQUERDA — 65% — LISTA DE PEDIDOS ATIVOS */}
        <div className="dashboard-glass-card rounded-[12px] w-full overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] tracking-[-0.01em]">
                Pedidos ativos
              </h2>
              <span className="text-[12px] font-medium text-[#94A3B8] tabular-nums">
                · {activeOrders.length}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onAction("orders")}
              className="admin-btn-compact inline-flex items-center gap-1 text-[12px] font-medium text-[#64748B] hover:text-[#0F2C59] transition-colors cursor-pointer whitespace-nowrap px-2 py-1 rounded-lg bg-transparent border-0 shadow-none"
            >
              <span>Ver todos</span>
              <ChevronRight size={16} strokeWidth={1.75} />
            </button>
          </div>

          {activeOrders.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2.5">
              <p className="text-[13px] font-medium text-[#64748B]">
                Nenhum pedido ativo no momento
              </p>
              <button
                type="button"
                onClick={() => onAction("new_order")}
                className="dashboard-action-btn dashboard-action-rose h-[38px] px-3.5 rounded-[10px] inline-flex items-center gap-2 text-[13px] font-medium text-[#0F2C59] cursor-pointer"
              >
                <Plus size={16} strokeWidth={1.75} className="text-[#0F2C59]" />
                <span>Criar primeiro pedido</span>
              </button>
            </div>
          ) : (
            <>
              {/* Tabela compacta — Desktop/Tablet */}
              <div className="hidden md:block w-full">
                <table className="w-full table-fixed border-collapse text-left">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-medium text-[#94A3B8]">
                      <th className="py-2.5 pl-4 pr-2 w-[15%]">Código</th>
                      <th className="py-2.5 px-2 w-[22%]">Cliente</th>
                      <th className="py-2.5 px-2 w-[25%]">Produto</th>
                      <th className="py-2.5 px-2 w-[11%]">Prazo</th>
                      <th className="py-2.5 px-2 w-[19%]">Status</th>
                      <th className="py-2.5 pl-2 pr-4 w-[8%] text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedOrders.map((order) => {
                      const status = getOrderStatusPresentation(order);
                      const deadline = formatDeadline(order);
                      const productSummary = getOrderProductSummary(order);
                      return (
                        <tr
                          key={order.id}
                          onClick={() => onOpenOrder(order)}
                          className="border-b border-slate-100/80 last:border-b-0 hover:bg-pink-50/25 transition-colors cursor-pointer group"
                        >
                          <td className="py-2.5 pl-4 pr-2 text-[12px] font-mono text-[#64748B] tabular-nums truncate">
                            {order.code || order.id}
                          </td>
                          <td className="py-2.5 px-2 text-[13px] font-medium text-[#1E293B] truncate">
                            {order.customerName || "Cliente"}
                          </td>
                          <td
                            className="py-2.5 px-2 text-[12.5px] text-[#475569] truncate"
                            title={productSummary}
                          >
                            {productSummary}
                          </td>
                          <td
                            className={`py-2.5 px-2 text-[12px] tabular-nums whitespace-nowrap ${
                              deadline.isOverdue
                                ? "text-rose-600 font-semibold"
                                : "text-[#64748B]"
                            }`}
                          >
                            <span>{deadline.label}</span>
                            {deadline.isRescheduled && (
                              <span className="ml-1.5 inline-flex items-center px-1.5 py-0.5 rounded-[5px] bg-[#FAF8F5] border border-[#D4AF37]/55 text-[9.5px] font-semibold text-[#0F2C59]">
                                Reagendada
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2">
                            <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium whitespace-nowrap ${status.textColor}`}>
                              <span
                                aria-hidden="true"
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${status.dotColor}`}
                              />
                              <span className="truncate">{status.label}</span>
                            </span>
                          </td>
                          <td className="py-2.5 pl-2 pr-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenOrder(order);
                              }}
                              aria-label={`Visualizar pedido ${order.code || order.id}`}
                              title="Visualizar pedido"
                              className="admin-btn-compact w-7 h-7 rounded-[8px] inline-flex items-center justify-center text-[#94A3B8] hover:text-[#DB2777] hover:bg-pink-50 transition-colors cursor-pointer bg-transparent border-0 shadow-none"
                            >
                              <Eye size={16} strokeWidth={1.75} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Lista compacta — Mobile (sem rolagem horizontal) */}
              <div className="md:hidden divide-y divide-slate-100">
                {paginatedOrders.map((order) => {
                  const status = getOrderStatusPresentation(order);
                  const deadline = formatDeadline(order);
                  const productSummary = getOrderProductSummary(order);
                  return (
                    <div
                      key={order.id}
                      onClick={() => onOpenOrder(order)}
                      className="px-4 py-3 flex items-center justify-between gap-3 active:bg-pink-50/30 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="font-mono text-[#64748B] tabular-nums">
                            {order.code || order.id}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className={`inline-flex items-center gap-1 font-medium ${status.textColor}`}>
                            <span
                              aria-hidden="true"
                              className={`w-1.5 h-1.5 rounded-full ${status.dotColor}`}
                            />
                            {status.label}
                          </span>
                        </div>
                        <p className="text-[13px] font-medium text-[#1E293B] truncate">
                          {order.customerName || "Cliente"}
                        </p>
                        <p className="text-[12px] text-[#64748B] truncate flex items-center gap-1.5">
                          <span className="truncate">{productSummary}</span>
                          {deadline.label !== "—" && (
                            <span className={deadline.isOverdue ? "text-rose-600 font-medium shrink-0" : "shrink-0"}>
                              · {deadline.label}
                            </span>
                          )}
                          {deadline.isRescheduled && (
                            <span className="shrink-0 rounded-full bg-[#FCF9F3] border border-[#D4AF37]/50 px-1.5 py-px text-[10px] font-semibold text-[#A88334]">
                              Reagendada
                            </span>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenOrder(order);
                        }}
                        aria-label={`Visualizar pedido ${order.code || order.id}`}
                        className="admin-btn-compact w-8 h-8 rounded-[9px] flex items-center justify-center text-[#94A3B8] hover:text-[#DB2777] shrink-0 bg-slate-50 border border-slate-200/70"
                      >
                        <Eye size={16} strokeWidth={1.75} />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Paginação discreta */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-t border-slate-100 text-[12px] text-[#64748B]">
                  <span className="tabular-nums">
                    {pageStart}–{pageEnd} de {activeOrders.length}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      aria-label="Página anterior"
                      className="admin-btn-compact w-7 h-7 rounded-[8px] border border-slate-200/80 bg-white flex items-center justify-center text-[#64748B] hover:border-[#D4AF37]/60 hover:text-[#0F2C59] disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                    >
                      <ChevronLeft size={16} strokeWidth={1.75} />
                    </button>
                    <span className="px-1.5 text-[12px] font-medium text-[#1E293B] tabular-nums">
                      {safePage}/{totalPages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                      aria-label="Próxima página"
                      className="admin-btn-compact w-7 h-7 rounded-[8px] border border-slate-200/80 bg-white flex items-center justify-center text-[#64748B] hover:border-[#D4AF37]/60 hover:text-[#0F2C59] disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                    >
                      <ChevronRight size={16} strokeWidth={1.75} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* COLUNA DIREITA — 35% — META MENSAL + CHECKLIST TODAY */}
        <div className="space-y-4 w-full min-w-0">
          {/* CARD SUPERIOR — META MENSAL */}
          <div className="dashboard-glass-card dashboard-goal-card rounded-[12px] p-3 sm:p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-[#0F2C59] inline-flex items-center justify-center shrink-0">
                  <Target size={20} strokeWidth={1.75} />
                </div>
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em]">
                  Meta mensal
                </h2>
              </div>
              <span className="text-[14px] font-semibold text-[#DB2777] tabular-nums shrink-0">
                {formatPercentBR(monthlyMetrics.percent, 0)}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[20px] font-semibold text-[#1E293B] tabular-nums tracking-[-0.02em] leading-none">
                {formatCurrency(monthlyMetrics.reached)}
              </span>
              <span className="text-[12px] text-[#64748B] tabular-nums whitespace-nowrap">
                de {formatCurrency(monthlyMetrics.goal)}
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${monthlyMetrics.percent}%` }}
                transition={{ duration: 0.65, ease: "easeOut" }}
                className="h-full rounded-full bg-gradient-to-r from-[#F472B6] via-[#EC4899] to-[#A78BFA]"
              />
            </div>

            <div className="text-[12px] text-[#64748B] tabular-nums space-y-1">
              <p>
                {monthlyMetrics.remaining > 0 ? (
                  <>Restam <span className="font-medium text-[#1E293B]">{formatCurrency(monthlyMetrics.remaining)}</span> para a meta</>
                ) : (
                  <span className="font-medium text-emerald-600">Meta mensal atingida</span>
                )}
              </p>
              {monthlyMetrics.receivables > 0 && (
                <p className="text-amber-700 font-medium pt-1 border-t border-slate-100 flex items-center justify-between">
                  <span>A receber (abertos):</span>
                  <span className="font-mono font-semibold">{formatCurrency(monthlyMetrics.receivables)}</span>
                </p>
              )}
            </div>
          </div>

          {/* CARD INFERIOR — CHECKLIST TODAY */}
          <div className="dashboard-glass-card dashboard-checklist-card rounded-[12px] p-3 sm:p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-[#A88334] inline-flex items-center justify-center shrink-0">
                  <CheckCircle2 size={20} strokeWidth={1.75} />
                </div>
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] tracking-[-0.01em]">
                  Checklist de Hoje
                </h2>
              </div>
              {checklist.length > 0 && (
                <span className="text-[12px] font-medium text-[#94A3B8] tabular-nums shrink-0">
                  {completedChecklistCount}/{checklist.length}
                </span>
              )}
            </div>

            {/* Campo compacto + botão + */}
            <div className="admin-field-with-action">
              <input
                type="text"
                value={newChecklistItem}
                onChange={(e) => setNewChecklistItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddChecklistItem();
                  }
                }}
                placeholder="Nova tarefa..."
                aria-label="Adicionar tarefa ao Checklist de Hoje"
                className="flex-1 min-w-0 h-[42px] px-3 rounded-[10px] bg-white border border-slate-200/80 text-[13px] text-[#1E293B] placeholder:text-[#94A3B8] focus:outline-none focus:border-pink-300 focus:ring-2 focus:ring-pink-100/70 transition-all"
              />
              <button
                type="button"
                onClick={handleAddChecklistItem}
                aria-label="Adicionar tarefa"
                title="Adicionar tarefa"
                className="admin-btn-pink-glass w-[38px] h-[38px] rounded-[10px] flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Plus size={16} strokeWidth={1.75} />
              </button>
            </div>

            {/* Tarefas */}
            {sortedChecklist.length === 0 ? (
              <p className="text-[12.5px] text-[#94A3B8] text-center py-2">
                Nenhuma tarefa para hoje
              </p>
            ) : (
              <ul className="space-y-1.5">
                <AnimatePresence initial={false} mode="popLayout">
                  {sortedChecklist.map((item) => (
                    <motion.li
                      layout
                      key={item.id}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, x: 8 }}
                      className="flex items-center gap-2.5 px-2.5 py-1.5 rounded-[10px] hover:bg-slate-50/80 transition-colors group"
                    >
                      <button
                        type="button"
                        onClick={() => toggleChecklistItem(item)}
                        aria-label={
                          item.completed
                            ? `Desmarcar ${item.text}`
                            : `Concluir ${item.text}`
                        }
                        className={`admin-checklist-toggle flex items-center justify-center shrink-0 cursor-pointer transition-all ${
                          item.completed
                            ? "admin-checklist-toggle-checked"
                            : "admin-checklist-toggle-idle"
                        }`}
                      >
                        <Check size={12} strokeWidth={2.5} />
                      </button>

                      <span
                        className={`text-[13px] flex-1 min-w-0 break-words leading-snug ${
                          item.completed
                            ? "text-[#94A3B8] line-through"
                            : "text-[#1E293B]"
                        }`}
                      >
                        {item.text}
                      </span>

                      <button
                        type="button"
                        onClick={() => deleteChecklistItem(item.id)}
                        aria-label={`Excluir ${item.text}`}
                        title="Excluir tarefa"
                        className="admin-btn-compact w-6 h-6 rounded-[7px] flex items-center justify-center text-[#94A3B8] hover:text-rose-500 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity shrink-0 cursor-pointer bg-transparent border-0 shadow-none"
                      >
                        <Trash2 size={13} strokeWidth={1.6} />
                      </button>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
