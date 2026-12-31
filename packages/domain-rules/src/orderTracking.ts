import type { Order } from "@lapallyra/contracts";
import { resolveOrderProductionLeadTimeLabel } from "./productionLeadTime.js";
import {
  formatDateKeyBR,
  getOrderRescheduleHistory,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
} from "./deliveryReschedule.js";
import { computeChecklistStats, extractOrderChecklistUnits } from "./unitChecklist.js";

export const ORDER_CODE_REGEX = /^MD\d{7}$/;
export const TRACKING_TOKEN_REGEX = /^[a-f0-9]{32,64}$/i;
export const TRACKING_STAGES_COUNT = 8;

export type TrackingStageStatus = "completed" | "current" | "delayed" | "future";

export type TrackingStageKey =
  | "pedido_recebido"
  | "pagamento_confirmado"
  | "aguardando_producao"
  | "em_producao"
  | "em_acabamento"
  | "pedido_pronto"
  | "entrega_ou_retirada"
  | "entregue";

export interface PublicTrackingStage {
  order: number; // 1..8
  key: TrackingStageKey;
  title: string;
  description: string;
  status: TrackingStageStatus;
  badgeLabel: string;
  dateLabel: string; // "dd/MM/yyyy" or ""
  timeLabel: string; // "HH:mm" or ""
  isoTimestamp: string;
}

export interface PublicTrackingItemSummary {
  name: string;
  quantity: number;
  variation?: string;
}

export interface PublicUnitProductionProgress {
  producedUnits: number;
  totalUnits: number;
  percent: number; // 0..100 with 1 decimal (e.g. 28.1)
  percentLabel: string; // PT-BR comma decimal (e.g. "28,1%")
}

export interface PublicOrderTrackingView {
  code: string;
  storeName: string;
  storeLogo: string;
  deliveryType: "retirada" | "delivery" | "envio";
  deliveryTypeLabel: string;
  estimatedDate: string; // YYYY-MM-DD or ""
  estimatedDateLabel: string; // "dd/MM/yyyy" or "A confirmar"
  isDeliveryRescheduled: boolean;
  originalEstimatedDateLabel: string; // "dd/MM/yyyy" or "" (public-safe, no justification)
  rescheduleCount: number;
  productionLeadTimeLabel: string;
  retiradaTime: string; // "HH:mm" only for pickup, never address
  itemsSummary: PublicTrackingItemSummary[];
  totalItemsCount: number;
  progressPercent: number; // 0..100 strictly from completed stages
  completedCount: number;
  remainingCount: number;
  totalStages: number;
  currentStageTitle: string;
  currentStageOrder: number; // 1..8 (8 when completed)
  isDelayed: boolean;
  isCancelled: boolean;
  isCompleted: boolean;
  lastUpdatedLabel: string;
  unitChecklistProgress?: PublicUnitProductionProgress | null;
  stages: PublicTrackingStage[];
}

export interface TrackingStoreInfo {
  storeName?: string;
  storeLogo?: string;
}

export function isValidTrackingCodeFormat(code: string): boolean {
  const clean = String(code || "").trim().toUpperCase();
  if (!clean) return false;
  // Support new MD + 7 digits, legacy MD + 5 digits, and legacy alphanumeric/hyphen codes safely
  return /^[A-Z0-9_-]{3,40}$/.test(clean);
}

export function isNewOrderCodeFormat(code: string): boolean {
  return ORDER_CODE_REGEX.test(String(code || "").trim().toUpperCase());
}

export function isValidTrackingToken(token: string): boolean {
  return TRACKING_TOKEN_REGEX.test(String(token || "").trim());
}

export function normalizeTrackingToken(token: string): string {
  return String(token || "").trim().toLowerCase();
}

export function buildTrackingPath(code: string, token?: string): string {
  const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
  const cleanToken = normalizeTrackingToken(token || "");
  if (cleanToken) {
    return `/acompanhar/${cleanCode}?t=${encodeURIComponent(cleanToken)}`;
  }
  return `/acompanhar/${cleanCode}`;
}

