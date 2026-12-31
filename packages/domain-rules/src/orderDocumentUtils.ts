import type { Customer, Order, SiteSettings } from "@lapallyra/contracts";
import { OFFICIAL_COMPANY_NAME } from "@lapallyra/brand-tokens";
import { formatCurrency } from "./currencyUtils.js";
import { formatOrderDateBR, safeFormat, safeFormatISO } from "./dateUtils.js";
import { resolveClientPublicOrigin } from "./publicDomain.js";
import { computeOrderItemTotals } from "./addons";
import {
  extractCustomerMainResponsibleAndContact,
  inferCustomerPersonType,
  onlyDigits,
} from "./customerStatus";
import { formatCNPJ } from "./masks";
import {
  computeOrderFinancials,
  formatNumberBR,
  formatPercentBR,
  resolveBatchStatusLabelPT,
  resolveDeliveryTypeLabelPT,
  resolveOrderPaidAmount,
  resolveOrderPriorityLabelPT,
  resolveOrderRemainingAmount,
  resolveOrderSourceLabelPT,
  resolveOrderStatusLabelPT,
  resolvePaymentMethodLabelPT,
  resolvePurchaseStatusLabelPT,
} from "./orderRules";
import { buildTrackingPath } from "./orderTracking";
import { formatPersonalizationSummaryValue } from "./personalizationRefs.js";
import { resolveOrderProductionLeadTimeLabel } from "./productionLeadTime";
import { formatServicePersonalizationLines, isServiceProduct } from "./serviceOrders";
import { formatMultiPersonalizationLines } from "./multiPersonalization.js";

export {
  formatNumberBR,
  formatPercentBR,
  resolveBatchStatusLabelPT,
  resolveDeliveryTypeLabelPT,
  resolveOrderPriorityLabelPT,
  resolveOrderSourceLabelPT,
  resolveOrderStatusLabelPT,
  resolvePaymentMethodLabelPT,
  resolvePurchaseStatusLabelPT,
};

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

export interface OrderCustomerDocumentInfo {
  isPJ: boolean;
  /** Used for PF or fallback header when PJ has neither legalName nor tradeName */
  displayName: string;
  /** Razão social (only when actually registered — never invented) */
  legalName: string;
  /** Nome fantasia / departamento (only when actually registered — never invented) */
  tradeName: string;
  /** Formatted CNPJ (XX.XXX.XXX/XXXX-XX) — only for PJ when present */
  formattedCnpj: string;
  /** Responsável — only when actually registered */
  responsibleName: string;
  /** Contato / telefone — only when actually registered */
  contact: string;
  /** True when the order has a saved identification snapshot */
  hasSnapshot: boolean;
  /** True when legacy data was safely recovered by exact customerId match */
  recoveredByCustomerId: boolean;
}

/**
 * Checks whether an order already stores a documentary customer identification snapshot.
 */
export function hasOrderIdentificationSnapshot(
  order: Partial<Order> | null | undefined
): boolean {
  if (!order) return false;
  return Boolean(
    order.customerPersonType ||
      String(order.customerLegalName || "").trim() ||
      String(order.customerTradeName || "").trim() ||
      String(order.customerResponsibleName || "").trim() ||
      String(order.customerResponsibleContact || "").trim()
  );
}

/**
 * Resolves customer identification for print documents (Orçamento A4, Cupom 58×210 mm, Etiqueta A6).
 * - Prioritizes the immutable snapshot stored on the order.
 * - For legacy orders lacking a snapshot, recovers data strictly from `linkedCustomer`
 *   ONLY when `linkedCustomer.id === order.customerId` (and document digits do not conflict).
 * - Never matches by CNPJ, never mixes departments sharing the same CNPJ, and never invents missing info.
 */
