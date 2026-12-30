import { dbAdmin, isSafeFirestoreDocId } from "../config/firebaseAdmin.js";
import type { Customer, Order } from "../../types.js";
import { formatCurrency } from "../../lib/currencyUtils.js";
import { computeOrderItemTotals } from "../../utils/addons.js";
import {
  extractCustomerMainResponsibleAndContact,
  inferCustomerPersonType,
  onlyDigits,
} from "../../utils/customerStatus.js";
import {
  formatDateKeyBR,
  getOrderRescheduleHistory,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
} from "../../utils/deliveryReschedule.js";
import { formatCNPJ } from "../../utils/masks.js";
import {
  computeOrderFinancials,
  resolveDeliveryTypeLabelPT,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
  resolveOrderStatusLabelPT,
  resolvePaymentMethodLabelPT,
} from "../../utils/orderRules.js";
import { resolveOrderProductionLeadTimeLabel } from "../../utils/productionLeadTime.js";
import {
  OFFICIAL_PUBLIC_ORIGIN,
  resolveServerPublicOrigin,
} from "../../utils/publicDomain.js";
import {
  getServiceGroupQuantity,
  isServiceProduct,
} from "../../utils/serviceOrders.js";
import {
  dispatchTelegramMessage,
  type TelegramDispatchResult,
} from "./telegramService.js";

const DEFAULT_MAX_MESSAGE_LENGTH = 3900;
const INLINE_LIST_PREVIEW_LIMIT = 3;
const COMPACT_PRODUCT_NAME_MAX = 90;

export interface BuildNewOrderTelegramMessageOptions {
  linkedCustomer?: Partial<Customer> | null;
  adminBaseUrl?: string;
  orderId?: string;
  maxLength?: number;
}

export interface NewOrderCustomerSummary {
  isPJ: boolean;
  displayName: string;
  legalName: string;
  tradeName: string;
  formattedCnpj: string;
  responsibleName: string;
  hasSnapshot: boolean;
  recoveredByCustomerId: boolean;
}

const PERSONALIZATION_FILE_ID_PATTERN = /^pf_[a-f0-9]{32}$/;

