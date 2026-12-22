import type { Order, OrderChangeLogEntry } from "../types.js";
import {
  resolveDeliveryTypeLabelPT,
  resolveOrderPaidAmount,
  resolveOrderStatusLabelPT,
} from "./orderRules.js";
import { buildWhatsappUrl } from "../lib/whatsapp.js";
import { buildServiceItemDiffSummary, isServiceProduct } from "./serviceOrders.js";
import { formatCurrency } from "../lib/currencyUtils.js";
import { formatSafeISODate } from "./safeData.js";

const REVIEW_TOKEN_REGEX = /^[a-f0-9]{24,128}$/i;
const REVIEW_CODE_REGEX = /^[A-Z0-9_-]{3,40}$/i;

export function normalizeReviewToken(token: unknown): string {
  return String(token || "").trim().toLowerCase();
}

export function isValidReviewToken(token: unknown): boolean {
  return REVIEW_TOKEN_REGEX.test(normalizeReviewToken(token));
}

export function isValidReviewCode(code: unknown): boolean {
  return REVIEW_CODE_REGEX.test(String(code || "").trim());
}

export function buildOrderReviewPath(code: string, reviewToken: string): string {
  const safeCode = encodeURIComponent(String(code || "").trim().toUpperCase());
  const safeToken = encodeURIComponent(normalizeReviewToken(reviewToken));
  return `/conferir-pedido/${safeCode}?t=${safeToken}`;
}

export function buildOrderReviewWhatsappMessage(
  orderCode: string,
  customerName: string,
  reviewUrl: string
): string {
  const cleanName = String(customerName || "").trim() || "cliente";
  const cleanCode = String(orderCode || "").trim().toUpperCase();
  return (
    `Olá, ${cleanName}! Seu pedido #${cleanCode} na Madrinha dos Personalizados está pronto para conferência.\n\n` +
    `Acesse o link abaixo para revisar seus dados, produtos, personalizações, entrega e confirmar o pedido:\n` +
    `${reviewUrl}`
  );
}

export function buildOrderReviewWhatsappUrl(
  orderCode: string,
  customerName: string,
  reviewUrl: string,
  phone?: string
): string {
  const message = buildOrderReviewWhatsappMessage(orderCode, customerName, reviewUrl);
  return (
    buildWhatsappUrl(phone || "", message, { fallbackToOfficial: false }) ||
    `https://wa.me/?text=${encodeURIComponent(message)}`
  );
}

/**
 * Determines whether an order is financially locked against customer-initiated
 * financial changes (items, quantities, addons, delivery fees).
 * Paid orders cannot undergo financial changes without Admin approval.
 */
export function isOrderFinanciallyLocked(order: Partial<Order> | Record<string, any> | null | undefined): boolean {
  if (!order) return false;
  const paymentStatus = String(order.paymentStatus || "").toLowerCase();
  const status = String(order.status || "").toLowerCase();
  const total = Number(order.total || 0);
  const paidAmount = resolveOrderPaidAmount(order);

  if (paymentStatus === "paid" || status === "fully_paid") {
    return true;
  }
  if (total > 0 && paidAmount >= total - 0.01) {
    return true;
  }
  return false;
}

function formatMoneyBR(value: unknown): string {
  const num = Number(value || 0);
  if (!Number.isFinite(num)) return formatCurrency(0);
  return formatCurrency(num);
}

function cleanText(val: unknown): string {
  if (val === undefined || val === null) return "";
  return String(val).replace(/\s+/g, " ").trim();
}

function formatDeliveryTypeLabel(type: unknown): string {
  const clean = cleanText(type);
  return clean ? resolveDeliveryTypeLabelPT(clean) : "";
}

function formatApprovalLabel(status: unknown): string {
  const s = String(status || "").toLowerCase();
  if (s === "approved") return "Confirmado pelo cliente";
  if (s === "adjustments_requested") return "Ajustes solicitados";
  if (s === "pending") return "Aguardando conferência";
  return cleanText(status) || "Não definido";
}