export function resolveOrderCustomerDocumentInfo(
  order: Partial<Order> | null | undefined,
  linkedCustomer?: Partial<Customer> | null
): OrderCustomerDocumentInfo {
  const orderCustomerId = String(order?.customerId || "").trim();
  const linkedCustomerId = String(linkedCustomer?.id || "").trim();
  const orderDocDigits = onlyDigits(order?.customerCpfCnpj);
  const linkedDocDigits = onlyDigits(linkedCustomer?.cpfCnpj);

  const isExactCustomerMatch =
    Boolean(orderCustomerId) &&
    Boolean(linkedCustomer) &&
    linkedCustomerId === orderCustomerId &&
    (!orderDocDigits || !linkedDocDigits || orderDocDigits === linkedDocDigits);

  const matchedCustomer = isExactCustomerMatch ? linkedCustomer : null;
  const hasSnapshot = hasOrderIdentificationSnapshot(order);
  const orderFallbackName = String(
    order?.customerName ||
      (order as any)?.companyName ||
      (order as any)?.razaoSocial ||
      "Cliente não informado"
  ).trim();
  const orderContact = String(
    order?.contact || (order as any)?.customerPhone || ""
  ).trim();

  const isPJ = hasSnapshot
    ? order?.customerPersonType === "PJ" ||
      Boolean(
        String(order?.customerLegalName || "").trim() ||
          String(order?.customerTradeName || "").trim()
      ) ||
      orderDocDigits.length === 14
    : matchedCustomer
      ? inferCustomerPersonType(matchedCustomer) === "PJ" ||
        orderDocDigits.length === 14
      : orderDocDigits.length === 14;

  if (!isPJ) {
    return {
      isPJ: false,
      displayName: orderFallbackName || "Cliente não informado",
      legalName: "",
      tradeName: "",
      formattedCnpj: "",
      responsibleName: "",
      contact: orderContact,
      hasSnapshot,
      recoveredByCustomerId: false,
    };
  }

  let legalName = "";
  let tradeName = "";
  let responsibleName = "";
  let contact = orderContact;
  let recoveredByCustomerId = false;

  const rawCnpj =
    String(order?.customerCpfCnpj || "").trim() ||
    (!hasSnapshot && matchedCustomer ? String(matchedCustomer.cpfCnpj || "").trim() : "");
  const cnpjDigits = onlyDigits(rawCnpj);
  const formattedCnpj =
    cnpjDigits.length === 14 ? formatCNPJ(cnpjDigits) : rawCnpj;

  if (hasSnapshot) {
    legalName = String(order?.customerLegalName || "").trim();
    tradeName = String(order?.customerTradeName || "").trim();
    responsibleName = String(
      order?.customerResponsibleName || order?.responsible || ""
    ).trim();
    contact = String(
      order?.customerResponsibleContact || orderContact
    ).trim();
  } else if (matchedCustomer) {
    const main = extractCustomerMainResponsibleAndContact(matchedCustomer);
    legalName = String(matchedCustomer.legalName || "").trim();
    tradeName = String(matchedCustomer.tradeName || "").trim();
    responsibleName = String(order?.responsible || main.responsibleName || "").trim();
    contact = String(orderContact || main.contact || "").trim();
    recoveredByCustomerId = true;
  } else {
    // Legacy order without snapshot and without exact customerId match: never guess or invent
    legalName = "";
    tradeName = "";
    responsibleName = String(order?.responsible || "").trim();
    contact = orderContact;
  }

  const displayName =
    String(order?.customerName || "").trim() ||
    tradeName ||
    legalName ||
    "Cliente não informado";

  return {
    isPJ: true,
    displayName,
    legalName,
    tradeName,
    formattedCnpj,
    responsibleName,
    contact,
    hasSnapshot,
    recoveredByCustomerId,
  };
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
  const financials = computeOrderFinancials(order);
  const total = financials.total;
  const remaining = resolveOrderRemainingAmount({ ...order, total, paidAmount: paid });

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
  const fin = computeOrderFinancials(order);
  return {
    subtotal: fin.subtotal,
    discount: fin.discount,
    shipping: fin.shippingCost,
    pickupFee: fin.pickupFee,
    total: fin.total,
    paidAmount: fin.paidAmount,
    remainingAmount: fin.remainingAmount,
    isPickup: fin.isPickup,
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
  if (Array.isArray(item?.multiPersonalizations) && item.multiPersonalizations.length > 0) {
    for (const mLine of formatMultiPersonalizationLines(item)) {
      variationLines.push(mLine);
    }
  }
  if (item?.observations && String(item.observations).trim()) {
    variationLines.push(`Obs.: ${String(item.observations).trim()}`);
  }

  const addonLines = totals.selectedAddons.map((addon) => {
    const partialTag =
      typeof addon.appliedUnitCount === "number" && addon.appliedUnitCount < totals.itemQty
        ? ` (${addon.appliedUnitCount}/${totals.itemQty} un.)`
        : "";
    return {
      label: `${addon.quantity > 1 ? `${addon.quantity}x ` : ""}${addon.name}${partialTag}`,
      value: addon.totalPrice,
    };
  });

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
    const origin = baseOrigin || resolveClientPublicOrigin();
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
  return `Cupom_Termico_58mm_Pedido_${safeCode}.pdf`;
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

  return [
    `*${storeName}*`,
    `ORÇAMENTO — DOCUMENTO SEM VALOR FISCAL`,
    `Pedido: #${code}`,
    `Cliente: ${order.customerName || "Cliente"}`,
    `Valor total: ${formatCurrency(financials.total)}`,
    `Pagamento: ${payment.label}`,
    `${delivery.isPickup ? "Retirada" : "Entrega"}: ${delivery.forecastLabel}`,
    ...(delivery.productionLeadTimeLabel
      ? [`Prazo de produção: ${delivery.productionLeadTimeLabel}`]
      : []),
  ].join("\n");
}

/**
 * Single source of truth determining whether the registered static PIX PNG QR Code
 * may be shown on the 58 mm continuous roll non-fiscal thermal receipt.
 * Never returns true for paid, cancelled, quote, investment, sample, disabled, or missing QR orders.
 */
export function shouldShowStaticPixOnThermalReceipt(
  order: Partial<Order> | null | undefined,
  settings: Partial<SiteSettings> | null | undefined
): { allowed: boolean; qrUrl: string | null; amountDue: number } {
  if (!order || !settings) {
    return { allowed: false, qrUrl: null, amountDue: 0 };
  }

  const enabled = settings.pix_thermal_qr_enabled === true;
  const rawUrl = String(settings.pix_thermal_qr_url || "").trim();
  const isSafeUrl =
    rawUrl.startsWith("https://") || rawUrl.startsWith("data:image/png;base64,");
  if (!enabled || !isSafeUrl) {
    return { allowed: false, qrUrl: null, amountDue: 0 };
  }

  const code = resolveOrderCode(order);
  const idUpper = String(order.id || "").trim().toUpperCase();
  if (idUpper === "TESTE58MM" || code === "TESTE58MM") {
    return { allowed: false, qrUrl: null, amountDue: 0 };
  }

  const statusNorm = String(order.status || "").toLowerCase().trim();
  if (
    statusNorm === "cancelled" ||
    statusNorm === "cancelado" ||
    statusNorm === "quote" ||
    statusNorm === "orcamento" ||
    statusNorm === "orçamento" ||
    statusNorm === "fully_paid"
  ) {
    return { allowed: false, qrUrl: null, amountDue: 0 };
  }

  const isInvestment =
    Boolean((order as any)?.isInvestment) ||
    String((order as any)?.operationType || "").toLowerCase() === "investment" ||
    String((order as any)?.orderType || "").toLowerCase() === "investment";
  if (isInvestment) {
    return { allowed: false, qrUrl: null, amountDue: 0 };
  }

  const paymentInfo = resolveOrderPaymentStatusInfo(order);
  const financials = resolveOrderFinancials(order);
  if (paymentInfo.tone === "paid" || financials.remainingAmount <= 0.01) {
    return { allowed: false, qrUrl: null, amountDue: 0 };
  }

  return {
    allowed: true,
    qrUrl: rawUrl,
    amountDue: financials.remainingAmount,
  };
}

// ============================================================================
// SHARED A6 LABEL & ACTIVE ORDERS VERIFICATION HELPERS (105 × 148 mm)
// ============================================================================

export const A6_WIDTH_MM = 105;
export const A6_HEIGHT_MM = 148;
export const A6_MARGIN_MM = 5;
export const A6_CONTENT_WIDTH_MM = A6_WIDTH_MM - A6_MARGIN_MM * 2; // 95 mm
export const A6_ISOTIPO_SIZE_MM = 50; // 5 × 5 cm square on the left

// 4-column table widths inside the 95 mm useful width (sums strictly to 95 mm)
export const A6_COL_WIDTHS_MM = {
  status: 23,
  name: 39,
  qty: 11,
  delivery: 22,
} as const;

export interface A6CompanyBrandInfo {
  storeName: string;
  logoUrl: string;
  isotipoUrl: string;
  cnpj: string;
  contact: string;
}

export interface A6OrderItemRow {
  status: string;
  productName: string;
  quantity: number;
  deliveryDate: string;
  estimatedHeightMm: number;
}

// PT-BR translation helpers re-exported from ./orderRules above

export function resolveOrderItemStatusLabelPT(item: any, order: Partial<Order>): string {
  const candidate =
    item?.status ||
    item?.itemStatus ||
    item?.productionStatus ||
    item?.productionStage ||
    order?.status;
  return resolveOrderStatusLabelPT(candidate ? String(candidate) : "");
}

export function resolveOrderItemDeliveryDateBR(item: any, order: Partial<Order>): string {
  const candidates = [
    item?.deliveryDate,
    item?.estimatedDelivery,
    order?.deliveryDate,
    order?.retiradaDate,
    (order as any)?.estimatedDelivery,
  ];
  for (const raw of candidates) {
    const formatted = formatOrderDateBR(raw);
    if (formatted) return formatted;
  }
  return "A combinar";
}

export function resolveA6CompanyBrandInfo(
  settings: Partial<SiteSettings> | null | undefined
): A6CompanyBrandInfo {
  const s = (settings || {}) as Record<string, any>;
  const storeName = String(s.store_name || OFFICIAL_COMPANY_NAME).trim();
  const logoUrl = String(s.store_logo || s.logoUrl || "").trim();
  const isotipoUrl = String(s.store_isotipo || "").trim();
  const cnpj = String(s.store_cnpj || s.cnpj || "").trim();
  const contact = String(
    s.whatsapp_number ||
      s.store_contact ||
      s.store_whatsapp ||
      s.store_phone ||
      s.phone ||
      ""
  ).trim();
  return { storeName, logoUrl, isotipoUrl, cnpj, contact };
}

function estimateWrappedLines(text: string, charsPerLine: number): number {
  const safe = String(text || "").trim();
  if (!safe) return 1;
  const paragraphs = safe.split(/\r?\n/);
  let total = 0;
  for (const p of paragraphs) {
    const words = p.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      total += 1;
      continue;
    }
    let lineLen = 0;
    let lines = 1;
    for (const w of words) {
      if (w.length > charsPerLine) {
        if (lineLen > 0) {
          lines += 1;
          lineLen = 0;
        }
        lines += Math.floor((w.length - 1) / charsPerLine);
        lineLen = w.length % charsPerLine || charsPerLine;
      } else if (lineLen === 0) {
        lineLen = w.length;
      } else if (lineLen + 1 + w.length <= charsPerLine) {
        lineLen += 1 + w.length;
      } else {
        lines += 1;
        lineLen = w.length;
      }
    }
    total += lines;
  }
  return Math.max(1, total);
}

