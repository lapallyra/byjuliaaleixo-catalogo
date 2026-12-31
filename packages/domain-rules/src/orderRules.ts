import { isAuthorizedCompanyId } from "@lapallyra/brand-tokens";
import { computeOrderSubtotalFromItems } from "./addons.js";
import {
  PICKUP_ALL_WEEKDAYS,
  PICKUP_TIME_SLOTS,
  PICKUP_EXTRA_FEE,
} from "./pickupScheduling.js";

export const DEFAULT_STORE_CITY = "Querência do Norte";
export const DEFAULT_STORE_STATE = "PR";
export const LOCAL_DELIVERY_FEE = 2.5;
export const DEFAULT_PICKUP_DAYS = PICKUP_ALL_WEEKDAYS; // Todos os dias (seg-sex grátis; sáb/dom/feriado R$ 10,00)
export const DEFAULT_PICKUP_HOURS = PICKUP_TIME_SLOTS; // 18:00 às 21:00
export const DEFAULT_PICKUP_EXTRA_FEE = PICKUP_EXTRA_FEE;
export const SURPRISE_CARD_MIN_TOTAL = 500;

export function roundCurrency2(value: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export interface OrderFinancials {
  subtotal: number;
  discount: number;
  shippingCost: number;
  pickupFee: number;
  total: number;
  paidAmount: number;
  remainingValue: number;
  remainingAmount: number;
  paymentStatus: "pending" | "partial" | "paid";
  isPickup: boolean;
  isInvestment: boolean;
  hasHistoricalPayments: boolean;
}

export const CLEARED_MP_PREFERENCE_FIELDS = {
  mpPreferenceId: "",
  mpInitPoint: "",
  mpPreferenceAmount: 0,
  mpPreferencePhase: "",
  mpPreferenceCreatedAt: "",
  mpPixPaymentId: "",
  mpPixQrCode: "",
  mpPixAmount: 0,
  mpPixExpiresAt: "",
  mpPixStatus: "",
  mpPixCreatedAt: "",
} as const;

export function isValidPixEmvPayload(payload?: string | null): boolean {
  if (!payload || typeof payload !== "string") return false;
  const trimmed = payload.trim();
  // EMV BR Code payload for PIX always begins with payload format indicator 000201
  return trimmed.startsWith("000201") && trimmed.length >= 40;
}

export function isOrderPixChargeValid(
  order: any,
  expectedAmount: number,
  nowMs: number = Date.now()
): boolean {
  if (!order) return false;
  const paymentStatus = String(order.paymentStatus || "").toLowerCase().trim();
  const orderStatus = String(order.status || "").toLowerCase().trim();
  if (paymentStatus === "paid" || orderStatus === "fully_paid" || orderStatus === "cancelled" || orderStatus === "cancelado") {
    return false;
  }

  const safeExpected = roundCurrency2(Number(expectedAmount) || 0);
  if (safeExpected <= 0.01) return false;

  const qrCode = typeof order.mpPixQrCode === "string" ? order.mpPixQrCode.trim() : "";
  if (!isValidPixEmvPayload(qrCode)) return false;

  const pixStatus = String(order.mpPixStatus || "").toLowerCase().trim();
  if (pixStatus !== "pending") return false;

  const pixAmount = roundCurrency2(Number(order.mpPixAmount) || 0);
  if (Math.abs(pixAmount - safeExpected) >= 0.01) return false;

  const expiresAtRaw = order.mpPixExpiresAt;
  if (!expiresAtRaw) return false;
  const expiresMs = Date.parse(String(expiresAtRaw));
  // Require at least 2 minutes of remaining validity before printing
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs + 2 * 60 * 1000) {
    return false;
  }

  if (order.mpPreferenceInvalidatedAt) {
    const invalidatedMs = Date.parse(String(order.mpPreferenceInvalidatedAt));
    const createdMs = order.mpPixCreatedAt ? Date.parse(String(order.mpPixCreatedAt)) : NaN;
    if (Number.isFinite(invalidatedMs) && (!Number.isFinite(createdMs) || createdMs <= invalidatedMs)) {
      return false;
    }
  }

  return true;
}

