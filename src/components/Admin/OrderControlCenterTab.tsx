import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Clock,
  Flame,
  Gauge,
  ListOrdered,
  Package,
  Search,
  Sparkles,
} from "lucide-react";
import { CompanyId, Order } from "../../types";
import { formatCurrency } from "../../lib/currencyUtils";
import { getPriorityStyles } from "../../utils/priorityUtils";
import {
  CANONICAL_STAGE_LABELS,
  classifyOperationalOrders,
  type ClassifiedOperationalOrder,
} from "../../utils/operationalClassification";
import { formatNumberBR, resolveOrderPriorityLabelPT } from "../../utils/orderDocumentUtils";

interface OrderControlCenterTabProps {
  companyId?: CompanyId;
  orders?: Order[];
  onOpenOrder: (order: Order) => void;
  onViewProductionPlan?: () => void;
}

const MAX_ITEMS_PER_CARD = 6;

const STAGE_BAR_ITEMS = [
  { key: "waiting_production" as const, label: CANONICAL_STAGE_LABELS.waiting_production, color: "bg-amber-500" },
  { key: "production" as const, label: CANONICAL_STAGE_LABELS.production, color: "bg-[#0F2C59]" },
  { key: "conferencing" as const, label: CANONICAL_STAGE_LABELS.conferencing, color: "bg-indigo-500" },
  { key: "ready" as const, label: CANONICAL_STAGE_LABELS.ready, color: "bg-emerald-500" },
  { key: "handoff" as const, label: CANONICAL_STAGE_LABELS.handoff, color: "bg-[#D4AF37]" },
];