export function buildA6OrderRows(order: Partial<Order>): A6OrderItemRow[] {
  const rawItems = Array.isArray(order?.items) ? order.items : [];
  if (rawItems.length === 0) {
    return [];
  }
  return rawItems.map((item: any) => {
    const productName = String(
      item?.product_name || item?.title || item?.name || "Produto"
    ).trim();
    const status = resolveOrderItemStatusLabelPT(item, order);
    const quantity = Math.max(1, Number(item?.quantity) || 1);
    const deliveryDate = resolveOrderItemDeliveryDateBR(item, order);

    // Conservative line height estimation for 9pt Poppins inside A6 columns
    const statusLines = estimateWrappedLines(status, 11);
    const nameLines = estimateWrappedLines(productName, 19);
    const deliveryLines = estimateWrappedLines(deliveryDate, 10);
    const maxLines = Math.max(statusLines, nameLines, deliveryLines, 1);
    const estimatedHeightMm = maxLines * 4.1 + 3.2;

    return {
      status,
      productName,
      quantity,
      deliveryDate,
      estimatedHeightMm,
    };
  });
}

// Available vertical table body height (mm) per A6 page (138 mm inner height)
// Page 1: header 50mm + dividers + client + order info + table header ~ 96mm -> ~41mm remaining
// Continuation pages: compact bar ~8mm + table header ~10mm -> ~118mm remaining
export const A6_PAGE1_TABLE_BODY_HEIGHT_MM = 40;
export const A6_CONT_TABLE_BODY_HEIGHT_MM = 114;

