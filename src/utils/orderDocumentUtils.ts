import type { Order, SiteSettings } from "../types";
import { safeFormat, safeFormatISO } from "../lib/dateUtils";
import {
  computeOrderItemTotals,
  computeOrderSubtotalFromItems,
} from "./addons";
import { resolveOrderPaidAmount, resolveOrderRemainingAmount } from "./orderRules";
import { buildTrackingPath } from "./orderTracking";
import { formatPersonalizationSummaryValue } from "./personalizationFiles";
import { resolveOrderProductionLeadTimeLabel } from "./productionLeadTime";
import { formatServicePersonalizationLines, isServiceProduct } from "./serviceOrders";

export interface OrderPaymentStatusInfo {
  label: string;
  shortLabel: string;
  tone: "paid" | "partial" | "pending" | "cancelled" | "quote";
}

export interface OrderDeliveryInfo {
  isPickup: boolean;
  typeLabel: string;
  forecastLabel: string;
  productionLeadTimeLabel?: string;
  addressLine: string;
}

export interface OrderFinancialsSummary {
  subtotal: number;
  discount: number;
  shipping: number;
  pickupFee: number;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  isPickup: boolean;
}

export function resolveOrderCode(order: Partial<Order> | null | undefined): string {
  const raw = String(order?.code || order?.id || "").trim().toUpperCase();
  return raw || "S/N";
}

export function resolveOrderProductCode(item: any, fallbackIndex: number): string {
  const candidate = item?.code || item?.sku || item?.productCode || item?.internalCode || "";
  const clean = String(candidate || "").trim();
  if (clean) return clean;
  const idStr = String(item?.productId || item?.id || "").trim();
  if (idStr && idStr.length <= 16) return idStr;
  return `IT-${String(fallbackIndex + 1).padStart(2, "0")}`;
}

export function resolveOrderPaymentStatusInfo(
  order: Partial<Order> | null | undefined
): OrderPaymentStatusInfo {
  const statusNorm = String(order?.status || "").toLowerCase().trim();
  const paymentStatusNorm = String(order?.paymentStatus || "").toLowerCase().trim();

  if (statusNorm === "cancelled" || statusNorm === "cancelado") {
    return { label: "Cancelado", shortLabel: "Cancelado", tone: "cancelled" };
  }
  if (statusNorm === "quote" || statusNorm === "orcamento" || statusNorm === "orçamento") {
    return { label: "Orçamento em aberto", shortLabel: "Orçamento", tone: "quote" };
  }

  const paid = resolveOrderPaidAmount(order);
  const total = Math.max(0, Number(order?.total) || 0);
  const remaining = resolveOrderRemainingAmount(order);

  if (
    paymentStatusNorm === "paid" ||
    paymentStatusNorm === "approved" ||
    statusNorm === "fully_paid" ||
    (total > 0 && remaining <= 0.01 && paid > 0)
  ) {
    return { label: "Pago (100%)", shortLabel: "Pago", tone: "paid" };
  }

  if (paymentStatusNorm === "partial" || (paid > 0 && remaining > 0.01)) {
    return {
      label: "Pagamento parcial (legado)",
      shortLabel: "Parcial (legado)",
      tone: "partial",
    };
  }

  if (paymentStatusNorm === "rejected") {
    return { label: "Pagamento recusado", shortLabel: "Recusado", tone: "pending" };
  }

  return { label: "Aguardando pagamento", shortLabel: "Pendente", tone: "pending" };
}