function isPrivatePersonalizationFileRef(rawValue: string): boolean {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("pers:")) {
    return PERSONALIZATION_FILE_ID_PATTERN.test(trimmed.slice(5).trim());
  }
  const match = trimmed.match(/\/api\/personalization\/files\/(pf_[a-f0-9]{32})(?:[?#]|$)/);
  return Boolean(match?.[1] && PERSONALIZATION_FILE_ID_PATTERN.test(match[1]));
}

function formatPersonalizationSummaryValueServer(rawValue: string): string {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return "";
  const parts = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.some((p) => isPrivatePersonalizationFileRef(p))) {
    return parts.length === 1
      ? "1 imagem de referência anexada"
      : `${parts.length} imagens de referência anexadas`;
  }
  return trimmed;
}

function cleanText(value: unknown, maxLen = 160): string {
  const normalized = String(value ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!normalized) return "";
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen - 1).trim()}…` : normalized;
}

function parseTimestampValue(raw: unknown): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof (raw as any)?.toDate === "function") {
    try {
      const converted = (raw as any).toDate();
      return converted instanceof Date && !Number.isNaN(converted.getTime()) ? converted : null;
    } catch {
      return null;
    }
  }
  if (typeof (raw as any)?.seconds === "number") {
    const ms = (raw as any).seconds * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof (raw as any)?._seconds === "number") {
    const ms = (raw as any)._seconds * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "number") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Date-only ISO string (YYYY-MM-DD) should avoid timezone rollback
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split("-").map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
      return Number.isNaN(dt.getTime()) ? null : dt;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function fmtBRL(value: number | null | undefined): string {
  return formatCurrency(value).replace(/\u00A0/g, " ");
}

function formatDateTimeBR(raw: unknown): string {
  const date = parseTimestampValue(raw) || new Date();
  return date
    .toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
    .replace(",", "");
}

function formatDateOnlyBR(raw: unknown): string {
  if (!raw) return "";
  if (typeof raw === "string") {
    const key = formatDateKeyBR(raw);
    if (key && /^\d{2}\/\d{2}\/\d{4}$/.test(key)) return key;
  }
  const date = parseTimestampValue(raw);
  if (!date) return "";
  return date.toLocaleDateString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function hasOrderSnapshot(order: Partial<Order> | Record<string, any> | null | undefined): boolean {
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
 * Resolves customer identity strictly respecting PF/PJ and the exact `customerId` link
 * (never merges PJ departments sharing the same CNPJ, and omits CPF/emails/addresses for privacy).
 */
export function resolveTelegramCustomerSummary(
  order: Partial<Order> | Record<string, any> | null | undefined,
  linkedCustomer?: Partial<Customer> | null
): NewOrderCustomerSummary {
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
  const snapshotPresent = hasOrderSnapshot(order);
  const fallbackName = cleanText(
    order?.customerName ||
      (order as any)?.companyName ||
      (order as any)?.razaoSocial ||
      matchedCustomer?.name ||
      "Cliente não informado",
    120
  );

  const isPJ = snapshotPresent
    ? order?.customerPersonType === "PJ" ||
      Boolean(
        String(order?.customerLegalName || "").trim() ||
          String(order?.customerTradeName || "").trim()
      ) ||
      orderDocDigits.length === 14
    : matchedCustomer
      ? inferCustomerPersonType(matchedCustomer) === "PJ" || orderDocDigits.length === 14
      : orderDocDigits.length === 14;

  if (!isPJ) {
    return {
      isPJ: false,
      displayName: fallbackName || "Cliente não informado",
      legalName: "",
      tradeName: "",
      formattedCnpj: "",
      responsibleName: "",
      hasSnapshot: snapshotPresent,
      recoveredByCustomerId: Boolean(matchedCustomer && !snapshotPresent),
    };
  }

  let legalName = "";
  let tradeName = "";
  let responsibleName = "";
  let recoveredByCustomerId = false;

  const rawCnpj =
    String(order?.customerCpfCnpj || "").trim() ||
    (!snapshotPresent && matchedCustomer ? String(matchedCustomer.cpfCnpj || "").trim() : "");
  const cnpjDigits = onlyDigits(rawCnpj);
  const formattedCnpj = cnpjDigits.length === 14 ? formatCNPJ(cnpjDigits) : "";

  if (snapshotPresent) {
    legalName = cleanText(order?.customerLegalName, 120);
    tradeName = cleanText(order?.customerTradeName, 120);
    responsibleName = cleanText(order?.customerResponsibleName || order?.responsible, 100);
  } else if (matchedCustomer) {
    const main = extractCustomerMainResponsibleAndContact(matchedCustomer);
    legalName = cleanText(matchedCustomer.legalName, 120);
    tradeName = cleanText(matchedCustomer.tradeName, 120);
    responsibleName = cleanText(order?.responsible || main.responsibleName, 100);
    recoveredByCustomerId = true;
  } else {
    responsibleName = cleanText(order?.responsible, 100);
  }

  // If still missing tradeName/legalName from snapshot, enrich only missing fields from exact matchedCustomer
  if (matchedCustomer) {
    if (!legalName && matchedCustomer.legalName) {
      legalName = cleanText(matchedCustomer.legalName, 120);
      recoveredByCustomerId = true;
    }
    if (!tradeName && matchedCustomer.tradeName) {
      tradeName = cleanText(matchedCustomer.tradeName, 120);
      recoveredByCustomerId = true;
    }
    if (!responsibleName) {
      const main = extractCustomerMainResponsibleAndContact(matchedCustomer);
      if (main.responsibleName) {
        responsibleName = cleanText(main.responsibleName, 100);
        recoveredByCustomerId = true;
      }
    }
  }

  const displayName =
    cleanText(order?.customerName, 120) ||
    tradeName ||
    legalName ||
    fallbackName ||
    "Cliente não informado";

  return {
    isPJ: true,
    displayName,
    legalName,
    tradeName,
    formattedCnpj,
    responsibleName,
    hasSnapshot: snapshotPresent,
    recoveredByCustomerId,
  };
}

function resolvePaymentStatusLabel(order: Partial<Order> | Record<string, any> | null | undefined): string {
  const statusNorm = String(order?.status || "").toLowerCase().trim();
  const paymentStatusNorm = String(order?.paymentStatus || "").toLowerCase().trim();

  if (statusNorm === "cancelled" || statusNorm === "cancelado") {
    return "Cancelado";
  }
  if (statusNorm === "quote" || statusNorm === "orcamento" || statusNorm === "orçamento") {
    return "Orçamento em aberto";
  }

  const paid = resolveOrderPaidAmount(order);
  const financials = computeOrderFinancials(order);
  const remaining = resolveOrderRemainingAmount({
    ...order,
    total: financials.total,
    paidAmount: paid,
  });

  if (
    paymentStatusNorm === "paid" ||
    paymentStatusNorm === "approved" ||
    statusNorm === "fully_paid" ||
    (financials.total > 0 && remaining <= 0.01 && paid > 0)
  ) {
    return "Pago (100%)";
  }

  if (paymentStatusNorm === "partial" || (paid > 0 && remaining > 0.01)) {
    return "Pagamento parcial";
  }

  if (paymentStatusNorm === "rejected") {
    return "Pagamento recusado";
  }

  return "Aguardando pagamento";
}

function resolveOrderCodeSafe(
  order: Partial<Order> | Record<string, any> | null | undefined,
  orderId?: string
): string {
  const raw = String(order?.code || orderId || order?.id || "").trim().toUpperCase();
  return raw || "S/N";
}

export function buildAdminOrderUrl(
  orderIdOrCode: string,
  publicOrigin?: string
): string {
  const safeId = encodeURIComponent(String(orderIdOrCode || "").trim() || "pedido");
  const candidate =
    String(publicOrigin || "").trim() ||
    String(process.env.ADMIN_APP_URL || "").trim() ||
    String(process.env.PUBLIC_APP_URL || "").trim() ||
    String(process.env.APP_URL || "").trim() ||
    OFFICIAL_PUBLIC_ORIGIN;

  let baseOrigin = OFFICIAL_PUBLIC_ORIGIN;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      baseOrigin = parsed.origin;
    }
  } catch {
    baseOrigin = OFFICIAL_PUBLIC_ORIGIN;
  }

  const hostname = baseOrigin.replace(/^https?:\/\//i, "").split(":")[0].toLowerCase();
  if (hostname.startsWith("admin.")) {
    return `${baseOrigin}/pedidos/${safeId}`;
  }
  return `${baseOrigin}/admin/pedidos/${safeId}`;
}

interface ItemPersonalizationSummary {
  itemLabel: string;
  parts: string[];
  recordsCount: number;
  hasCustomDetails: boolean;
}

function summarizeItemPersonalization(item: any, index: number): ItemPersonalizationSummary {
  const rawName = cleanText(
    item?.product_name || item?.name || item?.productName || `Item ${index + 1}`,
    60
  );
  const totals = computeOrderItemTotals(item);
  const parts: string[] = [];
  let recordsCount = 0;

  if (isServiceProduct(item)) {
    parts.push("Serviço (produto fornecido pelo cliente)");
  }

  if (Array.isArray(item?.selectedVariationDetails) && item.selectedVariationDetails.length > 0) {
    const varLabels: string[] = [];
    for (const detail of item.selectedVariationDetails) {
      const gName = cleanText(detail?.variationName || detail?.groupName, 30);
      const optName = cleanText(detail?.optionName, 40);
      if (!gName || !optName) continue;
      const unitTxt = detail.unit && detail.unit !== "nenhuma" ? ` [${cleanText(detail.unit, 15)}]` : "";
      varLabels.push(`${gName}: ${optName}${unitTxt}`);
    }
    if (varLabels.length > 0) {
      parts.push(varLabels.join(" | "));
    }
  } else if (item?.selectedVariation) {
    parts.push(`Variação: ${cleanText(item.selectedVariation, 60)}`);
  }

  if (item?.appliedWholesaleTierLabel) {
    parts.push(`Faixa: ${cleanText(item.appliedWholesaleTierLabel, 40)}`);
  }

  if (totals.selectedAddons.length > 0) {
    const addonLabels = totals.selectedAddons.map(
      (addon) => `${addon.quantity > 1 ? `${addon.quantity}x ` : ""}${cleanText(addon.name, 36)}`
    );
    parts.push(`Adicionais: ${addonLabels.join(", ")}`);
  }

  // Single-value personalization attributes (concise, no long text/internal note dump)
  const singleFields: string[] = [];
  if (item?.customName) singleFields.push(`Nome informado`);
  if (item?.customPhrase) singleFields.push(`Frase personalizada`);

  if (item?.personalizationValues && typeof item.personalizationValues === "object") {
    for (const [k, v] of Object.entries(item.personalizationValues)) {
      const rawVal = String(v ?? "").trim();
      if (!rawVal) continue;
      const keyLabel = cleanText(k, 32);
      const summaryVal = formatPersonalizationSummaryValueServer(rawVal);
      if (summaryVal.includes("[") || summaryVal.length > 35 || /arquivo|imagem|foto|pdf/i.test(summaryVal)) {
        singleFields.push(`${keyLabel}: anexo/valor informado`);
      } else {
        singleFields.push(`${keyLabel}: ${cleanText(summaryVal, 35)}`);
      }
    }
  }

  if (item?.customization && typeof item.customization === "object") {
    if (item.customization.name) singleFields.push("Nome personalizado");
    if (item.customization.text) singleFields.push("Texto personalizado");
  }

  if (singleFields.length > 0) {
    parts.push(singleFields.slice(0, 4).join(" | "));
    if (singleFields.length > 4) {
      parts.push(`+${singleFields.length - 4} campo(s)`);
    }
    recordsCount += Math.max(1, totals.itemQty);
  }

  // Service groups (allocation summaries without leaking long lists of names)
  const serviceGroups = Array.isArray(item?.servicePersonalizationGroups)
    ? item.servicePersonalizationGroups
    : Array.isArray(item?.serviceGroups)
      ? item.serviceGroups
      : [];
  if (serviceGroups.length > 0) {
    let serviceNamesCount = 0;
    const groupTags: string[] = [];
    for (const group of serviceGroups) {
      const gQty = getServiceGroupQuantity(group);
      serviceNamesCount += gQty;
      const gLabel = cleanText(group?.label || group?.name || "Grupo", 30);
      groupTags.push(`${gLabel} (${gQty} un.)`);
    }
    parts.push(`Personalização de serviço: ${groupTags.slice(0, 3).join(", ")}${groupTags.length > 3 ? ` (+${groupTags.length - 3})` : ""}`);
    recordsCount = Math.max(recordsCount, serviceNamesCount);
  }

  // Individual personalization list (privacy-safe: never dump extensive name lists)
  const rawList = Array.isArray(item?.personalizationList) ? item.personalizationList : [];
  const listEntries = rawList
    .map((entry: any) => cleanText(entry, 60))
    .filter(Boolean);
  if (listEntries.length > 0) {
    if (listEntries.length > INLINE_LIST_PREVIEW_LIMIT) {
      parts.push(`Lista: ${listEntries.length} registros personalizados`);
    } else {
      parts.push(`Lista: ${listEntries.length} registro(s) (${listEntries.length === 1 ? "detalhe no painel" : "detalhes no painel"})`);
    }
    recordsCount = Math.max(recordsCount, listEntries.length);
  }

  // Count checkbox/note indicators without exposing raw internal notes
  if (item?.customNotes || item?.observations) {
    parts.push("Possui observações de arte no painel");
  }

  const hasCustomDetails = parts.length > 0;
  return {
    itemLabel: rawName,
    parts,
    recordsCount,
    hasCustomDetails,
  };
}

/**
 * Pure, deterministic formatter for the Telegram "NOVO PEDIDO" notification.
 * Strictly plain text (no HTML parse_mode), pt-BR currency & dates, privacy-safe,
 * and guaranteed to stay within Telegram's 4,000-character limit.
 */
export function buildNewOrderTelegramMessage(
  order: Partial<Order> | Record<string, any> | null | undefined,
  options: BuildNewOrderTelegramMessageOptions = {}
): string {
  const safeOrder = order || {};
  const maxLength = Math.min(3950, Math.max(600, options.maxLength ?? DEFAULT_MAX_MESSAGE_LENGTH));
  const code = resolveOrderCodeSafe(safeOrder, options.orderId);
  const createdAtLabel = formatDateTimeBR(safeOrder.createdAt || new Date());
  const statusLabel = resolveOrderStatusLabelPT(safeOrder.status);
  const customer = resolveTelegramCustomerSummary(safeOrder, options.linkedCustomer);
  const financials = computeOrderFinancials(safeOrder);
  const paymentStatusLabel = resolvePaymentStatusLabel(safeOrder);
  const paymentMethodLabel = resolvePaymentMethodLabelPT(
    safeOrder.paymentMethod,
    "Não informado"
  );

  // 1. Header Block
  const headerLines: string[] = [
    "🛒 NOVO PEDIDO",
    `Pedido: #${code}`,
    `Data: ${createdAtLabel}`,
  ];

  if (customer.isPJ) {
    headerLines.push(`Cliente (PJ): ${customer.displayName}`);
    if (customer.legalName && customer.legalName.toLowerCase() !== customer.displayName.toLowerCase()) {
      headerLines.push(`Razão social: ${customer.legalName}`);
    }
    if (customer.tradeName) {
      headerLines.push(`Departamento/Fantasia: ${customer.tradeName}`);
    }
    if (customer.formattedCnpj) {
      headerLines.push(`CNPJ: ${customer.formattedCnpj}`);
    }
    if (customer.responsibleName) {
      headerLines.push(`Responsável: ${customer.responsibleName}`);
    }
  } else {
    headerLines.push(`Cliente (PF): ${customer.displayName}`);
  }
  headerLines.push(`Status: ${statusLabel}`);

  // 2. Products Block
  const items = Array.isArray(safeOrder.items) ? safeOrder.items : [];
  const productLinesFull: string[] = items.map((item: any, idx: number) => {
    const totals = computeOrderItemTotals(item);
    const name = cleanText(
      item?.product_name || item?.name || item?.productName || `Item ${idx + 1}`,
      COMPACT_PRODUCT_NAME_MAX
    );
    const serviceTag = isServiceProduct(item) ? " [Serviço]" : "";
    const qty = totals.itemQty;
    const unitPrice = totals.baseUnitPrice;
    const lineTotal = totals.totalItem;
    const addonSuffix =
      totals.addonsTotal > 0 ? ` + adicionais ${fmtBRL(totals.addonsTotal)}` : "";
    return `• ${name}${serviceTag} — ${qty}x ${fmtBRL(unitPrice)}${addonSuffix} = ${fmtBRL(lineTotal)}`;
  });
  const totalUnits = items.reduce(
    (sum: number, item: any) => sum + computeOrderItemTotals(item).itemQty,
    0
  );

  // 3. Personalization Block
  const itemSummaries = items.map((item: any, idx: number) => summarizeItemPersonalization(item, idx));
  const customizedItems = itemSummaries.filter((s) => s.hasCustomDetails);
  const totalPersonalizationRecords = itemSummaries.reduce((sum, s) => sum + s.recordsCount, 0);

  const personalizationLinesFull: string[] = [];
  if (customizedItems.length === 0) {
    personalizationLinesFull.push("Sem personalizações adicionais registradas.");
  } else {
    for (const summary of customizedItems) {
      personalizationLinesFull.push(`• ${summary.itemLabel}: ${summary.parts.join(" · ")}`);
    }
    if (totalPersonalizationRecords > 0) {
      personalizationLinesFull.push(
        `Total de registros personalizados: ${totalPersonalizationRecords}`
      );
    }
  }

  const personalizationLinesCompact: string[] = [];
  if (customizedItems.length === 0) {
    personalizationLinesCompact.push("Sem personalizações adicionais registradas.");
  } else {
    personalizationLinesCompact.push(
      `${customizedItems.length} item(ns) com personalização/variação (${totalUnits} un. no pedido).`
    );
    if (totalPersonalizationRecords > 0) {
      personalizationLinesCompact.push(
        `Total de registros personalizados: ${totalPersonalizationRecords}`
      );
    }
    personalizationLinesCompact.push("Consulte os detalhes completos no painel.");
  }

  // 4. Financial Summary Block
  const isPickup = financials.isPickup;
  const shippingOrPickupLine =
    isPickup && financials.pickupFee > 0
      ? `Taxa de retirada: ${fmtBRL(financials.pickupFee)}`
      : isPickup
        ? `Frete (Retirada): ${fmtBRL(0)}`
        : `Frete: ${fmtBRL(financials.shippingCost)}`;

  const discountFormatted =
    financials.discount > 0
      ? `- ${fmtBRL(financials.discount)}`
      : fmtBRL(0);

  const financialLines: string[] = [
    "💰 RESUMO FINANCEIRO",
    `Subtotal: ${fmtBRL(financials.subtotal)}`,
    `Desconto: ${discountFormatted}`,
    shippingOrPickupLine,
    `Total: ${fmtBRL(financials.total)}`,
    `Valor quitado: ${fmtBRL(financials.paidAmount)}`,
    `Saldo pendente: ${fmtBRL(financials.remainingAmount)}`,
    `Situação: ${paymentStatusLabel} (${paymentMethodLabel})`,
  ];

  // 5. Schedule & Delivery Block
  const deliveryTypeLabel = resolveDeliveryTypeLabelPT(safeOrder.deliveryType);
  const productionLeadTime = resolveOrderProductionLeadTimeLabel(safeOrder);
  const productionDateFormatted = formatDateOnlyBR(safeOrder.productionDate);
  const productionForecastLabel = productionDateFormatted
    ? productionLeadTime
      ? `${productionDateFormatted} (${productionLeadTime})`
      : productionDateFormatted
    : productionLeadTime || "A confirmar";

  const activeDeliveryKey = resolveOrderActiveDeliveryDate(safeOrder);
  const activeDeliveryDate = activeDeliveryKey
    ? formatDateKeyBR(activeDeliveryKey)
    : formatDateOnlyBR(safeOrder.deliveryDate || safeOrder.estimatedDelivery || safeOrder.retiradaDate);
  const retiradaTime =
    isPickup && typeof safeOrder.retiradaTime === "string" ? safeOrder.retiradaTime.trim().slice(0, 10) : "";
  const deliveryForecastLabel = activeDeliveryDate
    ? `${activeDeliveryDate}${retiradaTime ? ` às ${retiradaTime}` : ""}`
    : "A combinar";

  const isRescheduled = hasOrderDeliveryReschedule(safeOrder);
  const originalDateKey = isRescheduled ? resolveOrderOriginalDeliveryDate(safeOrder) : "";
  const originalDateBR = originalDateKey ? formatDateKeyBR(originalDateKey) : "";
  const rescheduleCount = isRescheduled
    ? Math.max(1, getOrderRescheduleHistory(safeOrder).length)
    : 0;

  const scheduleLines: string[] = [
    "📅 PRAZOS E ENTREGA",
    `Modalidade: ${deliveryTypeLabel}`,
    `Previsão de produção: ${productionForecastLabel}`,
    `Previsão vigente de entrega: ${deliveryForecastLabel}`,
  ];
  if (isRescheduled) {
    const prevPart =
      originalDateBR && originalDateBR !== activeDeliveryDate
        ? `previsão anterior: ${originalDateBR} • `
        : "";
    scheduleLines.push(
      `Reagendamento: Sim (${prevPart}${rescheduleCount} alteração${rescheduleCount === 1 ? "" : "ões"})`
    );
  }

  // 6. Direct Admin Link Block
  const adminUrl = buildAdminOrderUrl(code, options.adminBaseUrl);
  const linkLines: string[] = ["🔗 ABRIR PEDIDO", adminUrl];

  const assemble = (prodLines: string[], persLines: string[]): string => {
    const sections = [
      headerLines.join("\n"),
      ["📦 PRODUTOS", ...(prodLines.length > 0 ? prodLines : ["Nenhum item registrado."])].join("\n"),
      ["🎨 PERSONALIZAÇÃO", ...persLines].join("\n"),
      financialLines.join("\n"),
      scheduleLines.join("\n"),
      linkLines.join("\n"),
    ];
    return sections.join("\n\n");
  };

  // Strategy 1: Full message
  let output = assemble(productLinesFull, personalizationLinesFull);
  if (output.length <= maxLength) return output;

  // Strategy 2: Compact personalization block first (preserves every product line)
  output = assemble(productLinesFull, personalizationLinesCompact);
  if (output.length <= maxLength) return output;

  // Strategy 3: Truncate product list cleanly from the end while keeping totals & link intact
  let keepCount = Math.min(productLinesFull.length, 25);
  while (keepCount >= 1) {
    const hidden = productLinesFull.length - keepCount;
    const truncatedProdLines = [
      ...productLinesFull.slice(0, keepCount),
      `… e mais ${hidden} item(ns) (${totalUnits} un. no total). Veja tudo no painel.`,
    ];
    output = assemble(truncatedProdLines, personalizationLinesCompact);
    if (output.length <= maxLength) return output;
    keepCount -= 1;
  }

  // Final safety net (ultra-compact summary)
  const fallbackProdLines = [
    `${items.length} produto(s)/serviço(s) (${totalUnits} un. no total). Veja a lista completa no painel.`,
  ];
  output = assemble(fallbackProdLines, personalizationLinesCompact);
  if (output.length <= maxLength) return output;

  return output.slice(0, maxLength - 1).trimEnd() + "…";
}