/**
 * Computes a conservative page-1 table body height limit (mm) for A6 labels.
 * Keeps PF orders strictly at 40 mm; reduces space slightly when PJ identification
 * has extra lines (Razão social, Fantasia/Depto, CNPJ, Responsável/Contato) so rows
 * paginate cleanly onto a continuation sheet without clipping.
 */
export function estimateA6Page1TableBodyLimitMm(
  clientInfo: OrderCustomerDocumentInfo
): number {
  if (!clientInfo.isPJ) return A6_PAGE1_TABLE_BODY_HEIGHT_MM;

  let linesHeightMm = 0;
  if (clientInfo.tradeName) {
    linesHeightMm += Math.min(2, estimateWrappedLines(clientInfo.tradeName, 44)) * 3.6;
  } else if (clientInfo.legalName) {
    linesHeightMm += Math.min(2, estimateWrappedLines(clientInfo.legalName, 44)) * 3.6;
  } else {
    linesHeightMm += Math.min(2, estimateWrappedLines(clientInfo.displayName, 44)) * 3.6;
  }

  if (clientInfo.tradeName && clientInfo.legalName) {
    linesHeightMm += Math.min(2, estimateWrappedLines(`Razão: ${clientInfo.legalName}`, 52)) * 3.1;
  }
  if (clientInfo.formattedCnpj) {
    linesHeightMm += 3.1;
  }
  const respContactLine = [
    clientInfo.responsibleName ? `Resp.: ${clientInfo.responsibleName}` : "",
    clientInfo.contact || "",
  ]
    .filter(Boolean)
    .join(" • ");
  if (respContactLine) {
    linesHeightMm += Math.min(2, estimateWrappedLines(respContactLine, 52)) * 3.1;
  }

  const pfBaselineMm = 7.9;
  const extraMm = Math.max(0, linesHeightMm - pfBaselineMm);
  return Math.max(18, A6_PAGE1_TABLE_BODY_HEIGHT_MM - extraMm);
}

