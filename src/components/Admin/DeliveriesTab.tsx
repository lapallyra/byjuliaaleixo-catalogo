import React, { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Package,
  Truck,
  MapPin,
  Clock,
  CalendarClock,
  Search,
  CheckCircle2,
  Box,
  ArrowRight,
  ClipboardList,
  Star,
  AlertTriangle,
  TrendingUp,
  X,
  Target,
} from 'lucide-react';
import { Order, CompanyId } from '../../types';
import { safeFormat } from '../../lib/dateUtils';
import { formatCurrency } from '../../lib/currencyUtils';
import { resolveDeliveryTypeLabelPT, resolveOrderStatusLabelPT } from '../../utils/orderDocumentUtils';
import { updateOrder } from '../../services/firebaseService';
import {
  formatDateKeyBR,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
} from '../../utils/deliveryReschedule';
import { calculateOrderPriority } from '../../utils/priorityUtils';

interface DeliveriesTabProps {
  companyId?: CompanyId;
  orders: Order[];
}

type DeliveryStage = 'ready' | 'waiting_delivery_release' | 'packaging' | 'delivery' | 'delivered';

const STAGES: {
  id: DeliveryStage;
  label: string;
  accentBg: string;
  accentText: string;
  borderLeft: string;
  icon: any;
}[] = [
  {
    id: 'ready',
    label: resolveOrderStatusLabelPT('ready'),
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-600',
    borderLeft: 'border-l-indigo-500',
    icon: Box,
  },
  {
    id: 'waiting_delivery_release',
    label: resolveOrderStatusLabelPT('waiting_delivery_release'),
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-600',
    borderLeft: 'border-l-amber-500',
    icon: Clock,
  },
  {
    id: 'packaging',
    label: resolveOrderStatusLabelPT('packaging'),
    accentBg: 'bg-orange-50',
    accentText: 'text-orange-600',
    borderLeft: 'border-l-orange-500',
    icon: ClipboardList,
  },
  {
    id: 'delivery',
    label: resolveOrderStatusLabelPT('delivery'),
    accentBg: 'bg-sky-50',
    accentText: 'text-sky-600',
    borderLeft: 'border-l-sky-500',
    icon: Truck,
  },
  {
    id: 'delivered',
    label: resolveOrderStatusLabelPT('delivered'),
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-600',
    borderLeft: 'border-l-emerald-500',
    icon: CheckCircle2,
  },
];