/**
 * Fetches linked customer strictly by exact `customerId` ONLY when order lacks an
 * immutable PF/PJ identification snapshot. Never matches by CNPJ, phone, or name.
 */
export async function resolveLinkedCustomerForOrder(
  order: Partial<Order> | Record<string, any> | null | undefined
): Promise<Partial<Customer> | null> {
  const customerId = String(order?.customerId || "").trim();
  if (!customerId || !isSafeFirestoreDocId(customerId)) return null;

  // If snapshot already contains complete PJ/PF info, avoid extra Firestore read
  if (hasOrderSnapshot(order)) {
    const isPJ =
      order?.customerPersonType === "PJ" ||
      Boolean(String(order?.customerLegalName || "").trim()) ||
      Boolean(String(order?.customerTradeName || "").trim()) ||
      onlyDigits(order?.customerCpfCnpj).length === 14;
    const hasCompletePJ =
      !isPJ ||
      (Boolean(String(order?.customerLegalName || "").trim()) &&
        Boolean(String(order?.customerTradeName || "").trim()));
    if (hasCompletePJ) return null;
  }

  try {
    const snap = await dbAdmin.collection("customers").doc(customerId).get();
    if (!snap.exists) return null;
    const data = snap.data() as Record<string, any>;
    return {
      ...data,
      id: snap.id,
    } as Partial<Customer>;
  } catch (err) {
    console.warn(
      "[telegramOrderNotification] Non-blocking customer lookup warning:",
      (err as any)?.message || err
    );
    return null;
  }
}