export function paginateA6OrderRows(
  rows: A6OrderItemRow[],
  page1LimitMm: number = A6_PAGE1_TABLE_BODY_HEIGHT_MM
): A6OrderItemRow[][] {
  if (rows.length === 0) return [[]];

  const pages: A6OrderItemRow[][] = [];
  let current: A6OrderItemRow[] = [];
  let used = 0;
  let limit = page1LimitMm;

  for (const row of rows) {
    const needed = row.estimatedHeightMm;
    if (current.length > 0 && used + needed > limit) {
      pages.push(current);
      current = [row];
      used = needed;
      limit = A6_CONT_TABLE_BODY_HEIGHT_MM;
    } else {
      current.push(row);
      used += needed;
    }
  }

  if (current.length > 0) {
    pages.push(current);
  }
  return pages;
}

export function buildOrderLabelFilename(order: Partial<Order> | null | undefined): string {
  const safeCode = resolveOrderCode(order).replace(/[^A-Z0-9_-]/g, "_");
  return `Etiqueta_A6_Pedido_${safeCode}.pdf`;
}

export function buildActiveOrdersLabelFilename(companyId?: string): string {
  const safeCompany = String(companyId || "Geral")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "_");
  return `Conferencia_Ativos_A6_${safeCompany || "Geral"}.pdf`;
}

export function buildLabelShareText(
  order: Partial<Order>,
  settings?: Partial<SiteSettings> | null
): string {
  const brand = resolveA6CompanyBrandInfo(settings);
  const code = resolveOrderCode(order);
  const financials = resolveOrderFinancials(order);
  const statusPt = resolveOrderStatusLabelPT(order?.status);
  const deliveryDate = formatOrderDateBR(order?.deliveryDate || order?.retiradaDate) || "A combinar";
  return [
    `*${brand.storeName}*`,
    `ETIQUETA A6 — Pedido #${code}`,
    `Cliente: ${order.customerName || "Cliente"}`,
    `Status: ${statusPt}`,
    `Entrega: ${deliveryDate}`,
    `Total final: ${formatCurrency(financials.total)}`,
  ].join("\n");
}