export function resolveOrderDeliveryInfo(
  order: Partial<Order> | null | undefined
): OrderDeliveryInfo {
  const deliveryRaw = String(order?.deliveryType || "").toLowerCase().trim();
  const isPickup = deliveryRaw === "retirada" || deliveryRaw === "pickup";
  const isLocal = deliveryRaw === "delivery" || deliveryRaw === "entrega";

  const typeLabel = isPickup
    ? "Retirada no ateliê"
    : isLocal
      ? "Entrega local"
      : "Correios / Envio";

  let forecastLabel = "A combinar";
  if (isPickup && (order?.retiradaDate || order?.retiradaTime)) {
    const rawDate = order?.retiradaDate ? safeFormatISO(order.retiradaDate, "dd/MM/yyyy") : "";
    const datePart = rawDate && rawDate !== "---" ? rawDate : "";
    const timePart = order?.retiradaTime ? ` às ${order.retiradaTime}` : "";
    forecastLabel = `${datePart}${timePart}`.trim() || "A combinar";
  } else if (order?.deliveryDate) {
    const formatted = safeFormatISO(order.deliveryDate, "dd/MM/yyyy");
    forecastLabel = formatted && formatted !== "---" ? formatted : "A combinar";
  } else if ((order as any)?.estimatedDelivery) {
    const formatted = safeFormatISO((order as any).estimatedDelivery, "dd/MM/yyyy");
    forecastLabel = formatted && formatted !== "---" ? formatted : "A combinar";
  }

  const addressLine = isPickup
    ? ""
    : String(order?.address || order?.customerAddress || "").trim();
  const productionLeadTimeLabel = resolveOrderProductionLeadTimeLabel(order);

  return {
    isPickup,
    typeLabel,
    forecastLabel,
    ...(productionLeadTimeLabel ? { productionLeadTimeLabel } : {}),
    addressLine,
  };
}

export function resolveOrderFinancials(
  order: Partial<Order> | null | undefined
): OrderFinancialsSummary {
  const safeItems = Array.isArray(order?.items) ? order.items : [];
  const itemsSubtotal = computeOrderSubtotalFromItems(safeItems);
  const rawSubtotal = Number((order as any)?.productsTotal ?? (order as any)?.subtotal ?? 0);
  const subtotal = itemsSubtotal > 0 ? itemsSubtotal : Math.max(0, rawSubtotal);
  const discount = Math.max(0, Number(order?.discount) || 0);
  const isPickup =
    String(order?.deliveryType || "").toLowerCase().trim() === "retirada" ||
    String(order?.deliveryType || "").toLowerCase().trim() === "pickup";
  const shipping = isPickup ? 0 : Math.max(0, Number(order?.shippingCost) || 0);
  const pickupFee = isPickup ? Math.max(0, Number((order as any)?.pickupFee) || 0) : 0;

  const computedTotal = Math.max(0, subtotal - discount + shipping + pickupFee);
  const storedTotal = Number(order?.total);
  const total = Number.isFinite(storedTotal) && storedTotal > 0 ? storedTotal : computedTotal;

  const paidAmount = Math.max(0, resolveOrderPaidAmount({ ...order, total }));
  const remainingAmount = Math.max(0, resolveOrderRemainingAmount({ ...order, total, paidAmount }));

  return {
    subtotal,
    discount,
    shipping,
    pickupFee,
    total,
    paidAmount,
    remainingAmount,
    isPickup,
  };
}

export function resolveOrderCreatedDateLabel(
  order: Partial<Order> | null | undefined,
  includeTime = true
): string {
  const fmt = includeTime ? "dd/MM/yyyy HH:mm" : "dd/MM/yyyy";
  const createdAt = (order as any)?.createdAt;
  if (createdAt) {
    const formatted = safeFormatISO(createdAt, fmt);
    if (formatted && formatted !== "---" && formatted !== "Data inválida") return formatted;
  }
  return safeFormat(new Date(), fmt);
}

