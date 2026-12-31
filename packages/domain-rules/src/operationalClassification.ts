import type { Order } from "@lapallyra/contracts";
import { calculateOrderPriority, type IntelligentPriority, type PriorityResult } from "./priorityUtils.js";
import {
  formatDateKeyBR,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
} from "./deliveryReschedule.js";
import { computeChecklistStats, extractOrderChecklistUnits, formatChecklistPercentLabel } from "./unitChecklist.js";
import { resolveOrderStatusLabelPT } from "./orderRules.js";

export type CanonicalProductionStage =
  | "waiting_production"
  | "production"
  | "conferencing"
  | "ready"
  | "handoff"
  | "done"
  | "cancelled";

export const CANONICAL_STAGE_LABELS: Record<CanonicalProductionStage, string> = {
  waiting_production: resolveOrderStatusLabelPT("waiting_production"),
  production: resolveOrderStatusLabelPT("production"),
  conferencing: resolveOrderStatusLabelPT("conferencing"),
  ready: resolveOrderStatusLabelPT("ready"),
  handoff: resolveOrderStatusLabelPT("delivery"),
  done: resolveOrderStatusLabelPT("delivered"),
  cancelled: resolveOrderStatusLabelPT("cancelled"),
};

export interface OrderUnitProgress {
  producedUnits: number;
  totalUnits: number;
  percent: number;
  percentLabel: string;
  hasExplicitTracking: boolean;
  hasUnitChecklist: boolean;
}

export interface ClassifiedOperationalOrder {
  order: Order;
  priorityInfo: PriorityResult;
  canonicalStage: CanonicalProductionStage;
  stageLabel: string;
  activeDeliveryKey: string;
  activeDeliveryLabel: string;
  isRescheduled: boolean;
  isFinishedOrCancelled: boolean;
  isReadyOrHandoff: boolean;
  isOverdue: boolean;
  delayDays: number;
  isDueToday: boolean;
  isDueTomorrow: boolean;
  isUpcoming: boolean;
  isStalledInProduction: boolean;
  unitProgress: OrderUnitProgress;
}

export interface OperationalClassificationSummary {
  todayKey: string;
  tomorrowKey: string;
  allClassified: ClassifiedOperationalOrder[];
  activeOrders: ClassifiedOperationalOrder[];
  delayedOrders: ClassifiedOperationalOrder[];
  todayOrders: ClassifiedOperationalOrder[];
  tomorrowOrders: ClassifiedOperationalOrder[];
  upcomingOrders: ClassifiedOperationalOrder[];
  priorityOrders: ClassifiedOperationalOrder[];
  recommendedQueue: ClassifiedOperationalOrder[];
  stageCounts: Record<Exclude<CanonicalProductionStage, "done" | "cancelled">, number>;
  priorityDistribution: Record<IntelligentPriority, number>;
  stalledInProductionCount: number;
  rescheduledActiveCount: number;
  activeTotalValue: number;
}

function normalizeToken(value: unknown): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getRelativeLocalDateKey(offsetDays: number, baseDate: Date = new Date()): string {
  const copy = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  copy.setDate(copy.getDate() + offsetDays);
  return getLocalDateKey(copy);
}

export function isOrderCancelled(order: Partial<Order> | Record<string, any>): boolean {
  const status = normalizeToken(order.status);
  const prodStage = normalizeToken(order.productionStage);
  return status === "cancelled" || status === "cancelado" || prodStage === "cancelado";
}

export function isOrderFinished(order: Partial<Order> | Record<string, any>): boolean {
  const status = normalizeToken(order.status);
  const prodStage = normalizeToken(order.productionStage);
  const deliveryStatus = normalizeToken(order.deliveryStatus);
  return (
    ["delivered", "entregue", "concluido", "finalizado", "fully_paid"].includes(status) ||
    prodStage === "entregue" ||
    deliveryStatus === "entregue"
  );
}

export function isOrderFinishedOrCancelled(order: Partial<Order> | Record<string, any>): boolean {
  return isOrderCancelled(order) || isOrderFinished(order);
}

export function resolveCanonicalProductionStage(
  order: Partial<Order> | Record<string, any>
): CanonicalProductionStage {
  if (isOrderCancelled(order)) return "cancelled";
  if (isOrderFinished(order)) return "done";

  const status = normalizeToken(order.status);
  const prodStage = normalizeToken(order.productionStage);
  const deliveryStatus = normalizeToken(order.deliveryStatus);

  if (
    ["waiting_delivery_release", "aguardando_retirada_envio", "delivery", "enviado", "a caminho"].includes(status) ||
    prodStage === "aguardando_retirada_envio" ||
    ["aguardando_retirada", "em_rota", "enviado"].includes(deliveryStatus)
  ) {
    return "handoff";
  }

  if (["ready", "pronto", "pedido pronto"].includes(status) || prodStage === "pronto") {
    return "ready";
  }

  if (
    ["assembly", "montagem", "conferencing", "conferencia", "packaging", "embalagem", "em_acabamento", "em acabamento", "acabamento"].includes(status) ||
    prodStage === "em_acabamento"
  ) {
    return "conferencing";
  }

  if (
    ["production", "in_production", "em_producao", "em producao", "producao"].includes(status) ||
    prodStage === "em_producao"
  ) {
    return "production";
  }

  return "waiting_production";
}