export function buildTrackingWhatsappUrl(
  code: string,
  trackingUrl: string,
  phone?: string
): string {
  const cleanCode = String(code || "").trim().toUpperCase();
  const message = `Olá! Você pode acompanhar cada etapa do seu pedido ${cleanCode} da Madrinha dos Personalizados por este link exclusivo:\n${trackingUrl}`;
  const encodedMsg = encodeURIComponent(message);
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length >= 10) {
    const withCountry = digits.startsWith("55") ? digits : `55${digits}`;
    return `https://wa.me/${withCountry}?text=${encodedMsg}`;
  }
  return `https://wa.me/?text=${encodedMsg}`;
}

function parseAnyTimestampMs(value: any): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? value * 1000 : value;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === "object") {
    if (typeof value.toDate === "function") {
      try {
        const d = value.toDate();
        if (d instanceof Date && !Number.isNaN(d.getTime())) return d.getTime();
      } catch {
        // ignore
      }
    }
    const seconds =
      typeof value.seconds === "number"
        ? value.seconds
        : typeof value._seconds === "number"
          ? value._seconds
          : null;
    if (seconds !== null) {
      return seconds * 1000;
    }
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // Plain date YYYY-MM-DD (avoid UTC shift by anchoring at noon UTC)
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const parsed = Date.parse(`${trimmed}T12:00:00-03:00`);
      return Number.isNaN(parsed) ? null : parsed;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function formatBrazilDateAndTime(ms: number | null): {
  dateLabel: string;
  timeLabel: string;
  isoTimestamp: string;
} {
  if (!ms || !Number.isFinite(ms)) {
    return { dateLabel: "", timeLabel: "", isoTimestamp: "" };
  }
  try {
    const date = new Date(ms);
    const dateParts = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(date);
    const timeParts = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
    return {
      dateLabel: dateParts,
      timeLabel: timeParts,
      isoTimestamp: date.toISOString(),
    };
  } catch {
    return { dateLabel: "", timeLabel: "", isoTimestamp: "" };
  }
}

function formatDateOnlyPtBr(isoDate: string): string {
  const trimmed = String(isoDate || "").trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const ms = parseAnyTimestampMs(trimmed);
  if (ms) {
    return formatBrazilDateAndTime(ms).dateLabel;
  }
  return "";
}

function normalizeIsoDateString(value: any): string {
  if (!value) return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) return `${match[1]}-${match[2]}-${match[3]}`;
    const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  }
  const ms = parseAnyTimestampMs(value);
  if (!ms) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // ignore
  }
  return "";
}

function getTodayIsoInBrazil(nowMs: number): string {
  return normalizeIsoDateString(nowMs);
}

function normalizeText(value: any): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function findEventMsFromList(
  entries: any[],
  matcher: (text: string, raw: any) => boolean
): number | null {
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const combinedText = normalizeText(
      [
        entry.stage,
        entry.toStage,
        entry.status,
        entry.newStatus,
        entry.description,
        entry.note,
        entry.action,
        entry.event,
      ]
        .filter(Boolean)
        .join(" ")
    );
    if (matcher(combinedText, entry)) {
      const candidate =
        parseAnyTimestampMs(entry.timestamp) ??
        parseAnyTimestampMs(entry.updatedAt) ??
        parseAnyTimestampMs(entry.createdAt) ??
        parseAnyTimestampMs(entry.at) ??
        parseAnyTimestampMs(
          entry.date && entry.time ? `${entry.date}T${entry.time}:00-03:00` : entry.date
        );
      if (candidate) return candidate;
    }
  }
  return null;
}

/**
 * Safely transforms a raw Firestore order record into a strictly sanitized
 * public tracking payload with ZERO PII, costs, prices, insumos, or internal notes.
 */