/**
 * Builds and dispatches a deduplicated, privacy-safe "NOVO PEDIDO" Telegram alert.
 * Uses deterministic key `new_order_<orderCode>` so duplicate requests/retries never double-send.
 */
export async function dispatchNewOrderTelegramNotification(params: {
  order: Partial<Order> | Record<string, any>;
  orderId?: string;
  req?: { headers?: Record<string, string | string[] | undefined>; protocol?: string };
  adminBaseUrl?: string;
  source?: string;
  linkedCustomer?: Partial<Customer> | null;
}): Promise<TelegramDispatchResult> {
  const code = resolveOrderCodeSafe(params.order, params.orderId);
  const resolvedOrigin =
    params.adminBaseUrl ||
    (params.req ? resolveServerPublicOrigin(params.req) : undefined);

  const linkedCustomer =
    params.linkedCustomer !== undefined
      ? params.linkedCustomer
      : await resolveLinkedCustomerForOrder(params.order);

  const message = buildNewOrderTelegramMessage(params.order, {
    linkedCustomer,
    adminBaseUrl: resolvedOrigin,
    orderId: params.orderId || code,
  });

  const dedupKey = code && code !== "S/N" ? `new_order_${code}` : undefined;

  return dispatchTelegramMessage({
    type: "new_order",
    message,
    source: params.source || "server.new_order",
    logToFirestore: true,
    dedupKey,
  });
}