export function resolveOrderUnitProgress(
  order: Partial<Order> | Record<string, any>,
  canonicalStage?: CanonicalProductionStage
): OrderUnitProgress {
  const stage = canonicalStage || resolveCanonicalProductionStage(order);

  // Authoritative individual checklist takes priority when present
  const checklistUnits = extractOrderChecklistUnits(order);
  if (checklistUnits.length > 0) {
    const stats = computeChecklistStats(checklistUnits);
    return {
      producedUnits: stats.produced,
      totalUnits: stats.total,
      percent: stats.percent,
      percentLabel: stats.percentLabel,
      hasExplicitTracking: true,
      hasUnitChecklist: true,
    };
  }

  const rawItems = Array.isArray(order.items) ? order.items : [];
  const itemsTotal = rawItems.reduce((sum: number, item: any) => {
    const qty = Number(item?.quantity);
    return sum + (Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 0);
  }, 0);

  const explicitTotal = Number(order.totalUnits);
  const totalUnits =
    Number.isFinite(explicitTotal) && explicitTotal > 0
      ? Math.floor(explicitTotal)
      : itemsTotal;

  const hasExplicitProduced =
    typeof order.producedUnits === "number" && Number.isFinite(order.producedUnits);

  const itemsProducedSum = rawItems.reduce((sum: number, item: any) => {
    const qty = Number(item?.producedUnits ?? item?.producedQty);
    return sum + (Number.isFinite(qty) && qty >= 0 ? Math.floor(qty) : 0);
  }, 0);

  const hasItemLevelProduced = rawItems.some(
    (item: any) =>
      (typeof item?.producedUnits === "number" && Number.isFinite(item.producedUnits)) ||
      (typeof item?.producedQty === "number" && Number.isFinite(item.producedQty))
  );

  let producedUnits = 0;
  let hasExplicitTracking = false;

  if (hasExplicitProduced) {
    producedUnits = Math.max(0, Math.floor(Number(order.producedUnits)));
    hasExplicitTracking = true;
  } else if (hasItemLevelProduced) {
    producedUnits = Math.max(0, itemsProducedSum);
    hasExplicitTracking = true;
  } else if (stage === "ready" || stage === "handoff" || stage === "done") {
    producedUnits = totalUnits;
  }

  if (totalUnits > 0) {
    producedUnits = Math.min(producedUnits, totalUnits);
  }

  const percent =
    totalUnits > 0
      ? Math.min(100, Math.round((producedUnits / totalUnits) * 1000) / 10)
      : stage === "ready" || stage === "handoff" || stage === "done"
        ? 100
        : 0;

  return {
    producedUnits,
    totalUnits,
    percent,
    percentLabel:
      totalUnits > 0
        ? formatChecklistPercentLabel(producedUnits, totalUnits)
        : stage === "ready" || stage === "handoff" || stage === "done"
          ? "100,0%"
          : "0,0%",
    hasExplicitTracking,
    hasUnitChecklist: false,
  };
}

function getOrderLastUpdatedMs(order: Partial<Order> | Record<string, any>): number | null {
  const history = Array.isArray(order.history) ? order.history : [];
  const lastHistory = history.length > 0 ? history[history.length - 1] : null;
  const candidate = lastHistory?.timestamp || order.productionStatusUpdatedAt || order.updatedAt;
  if (!candidate) return null;
  if (typeof candidate?.toDate === "function") {
    const d = candidate.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null;
  }
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d.getTime();
}