function summarizeAddons(addons: unknown): string {
  if (!Array.isArray(addons) || addons.length === 0) return "Nenhum";
  return addons
    .map((a: any) => {
      if (!a) return "";
      const name = cleanText(a.name || a.title || a.id);
      const price = Number(a.price ?? a.unitPrice ?? 0);
      return name ? (price > 0 ? `${name} (${formatMoneyBR(price)})` : name) : "";
    })
    .filter(Boolean)
    .sort()
    .join(", ") || "Nenhum";
}

function summarizePersonalizations(item: any): string {
  const parts: string[] = [];
  if (Array.isArray(item?.personalizationList) && item.personalizationList.length > 0) {
    const cleanList = item.personalizationList
      .map((s: any) => cleanText(s))
      .filter(Boolean);
    if (cleanList.length > 0) {
      parts.push(`Lista: ${cleanList.join(" | ")}`);
    }
  }
  if (item?.personalizationValues && typeof item.personalizationValues === "object") {
    const kv = Object.entries(item.personalizationValues)
      .filter(([, v]) => cleanText(v) !== "")
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}: ${cleanText(v)}`);
    if (kv.length > 0) {
      parts.push(kv.join("; "));
    }
  }
  if (cleanText(item?.selectedVariation)) {
    parts.push(`Variação: ${cleanText(item.selectedVariation)}`);
  }
  if (cleanText(item?.observations)) {
    parts.push(`Obs: ${cleanText(item.observations)}`);
  }
  if (isServiceProduct(item)) {
    const srvSummary = cleanText(buildServiceItemDiffSummary(item));
    if (srvSummary) {
      parts.push(srvSummary);
    }
  }
  return parts.join(" · ") || "Sem personalização";
}

function makeEntryId(prefix: string, idx: number): string {
  return `chg_${Date.now()}_${idx}_${prefix.replace(/[^a-z0-9]/gi, "").slice(0, 12)}`;
}

/**
 * Computes structured field-level change log entries comparing `before` and `after` order snapshots.
 * Captures customer details, address, delivery/pickup, items/quantities, personalizations,
 * addons, observations, lead time, status/approval, and financial totals.
 */
export function computeOrderChangeEntries(
  before: Partial<Order> | Record<string, any>,
  after: Partial<Order> | Record<string, any>,
  options: {
    actor: "admin" | "customer";
    actorName?: string;
    version?: number;
    timestamp?: string;
  }
): OrderChangeLogEntry[] {
  const entries: OrderChangeLogEntry[] = [];
  const timestamp = options.timestamp || new Date().toISOString();
  const actor = options.actor;
  const actorName = cleanText(options.actorName) || (actor === "admin" ? "Administrador" : "Cliente");
  const version = options.version;

  const prevTotal = Number(before?.total ?? 0);
  const nextTotal = Number(after?.total ?? before?.total ?? 0);
  const totalChanged = Math.abs(nextTotal - prevTotal) >= 0.01;
  const sharedDelta = totalChanged
    ? {
        previousTotal: Number(prevTotal.toFixed(2)),
        newTotal: Number(nextTotal.toFixed(2)),
        difference: Number((nextTotal - prevTotal).toFixed(2)),
      }
    : undefined;

  const pushDiff = (
    field: string,
    fieldLabel: string,
    prevVal: string,
    nextVal: string,
    includeDelta = false
  ) => {
    const p = prevVal || "Não informado";
    const n = nextVal || "Não informado";
    if (p === n) return;
    entries.push({
      id: makeEntryId(field, entries.length),
      timestamp,
      actor,
      actorName,
      field,
      fieldLabel,
      previousValue: p.slice(0, 320),
      newValue: n.slice(0, 320),
      ...(includeDelta && sharedDelta ? { financialDelta: sharedDelta } : {}),
      ...(version !== undefined ? { version } : {}),
    });
  };

  // 1. Scalar customer, delivery, customization, and status fields
  const scalarFields: Array<{
    key: string;
    label: string;
    format?: (v: unknown) => string;
    financial?: boolean;
  }> = [
    { key: "customerName", label: "Nome do cliente" },
    { key: "customerCpfCnpj", label: "CPF/CNPJ" },
    { key: "contact", label: "WhatsApp / Telefone" },
    { key: "customerEmail", label: "E-mail" },
    { key: "deliveryType", label: "Entrega ou retirada", format: formatDeliveryTypeLabel, financial: true },
    { key: "address", label: "Endereço" },
    { key: "customerCep", label: "CEP" },
    { key: "customerNumber", label: "Número do endereço" },
    { key: "customerComplement", label: "Complemento" },
    { key: "customerNeighborhood", label: "Bairro" },
    { key: "customerCity", label: "Cidade" },
    { key: "customerState", label: "UF" },
    { key: "retiradaDate", label: "Data de retirada", format: (v) => formatSafeISODate(v, "") },
    { key: "retiradaTime", label: "Horário de retirada" },
    { key: "deliveryDate", label: "Previsão de entrega", format: (v) => formatSafeISODate(v, "") },
    { key: "productionLeadTimeLabel", label: "Prazo de produção" },
    { key: "customizationName", label: "Personalização — Nome" },
    { key: "customizationTheme", label: "Personalização — Tema" },
    { key: "customizationColors", label: "Personalização — Cores" },
    { key: "customizationArtText", label: "Personalização — Texto da arte" },
    { key: "customizationEventDate", label: "Personalização — Data do evento", format: (v) => formatSafeISODate(v, "") },
    { key: "customizationNotes", label: "Personalização — Observações" },
    { key: "observations", label: "Observações do pedido" },
    { key: "status", label: "Status do pedido", format: (v) => (cleanText(v) ? resolveOrderStatusLabelPT(cleanText(v)) : "") },
    { key: "approvalStatus", label: "Conferência do cliente", format: formatApprovalLabel },
  ];

  for (const spec of scalarFields) {
    if (!(spec.key in after) && after[spec.key] === undefined) continue;
    const rawBefore = before?.[spec.key];
    const rawAfter = after?.[spec.key];
    const formattedBefore = spec.format ? spec.format(rawBefore) : cleanText(rawBefore);
    const formattedAfter = spec.format ? spec.format(rawAfter) : cleanText(rawAfter);
    if (formattedBefore !== formattedAfter) {
      pushDiff(spec.key, spec.label, formattedBefore, formattedAfter, Boolean(spec.financial));
    }
  }

  // 2. Item-level diffs (quantities, personalizations, addons, added/removed products)
  if (Array.isArray(after?.items)) {
    const beforeItems = Array.isArray(before?.items) ? before.items : [];
    const afterItems = after.items;

    const keyOf = (item: any, idx: number) =>
      String(item?.productId || item?.id || item?.product_name || `item_${idx}`);

    const beforeMap = new Map<string, any>();
    beforeItems.forEach((it, idx) => beforeMap.set(`${keyOf(it, idx)}::${idx}`, it));
    const afterMap = new Map<string, any>();
    afterItems.forEach((it, idx) => afterMap.set(`${keyOf(it, idx)}::${idx}`, it));

    // Match by index + product key first for clean diffs
    const maxLen = Math.max(beforeItems.length, afterItems.length);
    for (let i = 0; i < maxLen; i++) {
      const prevItem = beforeItems[i];
      const nextItem = afterItems[i];

      if (!prevItem && nextItem) {
        const name = cleanText(nextItem.product_name || "Produto");
        pushDiff(
          `items[${i}]`,
          `Produto adicionado (${name})`,
          "Não incluído",
          `${Number(nextItem.quantity || 1)}x ${name} (${formatMoneyBR(nextItem.totalItem ?? Number(nextItem.current_price || 0) * Number(nextItem.quantity || 1))})`,
          true
        );
        continue;
      }

      if (prevItem && !nextItem) {
        const name = cleanText(prevItem.product_name || "Produto");
        pushDiff(
          `items[${i}]`,
          `Produto removido (${name})`,
          `${Number(prevItem.quantity || 1)}x ${name}`,
          "Removido",
          true
        );
        continue;
      }

      if (prevItem && nextItem) {
        const prevProdId = String(prevItem.productId || prevItem.id || "");
        const nextProdId = String(nextItem.productId || nextItem.id || "");
        const name = cleanText(nextItem.product_name || prevItem.product_name || `Item ${i + 1}`);

        if (prevProdId !== nextProdId && cleanText(prevItem.product_name) !== cleanText(nextItem.product_name)) {
          pushDiff(
            `items[${i}].product`,
            `Produto #${i + 1}`,
            `${Number(prevItem.quantity || 1)}x ${cleanText(prevItem.product_name)}`,
            `${Number(nextItem.quantity || 1)}x ${cleanText(nextItem.product_name)}`,
            true
          );
          continue;
        }

        const prevQty = Number(prevItem.quantity || 1);
        const nextQty = Number(nextItem.quantity || 1);
        if (prevQty !== nextQty) {
          pushDiff(
            `items[${i}].quantity`,
            `Quantidade — ${name}`,
            `${prevQty} unid.`,
            `${nextQty} unid.`,
            true
          );
        }

        const prevAddons = summarizeAddons(prevItem.selectedAddons);
        const nextAddons = summarizeAddons(nextItem.selectedAddons);
        if (prevAddons !== nextAddons) {
          pushDiff(
            `items[${i}].selectedAddons`,
            `Adicionais — ${name}`,
            prevAddons,
            nextAddons,
            true
          );
        }

        const prevPers = summarizePersonalizations(prevItem);
        const nextPers = summarizePersonalizations(nextItem);
        if (prevPers !== nextPers) {
          pushDiff(
            `items[${i}].personalization`,
            `Personalização — ${name}`,
            prevPers,
            nextPers,
            false
          );
        }
      }
    }
  }

  // 3. Explicit financial line diffs
  const prevShip = Number(before?.shippingCost ?? 0);
  const nextShip = Number(after?.shippingCost ?? prevShip);
  if (Math.abs(nextShip - prevShip) >= 0.01) {
    pushDiff("shippingCost", "Valor do frete / entrega", formatMoneyBR(prevShip), formatMoneyBR(nextShip), true);
  }

  const prevPickupFee = Number(before?.pickupFee ?? 0);
  const nextPickupFee = Number(after?.pickupFee ?? prevPickupFee);
  if (Math.abs(nextPickupFee - prevPickupFee) >= 0.01) {
    pushDiff("pickupFee", "Taxa de retirada", formatMoneyBR(prevPickupFee), formatMoneyBR(nextPickupFee), true);
  }

  const prevDiscount = Number(before?.discount ?? 0);
  const nextDiscount = Number(after?.discount ?? prevDiscount);
  if (Math.abs(nextDiscount - prevDiscount) >= 0.01) {
    pushDiff("discount", "Desconto", formatMoneyBR(prevDiscount), formatMoneyBR(nextDiscount), true);
  }

  if (totalChanged) {
    pushDiff("total", "Valor total do pedido", formatMoneyBR(prevTotal), formatMoneyBR(nextTotal), true);
  }

  return entries;
}