export const DeliveriesTab: React.FC<DeliveriesTabProps> = ({ orders }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [showChecklist, setShowChecklist] = useState<string | null>(null);
  const [showRating, setShowRating] = useState<string | null>(null);
  const [checklist, setChecklist] = useState({
    productsChecked: false,
    quantityCorrect: false,
    packagingApplied: false,
    personalizationChecked: false,
    internalNoteValidated: false,
  });
  const [rating, setRating] = useState({
    quality: 5,
    time: 5,
    margin: 5,
    notes: '',
  });

  const filteredOrders = useMemo(() => {
    return orders
      .filter((order) => {
        const relevantStatuses: Order['status'][] = [
          'ready',
          'waiting_delivery_release',
          'packaging',
          'delivery',
          'delivered',
          'finalized',
        ];
        if (!relevantStatuses.includes(order.status)) return false;

        if (searchTerm) {
          const term = searchTerm.toLowerCase();
          return (
            order.code.toLowerCase().includes(term) ||
            order.customerName.toLowerCase().includes(term)
          );
        }
        return true;
      })
      .sort((a, b) => {
        const dateA = a.updatedAt?.toDate?.() || new Date(a.updatedAt || 0);
        const dateB = b.updatedAt?.toDate?.() || new Date(b.updatedAt || 0);
        return dateB.getTime() - dateA.getTime();
      });
  }, [orders, searchTerm]);

  const selectedOrder = useMemo(() => {
    return orders.find((o) => o.id === selectedOrderId) || null;
  }, [orders, selectedOrderId]);

  const handleFinalizeWithChecklist = async () => {
    if (!showChecklist) return;

    const orderId = showChecklist;
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;

    const nextStatusMap: Record<string, Order['status']> = {
      ready: 'packaging',
      waiting_delivery_release: 'delivery',
      packaging: 'delivery',
      delivery: 'delivered',
    };

    const nextStatus = nextStatusMap[order.status] || 'delivery';

    await updateOrder(orderId, {
      status: nextStatus,
      deliveryChecklist: checklist,
      history: [
        ...(order.history || []),
        {
          status: nextStatus,
          timestamp: new Date(),
          notes: `Conferência final concluída e pedido avançado para ${resolveOrderStatusLabelPT(nextStatus)}.`,
        },
      ],
      updatedAt: new Date(),
    });

    setShowChecklist(null);
    setChecklist({
      productsChecked: false,
      quantityCorrect: false,
      packagingApplied: false,
      personalizationChecked: false,
      internalNoteValidated: false,
    });
  };

  const handleFinalizeRating = async () => {
    if (!showRating) return;
    const orderId = showRating;
    const order = orders.find((o) => o.id === orderId);
    if (!order) return;

    await updateOrder(orderId, {
      status: 'finalized',
      deliveryRating: rating,
      history: [
        ...(order.history || []),
        {
          status: 'finalized',
          timestamp: new Date(),
          notes: 'Pedido avaliado internamente e arquivado no histórico.',
        },
      ],
      updatedAt: new Date(),
    });

    setShowRating(null);
  };

  const alerts = useMemo(() => {
    const now = new Date();
    return orders
      .map((o) => {
        const alertsList = [];
        const updatedAt = o.updatedAt?.toDate?.() || new Date(o.updatedAt || 0);
        const diffHours = (now.getTime() - updatedAt.getTime()) / (1000 * 60 * 60);

        if (o.status === 'ready' && diffHours > 24) {
          alertsList.push('Pedido pronto há mais de 24h sem envio.');
        }
        if (o.status === 'delivery' && diffHours > 72) {
          alertsList.push('Pedido em transporte há mais de 3 dias.');
        }
        if (o.status === 'delivered' && !o.deliveryChecklist) {
          alertsList.push('Entrega concluída sem registro de conferência.');
        }

        return { orderId: o.id, code: o.code, customerName: o.customerName, alerts: alertsList };
      })
      .filter((a) => a.alerts.length > 0);
  }, [orders]);

  return (
    <div className="w-full flex flex-col gap-4 animate-in fade-in duration-200">
      {/* Header */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-emerald-600 flex items-center justify-center shrink-0">
            <Truck size={16} />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1E293B] truncate">
              Fluxo de entregas
            </h1>
            <p className="text-[12px] text-[#64748B] truncate">
              Conferência, envio e finalização operacional
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <div className="relative flex-1 md:w-64 min-w-0">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8] pointer-events-none"
              size={16}
            />
            <input
              type="text"
              placeholder="Buscar pedido ou cliente..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-[42px] pl-9 pr-3 rounded-[10px] text-[14px]"
            />
          </div>
          <div className="inline-flex items-center gap-1.5 h-[38px] px-3 bg-emerald-50/85 border border-emerald-200/80 rounded-[10px] shrink-0">
            <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-[12px] font-medium text-emerald-700 tabular-nums whitespace-nowrap">
              {filteredOrders.length} em fluxo
            </span>
          </div>
        </div>
      </div>

      {/* Main Content: Responsive Board + Side Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_280px] gap-4 items-start">
        {/* Kanban Board */}
        <div className="flex gap-3 overflow-x-auto pb-2 items-start">
          {STAGES.map((stage) => {
            const stageOrders = filteredOrders.filter(
              (o) => o.status === stage.id || (stage.id === 'delivered' && o.status === 'finalized')
            );
            const StageIcon = stage.icon;

            return (
              <div
                key={stage.id}
                className="admin-glass-surface rounded-[12px] p-3 min-w-[260px] w-[260px] sm:min-w-[275px] sm:w-[275px] shrink-0 flex flex-col gap-2.5"
              >
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 ${stage.accentBg} ${stage.accentText}`}
                    >
                      <StageIcon size={15} />
                    </div>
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
                      const timeInStatus = order.updatedAt?.toDate
                        ? safeFormat(order.updatedAt.toDate(), 'dd/MM/yyyy HH:mm')
                        : 'Não informado';
                      const isFinalized = order.status === 'finalized';

                      return (
                        <div
                          key={order.id}
                          onClick={() => setSelectedOrderId(order.id)}
                          className={`bg-white p-3 rounded-[10px] border border-slate-200/80 border-l-4 ${stage.borderLeft} transition-all hover:shadow-sm hover:border-emerald-300 group cursor-pointer ${
                            isFinalized ? 'opacity-65' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[11px] font-semibold font-mono text-[#64748B] tabular-nums">
                                #{order.code}
                              </span>
                              {order.deliveryType && (
                                <span className="text-[11px] text-[#64748B] bg-slate-100/90 px-1.5 py-0.5 rounded-[6px] truncate">
                                  {resolveDeliveryTypeLabelPT(order.deliveryType)}
                                </span>
                              )}
                            </div>
                            {isFinalized && <CheckCircle2 size={14} className="text-emerald-500 shrink-0" />}
                          </div>

                          <p className="text-[13px] font-semibold text-[#1E293B] group-hover:text-emerald-600 transition-colors truncate">
                            {order.customerName}
                          </p>

                          <div className="flex items-center gap-1.5 mt-1 mb-2">
                            <MapPin size={12} className="text-[#94A3B8] shrink-0" />
                            <p className="text-[12px] text-[#64748B] truncate">
                              {order.address || 'Retirada na loja'}
                            </p>
                          </div>

                          {(() => {
                            const activeKey = resolveOrderActiveDeliveryDate(order);
                            const origKey = resolveOrderOriginalDeliveryDate(order);
                            const isResched = hasOrderDeliveryReschedule(order);
                            const isLate =
                              !isFinalized &&
                              order.status !== 'delivered' &&
                              calculateOrderPriority(order).isDelayed;
                            if (!activeKey && !isResched) return null;
                            return (
                              <div className="flex flex-wrap items-center gap-1.5 mb-2 text-[11px]">
                                {activeKey && (
                                  <span
                                    className={`inline-flex items-center gap-1 font-medium tabular-nums ${
                                      isLate ? 'text-rose-600 font-semibold' : 'text-[#0F2C59]'
                                    }`}
                                    title={
                                      isResched && origKey
                                        ? `Previsão original: ${formatDateKeyBR(origKey)}`
                                        : 'Previsão de entrega'
                                    }
                                  >
                                    <CalendarClock
                                      size={11}
                                      className={isLate ? 'text-rose-500' : 'text-[#A88334]'}
                                    />
                                    {formatDateKeyBR(activeKey)}
                                  </span>
                                )}
                                {isResched && (
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-[5px] bg-[#FAF8F5] border border-[#D4AF37]/55 text-[10px] font-semibold text-[#0F2C59]">
                                    Entrega reagendada
                                  </span>
                                )}
                              </div>
                            );
                          })()}

                          <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B] tabular-nums">
                              <Clock size={12} />
                              {timeInStatus}
                            </span>

                            {!isFinalized && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (order.status === 'delivered') {
                                    setShowRating(order.id);
                                  } else {
                                    setShowChecklist(order.id);
                                  }
                                }}
                                aria-label="Avançar etapa"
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
        </div>

        {/* Side Metrics & Alerts */}
        <div className="flex flex-col gap-3 min-w-0">
          {alerts.length > 0 && (
            <div className="admin-glass-surface admin-glass-tint-rose rounded-[12px] p-3 sm:p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-amber-700">
                <AlertTriangle size={16} />
                <h2 className="whitespace-nowrap text-[16px] font-semibold">Alertas de entrega</h2>
              </div>
              <div className="space-y-2">
                {alerts.slice(0, 5).map((a, idx) => (
                  <div key={idx} className="p-2.5 bg-white/85 border border-amber-200/80 rounded-[10px]">
                    <p className="text-[12px] font-semibold text-amber-800 truncate">
                      #{a.code} · {a.customerName}
                    </p>
                    <div className="mt-1 space-y-0.5">
                      {a.alerts.map((msg, i) => (
                        <p key={i} className="text-[12px] text-[#475569] leading-snug">
                          • {msg}
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="admin-glass-surface admin-glass-tint-sky rounded-[12px] p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                Eficiência de entrega
              </h2>
              <TrendingUp className="text-emerald-600 shrink-0" size={16} />
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12px] text-[#64748B]">Taxa de conclusão</span>
              <span className="text-[20px] font-semibold text-[#1E293B] tabular-nums">
                {orders.length > 0
                  ? Math.round((orders.filter((o) => o.status === 'finalized').length / orders.length) * 100)
                  : 0}
                %
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-[12px] text-[#64748B] tabular-nums">
                <span>Em fluxo</span>
                <span className="font-medium text-[#1E293B]">
                  {Math.round(
                    (filteredOrders.filter((o) => o.status !== 'ready').length /
                      (filteredOrders.length || 1)) *
                      100
                  )}
                  %
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-500 rounded-full"
                  style={{
                    width: `${
                      (filteredOrders.filter((o) => o.status !== 'ready').length /
                        (filteredOrders.length || 1)) *
                      100
                    }%`,
                  }}
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="admin-glass-surface rounded-[12px] p-3">
              <p className="text-[12px] text-[#64748B] truncate">Em trânsito</p>
              <p className="text-[20px] font-semibold text-[#1E293B] tabular-nums mt-0.5">
                {orders.filter((o) => o.status === 'delivery').length}
              </p>
            </div>
            <div className="admin-glass-surface rounded-[12px] p-3">
              <p className="text-[12px] text-[#64748B] truncate">Entregues hoje</p>
              <p className="text-[20px] font-semibold text-emerald-600 tabular-nums mt-0.5">
                {
                  orders.filter(
                    (o) =>
                      o.status === 'delivered' &&
                      o.updatedAt?.toDate?.().toDateString() === new Date().toDateString()
                  ).length
                }
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Checklist Modal */}
      <AnimatePresence>
        {showChecklist && (
          <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-sm z-[200] flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="admin-glass-surface admin-glass-elevated rounded-[12px] w-full max-w-md overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200/70 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-emerald-600 flex items-center justify-center shrink-0">
                    <Target size={16} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                      Conferência final
                    </h2>
                    <p className="text-[12px] text-[#64748B] truncate">Validar para avançar etapa</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowChecklist(null)}
                  className="admin-btn-compact admin-btn-ghost w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-3 sm:p-4 space-y-2.5">
                {[
                  { id: 'productsChecked', label: 'Produtos conferidos individualmente' },
                  { id: 'quantityCorrect', label: 'Quantidade total validada' },
                  { id: 'packagingApplied', label: 'Embalagem de envio aplicada' },
                  { id: 'personalizationChecked', label: 'Personalizações validadas' },
                  { id: 'internalNoteValidated', label: 'Nota interna / recibo validado' },
                ].map((item) => (
                  <label
                    key={item.id}
                    className="flex items-center gap-3 p-3 rounded-[10px] border border-slate-200/80 hover:bg-slate-50/70 transition-colors cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={(checklist as any)[item.id]}
                      onChange={(e) =>
                        setChecklist((prev) => ({ ...prev, [item.id]: e.target.checked }))
                      }
                      className="w-4 h-4 rounded border-slate-300 text-emerald-600 shrink-0"
                    />
                    <span className="text-[13px] font-medium text-[#1E293B]">{item.label}</span>
                  </label>
                ))}
              </div>

              <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200/70 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowChecklist(null)}
                  className="admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!Object.values(checklist).every((v) => v)}
                  onClick={handleFinalizeWithChecklist}
                  className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-medium disabled:opacity-50 cursor-pointer"
                >
                  Confirmar etapa
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Post-Delivery Rating Modal */}
      <AnimatePresence>
        {showRating && (
          <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-sm z-[200] flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              className="admin-glass-surface admin-glass-elevated rounded-[12px] w-full max-w-md overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-slate-200/70 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="admin-icon-orb w-9 h-9 rounded-[10px] text-emerald-600 flex items-center justify-center shrink-0">
                    <Star size={16} />
                  </div>
                  <div className="min-w-0">
                    <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                      Avaliação do pedido
                    </h2>
                    <p className="text-[12px] text-[#64748B] truncate">
                      Análise interna de performance
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRating(null)}
                  className="admin-btn-compact admin-btn-ghost w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-3 sm:p-4 space-y-3">
                {[
                  { id: 'quality', label: 'Qualidade final', icon: Box },
                  { id: 'time', label: 'Tempo de resposta', icon: Clock },
                  { id: 'margin', label: 'Margem / lucratividade', icon: TrendingUp },
                ].map((metric) => (
                  <div key={metric.id} className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <metric.icon size={15} className="text-[#64748B]" />
                        <span className="text-[13px] font-medium text-[#334155]">
                          {metric.label}
                        </span>
                      </div>
                      <span className="text-[13px] font-semibold text-[#1E293B] tabular-nums">
                        {(rating as any)[metric.id]} / 5
                      </span>
                    </div>
                    <div className="flex gap-1.5">
                      {[1, 2, 3, 4, 5].map((val) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setRating((prev) => ({ ...prev, [metric.id]: val }))}
                          className={`admin-btn-compact flex-1 h-2.5 rounded-full transition-all cursor-pointer ${
                            val <= (rating as any)[metric.id] ? 'bg-emerald-500' : 'bg-slate-200/80'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                ))}

                <div>
                  <label className="block text-[13px] font-medium text-[#334155] mb-1.5">
                    Notas internas (opcional)
                  </label>
                  <textarea
                    value={rating.notes}
                    onChange={(e) => setRating((prev) => ({ ...prev, notes: e.target.value }))}
                    placeholder="Observações sobre a produção ou entrega..."
                    className="w-full rounded-[10px] p-3 text-[14px] min-h-[84px]"
                  />
                </div>
              </div>

              <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200/70 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowRating(null)}
                  className="admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Pular
                </button>
                <button
                  type="button"
                  onClick={handleFinalizeRating}
                  className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Finalizar e arquivar
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Order Detail Modal */}
      {selectedOrder && (
        <DeliveryOrderDetailsModal
          order={selectedOrder}
          isOpen={!!selectedOrderId}
          onClose={() => setSelectedOrderId(null)}
        />
      )}
    </div>
  );
};

const DeliveryOrderDetailsModal = ({
  order,
  isOpen,
  onClose,
}: {
  order: Order;
  isOpen: boolean;
  onClose: () => void;
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-slate-900/25 backdrop-blur-sm z-[150] flex items-center justify-center p-3 sm:p-4">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 16 }}
        className="admin-glass-surface admin-glass-elevated w-full max-w-3xl max-h-[90dvh] rounded-[12px] overflow-hidden flex flex-col"
      >
        <div className="px-4 py-3 border-b border-slate-200/70 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[12px] font-semibold text-[#1E293B] shrink-0">
              #{order.code.slice(-4)}
            </div>
            <div className="min-w-0">
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] truncate">
                {order.customerName}
              </h2>
              <p className="text-[12px] text-[#64748B] truncate">Detalhes logísticos do pedido</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="admin-btn-compact admin-btn-ghost w-9 h-9 rounded-[10px] flex items-center justify-center text-[#64748B] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2 space-y-3">
              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
                <h3 className="text-[16px] font-semibold text-[#1E293B] mb-2.5">
                  Itens a conferir
                </h3>
                <div className="space-y-2">
                  {order.items.map((item, idx) => (
                    <div
                      key={idx}
                      className="flex items-center gap-3 bg-white p-2.5 rounded-[10px] border border-slate-200/75"
                    >
                      <div className="w-10 h-10 rounded-[8px] overflow-hidden bg-slate-100 shrink-0">
                        <img src={item.image} className="w-full h-full object-cover" alt="" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[13px] font-semibold text-[#1E293B] truncate">
                          {item.product_name}
                        </p>
                        <p className="text-[12px] text-[#64748B]">
                          Qtd: {item.quantity} · {item.selectedVariation || 'Padrão'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[13px] font-semibold text-[#1E293B] tabular-nums">
                          {formatCurrency(item.current_price * item.quantity)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
                <h3 className="text-[16px] font-semibold text-[#1E293B] mb-2">
                  Destino da entrega
                </h3>
                <div className="flex items-start gap-2.5">
                  <MapPin className="text-emerald-600 mt-0.5 shrink-0" size={16} />
                  <div>
                    <p className="text-[13px] font-medium text-[#1E293B]">
                      {order.address || 'Não informado'}
                    </p>
                    <p className="text-[12px] text-[#64748B] mt-0.5">
                      Tipo: {order.deliveryType ? resolveDeliveryTypeLabelPT(order.deliveryType) : 'Padrão'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="admin-glass-surface admin-glass-tint-sky rounded-[12px] p-3 sm:p-4">
                <h3 className="text-[16px] font-semibold text-[#1E293B] mb-2.5">
                  Status operacional
                </h3>
                <div className="space-y-2">
                  {['ready', 'packaging', 'delivery', 'delivered'].map((s) => {
                    const isActive =
                      order.status === s || (s === 'delivered' && order.status === 'finalized');
                    const isPast =
                      ['ready', 'packaging', 'delivery', 'delivered', 'finalized'].indexOf(
                        order.status
                      ) >= ['ready', 'packaging', 'delivery', 'delivered'].indexOf(s);

                    return (
                      <div
                        key={s}
                        className={`flex items-center gap-2.5 ${
                          isActive ? 'opacity-100' : isPast ? 'opacity-65' : 'opacity-35'
                        }`}
                      >
                        <div
                          className={`w-2 h-2 rounded-full ${
                            isActive ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
                          }`}
                        />
                        <span
                          className={`text-[13px] font-medium ${
                            isActive ? 'text-emerald-700 font-semibold' : 'text-[#334155]'
                          }`}
                        >
                          {STAGES.find((stage) => stage.id === s)?.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
                <h3 className="text-[16px] font-semibold text-[#1E293B] mb-2.5">Financeiro</h3>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[13px] text-[#64748B] tabular-nums">
                    <span>Subtotal</span>
                    <span>{formatCurrency(order.total - (order.shippingCost || 0))}</span>
                  </div>
                  <div className="flex justify-between text-[13px] text-[#64748B] tabular-nums">
                    <span>Frete</span>
                    <span>{formatCurrency(order.shippingCost || 0)}</span>
                  </div>
                  <div className="flex justify-between text-[14px] font-semibold text-[#1E293B] pt-2 border-t border-slate-100 tabular-nums">
                    <span>Total</span>
                    <span>{formatCurrency(order.total)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="px-4 py-3 bg-slate-50/70 border-t border-slate-200/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="admin-btn-primary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
          >
            Fechar detalhes
          </button>
        </div>
      </motion.div>
    </div>
  );
};