export function classifyOperationalOrders(
  orders: Order[],
  now: Date = new Date()
): OperationalClassificationSummary {
  const todayKey = getLocalDateKey(now);
  const tomorrowKey = getRelativeLocalDateKey(1, now);
  const nowMs = now.getTime();

  const stageCounts: Record<Exclude<CanonicalProductionStage, "done" | "cancelled">, number> = {
    waiting_production: 0,
    production: 0,
    conferencing: 0,
    ready: 0,
    handoff: 0,
  };

  const priorityDistribution: Record<IntelligentPriority, number> = {
    URGENTE: 0,
    ALTA: 0,
    NORMAL: 0,
    BAIXA: 0,
  };

  const allClassified: ClassifiedOperationalOrder[] = orders.map((order) => {
    const canonicalStage = resolveCanonicalProductionStage(order);
    const isFinishedOrCancelled = canonicalStage === "done" || canonicalStage === "cancelled";
    const isReadyOrHandoff = canonicalStage === "ready" || canonicalStage === "handoff";
    const activeDeliveryKey = resolveOrderActiveDeliveryDate(order);
    const activeDeliveryLabel = formatDateKeyBR(activeDeliveryKey);
    const isRescheduled = hasOrderDeliveryReschedule(order);
    const priorityInfo = calculateOrderPriority(order, now);
    const unitProgress = resolveOrderUnitProgress(order, canonicalStage);

    const isOverdue =
      !isFinishedOrCancelled &&
      !isReadyOrHandoff &&
      Boolean(activeDeliveryKey) &&
      activeDeliveryKey < todayKey;

    let delayDays = 0;
    if (isOverdue && activeDeliveryKey) {
      const [y, m, d] = activeDeliveryKey.split("-").map(Number);
      const dueLocalMidnight = new Date(y, m - 1, d).getTime();
      const todayLocalMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      delayDays = Math.max(1, Math.round((todayLocalMidnight - dueLocalMidnight) / 86400000));
    }

    const isDueToday =
      !isFinishedOrCancelled && !isReadyOrHandoff && activeDeliveryKey === todayKey;
    const isDueTomorrow =
      !isFinishedOrCancelled && !isReadyOrHandoff && activeDeliveryKey === tomorrowKey;
    const isUpcoming =
      !isFinishedOrCancelled &&
      !isReadyOrHandoff &&
      Boolean(activeDeliveryKey) &&
      activeDeliveryKey > tomorrowKey;

    const lastUpdatedMs = canonicalStage === "production" ? getOrderLastUpdatedMs(order) : null;
    const isStalledInProduction =
      canonicalStage === "production" &&
      lastUpdatedMs !== null &&
      nowMs - lastUpdatedMs >= 3 * 86400000;

    return {
      order,
      priorityInfo: {
        ...priorityInfo,
        isDelayed: isOverdue,
      },
      canonicalStage,
      stageLabel: CANONICAL_STAGE_LABELS[canonicalStage],
      activeDeliveryKey,
      activeDeliveryLabel,
      isRescheduled,
      isFinishedOrCancelled,
      isReadyOrHandoff,
      isOverdue,
      delayDays,
      isDueToday,
      isDueTomorrow,
      isUpcoming,
      isStalledInProduction,
      unitProgress,
    };
  });

  const activeOrders = allClassified.filter((item) => !item.isFinishedOrCancelled);

  let stalledInProductionCount = 0;
  let rescheduledActiveCount = 0;
  let activeTotalValue = 0;

  for (const item of activeOrders) {
    if (
      item.canonicalStage === "waiting_production" ||
      item.canonicalStage === "production" ||
      item.canonicalStage === "conferencing" ||
      item.canonicalStage === "ready" ||
      item.canonicalStage === "handoff"
    ) {
      stageCounts[item.canonicalStage] += 1;
    }
    priorityDistribution[item.priorityInfo.priority] += 1;
    if (item.isStalledInProduction) stalledInProductionCount += 1;
    if (item.isRescheduled) rescheduledActiveCount += 1;
    activeTotalValue += Number(item.order.total || 0);
  }

  const byScoreDesc = (a: ClassifiedOperationalOrder, b: ClassifiedOperationalOrder) =>
    b.priorityInfo.score - a.priorityInfo.score;

  const delayedOrders = activeOrders
    .filter((item) => item.isOverdue)
    .sort((a, b) => b.delayDays - a.delayDays || byScoreDesc(a, b));

  const todayOrders = activeOrders.filter((item) => item.isDueToday).sort(byScoreDesc);
  const tomorrowOrders = activeOrders.filter((item) => item.isDueTomorrow).sort(byScoreDesc);

  const upcomingOrders = activeOrders
    .filter((item) => item.isUpcoming)
    .sort((a, b) => a.activeDeliveryKey.localeCompare(b.activeDeliveryKey) || byScoreDesc(a, b));

  const priorityOrders = activeOrders
    .filter((item) => ["URGENTE", "ALTA"].includes(item.priorityInfo.priority))
    .sort(byScoreDesc);

  const recommendedQueue = activeOrders
    .filter((item) =>
      ["waiting_production", "production", "conferencing"].includes(item.canonicalStage)
    )
    .sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      return byScoreDesc(a, b);
    });

  return {
    todayKey,
    tomorrowKey,
    allClassified,
    activeOrders,
    delayedOrders,
    todayOrders,
    tomorrowOrders,
    upcomingOrders,
    priorityOrders,
    recommendedQueue,
    stageCounts,
    priorityDistribution,
    stalledInProductionCount,
    rescheduledActiveCount,
    activeTotalValue,
  };
}