/**
 * Appends new change entries while strictly preserving existing history (never overwriting).
 */
export function appendOrderChangeHistory(
  existing: OrderChangeLogEntry[] | undefined,
  newEntries: OrderChangeLogEntry[]
): OrderChangeLogEntry[] {
  const safeExisting = Array.isArray(existing) ? existing.filter(Boolean) : [];
  if (!Array.isArray(newEntries) || newEntries.length === 0) {
    return safeExisting;
  }
  const combined = [...safeExisting, ...newEntries];
  if (combined.length <= 400) {
    return combined;
  }
  // Keep initial creation entries plus most recent 390 entries
  return [...combined.slice(0, 10), ...combined.slice(-390)];
}

export function createInitialOrderChangeEntry(
  order: Partial<Order>,
  actor: "admin" | "customer" = "admin",
  actorName?: string
): OrderChangeLogEntry {
  const itemsCount = Array.isArray(order.items)
    ? order.items.reduce((sum, it) => sum + (Number(it?.quantity) || 1), 0)
    : 0;
  return {
    id: makeEntryId("created", 0),
    timestamp: new Date().toISOString(),
    actor,
    actorName: cleanText(actorName) || (actor === "admin" ? "Administrador" : "Cliente"),
    field: "created",
    fieldLabel: "Cadastro inicial do pedido",
    previousValue: "—",
    newValue: `${itemsCount} item(ns) · Total ${formatMoneyBR(order.total ?? 0)}`,
    version: 1,
  };
}
