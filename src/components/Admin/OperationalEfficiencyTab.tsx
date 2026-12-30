import React, { useState, useMemo } from "react";
import {
  Clock,
  Activity,
  AlertCircle,
  CheckCircle2,
  BarChart3,
  Timer,
  ArrowRight,
  TrendingUp,
  Package,
  Layers,
  ArrowUpRight,
  Users,
  Calendar,
  CalendarClock,
  Search,
  Plus,
  Trash2,
  X,
  Truck,
  FileText
} from "lucide-react";
import { 
  format, 
  differenceInHours, 
  differenceInDays,
  startOfDay,
  subDays,
  isWithinInterval,
  startOfMonth,
  endOfMonth,
  subMonths
} from "date-fns";
import { Order, Product, CompanyId } from "../../types";
import { formatOrderDateBR } from "../../lib/dateUtils";
import {
  formatNumberBR,
  formatPercentBR,
  resolveOrderPriorityLabelPT,
  resolveOrderStatusLabelPT,
} from "../../utils/orderDocumentUtils";
import {
  formatDateKeyBR,
  hasOrderDeliveryReschedule,
} from "../../utils/deliveryReschedule";
import {
  CANONICAL_STAGE_LABELS,
  classifyOperationalOrders,
  isOrderFinished,
} from "../../utils/operationalClassification";
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  Tooltip, 
  ResponsiveContainer,
  Cell,
  PieChart,
  Pie,
  LabelList
} from "recharts";

interface OperationalEfficiencyTabProps {
  orders: Order[];
  products: Product[];
  companyId?: CompanyId;
  onViewAllOrders?: () => void;
}

type TimePeriod = 'today' | '7d' | '30d' | 'thisMonth' | 'lastMonth';