export function resolvePublicOrderTracking(
  rawOrder: Partial<Order> & Record<string, any>,
  storeInfo: TrackingStoreInfo = {},
  nowMs: number = Date.now()
): PublicOrderTrackingView {
  const code = String(rawOrder.code || rawOrder.id || "").trim().toUpperCase();
  const statusNorm = normalizeText(rawOrder.status);
  const paymentStatusNorm = normalizeText(rawOrder.paymentStatus);
  const prodStageNorm = normalizeText(rawOrder.productionStage);
  const deliveryStatusNorm = normalizeText(rawOrder.deliveryStatus);
  const deliveryTypeRaw = normalizeText(rawOrder.deliveryType);

  const isPickup = deliveryTypeRaw === "retirada" || deliveryTypeRaw === "pickup";
  const isLocalDelivery = deliveryTypeRaw === "delivery" || deliveryTypeRaw === "entrega";
  const deliveryType: "retirada" | "delivery" | "envio" = isPickup
    ? "retirada"
    : isLocalDelivery
      ? "delivery"
      : "envio";

  const deliveryTypeLabel = isPickup
    ? "Retirada no ateliê"
    : isLocalDelivery
      ? "Entrega local"
      : "Envio";

  const isCancelled =
    statusNorm === "cancelled" ||
    statusNorm === "cancelado" ||
    prodStageNorm === "cancelado";

  // Sanitize product summary (name, quantity, variation ONLY — no prices, costs, addons internals, or customer notes)
  const rawItems = Array.isArray(rawOrder.items) ? rawOrder.items : [];
  const itemsSummary: PublicTrackingItemSummary[] = rawItems
    .filter((it: any) => it && typeof it === "object")
    .slice(0, 20)
    .map((it: any) => {
      const name = String(it.product_name || it.title || it.name || "Produto personalizado").trim();
      const quantity = Math.max(1, Math.floor(Number(it.quantity) || 1));
      const variation =
        typeof it.selectedVariation === "string" && it.selectedVariation.trim()
          ? it.selectedVariation.trim().slice(0, 80)
          : undefined;
      return variation ? { name, quantity, variation } : { name, quantity };
    });

  const totalItemsCount = rawItems.reduce(
    (sum: number, it: any) => sum + Math.max(1, Math.floor(Number(it?.quantity) || 1)),
    0
  );

  // Forecast date (never expose street address, CEP, customer city, or internal reschedule justification)
  const activeRescheduledKey = resolveOrderActiveDeliveryDate(rawOrder);
  const originalDateKey = resolveOrderOriginalDeliveryDate(rawOrder);
  const isDeliveryRescheduled = hasOrderDeliveryReschedule(rawOrder);
  const rescheduleCount = getOrderRescheduleHistory(rawOrder).length || (isDeliveryRescheduled ? 1 : 0);
  const estimatedDate = normalizeIsoDateString(
    activeRescheduledKey ||
      (isPickup && rawOrder.retiradaDate
        ? rawOrder.retiradaDate
        : rawOrder.deliveryDate || rawOrder.estimatedCompletionDate || rawOrder.estimatedDelivery || "")
  );
  const estimatedDateLabel = estimatedDate ? formatDateOnlyPtBr(estimatedDate) : "A confirmar";
  const originalEstimatedDateLabel =
    isDeliveryRescheduled && originalDateKey && originalDateKey !== estimatedDate
      ? formatDateKeyBR(originalDateKey)
      : "";
  const productionLeadTimeLabel = resolveOrderProductionLeadTimeLabel(rawOrder);
  const retiradaTime =
    isPickup && typeof rawOrder.retiradaTime === "string"
      ? rawOrder.retiradaTime.trim().slice(0, 10)
      : "";

  // Determine how far the order has legitimately progressed (completedCount: 0..8)
  const statusPastPayment = [
    "paid",
    "pago",
    "waiting_production",
    "aguardando_producao",
    "aguardando producao",
    "production",
    "em_producao",
    "em producao",
    "conferencing",
    "packaging",
    "em_acabamento",
    "em acabamento",
    "ready",
    "pronto",
    "pedido pronto",
    "waiting_delivery_release",
    "aguardando_retirada_envio",
    "delivery",
    "a caminho",
    "enviado",
    "delivered",
    "entregue",
    "concluido",
    "finalizado",
  ].includes(statusNorm);

  const isPaymentConfirmed =
    paymentStatusNorm === "paid" ||
    paymentStatusNorm === "approved" ||
    paymentStatusNorm === "partial" ||
    Number(rawOrder.paidAmount || 0) > 0 && statusPastPayment ||
    statusPastPayment;

  let completedCount = 1; // Stage 1 ("Pedido recebido") is completed once the order exists
  if (isPaymentConfirmed) {
    completedCount = 2; // Stage 2 ("Pagamento confirmado") completed -> waiting production
  }

  const isDelivered =
    prodStageNorm === "entregue" ||
    statusNorm === "delivered" ||
    statusNorm === "entregue" ||
    statusNorm === "concluido" ||
    statusNorm === "finalizado" ||
    deliveryStatusNorm === "entregue";

  const isDeliveryOrPickupStage =
    prodStageNorm === "aguardando_retirada_envio" ||
    statusNorm === "waiting_delivery_release" ||
    statusNorm === "delivery" ||
    statusNorm === "enviado" ||
    statusNorm === "a caminho" ||
    deliveryStatusNorm === "em_rota" ||
    deliveryStatusNorm === "enviado" ||
    deliveryStatusNorm === "aguardando_retirada";

  const isReadyStage =
    prodStageNorm === "pronto" ||
    statusNorm === "ready" ||
    statusNorm === "pronto" ||
    statusNorm === "pedido pronto";

  const isFinishingStage =
    prodStageNorm === "em_acabamento" ||
    statusNorm === "conferencing" ||
    statusNorm === "packaging" ||
    statusNorm === "em acabamento" ||
    statusNorm === "acabamento";

  const isProductionStage =
    prodStageNorm === "em_producao" ||
    statusNorm === "production" ||
    statusNorm === "em producao" ||
    statusNorm === "producao";

  if (isDelivered) {
    completedCount = 8;
  } else if (isDeliveryOrPickupStage) {
    completedCount = Math.max(completedCount, 6);
  } else if (isReadyStage) {
    completedCount = Math.max(completedCount, 5);
  } else if (isFinishingStage) {
    completedCount = Math.max(completedCount, 4);
  } else if (isProductionStage) {
    completedCount = Math.max(completedCount, 3);
  }

  const isCompleted = !isCancelled && completedCount >= TRACKING_STAGES_COUNT;
  const currentStageIndex = isCancelled
    ? -1
    : isCompleted
      ? TRACKING_STAGES_COUNT - 1
      : completedCount; // 0-based index of the active stage

  // Real delay detection: strictly compares Brazil current date vs forecast date
  const todayBr = getTodayIsoInBrazil(nowMs);
  const isDelayed =
    !isCancelled &&
    !isCompleted &&
    Boolean(estimatedDate) &&
    Boolean(todayBr) &&
    todayBr > estimatedDate;

  // Real timestamp extraction from order history/productionStatusHistory/payments/webhookLogs
  const prodHistory = Array.isArray(rawOrder.productionStatusHistory)
    ? rawOrder.productionStatusHistory
    : [];
  const timeline = Array.isArray(rawOrder.timeline) ? rawOrder.timeline : [];
  const history = Array.isArray(rawOrder.history) ? rawOrder.history : [];
  const payments = Array.isArray(rawOrder.payments) ? rawOrder.payments : [];
  const webhookLogs = Array.isArray(rawOrder.webhookLogs) ? rawOrder.webhookLogs : [];
  const combinedEvents = [...prodHistory, ...timeline, ...history];

  const createdMs =
    parseAnyTimestampMs(rawOrder.createdAt) ??
    findEventMsFromList(timeline, (t) => t.includes("criado") || t.includes("recebido"));

  const paymentMs = (() => {
    for (const p of payments) {
      if (!p || typeof p !== "object") continue;
      const pRec = p as Record<string, any>;
      const ms = parseAnyTimestampMs(pRec.date || pRec.paidAt || pRec.createdAt || pRec.timestamp);
      if (ms) return ms;
    }
    for (const w of webhookLogs) {
      if (!w || typeof w !== "object") continue;
      const wStatus = normalizeText(w.status || w.event);
      if (wStatus.includes("approved") || wStatus.includes("aprovado") || wStatus.includes("paid")) {
        const ms = parseAnyTimestampMs(w.timestamp || w.date || w.createdAt);
        if (ms) return ms;
      }
    }
    return findEventMsFromList(
      combinedEvents,
      (t) => t.includes("pagamento") && (t.includes("aprovad") || t.includes("confirmad") || t.includes("pago"))
    );
  })();

  const updatedMs =
    parseAnyTimestampMs(rawOrder.productionStatusUpdatedAt) ??
    parseAnyTimestampMs(rawOrder.updatedAt) ??
    createdMs;

  const stageTimestamps: Record<TrackingStageKey, number | null> = {
    pedido_recebido: createdMs,
    pagamento_confirmado: isPaymentConfirmed ? paymentMs ?? (completedCount >= 2 ? updatedMs : null) : null,
    aguardando_producao:
      findEventMsFromList(prodHistory, (_t, raw) => normalizeText(raw.stage || raw.toStage) === "aguardando_producao") ??
      (completedCount >= 2 ? paymentMs ?? createdMs : null),
    em_producao:
      findEventMsFromList(prodHistory, (_t, raw) => normalizeText(raw.stage || raw.toStage) === "em_producao") ??
      findEventMsFromList(combinedEvents, (t) => t.includes("em producao") || t.includes("producao iniciada")) ??
      (completedCount === 3 || completedCount > 3 ? (completedCount === 3 ? updatedMs : null) : null),
    em_acabamento:
      findEventMsFromList(prodHistory, (_t, raw) => normalizeText(raw.stage || raw.toStage) === "em_acabamento") ??
      findEventMsFromList(combinedEvents, (t) => t.includes("acabamento") || t.includes("conferenc") || t.includes("embalag")) ??
      (completedCount === 4 ? updatedMs : null),
    pedido_pronto:
      findEventMsFromList(prodHistory, (_t, raw) => normalizeText(raw.stage || raw.toStage) === "pronto") ??
      findEventMsFromList(combinedEvents, (t) => t.includes("pronto")) ??
      (completedCount === 5 ? updatedMs : null),
    entrega_ou_retirada:
      findEventMsFromList(
        prodHistory,
        (_t, raw) => normalizeText(raw.stage || raw.toStage) === "aguardando_retirada_envio"
      ) ??
      findEventMsFromList(
        combinedEvents,
        (t) => t.includes("aguardando retirada") || t.includes("a caminho") || t.includes("saiu para entrega") || t.includes("enviado")
      ) ??
      (completedCount === 6 ? updatedMs : null),
    entregue:
      findEventMsFromList(prodHistory, (_t, raw) => normalizeText(raw.stage || raw.toStage) === "entregue") ??
      findEventMsFromList(combinedEvents, (t) => t.includes("entregue") || t.includes("concluido")) ??
      (completedCount === 8 ? updatedMs : null),
  };

  const stage7Title = isPickup
    ? "Aguardando retirada"
    : isLocalDelivery
      ? "A caminho"
      : "Aguardando retirada ou a caminho";

  const stage7Description = isPickup
    ? retiradaTime
      ? `Pronto para retirada no ateliê no horário agendado (${retiradaTime}).`
      : "Pronto para retirada no ateliê no horário agendado."
    : isLocalDelivery
      ? "Seu pedido saiu para entrega no endereço informado."
      : "Seu pedido está pronto para liberação de entrega ou retirada.";

  const rawStageDefs: Array<{
    key: TrackingStageKey;
    title: string;
    description: string;
  }> = [
    {
      key: "pedido_recebido",
      title: "Pedido recebido",
      description: "Recebemos seu pedido com sucesso em nosso sistema.",
    },
    {
      key: "pagamento_confirmado",
      title: "Pagamento confirmado",
      description: isPaymentConfirmed
        ? "Pagamento aprovado. Seu pedido está liberado para produção."
        : "Aguardando a confirmação do pagamento para iniciar a confecção.",
    },
    {
      key: "aguardando_producao",
      title: "Aguardando produção",
      description: "Separação dos materiais e organização da fila do ateliê.",
    },
    {
      key: "em_producao",
      title: "Em produção",
      description: "Seus personalizados estão sendo produzidos com carinho.",
    },
    {
      key: "em_acabamento",
      title: "Em acabamento",
      description: "Finalização dos detalhes, conferência de qualidade e embalagem.",
    },
    {
      key: "pedido_pronto",
      title: "Pedido pronto",
      description: "Produção concluída e conferida. Tudo pronto para seguir.",
    },
    {
      key: "entrega_ou_retirada",
      title: stage7Title,
      description: stage7Description,
    },
    {
      key: "entregue",
      title: "Pedido entregue",
      description: "Pedido entregue com sucesso. Obrigado por escolher a Madrinha!",
    },
  ];

  const stages: PublicTrackingStage[] = rawStageDefs.map((def, idx) => {
    let status: TrackingStageStatus = "future";
    let badgeLabel = "Pendente";

    if (isCancelled) {
      if (idx < completedCount) {
        status = "completed";
        badgeLabel = "Concluída";
      } else {
        status = "future";
        badgeLabel = "Cancelado";
      }
    } else if (isCompleted) {
      status = "completed";
      badgeLabel = "Concluída";
    } else if (idx < completedCount) {
      status = "completed";
      badgeLabel = "Concluída";
    } else if (idx === currentStageIndex) {
      if (isDelayed) {
        status = "delayed";
        badgeLabel = "Em atraso";
      } else {
        status = "current";
        badgeLabel = "Em andamento";
      }
    } else {
      status = "future";
      badgeLabel = "Aguardando";
    }

    const formattedTs =
      status === "future" ? { dateLabel: "", timeLabel: "", isoTimestamp: "" } : formatBrazilDateAndTime(stageTimestamps[def.key]);

    return {
      order: idx + 1,
      key: def.key,
      title: def.title,
      description: def.description,
      status,
      badgeLabel,
      dateLabel: formattedTs.dateLabel,
      timeLabel: formattedTs.timeLabel,
      isoTimestamp: formattedTs.isoTimestamp,
    };
  });

  const progressPercent = isCancelled
    ? Math.round((completedCount / TRACKING_STAGES_COUNT) * 100)
    : Math.min(100, Math.round((completedCount / TRACKING_STAGES_COUNT) * 100));

  const remainingCount = Math.max(0, TRACKING_STAGES_COUNT - completedCount);

  const currentStageTitle = isCancelled
    ? "Pedido cancelado"
    : isCompleted
      ? "Pedido entregue"
      : stages[currentStageIndex]?.title || "Pedido recebido";

  const lastUpdatedFmt = formatBrazilDateAndTime(updatedMs);
  const lastUpdatedLabel =
    lastUpdatedFmt.dateLabel && lastUpdatedFmt.timeLabel
      ? `${lastUpdatedFmt.dateLabel} às ${lastUpdatedFmt.timeLabel}`
      : lastUpdatedFmt.dateLabel || "";

  // Strictly aggregated checklist progress (ZERO names, IDs, employee data, notes, or justifications)
  const checklistUnits = extractOrderChecklistUnits(rawOrder);
  const unitChecklistProgress: PublicUnitProductionProgress | null =
    checklistUnits.length > 0
      ? (() => {
          const stats = computeChecklistStats(checklistUnits);
          return {
            producedUnits: stats.produced,
            totalUnits: stats.total,
            percent: stats.percent,
            percentLabel: stats.percentLabel,
          };
        })()
      : null;

  return {
    code,
    storeName: String(storeInfo.storeName || "Madrinha dos Personalizados").trim(),
    storeLogo: String(storeInfo.storeLogo || "").trim(),
    deliveryType,
    deliveryTypeLabel,
    estimatedDate,
    estimatedDateLabel,
    isDeliveryRescheduled,
    originalEstimatedDateLabel,
    rescheduleCount,
    productionLeadTimeLabel,
    retiradaTime,
    itemsSummary,
    totalItemsCount,
    progressPercent,
    completedCount,
    remainingCount,
    totalStages: TRACKING_STAGES_COUNT,
    currentStageTitle,
    currentStageOrder: isCancelled ? completedCount : isCompleted ? TRACKING_STAGES_COUNT : currentStageIndex + 1,
    isDelayed,
    isCancelled,
    isCompleted,
    lastUpdatedLabel,
    unitChecklistProgress,
    stages,
  };
}