export const OrderControlCenterTab: React.FC<OrderControlCenterTabProps> = React.memo(
  ({ orders = [], onOpenOrder, onViewProductionPlan }) => {
    const [searchTerm, setSearchTerm] = useState("");

    // Single source of truth classification synchronized with Produção & Eficiência Operacional
    const fullSummary = useMemo(() => classifyOperationalOrders(orders), [orders]);

    const filteredOrders = useMemo(() => {
      const term = searchTerm.trim().toLowerCase();
      if (!term) return orders;
      return orders.filter((o) => {
        const codeMatch = String(o.code || "").toLowerCase().includes(term);
        const nameMatch = String(o.customerName || "").toLowerCase().includes(term);
        const itemMatch = Array.isArray(o.items)
          ? o.items.some((item) => String(item?.product_name || "").toLowerCase().includes(term))
          : false;
        return codeMatch || nameMatch || itemMatch;
      });
    }, [orders, searchTerm]);

    const summary = useMemo(
      () => (searchTerm.trim() ? classifyOperationalOrders(filteredOrders) : fullSummary),
      [searchTerm, filteredOrders, fullSummary]
    );

    const activeQueueCount =
      fullSummary.stageCounts.waiting_production +
      fullSummary.stageCounts.production +
      fullSummary.stageCounts.conferencing;

    const renderOrderRow = (
      entry: ClassifiedOperationalOrder,
      options?: { rank?: number; emphasis?: "danger" | "today" | "tomorrow" | "default" }
    ) => {
      const priorityStyle = getPriorityStyles(entry.priorityInfo.priority);
      const emphasis = options?.emphasis || "default";

      return (
        <button
          key={entry.order.id}
          type="button"
          onClick={() => onOpenOrder(entry.order)}
          className="w-full text-left p-2.5 rounded-[10px] bg-white border border-slate-200/80 hover:border-[#0F2C59]/40 hover:bg-[#FCF9F3]/60 transition-colors cursor-pointer flex items-start gap-2.5 group"
        >
          {typeof options?.rank === "number" && (
            <span className="w-5 h-5 rounded-full bg-[#0F2C59] text-[#F3D98B] text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
              {options.rank}
            </span>
          )}

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-[11px] font-semibold text-[#0F2C59] tabular-nums shrink-0">
                  #{entry.order.code || entry.order.id}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-px rounded-full text-[10px] font-semibold shrink-0 ${priorityStyle.bg} ${priorityStyle.text}`}
                >
                  {resolveOrderPriorityLabelPT(entry.priorityInfo.priority)}
                </span>
              </div>
              <span
                className={`text-[11px] font-semibold tabular-nums shrink-0 ${
                  emphasis === "danger"
                    ? "text-rose-600"
                    : emphasis === "today"
                      ? "text-amber-700"
                      : "text-[#64748B]"
                }`}
              >
                {emphasis === "danger"
                  ? `+${entry.delayDays}d`
                  : entry.activeDeliveryLabel || "Sem prazo"}
              </span>
            </div>

            <p className="text-[13px] font-semibold text-[#1B2537] truncate group-hover:text-[#0F2C59]">
              {entry.order.customerName || "Cliente"}
            </p>

            <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
              <span className="truncate">{entry.stageLabel}</span>
              <span className="tabular-nums shrink-0">
                {entry.unitProgress.totalUnits > 0
                  ? `${entry.unitProgress.producedUnits}/${entry.unitProgress.totalUnits} un.`
                  : formatCurrency(entry.order.total || 0)}
              </span>
            </div>

            {entry.isRescheduled && (
              <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#A88334]">
                <CalendarClock size={10} className="shrink-0" />
                <span>Entrega reagendada</span>
              </div>
            )}
          </div>
        </button>
      );
    };

    const renderEmptyState = (text: string) => (
      <div className="flex-1 flex flex-col items-center justify-center py-6 px-3 text-center gap-1.5 text-[#64748B]">
        <CheckCircle2 size={18} className="text-emerald-600/80" />
        <p className="text-[12px] font-medium">{text}</p>
      </div>
    );

    const totalStageOrders = Math.max(1, summary.activeOrders.length);

    return (
      <div className="w-full flex flex-col gap-4 pb-4 animate-in fade-in duration-200">
        {/* Top Planning Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] tracking-[-0.02em] leading-tight">
              Painel de Operação
            </h1>
            <p className="text-[12px] text-[#64748B] mt-0.5">
              Planejamento, prioridades e acompanhamento dos prazos vigentes
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            <div className="relative flex-1 md:w-64 min-w-[200px]">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
              />
              <input
                type="text"
                placeholder="Buscar pedido, cliente ou produto..."
                className="admin-form-input !pl-9 !pr-3 !h-[38px] !min-h-[38px] text-[13px]"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
              />
            </div>

            {onViewProductionPlan && (
              <button
                type="button"
                onClick={onViewProductionPlan}
                className="admin-btn-primary h-[38px] px-4 rounded-[10px] inline-flex items-center gap-1.5 text-[13px] font-medium cursor-pointer shrink-0"
              >
                <span>Ir para Produção</span>
                <ArrowUpRight size={15} />
              </button>
            )}
          </div>
        </div>

        {/* Synchronized KPI Strip */}
        <section aria-label="Resumo operacional" className="admin-grid-kpi items-stretch w-full">
          <div className="admin-glass-surface rounded-[12px] p-4 flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <AlertTriangle size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-[#64748B] truncate">Pedidos atrasados</p>
              <p className="text-[20px] font-semibold text-rose-600 tabular-nums leading-tight mt-0.5">
                {fullSummary.delayedOrders.length}
              </p>
            </div>
          </div>

          <div className="admin-glass-surface rounded-[12px] p-4 flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[#D4AF37]/15 text-[#A88334] flex items-center justify-center shrink-0">
              <Clock size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-[#64748B] truncate">Entregas de hoje</p>
              <p className="text-[20px] font-semibold text-[#1B2537] tabular-nums leading-tight mt-0.5">
                {fullSummary.todayOrders.length}
              </p>
            </div>
          </div>

          <div className="admin-glass-surface rounded-[12px] p-4 flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59]/8 text-[#0F2C59] flex items-center justify-center shrink-0">
              <Calendar size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-[#64748B] truncate">Entregas de amanhã</p>
              <p className="text-[20px] font-semibold text-[#1B2537] tabular-nums leading-tight mt-0.5">
                {fullSummary.tomorrowOrders.length}
              </p>
            </div>
          </div>

          <div className="admin-glass-surface rounded-[12px] p-4 flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-[10px] bg-[#0F2C59]/8 text-[#0F2C59] flex items-center justify-center shrink-0">
              <Package size={16} />
            </div>
            <div className="min-w-0">
              <p className="text-[12px] font-medium text-[#64748B] truncate">Fila de produção</p>
              <p className="text-[20px] font-semibold text-[#0F2C59] tabular-nums leading-tight mt-0.5">
                {activeQueueCount}
              </p>
            </div>
          </div>
        </section>

        {/* Horizontal Planning Cards Grid */}
        <section
          aria-label="Blocos de planejamento operacional"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 items-stretch w-full"
        >
          {/* 1. Pedidos atrasados */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Pedidos atrasados
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.delayedOrders.length}
              </span>
            </div>
            <div className="p-3 flex-1 flex flex-col gap-2 max-h-[380px] overflow-y-auto">
              {summary.delayedOrders.length === 0
                ? renderEmptyState("Nenhum pedido atrasado")
                : summary.delayedOrders
                    .slice(0, MAX_ITEMS_PER_CARD)
                    .map((entry) => renderOrderRow(entry, { emphasis: "danger" }))}
            </div>
          </article>

          {/* 2. Entregas de hoje */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Clock size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Entregas de hoje
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.todayOrders.length}
              </span>
            </div>
            <div className="p-3 flex-1 flex flex-col gap-2 max-h-[380px] overflow-y-auto">
              {summary.todayOrders.length === 0
                ? renderEmptyState("Sem entregas pendentes para hoje")
                : summary.todayOrders
                    .slice(0, MAX_ITEMS_PER_CARD)
                    .map((entry) => renderOrderRow(entry, { emphasis: "today" }))}
            </div>
          </article>

          {/* 3. Entregas de amanhã */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Calendar size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Entregas de amanhã
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.tomorrowOrders.length}
              </span>
            </div>
            <div className="p-3 flex-1 flex flex-col gap-2 max-h-[380px] overflow-y-auto">
              {summary.tomorrowOrders.length === 0
                ? renderEmptyState("Sem entregas previstas para amanhã")
                : summary.tomorrowOrders
                    .slice(0, MAX_ITEMS_PER_CARD)
                    .map((entry) => renderOrderRow(entry, { emphasis: "tomorrow" }))}
            </div>
          </article>

          {/* 4. Próximas entregas */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarClock size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Próximas entregas
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.upcomingOrders.length}
              </span>
            </div>
            <div className="p-3 flex-1 flex flex-col gap-2 max-h-[380px] overflow-y-auto">
              {summary.upcomingOrders.length === 0
                ? renderEmptyState("Nenhuma entrega futura na fila")
                : summary.upcomingOrders
                    .slice(0, MAX_ITEMS_PER_CARD)
                    .map((entry) => renderOrderRow(entry))}
            </div>
          </article>

          {/* 5. Pedidos prioritários */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Flame size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Pedidos prioritários
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.priorityOrders.length}
              </span>
            </div>
            <div className="p-3 flex-1 flex flex-col gap-2 max-h-[380px] overflow-y-auto">
              {summary.priorityOrders.length === 0
                ? renderEmptyState("Nenhum pedido urgente ou alta prioridade")
                : summary.priorityOrders
                    .slice(0, MAX_ITEMS_PER_CARD)
                    .map((entry) =>
                      renderOrderRow(entry, {
                        emphasis: entry.isOverdue ? "danger" : entry.isDueToday ? "today" : "default",
                      })
                    )}
            </div>
          </article>

          {/* 6. Ordem recomendada de produção */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ListOrdered size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Ordem recomendada
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.recommendedQueue.length}
              </span>
            </div>
            <div className="p-3 flex-1 flex flex-col gap-2 max-h-[380px] overflow-y-auto">
              {summary.recommendedQueue.length === 0
                ? renderEmptyState("Fila de produção em dia")
                : summary.recommendedQueue
                    .slice(0, MAX_ITEMS_PER_CARD)
                    .map((entry, index) =>
                      renderOrderRow(entry, {
                        rank: index + 1,
                        emphasis: entry.isOverdue ? "danger" : entry.isDueToday ? "today" : "default",
                      })
                    )}
            </div>
          </article>

          {/* 7. Gargalos operacionais */}
          <article className="admin-glass-surface rounded-[12px] overflow-hidden flex flex-col min-w-0 md:col-span-2 xl:col-span-3 2xl:col-span-2">
            <div className="admin-royal-band px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Gauge size={15} className="shrink-0" />
                <h2 className="admin-royal-title text-[14px] font-semibold whitespace-nowrap truncate">
                  Gargalos operacionais
                </h2>
              </div>
              <span className="admin-royal-meta-gold text-[12px] font-semibold tabular-nums shrink-0">
                {summary.activeOrders.length} ativos
              </span>
            </div>

            <div className="p-4 flex-1 flex flex-col justify-between gap-4">
              {/* Stage Distribution Bar */}
              <div className="space-y-2.5">
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  {STAGE_BAR_ITEMS.map((stage) => {
                    const count = summary.stageCounts[stage.key];
                    const widthPercent = (count / totalStageOrders) * 100;
                    if (count <= 0) return null;
                    return (
                      <div
                        key={stage.key}
                        className={`h-full ${stage.color}`}
                        style={{ width: `${widthPercent}%` }}
                        title={`${CANONICAL_STAGE_LABELS[stage.key]}: ${count}`}
                      />
                    );
                  })}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                  {STAGE_BAR_ITEMS.map((stage) => (
                    <div
                      key={stage.key}
                      className="rounded-[10px] bg-[#FAF8F5] border border-slate-200/75 px-3 py-2 flex flex-col gap-0.5"
                    >
                      <span className="text-[11px] font-medium text-[#64748B] truncate">
                        {stage.label}
                      </span>
                      <span className="text-[18px] font-semibold text-[#0F2C59] tabular-nums leading-tight">
                        {formatNumberBR(summary.stageCounts[stage.key])}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Operational Pressure Indicators */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-3 border-t border-slate-100 text-[12.5px]">
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-white border border-slate-200/75">
                  <span className="text-[#64748B]">Parados (+3 dias)</span>
                  <span className={`font-semibold tabular-nums ${summary.stalledInProductionCount > 0 ? "text-rose-600" : "text-[#1B2537]"}`}>
                    {summary.stalledInProductionCount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-white border border-slate-200/75">
                  <span className="text-[#64748B]">Reagendados</span>
                  <span className="font-semibold text-[#A88334] tabular-nums">
                    {summary.rescheduledActiveCount}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-white border border-slate-200/75">
                  <span className="text-[#64748B]">Carteira ativa</span>
                  <span className="font-semibold text-[#0F2C59] tabular-nums">
                    {formatCurrency(summary.activeTotalValue)}
                  </span>
                </div>
              </div>

              {onViewProductionPlan && (
                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-[#64748B]">
                    <Sparkles size={13} className="text-[#A88334]" />
                    <span>Sincronizado com Produção e Eficiência Operacional</span>
                  </span>
                  <button
                    type="button"
                    onClick={onViewProductionPlan}
                    className="admin-btn-secondary h-[36px] min-h-[36px] px-3.5 rounded-[10px] inline-flex items-center gap-1.5 text-[12.5px] font-medium cursor-pointer shrink-0"
                  >
                    <span>Abrir Kanban</span>
                    <ArrowUpRight size={14} />
                  </button>
                </div>
              )}
            </div>
          </article>
        </section>
      </div>
    );
  }
);