export function shouldInvalidatePendingMpPreference(
  previousOrder: any,
  nextTotal: number
): boolean {
  if (!previousOrder) return false;
  const prevStatus = String(previousOrder.paymentStatus || "").toLowerCase().trim();
  const prevOrderStatus = String(previousOrder.status || "").toLowerCase().trim();
  if (prevStatus === "paid" || prevOrderStatus === "fully_paid") {
    return false;
  }
  const hasPendingPreference = Boolean(
    previousOrder.mpPreferenceId ||
      previousOrder.mpInitPoint ||
      Number(previousOrder.mpPreferenceAmount || 0) > 0 ||
      previousOrder.mpPixPaymentId ||
      previousOrder.mpPixQrCode ||
      Number(previousOrder.mpPixAmount || 0) > 0
  );
  if (!hasPendingPreference) return false;
  const prevTotal = roundCurrency2(Number(previousOrder.total) || 0);
  const resolvedNext = roundCurrency2(Number(nextTotal) || 0);
  return Math.abs(resolvedNext - prevTotal) >= 0.01;
}

export function normalizeCityName(value?: string | null): string {
  if (!value) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function isCityAllowedForDelivery(
  customerCity?: string | null,
  configuredCity: string = DEFAULT_STORE_CITY
): boolean {
  const normCustomer = normalizeCityName(customerCity);
  const normStore = normalizeCityName(configuredCity || DEFAULT_STORE_CITY);
  if (!normCustomer || !normStore) return false;
  return normCustomer === normStore;
}

export interface SignalBreakdown {
  productsTotal: number;
  total: number;
  signalValue: number;
  remainingValue: number;
  ruleLabel: string;
}

/**
 * @deprecated Legacy signal rule preserved solely for reading/migrating historical orders
 * created before the 100% full-payment policy. New orders MUST NOT use signal payments.
 */
export function calculateSignalBreakdown(
  productsTotal: number,
  finalTotal: number
): SignalBreakdown {
  const safeProductsTotal = Math.max(0, Number(productsTotal) || 0);
  const safeFinalTotal = Math.max(0, Number(finalTotal) || 0);
  const rawSignal =
    safeProductsTotal <= 200
      ? 50
      : Number((safeProductsTotal * 0.5).toFixed(2));

  const signalValue =
    safeFinalTotal > 0
      ? Number(Math.min(rawSignal, safeFinalTotal).toFixed(2))
      : Number(rawSignal.toFixed(2));

  const remainingValue = Math.max(
    0,
    Number((safeFinalTotal - signalValue).toFixed(2))
  );

  return {
    productsTotal: Number(safeProductsTotal.toFixed(2)),
    total: Number(safeFinalTotal.toFixed(2)),
    signalValue,
    remainingValue,
    ruleLabel:
      safeProductsTotal <= 200
        ? "Sinal fixo de R$ 50,00 (legado — produtos até R$ 200,00)"
        : "Sinal de 50% sobre os produtos (legado — acima de R$ 200,00)",
  };
}

export function generateRemainingPaymentSlug(orderCode: string): string {
  const cleanCode = String(orderCode || "pedido")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  const rand = Math.random().toString(36).substring(2, 8);
  return `${cleanCode}-${rand}`;
}

export function buildRemainingPaymentUrl(slug: string): string {
  return `/pagamento-restante/${slug}`;
}

export function resolveOrderPaidAmount(order: any): number {
  if (!order) return 0;
  if (Array.isArray(order.payments) && order.payments.length > 0) {
    const sum = order.payments.reduce((acc: number, p: any) => acc + Math.max(0, Number(p?.amount) || 0), 0);
    if (sum > 0) return roundCurrency2(sum);
  }
  if (typeof order.paidAmount === "number" && Number.isFinite(order.paidAmount) && order.paidAmount > 0) {
    return roundCurrency2(order.paidAmount);
  }
  if (order.hasSignal && typeof order.signalValue === "number" && order.signalValue > 0) {
    return roundCurrency2(order.signalValue);
  }
  if (order.paymentStatus === "paid" || order.status === "fully_paid") {
    if (order.operationType === "investment") return 0;
    return Math.max(0, roundCurrency2(Number(order.total) || 0));
  }
  return 0;
}

export function resolveOrderRemainingAmount(order: any): number {
  if (!order) return 0;
  if (order.paymentStatus === "paid" || order.status === "fully_paid") {
    return 0;
  }
  const hasStoredTotal =
    order.total !== undefined &&
    order.total !== null &&
    Number.isFinite(Number(order.total)) &&
    Number(order.total) >= 0;
  const total = hasStoredTotal ? roundCurrency2(Number(order.total)) : 0;
  const paid = resolveOrderPaidAmount(order);
  if (hasStoredTotal && (total > 0 || paid > 0)) {
    return Math.max(0, roundCurrency2(total - paid));
  }
  if (typeof order.remainingValue === "number" && Number.isFinite(order.remainingValue)) {
    return Math.max(0, roundCurrency2(order.remainingValue));
  }
  if (typeof order.remainingAmount === "number" && Number.isFinite(order.remainingAmount)) {
    return Math.max(0, roundCurrency2(order.remainingAmount));
  }
  return 0;
}

/**
 * Single source of truth for order financial totals across Admin, Backend,
 * Checkout, Financeiro, Dashboard, A4 Quote and 58mm Thermal Receipt.
 *
 * - Never creates new signals/deposits or splits.
 * - Preserves historical payments strictly read-only.
 * - Unpaid orders with no payments stay `paymentStatus: "pending"`.
 * - Optionally preserves stored `total` for already-paid historical orders
 *   so catalog price changes never rewrite closed orders.
 */
export function computeOrderFinancials(
  orderLike: any,
  options?: { preserveStoredTotalIfPaid?: boolean }
): OrderFinancials {
  const preserveStoredTotalIfPaid = options?.preserveStoredTotalIfPaid !== false;
  const order = orderLike || {};
  const isInvestment = order.operationType === "investment";
  const deliveryRaw = String(order.deliveryType || "").toLowerCase().trim();
  const isPickup = deliveryRaw === "retirada" || deliveryRaw === "pickup";

  const safeItems = Array.isArray(order.items) ? order.items : [];
  const itemsSubtotal = roundCurrency2(computeOrderSubtotalFromItems(safeItems));
  const rawStoredSubtotal = Math.max(
    0,
    roundCurrency2(Number(order.productsTotal ?? order.subtotal ?? 0) || 0)
  );
  const subtotal = itemsSubtotal > 0 ? itemsSubtotal : rawStoredSubtotal;

  const discount = Math.max(0, roundCurrency2(Number(order.discount) || 0));
  const shippingCost = isPickup ? 0 : Math.max(0, roundCurrency2(Number(order.shippingCost) || 0));
  const pickupFee = isPickup ? Math.max(0, roundCurrency2(Number(order.pickupFee) || 0)) : 0;

  const computedTotal = Math.max(
    0,
    roundCurrency2(subtotal - discount + shippingCost + pickupFee)
  );

  const storedTotalRaw = Number(order.total);
  const hasStoredTotal = Number.isFinite(storedTotalRaw) && storedTotalRaw >= 0;
  const wasPaid =
    String(order.paymentStatus || "").toLowerCase().trim() === "paid" ||
    String(order.status || "").toLowerCase().trim() === "fully_paid";

  const total =
    preserveStoredTotalIfPaid && wasPaid && hasStoredTotal && storedTotalRaw > 0
      ? roundCurrency2(storedTotalRaw)
      : subtotal > 0 || discount > 0 || shippingCost > 0 || pickupFee > 0
        ? computedTotal
        : hasStoredTotal
          ? roundCurrency2(storedTotalRaw)
          : 0;

  const rawPayments = Array.isArray(order.payments) ? order.payments : [];
  const paymentsListSum = roundCurrency2(
    rawPayments.reduce((sum: number, p: any) => sum + Math.max(0, Number(p?.amount) || 0), 0)
  );
  const legacySignalAmount =
    order.hasSignal && Number(order.signalValue) > 0
      ? roundCurrency2(Number(order.signalValue))
      : 0;
  const storedPaidAmount =
    typeof order.paidAmount === "number" && Number.isFinite(order.paidAmount) && order.paidAmount > 0
      ? roundCurrency2(order.paidAmount)
      : 0;

  const hasHistoricalPayments = paymentsListSum > 0 || legacySignalAmount > 0 || storedPaidAmount > 0;

  let paidAmount = 0;
  if (paymentsListSum > 0) {
    paidAmount = paymentsListSum;
  } else if (legacySignalAmount > 0) {
    paidAmount = legacySignalAmount;
  } else if (storedPaidAmount > 0) {
    paidAmount = storedPaidAmount;
  } else if (wasPaid && !isInvestment) {
    paidAmount = total;
  }

  let paymentStatus: "pending" | "partial" | "paid";
  if (isInvestment && !hasHistoricalPayments) {
    paymentStatus = "paid";
  } else if (total > 0 && paidAmount >= total - 0.01) {
    paymentStatus = "paid";
  } else if (paidAmount > 0.009) {
    paymentStatus = "partial";
  } else if (total === 0 && wasPaid) {
    paymentStatus = "paid";
  } else {
    paymentStatus = "pending";
  }

  const remainingValue =
    paymentStatus === "paid" || (isInvestment && !hasHistoricalPayments)
      ? 0
      : Math.max(0, roundCurrency2(total - paidAmount));

  return {
    subtotal,
    discount,
    shippingCost,
    pickupFee,
    total,
    paidAmount,
    remainingValue,
    remainingAmount: remainingValue,
    paymentStatus,
    isPickup,
    isInvestment,
    hasHistoricalPayments,
  };
}

export function isLegacySignalOrder(order: any): boolean {
  if (!order) return false;
  if (order.hasSignal === true || order.paymentModality === "signal") {
    return true;
  }
  if (order.paymentModality === "full" && order.hasSignal !== true) {
    return false;
  }
  return Boolean(
    order.paymentStatus === "partial" ||
      order.status === "waiting_deposit" ||
      order.status === "waiting_delivery_release"
  );
}

export function isOrderEligibleForSurpriseCards(order: any): boolean {
  if (!order) return false;
  const orderTotal = Number(order.total || 0);
  const paymentApproved =
    order.paymentStatus === "paid" ||
    (isLegacySignalOrder(order) && order.paymentStatus === "partial");
  const alreadyRedeemed = Boolean(order.roulettePlayed || order.roulettePrize);
  return orderTotal > SURPRISE_CARD_MIN_TOTAL && paymentApproved && !alreadyRedeemed;
}

export interface PrizeOption {
  id: string;
  name: string;
  active?: boolean;
  weight?: number;
  type?: string;
  value?: string;
  image?: string;
  companyId?: string;
}

/**
 * Returns all active Surprise Card prizes (1 card per active prize) for the unified Madrinha operation.
 */
export function getActiveSurpriseCardPrizes(
  allPrizes: PrizeOption[],
  _companyId?: string
): PrizeOption[] {
  const activePool = (allPrizes || []).filter((p) => {
    if (!p || typeof p.name !== "string" || !p.name.trim()) return false;
    if (p.active === false) return false;
    if (!isAuthorizedCompanyId(p.companyId)) return false;
    return true;
  });

  const shuffled = [...activePool];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

/**
 * Legacy weighted sampler preserved for backward compatibility when needed.
 */
export function sampleSurpriseCardPrizes(
  allPrizes: PrizeOption[],
  cardCount = 4
): PrizeOption[] {
  const activePool = (allPrizes || []).filter(
    (p) => p && p.name && p.active !== false
  );
  const pool = [...activePool];
  const selected: PrizeOption[] = [];

  while (selected.length < cardCount && pool.length > 0) {
    const totalWeight = pool.reduce((sum, p) => sum + Math.max(1, Number(p.weight) || 10), 0);
    let r = Math.random() * totalWeight;
    let pickIdx = 0;
    for (let i = 0; i < pool.length; i++) {
      r -= Math.max(1, Number(pool[i].weight) || 10);
      if (r <= 0) {
        pickIdx = i;
        break;
      }
    }
    const [chosen] = pool.splice(pickIdx, 1);
    if (chosen) selected.push(chosen);
  }

  return selected;
}

const ORDER_STATUS_PT_MAP: Record<string, string> = {
  quote: "Orçamento",
  orcamento: "Orçamento",
  "orçamento": "Orçamento",
  "novo pedido": "Novo pedido",
  new: "Novo pedido",
  pending: "Aguardando pagamento",
  pending_payment: "Aguardando pagamento",
  waiting_payment: "Aguardando pagamento",
  "aguardando pagamento": "Aguardando pagamento",
  waiting_deposit: "Aguardando sinal",
  "aguardando sinal": "Aguardando sinal",
  approval: "Aguardando aprovação",
  "aguardando aprovação": "Aguardando aprovação",
  "aguardando aprovação cliente": "Aguardando aprovação",
  adjustments_requested: "Ajuste de arte",
  waiting_production: "Aguardando produção",
  "aguardando produção": "Aguardando produção",
  production: "Em produção",
  in_production: "Em produção",
  "em produção": "Em produção",
  "em producao": "Em produção",
  assembly: "Montagem",
  montagem: "Montagem",
  conferencing: "Conferência",
  in_conference: "Conferência",
  "conferência": "Conferência",
  conferencia: "Conferência",
  packaging: "Embalagem",
  embalagem: "Embalagem",
  ready: "Pronto para entrega",
  ready_for_pickup: "Pronto para retirada",
  "pronto para entregar": "Pronto para entrega",
  "pronto para entrega": "Pronto para entrega",
  waiting_delivery_release: "Aguardando liberação",
  "aguardando liberação": "Aguardando liberação",
  "aguardando liberação de entrega": "Aguardando liberação",
  "aguardando o pagamento restante": "Pagamento restante",
  delivery: "Em entrega",
  out_for_delivery: "Em entrega",
  em_entrega: "Em entrega",
  "em entrega": "Em entrega",
  shipped: "Enviado",
  enviado: "Enviado",
  "à caminho": "Em entrega",
  "a caminho": "Em entrega",
  delivered: "Entregue",
  received: "Entregue",
  recebido: "Entregue",
  fully_paid: "Concluído",
  partially_paid: "Pagamento parcial",
  completed: "Concluído",
  finalized: "Concluído",
  "concluído (pagamento completo)": "Concluído",
  "concluído": "Concluído",
  cancelled: "Cancelado",
  canceled: "Cancelado",
  cancelado: "Cancelado",
  refunded: "Estornado",
  paid: "Pago",
  pago: "Pago",
  active: "Ativo",
  inactive: "Inativo",
  em_producao: "Em produção",
  em_separacao: "Em separação",
  em_andamento: "Em andamento",
  aguardando_pagamento: "Aguardando pagamento",
  aguardando_aprovacao: "Aguardando aprovação",
  pronto_entrega: "Pronto para entrega",
  aguardando_producao: "Aguardando produção",
  nao_iniciado: "Não iniciado",
  separacao: "Separação",
  arte: "Em arte",
  impressao: "Impressão",
  corte: "Corte",
  acabamento: "Acabamento",
  finalizado: "Finalizado",
};

export function resolveOrderStatusLabelPT(rawStatus?: string | null): string {
  const clean = String(rawStatus || "").trim();
  if (!clean) return "Em andamento";
  const key = clean.toLowerCase();
  if (ORDER_STATUS_PT_MAP[key]) return ORDER_STATUS_PT_MAP[key];
  const underscored = key.replace(/\s+/g, "_");
  if (ORDER_STATUS_PT_MAP[underscored]) return ORDER_STATUS_PT_MAP[underscored];
  // Avoid leaking snake_case English identifiers if an unknown value arrives
  if (/^[a-z0-9_]+$/.test(clean)) {
    return "Em andamento";
  }
  return clean;
}

const PAYMENT_METHOD_PT_MAP: Record<string, string> = {
  pix: "PIX",
  mercadopago: "Mercado Pago",
  mercado_pago: "Mercado Pago",
  credit_card: "Cartão de crédito",
  cartao_credito: "Cartão de crédito",
  cartao_de_credito: "Cartão de crédito",
  debit_card: "Cartão de débito",
  cartao_debito: "Cartão de débito",
  cartao_de_debito: "Cartão de débito",
  boleto: "Boleto bancário",
  cash: "Dinheiro",
  dinheiro: "Dinheiro",
  transferencia: "Transferência bancária",
  bank_transfer: "Transferência bancária",
  ted: "Transferência bancária",
  investment: "Investimento",
  permuta: "Permuta",
  outro: "Outro",
};

export function resolvePaymentMethodLabelPT(
  rawMethod?: string | null,
  fallback = "Pagamento não informado"
): string {
  const clean = String(rawMethod || "").trim();
  if (!clean) return fallback;
  const key = clean.toLowerCase().replace(/\s+/g, "_");
  if (PAYMENT_METHOD_PT_MAP[key]) return PAYMENT_METHOD_PT_MAP[key];
  if (PAYMENT_METHOD_PT_MAP[clean.toLowerCase()]) return PAYMENT_METHOD_PT_MAP[clean.toLowerCase()];
  if (/^[a-z0-9_]+$/.test(clean)) return fallback;
  return clean;
}

const DELIVERY_TYPE_PT_MAP: Record<string, string> = {
  retirada: "Retirada no ateliê",
  pickup: "Retirada no ateliê",
  delivery: "Entrega local",
  local_delivery: "Entrega local",
  entrega: "Entrega local",
  shipping: "Envio (Correios / Transp.)",
  correios: "Envio (Correios)",
  transportadora: "Transportadora",
  padrao: "Padrão",
};

export function resolveDeliveryTypeLabelPT(rawType?: string | null): string {
  const clean = String(rawType || "").trim();
  if (!clean) return "Não informado";
  const key = clean.toLowerCase().replace(/\s+/g, "_");
  if (DELIVERY_TYPE_PT_MAP[key]) return DELIVERY_TYPE_PT_MAP[key];
  if (/^[a-z0-9_]+$/.test(clean)) return "Não informado";
  return clean;
}

const ORDER_SOURCE_PT_MAP: Record<string, string> = {
  admin: "Painel administrativo",
  painel: "Painel administrativo",
  site: "Loja virtual",
  web: "Loja virtual",
  storefront: "Loja virtual",
  loja: "Loja virtual",
  vitrine: "Vitrine",
  checkout: "Loja virtual",
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  shopee: "Shopee",
  mercado_livre: "Mercado Livre",
  elo7: "Elo7",
  shein: "Shein",
  indicacao: "Indicação",
  manual: "Manual",
};

export function resolveOrderSourceLabelPT(rawSource?: string | null): string {
  const clean = String(rawSource || "").trim();
  if (!clean) return "Painel administrativo";
  const key = clean.toLowerCase().replace(/\s+/g, "_");
  if (ORDER_SOURCE_PT_MAP[key]) return ORDER_SOURCE_PT_MAP[key];
  if (/^[a-z0-9_]+$/.test(clean)) return "Painel administrativo";
  return clean;
}

const ORDER_PRIORITY_PT_MAP: Record<string, string> = {
  urgente: "Urgente",
  urgent: "Urgente",
  alta: "Alta",
  high: "Alta",
  normal: "Normal",
  media: "Média",
  "média": "Média",
  medium: "Média",
  baixa: "Baixa",
  low: "Baixa",
};

export function resolveOrderPriorityLabelPT(rawPriority?: string | null): string {
  const clean = String(rawPriority || "").trim();
  if (!clean) return "Normal";
  const key = clean.toLowerCase().replace(/\s+/g, "_");
  if (ORDER_PRIORITY_PT_MAP[key]) return ORDER_PRIORITY_PT_MAP[key];
  if (ORDER_PRIORITY_PT_MAP[clean.toLowerCase()]) return ORDER_PRIORITY_PT_MAP[clean.toLowerCase()];
  if (/^[a-z0-9_]+$/.test(clean)) return "Normal";
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Formats a numeric value using Brazilian Portuguese locale conventions (`.` thousands, `,` decimals).
 * Non-finite inputs return "0" (or formatted 0 with the requested decimals).
 */
export function formatNumberBR(value: number | null | undefined, decimals = 0): string {
  const numeric = typeof value === "number" && Number.isFinite(value) ? value : 0;
  const safeDecimals = Math.max(0, Math.min(6, Math.trunc(decimals)));
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: safeDecimals,
    maximumFractionDigits: safeDecimals,
  }).format(numeric);
}

/**
 * Formats a percentage value in pt-BR (e.g. `28.1` -> `"28,1%"`).
 */
export function formatPercentBR(value: number | null | undefined, decimals = 1): string {
  return `${formatNumberBR(value, decimals)}%`;
}

const BATCH_STATUS_PT_MAP: Record<string, string> = {
  aberto: "Aberto",
  open: "Aberto",
  em_producao: "Em produção",
  in_production: "Em produção",
  concluido: "Concluído",
  completed: "Concluído",
  cancelado: "Cancelado",
  cancelled: "Cancelado",
};

export function resolveBatchStatusLabelPT(rawStatus?: string | null): string {
  const clean = String(rawStatus || "").trim();
  if (!clean) return "Aberto";
  const key = clean.toLowerCase().replace(/\s+/g, "_");
  return BATCH_STATUS_PT_MAP[key] || resolveOrderStatusLabelPT(clean);
}

const PURCHASE_STATUS_PT_MAP: Record<string, string> = {
  pendente: "Pendente",
  pending: "Pendente",
  comprado: "Comprado",
  purchased: "Comprado",
  recebido: "Recebido",
  received: "Recebido",
  cancelado: "Cancelado",
  cancelled: "Cancelado",
};

export function resolvePurchaseStatusLabelPT(rawStatus?: string | null): string {
  const clean = String(rawStatus || "").trim();
  if (!clean) return "Pendente";
  const key = clean.toLowerCase().replace(/\s+/g, "_");
  return PURCHASE_STATUS_PT_MAP[key] || resolveOrderStatusLabelPT(clean);
}

