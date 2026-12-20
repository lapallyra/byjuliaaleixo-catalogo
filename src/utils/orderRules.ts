import { isAuthorizedCompanyId } from "../config/company.js";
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
  if (typeof order.paidAmount === "number" && order.paidAmount >= 0) {
    return Number(order.paidAmount);
  }
  if (Array.isArray(order.payments) && order.payments.length > 0) {
    return order.payments.reduce((sum: number, p: any) => sum + (Number(p?.amount) || 0), 0);
  }
  if (order.paymentStatus === "paid" || order.status === "fully_paid") {
    return Number(order.total || 0);
  }
  if (order.hasSignal && typeof order.signalValue === "number") {
    return Number(order.signalValue);
  }
  return 0;
}

export function resolveOrderRemainingAmount(order: any): number {
  if (!order) return 0;
  if (order.paymentStatus === "paid" || order.status === "fully_paid") {
    return 0;
  }
  if (typeof order.remainingValue === "number") {
    return Math.max(0, Number(order.remainingValue));
  }
  if (typeof order.remainingAmount === "number") {
    return Math.max(0, Number(order.remainingAmount));
  }
  const total = Number(order.total || 0);
  const paid = resolveOrderPaidAmount(order);
  return Math.max(0, Number((total - paid).toFixed(2)));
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
