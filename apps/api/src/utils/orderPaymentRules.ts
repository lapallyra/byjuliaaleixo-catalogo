import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import {
  DEFAULT_PICKUP_DAYS,
  DEFAULT_PICKUP_HOURS,
  DEFAULT_STORE_CITY,
  DEFAULT_STORE_STATE,
  LOCAL_DELIVERY_FEE,
  buildRemainingPaymentUrl,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
} from "@lapallyra/domain-rules";
import {
  generateSecureRemainingPaymentSlug,
  isValidSecureRemainingSlug,
} from "../services/orderAccessService.js";
import { OFFICIAL_WHATSAPP_CONTACT } from "@lapallyra/domain-rules";

import {
  PICKUP_ALL_WEEKDAYS,
  PICKUP_EXTRA_FEE,
  PICKUP_TIME_SLOTS,
  isValidPickupTime,
} from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";

export interface StoreCheckoutConfig {
  storeCity: string;
  storeState: string;
  pickupDays: number[];
  pickupHours: string[];
  pickupExtraFee: number;
  deliveryFee: number;
  storeWhatsapp: string;
  storeAddress: string;
}

export async function getStoreCheckoutConfig(companyId?: string): Promise<StoreCheckoutConfig> {
  const safeCompanyId = typeof companyId === "string" ? companyId.trim() : "";
  const canQueryCompanyDoc =
    safeCompanyId.length > 0 &&
    safeCompanyId.length <= 64 &&
    /^[A-Za-z0-9_-]+$/.test(safeCompanyId) &&
    safeCompanyId !== "global" &&
    safeCompanyId !== "madrinha" &&
    safeCompanyId !== "pallyra";

  const [pallyraSnap, globalSnap, madrinhaSnap, companySnap] = await Promise.all([
    dbAdmin.collection("settings").doc("pallyra").get(),
    dbAdmin.collection("settings").doc("global").get(),
    dbAdmin.collection("settings").doc("madrinha").get(),
    canQueryCompanyDoc
      ? dbAdmin.collection("settings").doc(safeCompanyId).get()
      : Promise.resolve(null),
  ]);

  const pallyraData = pallyraSnap.exists ? (pallyraSnap.data() as any) : {};
  const globalData = globalSnap.exists ? (globalSnap.data() as any) : {};
  const madrinhaData = madrinhaSnap.exists ? (madrinhaSnap.data() as any) : {};
  const companyData = companySnap && companySnap.exists ? (companySnap.data() as any) : {};

  const merged = { ...pallyraData, ...globalData, ...companyData, ...madrinhaData };

  const storeCity = String(merged.store_city || DEFAULT_STORE_CITY).trim();
  const storeState = String(merged.store_state || DEFAULT_STORE_STATE).trim().toUpperCase();

  // Official rule: all calendar days are selectable (Mon-Fri free; Sat/Sun/Holiday R$ 10.00)
  const pickupDays = PICKUP_ALL_WEEKDAYS;

  // Official rule: pickup hours strictly between 18:00 and 21:00
  const configuredHours = Array.isArray(merged.pickup_available_hours)
    ? merged.pickup_available_hours.map(String).filter((h: string) => isValidPickupTime(h))
    : [];
  const pickupHours = configuredHours.length > 0 ? configuredHours : PICKUP_TIME_SLOTS;

  return {
    storeCity,
    storeState,
    pickupDays,
    pickupHours,
    pickupExtraFee: PICKUP_EXTRA_FEE,
    deliveryFee: LOCAL_DELIVERY_FEE,
    storeWhatsapp: String(merged.store_contact || OFFICIAL_WHATSAPP_CONTACT).trim(),
    storeAddress: String(merged.store_address || `${storeCity} - ${storeState}`).trim(),
  };
}

export interface ReadyTransitionResult {
  targetStatus: "delivery" | "waiting_delivery_release";
  remainingPaymentSlug?: string;
  remainingPaymentUrl?: string;
  paidAmount: number;
  remainingValue: number;
  remainingAmount: number;
  timelineDescription: string;
}

export function resolveReadyStatusTransition(currentOrder: any, orderId: string): ReadyTransitionResult {
  const total = Math.max(0, Number(currentOrder?.total || 0));
  const paidAmount = resolveOrderPaidAmount(currentOrder);
  const remainingValue = resolveOrderRemainingAmount(currentOrder);

  const isFullyPaid =
    currentOrder?.paymentStatus === "paid" ||
    (currentOrder?.paymentModality === "full" && remainingValue <= 0.009) ||
    (total > 0 && remainingValue <= 0.009);

  if (isFullyPaid) {
    return {
      targetStatus: "delivery",
      paidAmount: Number((paidAmount || total).toFixed(2)),
      remainingValue: 0,
      remainingAmount: 0,
      timelineDescription: "Pedido pronto e quitado integralmente — enviado diretamente para À Caminho",
    };
  }

  const isLegacyPartial =
    Boolean(currentOrder?.hasSignal) ||
    currentOrder?.paymentStatus === "partial" ||
    currentOrder?.paymentModality === "signal";

  if (!isLegacyPartial) {
    return {
      targetStatus: "waiting_delivery_release",
      paidAmount: Number(paidAmount.toFixed(2)),
      remainingValue: Number(remainingValue.toFixed(2)),
      remainingAmount: Number(remainingValue.toFixed(2)),
      timelineDescription: `Pedido pronto aguardando pagamento integral de ${formatCurrency(remainingValue)} (sem geração de cobrança parcial de sinal)`,
    };
  }

  const existingSlug =
    typeof currentOrder?.remainingPaymentSlug === "string"
      ? currentOrder.remainingPaymentSlug.trim()
      : "";
  const slug = isValidSecureRemainingSlug(orderId, currentOrder || {}, existingSlug)
    ? existingSlug
    : generateSecureRemainingPaymentSlug(currentOrder?.code || orderId);
  const url = buildRemainingPaymentUrl(slug);

  return {
    targetStatus: "waiting_delivery_release",
    remainingPaymentSlug: slug,
    remainingPaymentUrl: url,
    paidAmount: Number(paidAmount.toFixed(2)),
    remainingValue: Number(remainingValue.toFixed(2)),
    remainingAmount: Number(remainingValue.toFixed(2)),
    timelineDescription: `Pedido legado pronto com saldo restante de ${formatCurrency(remainingValue)} — link público preservado (${url}) e movido para Aguardando Liberação de Entrega`,
  };
}