export const OperationalEfficiencyTab: React.FC<OperationalEfficiencyTabProps> = ({
  orders = [],
  products = [],
  onViewAllOrders
}) => {
  const [period, setPeriod] = useState<TimePeriod>('30d');
  const [searchTerm, setSearchTerm] = useState("");

  const filteredOrders = useMemo(() => {
    const now = new Date();
    let start: Date;
    let end: Date = now;

    switch (period) {
      case 'today':
        start = startOfDay(now);
        break;
      case '7d':
        start = startOfDay(subDays(now, 7));
        break;
      case '30d':
        start = startOfDay(subDays(now, 30));
        break;
      case 'thisMonth':
        start = startOfMonth(now);
        end = endOfMonth(now);
        break;
      case 'lastMonth':
        start = startOfMonth(subMonths(now, 1));
        end = endOfMonth(subMonths(now, 1));
        break;
      default:
        start = subDays(now, 30);
    }

    return orders.filter(o => {
      const orderDate = o.createdAt?.toDate ? o.createdAt.toDate() : (o.createdAt ? new Date(o.createdAt) : null);
      if (!orderDate || Number.isNaN(orderDate.getTime())) return false;
      return isWithinInterval(orderDate, { start, end }) && o.status !== 'cancelled';
    });
  }, [orders, period]);

  // Efficiency Calculations (synchronized with Painel de Operação & Produção)
  const operationalSummary = useMemo(() => classifyOperationalOrders(orders), [orders]);

  const stats = useMemo(() => {
    let totalLeadTime = 0; // Total hours
    let waitTime = 0; // Created to Production
    let processingTime = 0; // Production to Ready
    let fulfillmentTime = 0; // Ready to Delivered

    let countTotal = 0;
    let countWait = 0;
    let countProcessing = 0;
    let countFulfillment = 0;
    let finishedCount = 0;
    let approvalCount = 0;

    orders.forEach(order => {
      const history = order.history || [];
      const createdRaw = order.createdAt?.toDate ? order.createdAt.toDate() : (order.createdAt ? new Date(order.createdAt) : null);
      const createdDate = createdRaw && !Number.isNaN(createdRaw.getTime()) ? createdRaw : null;

      // Lead Times
      const productionEntry = history.find(h => h.status === 'production')?.timestamp?.toDate?.() || null;
      const readyEntry = history.find(h => h.status === 'ready')?.timestamp?.toDate?.() || null;
      const deliveryEntry = (history.find(h => h.status === 'delivered') || history.find(h => h.status === 'fully_paid'))?.timestamp?.toDate?.() || null;

      if (productionEntry && createdDate) {
        waitTime += differenceInHours(productionEntry, createdDate);
        countWait++;
      }

      if (readyEntry && productionEntry) {
        processingTime += differenceInHours(readyEntry, productionEntry);
        countProcessing++;
      }

      if (deliveryEntry && readyEntry) {
        fulfillmentTime += differenceInHours(deliveryEntry, readyEntry);
        countFulfillment++;
      }

      if (deliveryEntry && createdDate) {
        totalLeadTime += differenceInHours(deliveryEntry, createdDate);
        countTotal++;
      }

      if (isOrderFinished(order)) {
        finishedCount++;
      }

      const normalizedStatus = String(order.status || "").toLowerCase().trim();
      if (
        normalizedStatus === "approval" ||
        normalizedStatus === "aguardando aprovação" ||
        normalizedStatus === "aguardando aprovação cliente"
      ) {
        approvalCount++;
      }
    });

    const lateOrders = operationalSummary.delayedOrders.map(entry => ({
      ...entry.order,
      effectiveDeliveryKey: entry.activeDeliveryKey,
      delayDays: entry.delayDays,
    }));

    return {
      avgWaitHours: countWait > 0 ? waitTime / countWait : 0,
      avgProcessingHours: countProcessing > 0 ? processingTime / countProcessing : 0,
      avgFulfillmentHours: countFulfillment > 0 ? fulfillmentTime / countFulfillment : 0,
      avgTotalHours: countTotal > 0 ? totalLeadTime / countTotal : 0,
      stageBottlenecks: operationalSummary.stageCounts as Record<string, number>,
      priorityDistribution: operationalSummary.priorityDistribution as Record<string, number>,
      lateOrders,
      finishedCount,
      approvalCount,
      productivityRate: filteredOrders.length > 0 ? (finishedCount / filteredOrders.length) * 100 : 0
    };
  }, [orders, filteredOrders, operationalSummary]);

  // Chart Data: Bottlenecks (using canonical stage labels shared with Operação & Produção)
  const bottleneckData = Object.entries(stats.stageBottlenecks)
    .map(([key, value]) => ({
      key,
      name: CANONICAL_STAGE_LABELS[key as keyof typeof CANONICAL_STAGE_LABELS] || resolveOrderStatusLabelPT(key),
      value,
    }))
    .sort((a, b) => b.value - a.value);

  const totalBottleneckOrders = bottleneckData.reduce((sum, item) => sum + item.value, 0);

  // Chart Data: Priorities (using shared Brazilian Portuguese labels)
  const rawPriorityEntries = Object.entries(stats.priorityDistribution).filter(([, value]) => value > 0);
  const totalPriorityOrders = rawPriorityEntries.reduce((sum, [, value]) => sum + value, 0);
  const priorityData = rawPriorityEntries.map(([key, value]) => ({
    key,
    name: resolveOrderPriorityLabelPT(key),
    value,
    percent: totalPriorityOrders > 0 ? (value / totalPriorityOrders) * 100 : 0,
  }));

  const PRIORITY_COLORS: Record<string, string> = {
    URGENTE: '#be123c',
    ALTA: '#D4AF37',
    NORMAL: '#0F2C59',
    BAIXA: '#64748b',
  };

  // Alertas
  const alerts = useMemo(() => {
    const list = [];
    if (stats.lateOrders.length > 3) {
      list.push({
        title: "Alta Taxa de Atraso",
        message: `${formatNumberBR(stats.lateOrders.length)} ${stats.lateOrders.length === 1 ? "pedido está fora" : "pedidos estão fora"} do prazo de entrega.`,
        type: 'error',
      });
    }
    const productionAccumulation = stats.stageBottlenecks['production'] || 0;
    if (productionAccumulation > 10) {
      list.push({
        title: "Gargalo na Produção",
        message: `Existem ${formatNumberBR(productionAccumulation)} pedidos acumulados na etapa ${resolveOrderStatusLabelPT("production")}.`,
        type: 'warning',
      });
    }
    if (stats.avgProcessingHours > 48) {
      list.push({
        title: "Lentidão Operacional",
        message: "O tempo médio de processamento excedeu 48 horas.",
        type: 'warning',
      });
    }
    return list;
  }, [stats]);

  return (
    <div className="space-y-4 pb-4 animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] tracking-tight whitespace-nowrap">
            Eficiência Operacional
          </h1>
          <p className="text-[12px] text-[#64748B] mt-0.5">
            Análise técnica de fluxo, produtividade e gargalos
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="admin-view-switch flex-wrap">
            {(['today', '7d', '30d', 'thisMonth', 'lastMonth'] as TimePeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                data-admin-selected={period === p ? 'true' : undefined}
                onClick={() => setPeriod(p)}
                className={`admin-segmented-btn cursor-pointer ${
                  period === p ? 'admin-segmented-btn-active' : ''
                }`}
              >
                {p === 'today' ? 'Hoje' : p === '7d' ? '7 Dias' : p === '30d' ? '30 Dias' : p === 'thisMonth' ? 'Mês Atual' : 'Mês Anterior'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Stats Summary Grid */}
      <div className="admin-grid-kpi">
        <StatsCard
          label="Tempo Médio Total"
          value={`${formatNumberBR(stats.avgTotalHours / 24, 1)} dias`}
          subValue="Ciclo completo"
          icon={<Timer size={16} />}
          color="navy"
        />
        <StatsCard
          label="Pedidos Finalizados"
          value={formatNumberBR(stats.finishedCount)}
          subValue="No período"
          icon={<CheckCircle2 size={16} />}
          color="emerald"
        />
        <StatsCard
          label="Taxa de Conclusão"
          value={formatPercentBR(stats.productivityRate, 1)}
          subValue="vs. total do período"
          icon={<Activity size={16} />}
          color="blue"
        />
        <StatsCard
          label="Pedidos Atrasados"
          value={formatNumberBR(stats.lateOrders.length)}
          subValue="Fora do prazo"
          icon={<AlertCircle size={16} />}
          color="rose"
        />
      </div>

      {/* Main Analysis Sections */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Flow Efficiency */}
        <div className="lg:col-span-2 space-y-4">
          {/* Visual Flow with Times */}
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
            <h3 className="text-[16px] font-semibold text-[#0F2C59] mb-4 flex items-center gap-2 whitespace-nowrap">
              <Layers size={16} className="text-[#0F2C59]" /> Fluxo de Trabalho & Lead Times
            </h3>

            <div className="relative flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2.5 sm:gap-3">
              <FlowStep
                label="Pedido"
                time={`${formatNumberBR(stats.avgWaitHours / 24, 1)} d`}
                subLabel="Espera p/ produção"
                icon={<Calendar size={16} />}
                status="completed"
              />
              <div className="hidden md:block h-px w-8 bg-slate-200 relative shrink-0">
                <ArrowRight className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[#64748B]" size={14} />
              </div>
              <FlowStep
                label="Produção"
                time={`${formatNumberBR(stats.avgProcessingHours / 24, 1)} d`}
                subLabel="Mão de obra"
                icon={<Activity size={16} />}
                status="active"
              />
              <div className="hidden md:block h-px w-8 bg-slate-200 relative shrink-0">
                <ArrowRight className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[#64748B]" size={14} />
              </div>
              <FlowStep
                label="Entrega"
                time={`${formatNumberBR(stats.avgFulfillmentHours / 24, 1)} d`}
                subLabel="Logística"
                icon={<Package size={16} />}
                status="pending"
              />
            </div>

            <div className="mt-4 p-3 sm:p-4 bg-slate-50/75 rounded-[10px] border border-slate-200/70">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h4 className="text-[14px] font-semibold text-[#0F2C59] whitespace-nowrap">Gargalos Operacionais</h4>
                <span className="text-[12px] text-[#64748B] tabular-nums">
                  {totalBottleneckOrders === 0
                    ? "Sem pedidos ativos"
                    : `${formatNumberBR(totalBottleneckOrders)} ${totalBottleneckOrders === 1 ? "pedido ativo" : "pedidos ativos"}`}
                </span>
              </div>
              {totalBottleneckOrders === 0 ? (
                <div className="h-44 flex flex-col items-center justify-center text-[#64748B] text-[13px] gap-1.5">
                  <CheckCircle2 size={20} className="text-emerald-600" />
                  <span>Nenhum gargalo registrado no momento</span>
                </div>
              ) : (
                <div className="h-56 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={bottleneckData}
                      layout="vertical"
                      margin={{ top: 4, right: 36, left: 4, bottom: 4 }}
                      barCategoryGap="24%"
                    >
                      <XAxis type="number" allowDecimals={false} hide />
                      <YAxis
                        dataKey="name"
                        type="category"
                        axisLine={false}
                        tickLine={false}
                        width={156}
                        tick={{ fontSize: 12, fontWeight: 500, fill: '#1B2537' }}
                      />
                      <Tooltip
                        cursor={{ fill: 'rgba(15,44,89,0.04)' }}
                        formatter={(value: any) => {
                          const numeric = Number(value) || 0;
                          return [
                            `${formatNumberBR(numeric)} ${numeric === 1 ? 'pedido' : 'pedidos'}`,
                            'Quantidade',
                          ];
                        }}
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid rgba(212,175,55,0.35)',
                          backgroundColor: 'rgba(255,255,255,0.97)',
                          boxShadow: '0 8px 20px rgba(15,44,89,0.1)',
                          fontSize: '12px',
                        }}
                        labelStyle={{ fontWeight: 600, color: '#0F2C59', marginBottom: '2px' }}
                      />
                      <Bar dataKey="value" radius={[0, 6, 6, 0]} barSize={22} background={{ fill: 'rgba(15,44,89,0.05)', radius: 6 }}>
                        {bottleneckData.map((_, index) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={index === 0 ? '#0F2C59' : index === 1 ? '#D4AF37' : '#94a3b8'}
                          />
                        ))}
                        <LabelList
                          dataKey="value"
                          position="right"
                          formatter={(val: any) => formatNumberBR(Number(val) || 0)}
                          style={{ fontSize: 12, fontWeight: 600, fill: '#0F2C59' }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Priority Load */}
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Carga por Prioridade</h4>
              <TrendingUp size={16} className="text-[#A88334]" />
            </div>
            {priorityData.length === 0 ? (
              <div className="h-32 flex flex-col items-center justify-center text-[#64748B] text-[13px] gap-1.5">
                <CheckCircle2 size={20} className="text-emerald-600" />
                <span>Nenhum pedido ativo para classificar por prioridade</span>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row gap-4 items-center">
                <div className="h-40 w-40 shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={priorityData}
                        cx="50%"
                        cy="50%"
                        innerRadius={42}
                        outerRadius={66}
                        paddingAngle={3}
                        dataKey="value"
                        nameKey="name"
                      >
                        {priorityData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={PRIORITY_COLORS[entry.key] || '#cbd5e1'} />
                        ))}
                      </Pie>
                      <Tooltip
                        formatter={(value: any, name: any) => {
                          const numeric = Number(value) || 0;
                          const pct = totalPriorityOrders > 0 ? (numeric / totalPriorityOrders) * 100 : 0;
                          return [
                            `${formatNumberBR(numeric)} ${numeric === 1 ? 'pedido' : 'pedidos'} (${formatPercentBR(pct, 1)})`,
                            String(name || 'Prioridade'),
                          ];
                        }}
                        contentStyle={{
                          borderRadius: '10px',
                          border: '1px solid rgba(212,175,55,0.35)',
                          backgroundColor: 'rgba(255,255,255,0.97)',
                          boxShadow: '0 8px 20px rgba(15,44,89,0.1)',
                          fontSize: '12px',
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex-1 w-full min-w-0 grid grid-cols-2 gap-2.5 sm:gap-3">
                  {priorityData.map((entry) => (
                    <div key={entry.key} className="flex flex-col p-2.5 sm:p-3 rounded-[10px] bg-slate-50/75 border border-slate-200/70">
                      <div className="flex items-center gap-2 min-w-0">
                        <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: PRIORITY_COLORS[entry.key] || '#cbd5e1' }} />
                        <span className="text-[12px] font-medium text-[#475569] truncate whitespace-nowrap">{entry.name}</span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2 mt-1">
                        <span className="text-[18px] font-semibold text-[#0F2C59] tabular-nums">{formatNumberBR(entry.value)}</span>
                        <span className="text-[11px] font-medium text-[#64748B] tabular-nums">{formatPercentBR(entry.percent, 1)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
            <h3 className="text-[16px] font-semibold text-[#0F2C59] mb-3 flex items-center gap-2 whitespace-nowrap">
              <BarChart3 size={16} className="text-emerald-600" /> Alertas Operacionais
            </h3>
            <div className="space-y-2.5">
              {alerts.map((alert, idx) => (
                <div
                  key={idx}
                  className={`p-3 rounded-[10px] border flex items-start gap-3 ${
                    alert.type === 'error'
                      ? 'bg-rose-50/80 border-rose-200/80 text-rose-800'
                      : 'bg-amber-50/80 border-amber-200/80 text-amber-800'
                  }`}
                >
                  <div
                    className={`p-1.5 rounded-[8px] shrink-0 ${
                      alert.type === 'error' ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-700'
                    }`}
                  >
                    <AlertCircle size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold">{alert.title}</p>
                    <p className="text-[12px] opacity-90">{alert.message}</p>
                  </div>
                </div>
              ))}
              {alerts.length === 0 && (
                <div className="flex flex-col items-center justify-center py-6 text-[#64748B] gap-1.5">
                  <CheckCircle2 size={24} className="text-emerald-600" />
                  <p className="text-[13px] font-medium">Nenhum problema detectado</p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Sidebar: Late Orders & High Impact */}
        <div className="space-y-4">
          {/* Late Orders List */}
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 overflow-hidden flex flex-col max-h-[520px]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[16px] font-semibold text-[#0F2C59] whitespace-nowrap">Pedidos Atrasados</h3>
              <span className="bg-rose-50 text-rose-700 border border-rose-200/80 px-2.5 py-0.5 rounded-[8px] text-[12px] font-semibold tabular-nums">
                {formatNumberBR(stats.lateOrders.length)}
              </span>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
              {stats.lateOrders.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center py-12 text-[#64748B] text-center gap-1.5">
                  <CheckCircle2 size={24} className="text-emerald-600" />
                  <p className="text-[13px] font-medium">Nenhum pedido atrasado</p>
                </div>
              ) : (
                stats.lateOrders.map(order => (
                  <div key={order.id} className="p-3 bg-slate-50/75 rounded-[10px] border border-slate-200/70 hover:border-[#0F2C59]/30 transition-colors">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[12px] font-mono font-semibold text-[#64748B]">#{order.code}</span>
                      <span className="text-[12px] font-semibold text-rose-700 bg-rose-50 border border-rose-200/70 px-2 py-0.5 rounded-[8px] tabular-nums">
                        +{formatNumberBR(order.delayDays)} {order.delayDays === 1 ? "dia" : "dias"}
                      </span>
                    </div>
                    <p className="text-[13px] font-semibold text-[#1B2537] truncate">{order.customerName}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-[#64748B]">
                      <span>{resolveOrderStatusLabelPT(order.status)}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {hasOrderDeliveryReschedule(order) && (
                          <span
                            title="Entrega reagendada"
                            className="inline-flex items-center gap-0.5 rounded-full bg-[#FCF9F3] border border-[#D4AF37]/50 px-1.5 py-0.5 text-[10px] font-semibold text-[#A88334]"
                          >
                            <CalendarClock size={10} />
                            Reagendada
                          </span>
                        )}
                        <span className="font-mono tabular-nums">
                          {formatDateKeyBR(order.effectiveDeliveryKey) || formatOrderDateBR(order.deliveryDate) || "Não informado"}
                        </span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={() => onViewAllOrders?.()}
              className="admin-btn-secondary w-full mt-3 !min-h-[38px] !h-[38px] text-[13px]"
            >
              Ver todos os pedidos <ArrowUpRight size={16} />
            </button>
          </div>

          {/* Quick Productivity Recap */}
          <div className="bg-gradient-to-br from-[#0F2C59] to-[#1B2537] text-white rounded-[12px] p-3 sm:p-4 shadow-sm border border-[#D4AF37]/25 relative overflow-hidden">
            <div className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] bg-gradient-to-r from-transparent via-[#D4AF37]/80 to-transparent" />
            <div className="relative z-10">
              <h3 className="text-[13px] font-semibold text-white/85 mb-3 whitespace-nowrap">Resumo de Carga</h3>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 bg-white/10 border border-[#D4AF37]/30 rounded-[10px] inline-flex items-center justify-center text-[#D4AF37] shrink-0">
                      <Activity size={20} strokeWidth={1.75} />
                    </div>
                    <div>
                      <p className="text-[12px] text-white/75">{resolveOrderStatusLabelPT("production")}</p>
                      <p className="text-[18px] font-semibold tabular-nums">{formatNumberBR(stats.stageBottlenecks['production'] || 0)}</p>
                    </div>
                  </div>
                  <TrendingUp size={16} strokeWidth={1.75} className="text-emerald-400" />
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 bg-white/10 border border-[#D4AF37]/30 rounded-[10px] inline-flex items-center justify-center text-[#D4AF37] shrink-0">
                      <Users size={20} strokeWidth={1.75} />
                    </div>
                    <div>
                      <p className="text-[12px] text-white/75">{resolveOrderStatusLabelPT("approval")}</p>
                      <p className="text-[18px] font-semibold tabular-nums">{formatNumberBR(stats.approvalCount)}</p>
                    </div>
                  </div>
                  <Activity size={16} className="text-sky-300" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const StatsCard = ({ label, value, subValue, icon, color }: any) => {
  const iconColors = {
    navy: 'text-[#0F2C59]',
    emerald: 'text-emerald-600',
    rose: 'text-rose-600',
    blue: 'text-sky-600'
  };

  return (
    <div className={`admin-glass-surface rounded-[12px] p-3 sm:p-4 transition-all ${color === 'navy' ? 'border-[#0F2C59]/25 bg-[#0F2C59]/[0.03]' : ''}`}>
      <div className="flex items-center justify-between mb-2">
        <div className={`admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 [&>svg]:w-5 [&>svg]:h-5 [&>svg]:stroke-[1.75] ${iconColors[color as keyof typeof iconColors] || iconColors.navy}`}>
          {icon}
        </div>
        <span className="text-[12px] text-[#64748B]">
          {subValue}
        </span>
      </div>
      <div>
        <p className="text-[13px] font-medium text-[#475569] mb-0.5">
          {label}
        </p>
        <p className="text-[20px] font-semibold text-[#0F2C59] tracking-tight tabular-nums">{value}</p>
      </div>
    </div>
  );
};

const FlowStep = ({ label, time, subLabel, icon, status }: any) => {
  const statusStyles = {
    completed: 'border-emerald-300/80 bg-emerald-50/70 text-emerald-900',
    active: 'border-[#0F2C59] bg-[#0F2C59]/[0.05] text-[#0F2C59]',
    pending: 'border-slate-200/80 bg-white/80 text-[#475569]'
  };

  const iconStyles = {
    completed: 'bg-emerald-100 text-emerald-700',
    active: 'bg-[#0F2C59] text-white',
    pending: 'bg-slate-100 text-[#64748B]'
  };

  return (
    <div className={`flex-1 min-w-[110px] p-3 rounded-[10px] border flex flex-col items-center text-center transition-all ${statusStyles[status as keyof typeof statusStyles]}`}>
      <div className={`w-9 h-9 rounded-[10px] flex items-center justify-center mb-2 ${iconStyles[status as keyof typeof iconStyles]}`}>
        {icon}
      </div>
      <p className="text-[13px] font-semibold mb-0.5">{label}</p>
      <p className="text-[16px] font-semibold text-[#0F2C59] tabular-nums">{time}</p>
      <p className="text-[12px] text-[#64748B] mt-0.5">{subLabel}</p>
    </div>
  );
};
