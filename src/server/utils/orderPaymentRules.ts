import { dbAdmin } from "../config/firebaseAdmin.js";
import {
  DEFAULT_PICKUP_DAYS,
  DEFAULT_PICKUP_HOURS,
  DEFAULT_STORE_CITY,
  DEFAULT_STORE_STATE,
  LOCAL_DELIVERY_FEE,
  buildRemainingPaymentUrl,
  generateRemainingPaymentSlug,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
} from "../../utils/orderRules.js";
import { OFFICIAL_WHATSAPP_CONTACT } from "../../lib/whatsapp.js";

export interface StoreCheckoutConfig {
  storeCity: string;
  storeState: string;
  pickupDays: number[];
  pickupHours: string[];
  deliveryFee: number;
  storeWhatsapp: string;
  storeAddress: string;
}

export async function getStoreCheckoutConfig(companyId?: string): Promise<StoreCheckoutConfig> {
  const [globalSnap, companySnap, pallyraSnap] = await Promise.all([
    dbAdmin.collection("settings").doc("global").get(),
    companyId && companyId !== "global"
      ? dbAdmin.collection("settings").doc(companyId).get()
      : Promise.resolve(null),
    dbAdmin.collection("settings").doc("pallyra").get(),
  ]);

  const globalData = globalSnap.exists ? (globalSnap.data() as any) : {};
  const companyData = companySnap && companySnap.exists ? (companySnap.data() as any) : {};
  const pallyraData = pallyraSnap.exists ? (pallyraSnap.data() as any) : {};

  const merged = { ...pallyraData, ...globalData, ...companyData };

  const storeCity = String(merged.store_city || DEFAULT_STORE_CITY).trim();
  const storeState = String(merged.store_state || DEFAULT_STORE_STATE).trim().toUpperCase();

  const pickupDays =
    Array.isArray(merged.pickup_available_days) && merged.pickup_available_days.length > 0
      ? merged.pickup_available_days.map(Number).filter((n: number) => !isNaN(n) && n >= 0 && n <= 6)
      : DEFAULT_PICKUP_DAYS;

  const pickupHours =
    Array.isArray(merged.pickup_available_hours) && merged.pickup_available_hours.length > 0
      ? merged.pickup_available_hours.map(String).filter(Boolean)
      : DEFAULT_PICKUP_HOURS;

  return {
    storeCity,
    storeState,
    pickupDays,
    pickupHours,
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
    currentOrder?.paymentModality === "full" && remainingValue <= 0 ||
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

  const slug =
    currentOrder?.remainingPaymentSlug ||
    generateRemainingPaymentSlug(currentOrder?.code || orderId);
  const url = buildRemainingPaymentUrl(slug);

  return {
    targetStatus: "waiting_delivery_release",
    remainingPaymentSlug: slug,
    remainingPaymentUrl: url,
    paidAmount: Number(paidAmount.toFixed(2)),
    remainingValue: Number(remainingValue.toFixed(2)),
    remainingAmount: Number(remainingValue.toFixed(2)),
    timelineDescription: `Pedido pronto com saldo restante de R$ ${remainingValue.toFixed(2).replace(".", ",")} — link público gerado (${url}) e movido para Aguardando Liberação de Entrega`,
  };
}