export function collectItemCustomizationLines(item: any): {
  variationLines: string[];
  addonLines: Array<{ label: string; value: number }>;
  personalizationList: string[];
  qty: number;
} {
  const totals = computeOrderItemTotals(item);
  const variationLines: string[] = [];

  if (Array.isArray(item?.selectedVariationDetails) && item.selectedVariationDetails.length > 0) {
    for (const detail of item.selectedVariationDetails) {
      const gName = detail?.variationName || detail?.groupName;
      if (!gName || !detail?.optionName) continue;
      const unitTxt = detail.unit && detail.unit !== "nenhuma" ? ` [${detail.unit}]` : "";
      const descTxt = detail.description ? ` (${detail.description})` : "";
      variationLines.push(`${gName}: ${detail.optionName}${descTxt}${unitTxt}`);
    }
  } else if (item?.selectedVariation) {
    variationLines.push(`Variação: ${String(item.selectedVariation).trim()}`);
  }
  if (item?.appliedWholesaleTierLabel) {
    variationLines.push(`Faixa atacado: ${String(item.appliedWholesaleTierLabel).trim()}`);
  }
  if (item?.customName) {
    variationLines.push(`Nome: ${String(item.customName).trim()}`);
  }
  if (item?.customPhrase) {
    variationLines.push(`Frase: ${String(item.customPhrase).trim()}`);
  }
  if (item?.personalizationValues && typeof item.personalizationValues === "object") {
    for (const [k, v] of Object.entries(item.personalizationValues)) {
      const val = String(v || "").trim();
      if (val) {
        const formatted = formatPersonalizationSummaryValue(val);
        variationLines.push(`${k}: ${formatted}`);
      }
    }
  }
  if (item?.customization && typeof item.customization === "object") {
    if (item.customization.name) variationLines.push(`Nome: ${String(item.customization.name).trim()}`);
    if (item.customization.text) variationLines.push(`Texto: ${String(item.customization.text).trim()}`);
    if (item.customization.notes) variationLines.push(`Notas: ${String(item.customization.notes).trim()}`);
  }
  if (item?.customNotes) {
    variationLines.push(`Obs.: ${String(item.customNotes).trim()}`);
  }
  if (isServiceProduct(item)) {
    variationLines.push("Serviço · Produto fornecido pelo cliente");
    for (const sLine of formatServicePersonalizationLines(item)) {
      variationLines.push(sLine);
    }
  }
  if (item?.observations && String(item.observations).trim()) {
    variationLines.push(`Obs.: ${String(item.observations).trim()}`);
  }

  const addonLines = totals.selectedAddons.map((addon) => ({
    label: `${addon.quantity > 1 ? `${addon.quantity}x ` : ""}${addon.name}`,
    value: addon.totalPrice,
  }));

  const rawList = Array.isArray(item?.personalizationList) ? item.personalizationList : [];
  const personalizationList = rawList
    .map((entry: any) => String(entry || "").trim())
    .filter(Boolean);

  return {
    variationLines,
    addonLines,
    personalizationList,
    qty: totals.itemQty,
  };
}

export function buildOrderQrPayload(
  order: Partial<Order> | null | undefined,
  baseOrigin?: string
): string {
  const code = resolveOrderCode(order);
  const token = String(order?.trackingToken || "").trim();
  if (token && code !== "S/N") {
    const path = buildTrackingPath(code, token);
    const origin =
      baseOrigin ||
      (typeof window !== "undefined" && window.location?.origin
        ? window.location.origin.replace("://admin.", "://")
        : "https://byjuliaaleixo.online");
    return `${origin}${path}`;
  }
  return code;
}

export function buildOrderQuoteFilename(order: Partial<Order> | null | undefined): string {
  const safeCode = resolveOrderCode(order).replace(/[^A-Z0-9_-]/g, "_");
  return `Orcamento_Pedido_${safeCode}.pdf`;
}

export function buildOrderThermalFilename(order: Partial<Order> | null | undefined): string {
  const safeCode = resolveOrderCode(order).replace(/[^A-Z0-9_-]/g, "_");
  return `Resumo_Termico_58x210_Pedido_${safeCode}.pdf`;
}

export function buildQuoteShareText(
  order: Partial<Order>,
  settings: Partial<SiteSettings>
): string {
  const storeName = settings.store_name || "Madrinha dos Personalizados";
  const code = resolveOrderCode(order);
  const financials = resolveOrderFinancials(order);
  const delivery = resolveOrderDeliveryInfo(order);
  const payment = resolveOrderPaymentStatusInfo(order);
  const money = (v: number) => `R$ ${(Number(v) || 0).toFixed(2).replace(".", ",")}`;

  return [
    `*${storeName}*`,
    `ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL`,
    `Pedido: #${code}`,
    `Cliente: ${order.customerName || "Cliente"}`,
    `Valor total: ${money(financials.total)}`,
    `Pagamento: ${payment.label}`,
    `${delivery.isPickup ? "Retirada" : "Entrega"}: ${delivery.forecastLabel}`,
    ...(delivery.productionLeadTimeLabel
      ? [`Prazo de produção: ${delivery.productionLeadTimeLabel}`]
      : []),
  ].join("\n");
}
