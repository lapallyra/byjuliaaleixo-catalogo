import crypto from "node:crypto";
import type { Request, Response } from "express";
import { FieldValue } from "firebase-admin/firestore";
import { MercadoPagoConfig, Preference, Payment } from "mercadopago";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { dispatchTelegramMessage } from "../services/telegramService.js";
import { buildAdminOrderUrl } from "../services/telegramOrderNotification.js";
import type { Order, PendingOrderBalanceItem, SettledPendingOrderRecord } from "@lapallyra/contracts";
import {
  calculateSignalBreakdown,
  isLegacySignalOrder,
  isOrderPixChargeValid,
  isValidPixEmvPayload,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
  resolvePaymentMethodLabelPT,
  resolveServerApiOrigin,
  resolveServerPublicOrigin,
} from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { reserveOrderStockTx } from "../services/orderStockService.js";
import { addProductionBusinessDaysISO } from "@lapallyra/domain-rules";
import {
  calculateOrderOpenBalance,
  roundCurrency2,
} from "@lapallyra/domain-rules";
import {
  persistLegacyMatchReviewAlert,
  resolveCustomerPendingBalancesFromDb,
  revalidateOrderPendingBalances,
  syncCustomerPendingBalanceAfterSettlement,
} from "../services/pendingBalanceService.js";
import {
  hashLookupValue,
  timingSafeHexEquals,
  verifyStrongOwnershipForRequest,
} from "../services/pendingOwnershipVerificationService.js";
import { isRequestVerifiedAdmin } from "./personalizationFileController.js";
import {
  extractCheckoutTokenFromRequest,
  extractReviewTokenFromRequest,
  generateSecureRemainingPaymentSlug,
  hashCheckoutToken,
  isValidCheckoutTokenFormat,
  isValidSecureRemainingSlug,
  resolveOrderAccess,
  sanitizeOrderForPublicPaymentReturn,
  sanitizeOrderForRole,
} from "../services/orderAccessService.js";

import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import { isProductionLikeRuntime } from "../config/securityConfig.js";
import { logSafeError, logSafeWarn } from "../utils/safeLogger.js";

// Per-order mutex to prevent concurrent duplicate preference generation
const inFlightPreferenceLocks = new Map<string, Promise<void>>();

export class PaymentValidationError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, code = "payment_validation_error", statusCode = 400) {
    super(message);
    this.name = "PaymentValidationError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function isProductionRuntime(): boolean {
  return isProductionLikeRuntime();
}

const DIVERGENT_REVIEW_CODES = new Set([
  "preference_superseded",
  "charge_superseded",
  "amount_mismatch",
  "amount_overpaid",
  "collector_mismatch",
  "currency_mismatch",
  "transaction_id_mismatch",
  "reference_mismatch",
]);

export function validateMercadoPagoPaymentMatch({
  orderDocId,
  orderCode,
  expectedAmount,
  paymentDetails,
  orderData,
  expectedTransactionId,
  expectedCollectorId,
}: {
  orderDocId: string;
  orderCode: string;
  expectedAmount: number;
  paymentDetails: any;
  orderData?: any;
  expectedTransactionId?: string | number | null;
  expectedCollectorId?: string | null;
}): {
  valid: boolean;
  reason?: string;
  code?: string;
} {
  // 1. Transaction ID check
  const actualTxId = paymentDetails?.id != null ? String(paymentDetails.id).trim() : "";
  if (expectedTransactionId != null && String(expectedTransactionId).trim() !== "") {
    const expTxId = String(expectedTransactionId).trim();
    if (!actualTxId || actualTxId !== expTxId) {
      return {
        valid: false,
        code: "transaction_id_mismatch",
        reason: `Identificador da transação retornado (${actualTxId || "ausente"}) diverge do ID consultado (${expTxId}).`,
      };
    }
  }

  // 2. Superseded Checkout Pro preference check
  const paymentPrefId = String(paymentDetails?.preference_id || "").trim();
  if (paymentPrefId && orderData && Array.isArray(orderData.mpPreviousPreferences)) {
    const isSuperseded = orderData.mpPreviousPreferences.some(
      (p: any) => String(p.preferenceId || "").trim() === paymentPrefId
    );
    if (isSuperseded) {
      return {
        valid: false,
        code: "preference_superseded",
        reason: `Este pagamento refere-se a uma preferência de pagamento anterior (${paymentPrefId}) que foi invalidada por alteração no valor do pedido.`,
      };
    }
  }

  // 3. Superseded individual PIX charge check
  if (actualTxId && orderData && Array.isArray(orderData.mpPreviousPixPaymentIds)) {
    const isSupersededPix = orderData.mpPreviousPixPaymentIds.some(
      (prevId: any) => String(prevId || "").trim() === actualTxId
    );
    if (isSupersededPix) {
      return {
        valid: false,
        code: "charge_superseded",
        reason: `Este pagamento PIX (${actualTxId}) pertence a uma cobrança anterior que já foi substituída.`,
      };
    }
  }

  // 4. Order reference check
  const extRefClean = String(paymentDetails?.external_reference || "")
    .replace(/__remaining$/i, "")
    .trim()
    .toUpperCase();
  const normalizedOrderCode = String(orderCode || orderDocId).trim().toUpperCase();
  const metaOrderId = String(
    paymentDetails?.metadata?.orderId || paymentDetails?.metadata?.order_id || ""
  ).trim();

  const refMatches =
    (extRefClean && (extRefClean === normalizedOrderCode || extRefClean === orderDocId.toUpperCase())) ||
    (metaOrderId && metaOrderId === orderDocId);

  if (!refMatches) {
    return {
      valid: false,
      code: "reference_mismatch",
      reason: `Referência externa do pagamento (${extRefClean || metaOrderId || "vazia"}) não corresponde ao pedido ${normalizedOrderCode}.`,
    };
  }

  // 5. Receiving account (collector_id) check when configured in env or persisted on order
  const resolvedExpectedCollector = String(
    expectedCollectorId ??
      process.env.MERCADOPAGO_COLLECTOR_ID?.trim() ??
      orderData?.mpCollectorId ??
      ""
  ).trim();
  const actualCollectorId = String(paymentDetails?.collector_id ?? "").trim();
  if (resolvedExpectedCollector && actualCollectorId !== resolvedExpectedCollector) {
    return {
      valid: false,
      code: "collector_mismatch",
      reason: `Conta recebedora do pagamento (${actualCollectorId || "ausente"}) não corresponde à conta configurada (${resolvedExpectedCollector}).`,
    };
  }

  // 6. Strict currency check (must explicitly be BRL)
  const currencyId = String(paymentDetails?.currency_id || "").trim().toUpperCase();
  if (currencyId !== "BRL") {
    return {
      valid: false,
      code: "currency_mismatch",
      reason: `Moeda do pagamento (${currencyId || "ausente"}) inválida; esperado exatamente BRL.`,
    };
  }

  // 7. Strict exact amount check (reject both underpaid and overpaid beyond 1 cent rounding)
  const mpAmount = Number(paymentDetails?.transaction_amount);
  const safeExpected = roundCurrency2(Math.max(0, Number(expectedAmount) || 0));
  if (safeExpected > 0) {
    if (!Number.isFinite(mpAmount) || mpAmount <= 0) {
      return {
        valid: false,
        code: "amount_mismatch",
        reason: `Valor aprovado no Mercado Pago inválido (${paymentDetails?.transaction_amount ?? "ausente"}); esperado ${formatCurrency(safeExpected)}.`,
      };
    }
    const diff = roundCurrency2(mpAmount - safeExpected);
    if (diff < -0.009) {
      return {
        valid: false,
        code: "amount_mismatch",
        reason: `Valor aprovado no Mercado Pago (${formatCurrency(mpAmount)}) é menor que o valor exato esperado (${formatCurrency(safeExpected)}).`,
      };
    }
    if (diff > 0.009) {
      return {
        valid: false,
        code: "amount_overpaid",
        reason: `Valor aprovado no Mercado Pago (${formatCurrency(mpAmount)}) é excedente ao valor exato esperado (${formatCurrency(safeExpected)}).`,
      };
    }
  }

  // 8. Approved status check
  if (String(paymentDetails?.status || "").toLowerCase().trim() !== "approved") {
    return {
      valid: false,
      code: "invalid_status",
      reason: `Status do pagamento no Mercado Pago não está aprovado (${paymentDetails?.status || "desconhecido"}).`,
    };
  }

  return { valid: true };
}

export function verifyMercadoPagoWebhookSignature({
  signatureHeader,
  requestIdHeader,
  dataId,
  secret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim() || "",
  isProduction = isProductionRuntime(),
}: {
  signatureHeader?: string | string[] | null;
  requestIdHeader?: string | string[] | null;
  dataId?: string | number | null;
  secret?: string;
  isProduction?: boolean;
}): {
  enforced: boolean;
  valid: boolean;
  configError?: boolean;
  reason?: string;
} {
  const cleanSecret = String(secret || "").trim();
  if (!cleanSecret) {
    if (isProduction) {
      return {
        enforced: true,
        valid: false,
        configError: true,
        reason: "Erro de configuração: MERCADOPAGO_WEBHOOK_SECRET não está configurado em produção.",
      };
    }
    return {
      enforced: false,
      valid: true,
      reason: "webhook_secret_not_configured",
    };
  }

  const rawSig = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  const rawReqId = Array.isArray(requestIdHeader) ? requestIdHeader[0] : requestIdHeader;
  const sigStr = String(rawSig || "").trim();
  const reqIdStr = String(rawReqId || "").trim();
  const idStr = String(dataId ?? "").trim();

  if (!sigStr || !idStr) {
    return {
      enforced: true,
      valid: false,
      reason: "Cabeçalho x-signature ou ID do evento ausente.",
    };
  }

  const parts = new Map<string, string>();
  for (const segment of sigStr.split(",")) {
    const eqIdx = segment.indexOf("=");
    if (eqIdx === -1) continue;
    const key = segment.slice(0, eqIdx).trim().toLowerCase();
    const val = segment.slice(eqIdx + 1).trim();
    if (key && val) parts.set(key, val);
  }

  const ts = parts.get("ts") || "";
  const v1 = (parts.get("v1") || "").toLowerCase();
  if (!ts || !/^[a-f0-9]{64}$/.test(v1)) {
    return {
      enforced: true,
      valid: false,
      reason: "Formato inválido do cabeçalho x-signature.",
    };
  }

  // Official Mercado Pago manifest format: id:<data.id>;request-id:<x-request-id>;ts:<ts>;
  const normalizedDataId = /^[a-zA-Z0-9]+$/.test(idStr) ? idStr.toLowerCase() : idStr;
  const manifest = `id:${normalizedDataId};${reqIdStr ? `request-id:${reqIdStr};` : ""}ts:${ts};`;
  const computedHex = crypto
    .createHmac("sha256", cleanSecret)
    .update(manifest)
    .digest("hex")
    .toLowerCase();

  const matches = timingSafeHexEquals(computedHex, v1);
  return matches
    ? { enforced: true, valid: true }
    : {
        enforced: true,
        valid: false,
        reason: "Assinatura HMAC do webhook Mercado Pago inválida.",
      };
}

export function getMercadoPagoServerStatus() {
  const mpEnv = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() || "";
  const mpAlias = process.env.MP_ACCESS_TOKEN?.trim() || "";
  const tokenPresent = (mpEnv || mpAlias).length > 0;
  const webhookSecretConfigured = Boolean(process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim());
  const collectorIdConfigured = Boolean(process.env.MERCADOPAGO_COLLECTOR_ID?.trim());
  const production = isProductionRuntime();

  const requiredVars = [
    {
      name: "MERCADOPAGO_ACCESS_TOKEN",
      label: "Token de acesso da API",
      configured: tokenPresent,
      requiredInProduction: true,
      required: true,
    },
    {
      name: "MERCADOPAGO_WEBHOOK_SECRET",
      label: "Segredo de assinatura do webhook",
      configured: webhookSecretConfigured,
      requiredInProduction: true,
      required: production,
    },
    {
      name: "MERCADOPAGO_COLLECTOR_ID",
      label: "ID da conta recebedora",
      configured: collectorIdConfigured,
      requiredInProduction: false,
      required: false,
    },
  ];

  const missingVars = requiredVars
    .filter((v) => !v.configured && (v.required || v.requiredInProduction))
    .map((v) => v.name);

  const pixReady = tokenPresent && (!production || webhookSecretConfigured);

  return {
    configured: tokenPresent,
    tokenPresent,
    webhookSecretConfigured,
    collectorIdConfigured,
    environment: production ? "production" : "development",
    webhookEnforcement: production || webhookSecretConfigured ? "strict" : "dev_warning",
    pixReady,
    requiredVars,
    missingVars,
    envVarName: "MERCADOPAGO_ACCESS_TOKEN",
    missingEnvVar: tokenPresent ? null : "MERCADOPAGO_ACCESS_TOKEN",
  };
}

export interface MercadoPagoTestAdapter {
  createPreference?: (payload: any) => Promise<any>;
  createPayment?: (payload: any) => Promise<any>;
  getPayment?: (params: { id: string }) => Promise<any>;
}

let mpTestAdapter: MercadoPagoTestAdapter | null = null;

/**
 * Test-only hook to simulate Mercado Pago API responses without triggering real charges.
 * Always null in normal runtime.
 */
export function configureMercadoPagoForTests(adapter: MercadoPagoTestAdapter | null): void {
  mpTestAdapter = adapter;
}

async function resolveMpAccessToken(): Promise<string> {
  if (mpTestAdapter) {
    return "TEST_SIMULATED_MP_TOKEN";
  }
  const accessToken =
    process.env.MERCADOPAGO_ACCESS_TOKEN?.trim() ||
    process.env.MP_ACCESS_TOKEN?.trim() ||
    "";
  if (!accessToken) {
    const err = new Error(
      "O token de acesso do Mercado Pago (MERCADOPAGO_ACCESS_TOKEN) não está configurado nas variáveis de ambiente do servidor."
    ) as Error & { code?: string };
    err.code = "MP_NOT_CONFIGURED";
    throw err;
  }
  return accessToken;
}

async function createMpPaymentClient(): Promise<{
  get: (params: { id: string }) => Promise<any>;
  create: (payload: any) => Promise<any>;
}> {
  if (mpTestAdapter) {
    return {
      get: async (params) => {
        if (!mpTestAdapter?.getPayment) {
          throw new Error("Simulated MP getPayment handler not configured.");
        }
        return mpTestAdapter.getPayment(params);
      },
      create: async (payload) => {
        if (!mpTestAdapter?.createPayment) {
          throw new Error("Simulated MP createPayment handler not configured.");
        }
        return mpTestAdapter.createPayment(payload);
      },
    };
  }
  const accessToken = await resolveMpAccessToken();
  const client = new MercadoPagoConfig({ accessToken });
  return new Payment(client) as any;
}

async function createMpPreferenceClient(): Promise<{
  create: (payload: any) => Promise<any>;
}> {
  if (mpTestAdapter) {
    return {
      create: async (payload) => {
        if (!mpTestAdapter?.createPreference) {
          throw new Error("Simulated MP createPreference handler not configured.");
        }
        return mpTestAdapter.createPreference(payload);
      },
    };
  }
  const accessToken = await resolveMpAccessToken();
  const client = new MercadoPagoConfig({ accessToken });
  return new Preference(client) as any;
}

async function settleGiftListItemsAfterPaymentApproval(
  orderDocId: string,
  orderData: Record<string, any>
): Promise<number> {
  const items = Array.isArray(orderData.items) ? orderData.items : [];
  const topLevelCode = String(orderData.giftListCode || "").trim().toUpperCase();
  const topLevelItemId = String(orderData.giftListItemId || "").trim();

  // Group requested gift list settlements by giftListCode
  const byCode = new Map<string, Array<{ itemId?: string; productId?: string; productName?: string }>>();

  if (topLevelCode) {
    const entries = byCode.get(topLevelCode) || [];
    if (topLevelItemId) {
      entries.push({ itemId: topLevelItemId });
    } else if (items.length === 0) {
      entries.push({});
    }
    byCode.set(topLevelCode, entries);
  }

  for (const item of items) {
    const code = String(item?.giftListCode || topLevelCode || "").trim().toUpperCase();
    if (!code) continue;
    const entries = byCode.get(code) || [];
    entries.push({
      itemId: String(item?.giftListItemId || item?.id || "").trim() || undefined,
      productId: String(item?.product_id || item?.productId || item?.id || "").trim() || undefined,
      productName: String(item?.product_name || item?.name || "").trim() || undefined,
    });
    byCode.set(code, entries);
  }

  if (byCode.size === 0) return 0;

  let totalMarked = 0;
  const buyerName = String(orderData.customerName || "Comprador Verificado").trim();
  const nowIso = new Date().toISOString();

  for (const [code, targets] of byCode.entries()) {
    const listRef = dbAdmin.collection("giftLists").doc(code);
    const listSnap = await listRef.get();
    if (!listSnap.exists) continue;
    const listData = (listSnap.data() || {}) as Record<string, any>;
    const listItems = Array.isArray(listData.items) ? listData.items : [];
    if (listItems.length === 0) continue;

    let changed = false;
    const updatedItems = listItems.map((giftItem: any) => {
      const gId = String(giftItem?.id || "").trim();
      const gProdId = String(giftItem?.productId || giftItem?.product_id || "").trim();
      const gName = String(giftItem?.product_name || giftItem?.name || giftItem?.title || "")
        .trim()
        .toLowerCase();

      const matched = targets.some((t) => {
        if (t.itemId && gId && t.itemId === gId) return true;
        if (t.productId && (gId === t.productId || (gProdId && gProdId === t.productId))) return true;
        if (t.productName && gName && t.productName.toLowerCase() === gName) return true;
        return false;
      });

      if (!matched) return giftItem;
      if (giftItem.status === "presenteado" && giftItem.orderId === orderDocId) {
        return giftItem;
      }
      changed = true;
      totalMarked += 1;
      return {
        ...giftItem,
        status: "presenteado",
        giftedBy: buyerName,
        buyerName,
        orderId: orderDocId,
        confirmedAt: nowIso,
        updatedAt: nowIso,
      };
    });

    if (changed) {
      await listRef.update({
        items: updatedItems,
        updatedAt: new Date(),
      });
      await dbAdmin.collection("audit_logs").add({
        module: "Lista de Presentes",
        action: "Presente Confirmado via Pagamento",
        documentId: code,
        description: `Item(ns) da lista #${code} marcados como presenteados após confirmação do pagamento do pedido #${orderData.code || orderDocId}.`,
        companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
        createdAt: new Date(),
      });
    }
  }

  return totalMarked;
}

function resolveOrigin(req: Request): string {
  return resolveServerPublicOrigin(req);
}

function resolveWebhookOrigin(req: Request): string {
  return resolveServerApiOrigin(req);
}

function getOrderProductsSubtotal(orderData: any): number {
  if (typeof orderData?.productsTotal === "number" && orderData.productsTotal > 0) {
    return Number(orderData.productsTotal);
  }
  if (typeof orderData?.subtotal === "number" && orderData.subtotal > 0) {
    return Number(orderData.subtotal);
  }
  const items = Array.isArray(orderData?.items) ? orderData.items : [];
  return Number(
    items
      .reduce((sum: number, item: any) => {
        const price =
          typeof item.current_price === "number"
            ? item.current_price
            : typeof item.retail_price === "number"
              ? item.retail_price
              : 0;
        return sum + (Number(price) || 0) * (Number(item.quantity) || 1);
      }, 0)
      .toFixed(2)
  );
}

async function locateOrderByReference(reference: string) {
  const cleanRef = String(reference || "").replace(/__remaining$/i, "").trim();
  if (!cleanRef) return null;

  const directRef = dbAdmin.collection("orders").doc(cleanRef);
  const directSnap = await directRef.get();
  if (directSnap.exists) {
    return { orderDocId: directSnap.id, orderSnap: directSnap };
  }

  const byCodeSnap = await dbAdmin
    .collection("orders")
    .where("code", "==", cleanRef.toUpperCase())
    .limit(1)
    .get();
  if (!byCodeSnap.empty) {
    return { orderDocId: byCodeSnap.docs[0].id, orderSnap: byCodeSnap.docs[0] };
  }

  return null;
}

/**
 * Idempotently applies an approved Mercado Pago payment (signal, full, consolidated with prior pending balances,
 * or remaining) to Firestore inside a single atomic transaction.
 * Guarantees:
 * - Never settles any pending balance before official Mercado Pago approval
 * - Revalidates each prior order's live balance inside the transaction
 * - Protects against simultaneous/duplicate payments via `payment_settlements/mp_${paymentId}`
 * - Writes deterministic non-duplicated finance entries atomically
 */
export async function applyApprovedMercadoPagoPayment({
  orderDocId,
  paymentDetails,
  sourceLabel,
  expectedTransactionId,
  expectedCollectorId,
}: {
  orderDocId: string;
  paymentDetails: any;
  sourceLabel: "Webhook" | "Retorno";
  expectedTransactionId?: string | number | null;
  expectedCollectorId?: string | null;
}): Promise<{
  alreadyProcessed: boolean;
  divergent?: boolean;
  divergenceCode?: string;
  divergenceReason?: string;
  phase: "signal" | "full" | "remaining";
  updatedOrder: Record<string, any>;
  settledPendingOrders: SettledPendingOrderRecord[];
}> {
  const paymentId = String(expectedTransactionId || paymentDetails.id || "").trim();
  const statusDetail = paymentDetails.status_detail || "accredited";
  const mpAmount = Number(paymentDetails.transaction_amount || 0);
  const extRef = String(paymentDetails.external_reference || "");
  const metaPhase = paymentDetails.metadata?.payment_phase;
  const metaModality = paymentDetails.metadata?.payment_modality;

  let outcomeAlreadyProcessed = false;
  let outcomeDivergent = false;
  let outcomeDivergenceCode: string | undefined;
  let outcomeDivergenceReason: string | undefined;
  let outcomePhase: "signal" | "full" | "remaining" = "full";
  let outcomeOrder: Record<string, any> = {};
  let outcomeSettledPending: SettledPendingOrderRecord[] = [];
  let auditDescription = "";

  const orderRef = dbAdmin.collection("orders").doc(orderDocId);
  const settlementRef = dbAdmin.collection("payment_settlements").doc(`mp_${paymentId}`);
  const reconciliationRef = dbAdmin.collection("payment_reconciliation_pending").doc(`mp_${paymentId}`);

  await dbAdmin.runTransaction(async (transaction) => {
    // 1. All reads MUST happen before any writes in Firestore transactions
    const [settlementSnap, snap] = await Promise.all([
      transaction.get(settlementRef),
      transaction.get(orderRef),
    ]);

    if (!snap.exists) {
      throw new Error(`Pedido '${orderDocId}' não encontrado para confirmação.`);
    }

    const current = snap.data() as any;
    const webhookLogs = Array.isArray(current.webhookLogs) ? current.webhookLogs : [];
    const alreadyProcessed =
      settlementSnap.exists ||
      webhookLogs.some(
        (log: any) => String(log.paymentId) === paymentId && log.approved === true
      );

    if (alreadyProcessed) {
      outcomeAlreadyProcessed = true;
      outcomeOrder = { id: snap.id, ...current };
      outcomeSettledPending = Array.isArray(current.settledPendingOrders)
        ? current.settledPendingOrders
        : [];
      return;
    }

    const total = roundCurrency2(Math.max(0, Number(current.total || 0)));
    const productsTotal = getOrderProductsSubtotal(current);
    const signalBreakdown = calculateSignalBreakdown(productsTotal, total);
    const isLegacyOrder = isLegacySignalOrder(current);

    const isRemainingPhase =
      isLegacyOrder &&
      (metaPhase === "remaining" ||
        extRef.endsWith("__remaining") ||
        current.paymentStatus === "partial" ||
        current.status === "waiting_delivery_release");

    // Signal phase is strictly restricted to pre-existing legacy signal orders.
    const isSignalPhase =
      !isRemainingPhase &&
      isLegacyOrder &&
      (metaPhase === "signal" ||
        metaModality === "signal" ||
        current.paymentModality === "signal");

    const phase: "signal" | "full" | "remaining" = isRemainingPhase
      ? "remaining"
      : isSignalPhase
        ? "signal"
        : "full";
    outcomePhase = phase;

    if ((phase === "remaining" || phase === "full") && current.paymentStatus === "paid") {
      outcomeAlreadyProcessed = true;
      outcomeOrder = { id: snap.id, ...current };
      outcomeSettledPending = Array.isArray(current.settledPendingOrders)
        ? current.settledPendingOrders
        : [];
      return;
    }

    // Gather linked prior pending orders for consolidated full-payment orders
    const rawPendingOrders: PendingOrderBalanceItem[] =
      phase === "full" &&
      current.pendingBalanceSettlementStatus !== "settled" &&
      Array.isArray(current.pendingBalanceOrders)
        ? current.pendingBalanceOrders.filter(
            (p: any) => p && typeof p.orderId === "string" && p.orderId && p.orderId !== orderDocId
          )
        : [];

    const expectedPendingTotal = roundCurrency2(
      rawPendingOrders.reduce((sum, p) => sum + Math.max(0, Number(p.remainingAmount || 0)), 0)
    );

    // Read every prior pending order inside the SAME transaction before any write
    const priorOrderRefsAndSnaps = await Promise.all(
      rawPendingOrders.map(async (item) => {
        const ref = dbAdmin.collection("orders").doc(item.orderId);
        const priorSnap = await transaction.get(ref);
        return { item, ref, priorSnap };
      })
    );

    // Strict server-side validation: reference, currency, exact expected (consolidated) amount, and approved status
    const expectedAmount =
      phase === "remaining"
        ? resolveOrderRemainingAmount(current)
        : phase === "signal"
          ? signalBreakdown.signalValue
          : roundCurrency2(total + expectedPendingTotal);

    const matchCheck = validateMercadoPagoPaymentMatch({
      orderDocId,
      orderCode: current.code || orderDocId,
      expectedAmount,
      paymentDetails,
      orderData: current,
      expectedTransactionId: paymentId,
      expectedCollectorId,
    });

    if (!matchCheck.valid) {
      if (matchCheck.code && DIVERGENT_REVIEW_CODES.has(matchCheck.code)) {
        const now = new Date();
        const nowIso = now.toISOString();
        const currencyId = String(paymentDetails?.currency_id || "").trim().toUpperCase();
        const collectorId = String(paymentDetails?.collector_id ?? "").trim();
        const resolvedExpCollector = String(
          expectedCollectorId ??
            process.env.MERCADOPAGO_COLLECTOR_ID?.trim() ??
            current.mpCollectorId ??
            ""
        ).trim();

        transaction.set(settlementRef, {
          paymentId,
          orderId: orderDocId,
          status: "divergent_pending_review",
          code: matchCheck.code,
          amount: roundCurrency2(Number.isFinite(mpAmount) ? mpAmount : 0),
          expectedAmount: roundCurrency2(expectedAmount),
          currencyId: currencyId || "missing",
          collectorId: collectorId || "missing",
          reason: matchCheck.reason,
          source: sourceLabel,
          createdAt: nowIso,
        });

        transaction.set(reconciliationRef, {
          paymentId,
          orderId: orderDocId,
          orderCode: String(current.code || orderDocId),
          companyId: current.companyId || OFFICIAL_COMPANY_ID,
          status: "pending_review",
          divergenceType: matchCheck.code,
          amountPaid: roundCurrency2(Number.isFinite(mpAmount) ? mpAmount : 0),
          expectedAmount: roundCurrency2(expectedAmount),
          difference: roundCurrency2((Number.isFinite(mpAmount) ? mpAmount : 0) - expectedAmount),
          currencyId: currencyId || "missing",
          collectorId: collectorId || "missing",
          expectedCollectorId: resolvedExpCollector || null,
          preferenceId: String(paymentDetails?.preference_id || ""),
          paymentMethodId: String(paymentDetails?.payment_method_id || ""),
          reason: matchCheck.reason,
          source: sourceLabel,
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        const updatedWebhookLogs = [
          ...webhookLogs,
          {
            paymentId,
            action: "divergent_payment_recorded",
            statusDetail: matchCheck.code,
            reason: matchCheck.reason,
            amount: roundCurrency2(Number.isFinite(mpAmount) ? mpAmount : 0),
            receivedAt: nowIso,
            approved: false,
            pendingReconciliation: true,
            source: sourceLabel,
          },
        ];

        const divergentAlert = {
          paymentId,
          amount: roundCurrency2(Number.isFinite(mpAmount) ? mpAmount : 0),
          expectedAmount: roundCurrency2(expectedAmount),
          difference: roundCurrency2((Number.isFinite(mpAmount) ? mpAmount : 0) - expectedAmount),
          code: matchCheck.code,
          preferenceId: String(paymentDetails?.preference_id || ""),
          collectorId: collectorId || "",
          currencyId: currencyId || "",
          reason: matchCheck.reason,
          receivedAt: nowIso,
        };

        const patch = {
          webhookLogs: updatedWebhookLogs,
          hasDivergentPayment: true,
          divergentPaymentAlert: divergentAlert,
          mpLastPaymentStatus: "approved_divergent",
          mpLastPaymentDetail: matchCheck.code,
          updatedAt: now,
        };

        transaction.set(orderRef, patch, { merge: true });

        outcomeAlreadyProcessed = false;
        outcomeDivergent = true;
        outcomeDivergenceCode = matchCheck.code;
        outcomeDivergenceReason = matchCheck.reason;
        outcomeOrder = { id: snap.id, ...current, ...patch };
        outcomeSettledPending = [];
        auditDescription = `Pagamento #${paymentId} registrado para conferência financeira (${matchCheck.code}): ${matchCheck.reason}`;
        return;
      }

      throw new PaymentValidationError(
        matchCheck.reason || "Pagamento não passou na validação de integridade do pedido.",
        matchCheck.code || "payment_validation_error",
        400
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const dateStr = nowIso.split("T")[0];
    const timeStr = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const currentOrderCode = String(current.code || orderDocId);
    const existingPayments = Array.isArray(current.payments) ? [...current.payments] : [];
    const existingTimeline = Array.isArray(current.timeline) ? [...current.timeline] : [];
    const existingHistory = Array.isArray(current.history) ? [...current.history] : [];

    // 2. Settle prior pending orders atomically (revalidating live balances inside TX)
    const settledRecords: SettledPendingOrderRecord[] = [];
    let totalSettledPendingAmount = 0;
    let hadConcurrentConflict = false;

    const releasablePendingStatuses = new Set([
      "waiting_delivery_release",
      "ready",
      "waiting_remaining",
      "packaging",
    ]);
    const preProductionPendingStatuses = new Set([
      "waiting_payment",
      "waiting_deposit",
      "pending",
    ]);

    for (const { item, ref, priorSnap } of priorOrderRefsAndSnaps) {
      if (!priorSnap.exists) {
        hadConcurrentConflict = true;
        settledRecords.push({
          orderId: item.orderId,
          code: item.code,
          settledAmount: 0,
          previousPaidAmount: item.paidAmount,
          newPaidAmount: item.paidAmount,
          originalTotal: item.originalTotal,
          alreadySettledConcurrently: true,
        });
        continue;
      }

      const priorData = { id: priorSnap.id, ...(priorSnap.data() as any) };
      const liveEval = calculateOrderOpenBalance(priorData);

      if (!liveEval.isEligible || liveEval.remainingAmount <= 0.01) {
        // Prior order was already settled concurrently — do NOT double-settle or duplicate revenue
        hadConcurrentConflict = true;
        settledRecords.push({
          orderId: priorSnap.id,
          code: String(priorData.code || item.code),
          settledAmount: 0,
          previousPaidAmount: liveEval.paidAmount,
          newPaidAmount: liveEval.paidAmount,
          originalTotal: liveEval.total || item.originalTotal,
          alreadySettledConcurrently: true,
        });
        continue;
      }

      const settledAmt = liveEval.remainingAmount;
      const newPriorPaid = roundCurrency2(Math.min(liveEval.total, liveEval.paidAmount + settledAmt));
      const priorCode = String(priorData.code || item.code);
      const priorStatusLower = String(priorData.status || "").toLowerCase();

      let nextPriorStatus = priorData.status || "paid";
      if (releasablePendingStatuses.has(priorStatusLower)) {
        nextPriorStatus = "delivery";
      } else if (preProductionPendingStatuses.has(priorStatusLower)) {
        nextPriorStatus = "waiting_production";
      }

      const priorPayments = Array.isArray(priorData.payments) ? [...priorData.payments] : [];
      const priorTimeline = Array.isArray(priorData.timeline) ? [...priorData.timeline] : [];
      const priorHistory = Array.isArray(priorData.history) ? [...priorData.history] : [];

      const priorPaymentNote = `Quitação consolidada via Pedido #${currentOrderCode} (Mercado Pago #${paymentId})`;
      priorPayments.push({
        id: `mp_${paymentId}_consolidated`,
        date: dateStr,
        amount: settledAmt,
        method: "mercadopago",
        notes: priorPaymentNote,
      });

      const priorTimelineDesc = `Saldo pendente de ${formatCurrency(settledAmt)} quitado automaticamente no pagamento consolidado do Pedido #${currentOrderCode} (MP #${paymentId})`;
      priorTimeline.push({
        id: `mp_tl_settle_${paymentId}_${priorSnap.id}`,
        date: dateStr,
        time: timeStr,
        description: priorTimelineDesc,
        user: "Mercado Pago",
        timestamp: Date.now(),
      });

      priorHistory.push({
        status: nextPriorStatus,
        timestamp: now,
        updatedBy: "Mercado Pago",
        notes: priorTimelineDesc,
      });

      transaction.update(ref, {
        paymentStatus: "paid",
        paidAmount: newPriorPaid,
        remainingValue: 0,
        remainingAmount: 0,
        status: nextPriorStatus,
        payments: priorPayments,
        timeline: priorTimeline,
        history: priorHistory,
        settledByOrderId: orderDocId,
        settledByOrderCode: currentOrderCode,
        settledByMpPaymentId: paymentId,
        settledAt: nowIso,
        updatedAt: now,
      });

      // Deterministic finance record for this prior order's debt settlement (no duplicate revenue)
      const priorFinanceRef = dbAdmin
        .collection("finance")
        .doc(`mp_${paymentId}_pending_${priorSnap.id}`);
      transaction.set(priorFinanceRef, {
        type: "revenue",
        category: "Quitação de Pendência",
        description: `Quitação de saldo pendente - Pedido #${priorCode} (via Pedido #${currentOrderCode})`,
        value: settledAmt,
        date: dateStr,
        status: "paid",
        paymentMethod: "mercadopago",
        companyId: priorData.companyId || current.companyId || OFFICIAL_COMPANY_ID,
        orderId: priorSnap.id,
        consolidatedOrderId: orderDocId,
        mpPaymentId: paymentId,
        createdAt: now,
      });

      totalSettledPendingAmount = roundCurrency2(totalSettledPendingAmount + settledAmt);
      settledRecords.push({
        orderId: priorSnap.id,
        code: priorCode,
        settledAmount: settledAmt,
        previousPaidAmount: liveEval.paidAmount,
        newPaidAmount: newPriorPaid,
        originalTotal: liveEval.total,
        alreadySettledConcurrently: false,
      });
    }

    // 3. Apply payment to the current order
    let paidIncrement = 0;
    let nextPaidAmount = total;
    let nextRemainingValue = 0;
    let nextPaymentStatus: "partial" | "paid" = "paid";
    let nextStatus = current.status;
    let financeCategory = "Venda de Produto";
    let financeDesc = "";
    let timelineDesc = "";

    const settledCodesSummary = settledRecords
      .filter((r) => !r.alreadySettledConcurrently && r.settledAmount > 0)
      .map((r) => `#${r.code} (${formatCurrency(r.settledAmount)})`)
      .join(", ");

    if (phase === "signal") {
      paidIncrement = mpAmount > 0 ? Math.min(mpAmount, total) : signalBreakdown.signalValue;
      if (Math.abs(paidIncrement - signalBreakdown.signalValue) < 0.05) {
        paidIncrement = signalBreakdown.signalValue;
      }
      nextPaidAmount = roundCurrency2(paidIncrement);
      nextRemainingValue = roundCurrency2(Math.max(0, total - nextPaidAmount));
      nextPaymentStatus = nextRemainingValue <= 0.009 ? "paid" : "partial";
      nextStatus = "waiting_production";
      financeCategory = "Sinal de Pedido";
      financeDesc = `Sinal via Mercado Pago - Pedido #${currentOrderCode}`;
      timelineDesc = `Sinal de ${formatCurrency(nextPaidAmount)} pago via Mercado Pago — pedido liberado para produção`;
      auditDescription = `Sinal aprovado (${sourceLabel} MP). ID: ${paymentId}. Valor: ${formatCurrency(nextPaidAmount)}. Saldo restante: ${formatCurrency(nextRemainingValue)}.`;
    } else if (phase === "remaining") {
      const previousPaid = resolveOrderPaidAmount(current);
      const expectedRemaining = resolveOrderRemainingAmount(current);
      paidIncrement = mpAmount > 0 ? mpAmount : expectedRemaining;
      if (expectedRemaining > 0 && Math.abs(paidIncrement - expectedRemaining) < 0.05) {
        paidIncrement = expectedRemaining;
      }
      nextPaidAmount = roundCurrency2(Math.max(total, previousPaid + paidIncrement));
      nextRemainingValue = 0;
      nextPaymentStatus = "paid";
      const releasableStatuses = [
        "waiting_delivery_release",
        "ready",
        "waiting_remaining",
        "waiting_payment",
        "waiting_deposit",
        "packaging",
      ];
      nextStatus = releasableStatuses.includes(String(current.status || "").toLowerCase())
        ? "delivery"
        : current.status || "delivery";
      financeCategory = "Quitação de Parcela";
      financeDesc = `Pagamento restante via Mercado Pago - Pedido #${currentOrderCode}`;
      timelineDesc = `Saldo restante de ${formatCurrency(paidIncrement)} quitado via Mercado Pago — status atualizado para À Caminho`;
      auditDescription = `Pagamento restante aprovado (${sourceLabel} MP). ID: ${paymentId}. Valor: ${formatCurrency(paidIncrement)}. Pedido movido para À Caminho.`;
    } else {
      // Full payment for the current order: revenue & paidAmount recorded on THIS order equal ONLY `total`
      // while prior order settlements are recorded separately on each prior order & finance doc (zero duplication)
      paidIncrement = total;
      nextPaidAmount = total;
      nextRemainingValue = 0;
      nextPaymentStatus = "paid";
      nextStatus = "waiting_production";
      financeCategory = "Venda de Produto";
      financeDesc = settledCodesSummary
        ? `Pagamento integral via Mercado Pago - Pedido #${currentOrderCode} (consolidado c/ pendências: ${settledCodesSummary})`
        : `Pagamento integral via Mercado Pago - Pedido #${currentOrderCode}`;
      timelineDesc = settledCodesSummary
        ? `Pagamento consolidado de ${formatCurrency(roundCurrency2(total + totalSettledPendingAmount))} aprovado via Mercado Pago (compra atual: ${formatCurrency(total)} + pendências quitadas: ${settledCodesSummary}) — pedido liberado para produção`
        : `Pagamento integral de ${formatCurrency(nextPaidAmount)} aprovado via Mercado Pago — pedido liberado para produção`;
      auditDescription = settledCodesSummary
        ? `Pagamento consolidado aprovado (${sourceLabel} MP). ID: ${paymentId}. Pedido atual: ${formatCurrency(total)}. Pendências quitadas: ${settledCodesSummary} (total MP: ${formatCurrency(mpAmount)}).${hadConcurrentConflict ? " ATENÇÃO: uma ou mais pendências já haviam sido quitadas concorrentemente." : ""}`
        : `Pagamento completo aprovado (${sourceLabel} MP). ID: ${paymentId}. Valor: ${formatCurrency(nextPaidAmount)}.`;
    }

    existingPayments.push({
      id: `mp_${paymentId}`,
      date: dateStr,
      amount: roundCurrency2(paidIncrement),
      method: "mercadopago",
      notes:
        phase === "signal"
          ? `Sinal Mercado Pago #${paymentId}`
          : phase === "remaining"
            ? `Saldo restante Mercado Pago #${paymentId}`
            : settledCodesSummary
              ? `Pagamento integral Mercado Pago #${paymentId} (consolidado com quitação de ${settledCodesSummary})`
              : `Pagamento integral Mercado Pago #${paymentId}`,
    });

    existingTimeline.push({
      id: `mp_tl_${paymentId}_${Date.now()}`,
      date: dateStr,
      time: timeStr,
      description: timelineDesc,
      user: "Mercado Pago",
      timestamp: Date.now(),
    });

    existingHistory.push({
      status: nextStatus,
      timestamp: now,
      updatedBy: "Mercado Pago",
      notes: timelineDesc,
    });

    const existingProdHistory = Array.isArray(current.productionStatusHistory)
      ? [...current.productionStatusHistory]
      : [];
    const shouldReleaseProduction = nextStatus === "waiting_production";
    if (shouldReleaseProduction) {
      existingProdHistory.push({
        stage: "aguardando_producao",
        timestamp: nowIso,
        userId: "Mercado Pago",
        note: timelineDesc,
      });
    }

    const isPickupOrder =
      current.deliveryType === "retirada" || current.deliveryType === "pickup";
    const hasResolvedLeadDays =
      !current.productionLeadTimePending &&
      typeof current.estimatedProductionDays === "number" &&
      Number.isFinite(current.estimatedProductionDays) &&
      current.estimatedProductionDays >= 0;
    const computedCompletionDate =
      shouldReleaseProduction && hasResolvedLeadDays
        ? addProductionBusinessDaysISO(dateStr, current.estimatedProductionDays)
        : "";

    const nextSettlementStatus =
      settledRecords.length > 0
        ? hadConcurrentConflict
          ? "partial_conflict"
          : "settled"
        : current.pendingBalanceSettlementStatus || "none";

    const updatePayload: Record<string, any> = {
      paymentStatus: nextPaymentStatus,
      paymentModality:
        phase === "remaining"
          ? current.paymentModality || "signal"
          : phase === "signal"
            ? "signal"
            : "full",
      paymentMode:
        phase === "signal" || (phase === "remaining" && current.paymentModality === "signal")
          ? "planned"
          : "full",
      hasSignal: phase === "full" ? false : phase === "signal" || Boolean(current.hasSignal),
      signalValue:
        phase === "full"
          ? 0
          : phase === "signal"
            ? nextPaidAmount
            : Number(current.signalValue || 0),
      productsTotal,
      paidAmount: nextPaidAmount,
      remainingValue: nextRemainingValue,
      remainingAmount: nextRemainingValue,
      pendingBalanceSettlementStatus: nextSettlementStatus,
      ...(settledRecords.length > 0
        ? {
            pendingBalanceSettledAt: nowIso,
            pendingBalanceSettledPaymentId: paymentId,
            settledPendingOrders: settledRecords,
          }
        : {}),
      status: nextStatus,
      ...(shouldReleaseProduction
        ? {
            productionStage: "aguardando_producao",
            productionStatusUpdatedAt: nowIso,
            productionStatusHistory: existingProdHistory,
            deliveryStatus: current.deliveryStatus || "pendente",
            productionStartDate: current.productionStartDate || dateStr,
            ...(computedCompletionDate && !current.estimatedCompletionDate
              ? { estimatedCompletionDate: computedCompletionDate }
              : {}),
            ...(computedCompletionDate && !isPickupOrder && !current.productionLeadTimeCustom
              ? { deliveryDate: computedCompletionDate }
              : {}),
          }
        : {}),
      mpPaymentId: phase === "remaining" ? current.mpPaymentId || paymentId : paymentId,
      mpLastPaymentStatus: "approved",
      mpLastPaymentDetail: statusDetail,
      ...(current.mpPixPaymentId ? { mpPixStatus: "approved" } : {}),
      ...(phase === "remaining" ? { mpRemainingPaymentId: paymentId } : {}),
      payments: existingPayments,
      timeline: existingTimeline,
      history: existingHistory,
      updatedAt: now,
      webhookLogs: FieldValue.arrayUnion({
        paymentId,
        phase,
        action: "approved",
        statusDetail,
        amount: mpAmount > 0 ? mpAmount : roundCurrency2(paidIncrement + totalSettledPendingAmount),
        currentOrderAmount: paidIncrement,
        settledPendingAmount: totalSettledPendingAmount,
        settledOrderIds: settledRecords.map((r) => r.orderId),
        receivedAt: nowIso,
        approved: true,
        source: sourceLabel,
      }),
    };

    // Write global idempotency settlement record + current order + deterministic finance record atomically
    transaction.set(settlementRef, {
      paymentId,
      orderDocId,
      orderCode: currentOrderCode,
      phase,
      mpAmount,
      currentOrderAmount: paidIncrement,
      settledPendingAmount: totalSettledPendingAmount,
      settledOrderIds: settledRecords.map((r) => r.orderId),
      hadConcurrentConflict,
      source: sourceLabel,
      createdAt: now,
    });

    transaction.update(orderRef, updatePayload);

    const currentFinanceRef = dbAdmin
      .collection("finance")
      .doc(`mp_${paymentId}_order_${orderDocId}`);
    transaction.set(currentFinanceRef, {
      type: "revenue",
      category: financeCategory,
      description: financeDesc,
      value: roundCurrency2(paidIncrement),
      date: dateStr,
      status: "paid",
      paymentMethod: "mercadopago",
      companyId: current.companyId || OFFICIAL_COMPANY_ID,
      orderId: orderDocId,
      mpPaymentId: paymentId,
      createdAt: now,
    });

    outcomeOrder = { id: snap.id, ...current, ...updatePayload };
    outcomeSettledPending = settledRecords;
  });

  if (outcomeDivergent) {
    await dbAdmin.collection("audit_logs").add({
      module: "Financeiro",
      action: "Pendência de Conferência Financeira",
      documentId: orderDocId,
      description: auditDescription,
      companyId: outcomeOrder.companyId || OFFICIAL_COMPANY_ID,
      createdAt: new Date(),
    });
  } else if (!outcomeAlreadyProcessed) {
    // Centralized stock reservation integration (idempotent — prevents double reservations/deductions)
    if (["waiting_production", "production"].includes(String(outcomeOrder.status || ""))) {
      try {
        const stockOutcome = await reserveOrderStockTx(orderDocId, {
          userId: "Mercado Pago",
          fallbackOrderData: outcomeOrder,
        });
        if (stockOutcome?.lowStockAlerts?.length) {
          console.warn(
            `[paymentController] Stock shortage alerts after MP approval for order ${orderDocId}:`,
            stockOutcome.lowStockAlerts
          );
        }
      } catch (stockErr: any) {
        console.error(
          `[paymentController] Stock reservation error after MP approval for order ${orderDocId}:`,
          stockErr?.message || stockErr
        );
        await dbAdmin.collection("audit_logs").add({
          module: "Estoque",
          action: "Alerta de Reserva Pós-Pagamento",
          documentId: orderDocId,
          description: `Pagamento aprovado (#${paymentId}), porém ocorreu erro ao reservar estoque automaticamente: ${stockErr?.message || "Erro desconhecido"}.`,
          companyId: outcomeOrder.companyId || OFFICIAL_COMPANY_ID,
          createdAt: new Date(),
        });
      }
    }

    // Recompute customer's live pendingBalance field after settlement
    if (outcomeOrder.customerCpfCnpj || outcomeOrder.customerId || outcomeOrder.pendingBalanceCustomerId) {
      await syncCustomerPendingBalanceAfterSettlement({
        customerId: outcomeOrder.customerId || outcomeOrder.pendingBalanceCustomerId,
        cpfCnpj: outcomeOrder.customerCpfCnpj,
      });
    }

    // Settle linked gift list items idempotently after confirmed payment
    try {
      await settleGiftListItemsAfterPaymentApproval(orderDocId, outcomeOrder);
    } catch (giftErr: any) {
      console.warn(
        `[paymentController] Non-blocking gift list settlement warning for order ${orderDocId}:`,
        giftErr?.message || giftErr
      );
    }

    await dbAdmin.collection("audit_logs").add({
      module: "Pedidos",
      action: `${sourceLabel} Mercado Pago (Aprovado)`,
      documentId: orderDocId,
      description: auditDescription,
      companyId: outcomeOrder.companyId || OFFICIAL_COMPANY_ID,
      createdAt: new Date(),
    });

    const adminOrderUrl = buildAdminOrderUrl(String(outcomeOrder.code || orderDocId));
    void dispatchTelegramMessage({
      type: "payment_confirmed",
      source: "payment_webhook",
      logToFirestore: true,
      dedupKey: `payment_confirmed_${orderDocId}_${paymentId}`,
      message: [
        "💰 PAGAMENTO CONFIRMADO",
        "",
        `Pedido: #${outcomeOrder.code || orderDocId}`,
        `Cliente: ${outcomeOrder.customerName || "Não informado"}`,
        `Valor: ${formatCurrency(outcomeOrder.total || 0)}`,
        `Forma: ${resolvePaymentMethodLabelPT(outcomeOrder.paymentMethod || "mercadopago", "Mercado Pago")}`,
        "",
        `Abrir Pedido: ${adminOrderUrl}`,
      ].join("\n"),
    }).catch((err) => {
      console.warn("[paymentController] Non-blocking Telegram notification error:", (err as any)?.message || err);
    });
  }

  return {
    alreadyProcessed: outcomeAlreadyProcessed,
    divergent: outcomeDivergent,
    divergenceCode: outcomeDivergenceCode,
    divergenceReason: outcomeDivergenceReason,
    phase: outcomePhase,
    updatedOrder: outcomeOrder,
    settledPendingOrders: outcomeSettledPending,
  };
}

export const paymentController = {
  /**
   * POST /api/payment/create-preference
   * Creates a Mercado Pago preference for Signal, Full Payment, or Remaining Balance.
   */
  createPreference: async (req: Request, res: Response): Promise<void> => {
    try {
      console.log("[paymentController.createPreference] Request:", {
        orderId: req.body?.orderId,
        paymentModality: req.body?.paymentModality,
        paymentPhase: req.body?.paymentPhase,
      });
      const {
        orderId,
        paymentModality: requestedModality,
        paymentPhase: requestedPhase,
        forceNewPreference = false,
      } = req.body;

      if (!orderId || typeof orderId !== "string") {
        res.status(400).json({
          success: false,
          error: "O ID do pedido é obrigatório e deve ser uma string.",
        });
        return;
      }

      const located = await locateOrderByReference(orderId);
      if (!located) {
        if (await isRequestVerifiedAdmin(req)) {
          res.status(404).json({
            success: false,
            error: `Pedido com o ID '${orderId}' não foi encontrado no sistema.`,
          });
          return;
        }
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade para realizar o pagamento.",
        });
        return;
      }

      const { orderDocId, orderSnap } = located;
      const orderData = orderSnap.data() as Order & Record<string, any>;

      const isLegacyOrder = isLegacySignalOrder(orderData);
      const isRemainingPhase =
        isLegacyOrder &&
        (requestedPhase === "remaining" ||
          (orderData.paymentStatus === "partial" && requestedPhase !== "initial"));

      const access = await resolveOrderAccess(req, orderDocId, orderData, {
        allowCheckoutToken: true,
        allowReviewToken: true,
        allowRemainingSlug: isRemainingPhase,
      });

      if (!access.authorized || !access.role) {
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade para realizar o pagamento.",
        });
        return;
      }

      if (orderData.paymentStatus === "paid") {
        res.status(400).json({
          success: false,
          error: "Este pedido já está com o pagamento integral confirmado.",
        });
        return;
      }

      if (!orderData.items || orderData.items.length === 0) {
        res.status(400).json({
          success: false,
          error: "O pedido associado não possui itens válidos para pagamento.",
        });
        return;
      }

      const totalValue = Number(orderData.total || 0);
      if (totalValue <= 0) {
        res.status(400).json({
          success: false,
          error: "O valor total do pedido deve ser maior que zero.",
        });
        return;
      }

      // Official rule: reject ALL new signal/deposit preference requests (legacy orders settle remaining balance in full)
      if (requestedModality === "signal" || requestedPhase === "signal") {
        res.status(400).json({
          success: false,
          error:
            "A opção de sinal ou pagamento parcial não está disponível. O pagamento corresponde a 100% do valor pendente via Mercado Pago.",
        });
        return;
      }

      const productsTotal = getOrderProductsSubtotal(orderData);
      const safeOrigin = resolveOrigin(req);
      const encodedOrderId = encodeURIComponent(orderDocId);
      const orderCode = orderData.code || orderDocId;

      // Guard against concurrent double-clicks / simultaneous preference creation for the same order
      const lockKey = `${orderDocId}:${isRemainingPhase ? "remaining" : "full"}`;
      if (inFlightPreferenceLocks.has(lockKey)) {
        res.status(409).json({
          success: false,
          code: "PAYMENT_IN_PROGRESS",
          error: "Já existe uma solicitação de pagamento em andamento para este pedido. Aguarde alguns instantes.",
        });
        return;
      }

      let releaseLock: () => void = () => {};
      const lockPromise = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      inFlightPreferenceLocks.set(lockKey, lockPromise);

      try {
        let chargeAmount = 0;
        let currentOrderTotal = roundCurrency2(totalValue);
        let pendingBalanceAmount = 0;
        let pendingBalanceOrders: PendingOrderBalanceItem[] = [];
        let pendingBalancesChanged = false;
        let preferenceItems: any[] = [];
        let externalReference = orderCode;
        let backUrls: { success: string; failure: string; pending: string };
        let effectivePhase: "full" | "remaining" = "full";
        let orderUpdatePatch: Record<string, any> = {};

        if (isRemainingPhase) {
          const remainingValue = resolveOrderRemainingAmount(orderData);
          if (remainingValue <= 0) {
            res.status(400).json({
              success: false,
              error: "Este pedido já está com o pagamento integral quitado.",
            });
            return;
          }

          effectivePhase = "remaining";
          chargeAmount = roundCurrency2(remainingValue);
          externalReference = `${orderCode}__remaining`;
          preferenceItems = [
            {
              id: `${orderCode}_remaining`,
              title: `Saldo Restante - Pedido #${orderCode}`,
              quantity: 1,
              unit_price: chargeAmount,
              currency_id: "BRL",
            },
          ];

          const rawStoredSlug =
            typeof orderData.remainingPaymentSlug === "string"
              ? orderData.remainingPaymentSlug.trim()
              : "";
          const slug = isValidSecureRemainingSlug(orderDocId, orderData, rawStoredSlug)
            ? rawStoredSlug
            : generateSecureRemainingPaymentSlug(orderCode);
          if (slug !== rawStoredSlug) {
            orderUpdatePatch.remainingPaymentSlug = slug;
            orderUpdatePatch.remainingPaymentUrl = `/pagamento-restante/${slug}`;
          }
          const encodedSlug = encodeURIComponent(slug);
          backUrls = {
            success: `${safeOrigin}/pagamento-restante/${encodedSlug}?payment_status=approved&order_id=${encodedOrderId}`,
            failure: `${safeOrigin}/pagamento-restante/${encodedSlug}?payment_status=failed&order_id=${encodedOrderId}`,
            pending: `${safeOrigin}/pagamento-restante/${encodedSlug}?payment_status=pending&order_id=${encodedOrderId}`,
          };
        } else {
          effectivePhase = "full";

          // Live server-side revalidation of all prior pending balances right before generating MP charge
          const requestedOwnershipToken =
            typeof req.body?.ownershipVerificationToken === "string"
              ? req.body.ownershipVerificationToken.trim().slice(0, 1024)
              : "";
          const boundOrderCustomerId =
            typeof orderData.customerId === "string" && orderData.customerId.trim()
              ? orderData.customerId.trim()
              : null;
          const paymentVerifiedCaller = access.role === "customer_owner" ? access.caller || null : null;
          let strongOwnershipVerified = orderData.pendingBalanceOwnershipConfirmed === true;
          if (!strongOwnershipVerified && orderData.customerCpfCnpj) {
            const preCheck = await resolveCustomerPendingBalancesFromDb({
              cpfCnpj: orderData.customerCpfCnpj,
              name: orderData.customerName,
              contact: orderData.contact,
              currentOrderId: orderDocId,
              currentOrderCode: orderCode,
              strongOwnershipVerified: false,
              trustedCustomerId: boundOrderCustomerId,
              verifiedCaller: paymentVerifiedCaller,
            });
            if (preCheck.hasPendingBalances) {
              const proof = await verifyStrongOwnershipForRequest({
                req,
                cpfCnpj: orderData.customerCpfCnpj,
                ownershipVerificationToken: requestedOwnershipToken,
                registeredEmails: preCheck.registeredEmails || [],
                registeredAuthUids: preCheck.registeredAuthUids || [],
                matchedCustomerId: preCheck.matchedCustomerId,
              });
              if (proof.verified) {
                strongOwnershipVerified = true;
              }
            }
          }

          const revalidated = await revalidateOrderPendingBalances(orderDocId, orderData, {
            strongOwnershipVerified,
            verifiedCaller: paymentVerifiedCaller,
          });
          if (revalidated.requiresOwnershipVerification && !(await isRequestVerifiedAdmin(req))) {
            res.status(403).json({
              success: false,
              code: "OWNERSHIP_VERIFICATION_REQUIRED",
              error:
                "Confirme sua titularidade (conta autenticada vinculada ou código/link enviado ao contato previamente cadastrado) antes de gerar o pagamento com pendências em aberto.",
            });
            return;
          }
          if (
            revalidated.requiresAdminDepartmentReview &&
            Array.isArray(revalidated.possibleLegacyMatches) &&
            revalidated.possibleLegacyMatches.length > 0
          ) {
            try {
              const flag = await persistLegacyMatchReviewAlert({
                companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
                checkoutOrderId: orderDocId,
                checkoutOrderCode: orderCode,
                checkoutCustomerName: String(orderData.customerName || "").trim(),
                checkoutCustomerCpfCnpj: String(orderData.customerCpfCnpj || "").trim(),
                checkoutCustomerPhone: String(orderData.contact || "").trim(),
                legacyMatches: revalidated.possibleLegacyMatches,
              });
              if (flag) {
                orderUpdatePatch.possibleLegacyMatchAlert = flag;
              }
            } catch (alertErr) {
              console.warn("[paymentController.createPreference] Non-blocking ambiguous CNPJ alert error:", alertErr);
            }
          }
          currentOrderTotal = revalidated.currentOrderTotal;
          pendingBalanceAmount = revalidated.pendingBalanceAmount;
          pendingBalanceOrders = revalidated.pendingBalanceOrders;
          pendingBalancesChanged = revalidated.changed;
          chargeAmount = revalidated.consolidatedTotal;

          externalReference = orderCode;
          if (pendingBalanceAmount > 0 && pendingBalanceOrders.length > 0) {
            const pendingCodesLabel = pendingBalanceOrders.map((p) => `#${p.code}`).join(", ");
            preferenceItems = [
              {
                id: `${orderCode}_current`,
                title: `Pedido #${orderCode} - Compra Atual`,
                quantity: 1,
                unit_price: currentOrderTotal,
                currency_id: "BRL",
              },
              {
                id: `${orderCode}_pending`,
                title: `Pendências Anteriores (${pendingCodesLabel})`.slice(0, 250),
                quantity: 1,
                unit_price: pendingBalanceAmount,
                currency_id: "BRL",
              },
            ];
          } else {
            preferenceItems = [
              {
                id: `${orderCode}_full`,
                title: `Pedido #${orderCode} - Pagamento Integral`,
                quantity: 1,
                unit_price: chargeAmount,
                currency_id: "BRL",
              },
            ];
          }

          orderUpdatePatch = {
            paymentModality: "full",
            paymentMode: "full",
            hasSignal: false,
            signalValue: 0,
            productsTotal,
            fullPaymentConditionAccepted: true,
            remainingValue: currentOrderTotal,
            remainingAmount: currentOrderTotal,
            pendingBalanceAmount,
            pendingBalanceOrders,
            consolidatedTotal: chargeAmount,
            pendingBalanceOwnershipConfirmed: revalidated.ownershipConfirmed,
            pendingBalanceSettlementStatus: pendingBalanceAmount > 0 ? "pending" : "none",
            ...(revalidated.matchedCustomerId
              ? { pendingBalanceCustomerId: revalidated.matchedCustomerId }
              : {}),
            ...(revalidated.matchedCustomerName
              ? { pendingBalanceCustomerName: revalidated.matchedCustomerName }
              : {}),
          };

          let checkoutTokenForBackUrl = access.checkoutToken || "";
          if (!checkoutTokenForBackUrl) {
            const suppliedToken = extractCheckoutTokenFromRequest(req);
            if (
              isValidCheckoutTokenFormat(suppliedToken) &&
              typeof orderData.checkoutTokenHash === "string" &&
              orderData.checkoutTokenHash.length === 64 &&
              timingSafeHexEquals(hashCheckoutToken(suppliedToken), orderData.checkoutTokenHash)
            ) {
              checkoutTokenForBackUrl = suppliedToken.trim().toLowerCase();
            }
          }

          const reviewTokenForBackUrl =
            access.role === "review_token" ? extractReviewTokenFromRequest(req) : "";

          if (access.role === "review_token" && reviewTokenForBackUrl) {
            const encodedCode = encodeURIComponent(orderCode);
            const encodedReviewToken = encodeURIComponent(reviewTokenForBackUrl);
            backUrls = {
              success: `${safeOrigin}/conferir-pedido/${encodedCode}?t=${encodedReviewToken}&payment_status=approved&order_id=${encodedOrderId}`,
              failure: `${safeOrigin}/conferir-pedido/${encodedCode}?t=${encodedReviewToken}&payment_status=rejected&order_id=${encodedOrderId}`,
              pending: `${safeOrigin}/conferir-pedido/${encodedCode}?t=${encodedReviewToken}&payment_status=pending&order_id=${encodedOrderId}`,
            };
          } else {
            const tokenSuffix = checkoutTokenForBackUrl
              ? `&t=${encodeURIComponent(checkoutTokenForBackUrl)}`
              : "";
            backUrls = {
              success: `${safeOrigin}/checkout/${encodedOrderId}?payment_status=approved&order_id=${encodedOrderId}${tokenSuffix}`,
              failure: `${safeOrigin}/checkout/${encodedOrderId}?payment_status=rejected&order_id=${encodedOrderId}${tokenSuffix}`,
              pending: `${safeOrigin}/checkout/${encodedOrderId}?payment_status=pending&order_id=${encodedOrderId}${tokenSuffix}`,
            };
          }
        }

        const backUrlSignature = hashLookupValue(backUrls.success);

        // Reuse active Mercado Pago preference ONLY if order, phase, live pending balances, backUrl context, and amount match identically
        const canReusePreference =
          !forceNewPreference &&
          !pendingBalancesChanged &&
          Boolean(orderData.mpPreferenceId) &&
          Boolean(orderData.mpInitPoint) &&
          orderData.mpPreferencePhase === effectivePhase &&
          orderData.mpBackUrlSignature === backUrlSignature &&
          Math.abs(Number(orderData.mpPreferenceAmount || 0) - chargeAmount) < 0.01 &&
          orderData.mpLastPaymentStatus !== "rejected" &&
          orderData.mpLastPaymentStatus !== "cancelled";

        if (canReusePreference) {
          res.status(200).json({
            success: true,
            reused: true,
            preferenceId: orderData.mpPreferenceId,
            initPoint: orderData.mpInitPoint,
            init_point: orderData.mpInitPoint,
            chargeAmount,
            amount: chargeAmount,
            currentOrderTotal,
            pendingBalanceAmount,
            pendingBalanceOrders,
            consolidatedTotal: chargeAmount,
            balancesUpdated: false,
            paymentPhase: effectivePhase,
            externalReference,
            message: "Preferência de pagamento existente recuperada com sucesso.",
          });
          return;
        }

        const mpPreference = await createMpPreferenceClient();

        const parsedSuccessUrl = new URL(backUrls.success);
        const isPublicHttpsBackUrl =
          parsedSuccessUrl.protocol === "https:" &&
          !["localhost", "127.0.0.1", "0.0.0.0"].includes(parsedSuccessUrl.hostname);

        const webhookOrigin = resolveWebhookOrigin(req);
        const shouldSetPreferenceNotificationUrl =
          webhookOrigin.startsWith("https://") &&
          !webhookOrigin.includes("localhost") &&
          !webhookOrigin.includes("127.0.0.1");

        const preferenceData = {
          body: {
            items: preferenceItems,
            external_reference: externalReference,
            payer: {
              name: orderData.customerName,
              email: orderData.customerEmail || "cliente@exemplo.com",
            },
            back_urls: backUrls,
            ...(isPublicHttpsBackUrl ? { auto_return: "approved" as const } : {}),
            ...(shouldSetPreferenceNotificationUrl
              ? { notification_url: `${webhookOrigin}/api/payment/webhook` }
              : {}),
            metadata: {
              orderId: orderDocId,
              orderCode,
              companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
              payment_phase: effectivePhase,
              payment_modality: effectivePhase === "remaining" ? "signal" : "full",
              charge_amount: chargeAmount,
              current_order_total: currentOrderTotal,
              pending_balance_amount: pendingBalanceAmount,
              pending_order_ids: pendingBalanceOrders.map((p) => p.orderId).join(","),
              consolidated_total: chargeAmount,
            },
          },
        };

        console.log(
          `[paymentController.createPreference] Creating MP preference for '${orderDocId}' (${effectivePhase}) current R$ ${currentOrderTotal} + pending R$ ${pendingBalanceAmount} = consolidated R$ ${chargeAmount}...`
        );
        const result = await mpPreference.create(preferenceData);

        if (!result.init_point) {
          throw new Error("O Mercado Pago não retornou um link de pagamento (initPoint) válido.");
        }

        await dbAdmin
          .collection("orders")
          .doc(orderDocId)
          .update({
            ...orderUpdatePatch,
            mpPreferenceId: result.id || "",
            mpInitPoint: result.init_point,
            mpPreferenceAmount: chargeAmount,
            mpPreferencePhase: effectivePhase,
            mpBackUrlSignature: backUrlSignature,
            mpPreferenceCreatedAt: new Date().toISOString(),
            mpExternalReference: externalReference,
            updatedAt: new Date(),
          });

        res.status(200).json({
          success: true,
          reused: false,
          preferenceId: result.id,
          initPoint: result.init_point,
          init_point: result.init_point,
          chargeAmount,
          amount: chargeAmount,
          currentOrderTotal,
          pendingBalanceAmount,
          pendingBalanceOrders,
          consolidatedTotal: chargeAmount,
          balancesUpdated: pendingBalancesChanged,
          paymentPhase: effectivePhase,
          externalReference,
          message: "Preferência de pagamento criada com sucesso.",
        });
      } finally {
        inFlightPreferenceLocks.delete(lockKey);
        releaseLock();
      }
    } catch (error: any) {
      console.error("[paymentController.createPreference] Error Caught:", error);
      const status = error.status || error.response?.status || 500;
      const errMessage = (error.message || "").toLowerCase();

      if (error?.code === "MP_NOT_CONFIGURED") {
        res.status(503).json({
          success: false,
          code: "MP_NOT_CONFIGURED",
          error: "Pagamento temporariamente indisponível: configure MERCADOPAGO_ACCESS_TOKEN no servidor.",
        });
        return;
      }

      if (
        status === 401 ||
        status === 403 ||
        errMessage.includes("token") ||
        errMessage.includes("unauthorized") ||
        errMessage.includes("credentials")
      ) {
        res.status(401).json({
          success: false,
          error:
            "Erro de autenticação com o provedor de pagamento. Verifique a variável MERCADOPAGO_ACCESS_TOKEN no servidor.",
        });
        return;
      }

      if (
        status >= 500 ||
        errMessage.includes("gateway") ||
        errMessage.includes("timeout") ||
        errMessage.includes("connection")
      ) {
        res.status(502).json({
          success: false,
          error: "Falha na comunicação com o gateway de pagamento externo. Tente novamente mais tarde.",
        });
        return;
      }

      res.status(500).json({
        success: false,
        error: "Ocorreu um erro interno ao processar a preferência de pagamento.",
      });
    }
  },

  /**
   * POST /api/payment/verify-return
   * Server-side verification when Mercado Pago redirects back to Checkout or Public Remaining Payment page.
   */
  verifyReturn: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, paymentId, collectionId } = req.body || {};
      const mpPaymentId = paymentId || collectionId;

      if (!orderId || typeof orderId !== "string") {
        res.status(400).json({ success: false, error: "ID do pedido é obrigatório." });
        return;
      }

      const located = await locateOrderByReference(orderId);
      if (!located) {
        if (await isRequestVerifiedAdmin(req)) {
          res.status(404).json({ success: false, error: "Pedido não encontrado." });
          return;
        }
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade.",
        });
        return;
      }

      const { orderDocId, orderSnap } = located;
      let orderData = { id: orderSnap.id, ...(orderSnap.data() as any) };

      const access = await resolveOrderAccess(req, orderDocId, orderData, {
        allowCheckoutToken: true,
        allowReviewToken: true,
        allowRemainingSlug: true,
      });

      if (!access.authorized || !access.role) {
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade.",
        });
        return;
      }

      let verified = false;
      let amountMismatch = false;
      let mpStatus = String(orderData.mpLastPaymentStatus || "");
      let phaseApplied: "signal" | "full" | "remaining" | null = null;
      let errorMessage = "";

      if (mpPaymentId && String(mpPaymentId) !== "null" && String(mpPaymentId) !== "undefined") {
        try {
          const mpPayment = await createMpPaymentClient();
          const paymentDetails = await mpPayment.get({ id: String(mpPaymentId) });

          mpStatus = String(paymentDetails.status || "").toLowerCase();

          if (mpStatus === "approved") {
            try {
              const outcome = await applyApprovedMercadoPagoPayment({
                orderDocId,
                paymentDetails,
                sourceLabel: "Retorno",
                expectedTransactionId: String(mpPaymentId),
              });
              if (outcome.divergent) {
                amountMismatch =
                  outcome.divergenceCode === "amount_mismatch" ||
                  outcome.divergenceCode === "amount_overpaid";
                errorMessage = outcome.divergenceReason || "Pagamento registrado para conferência financeira.";
                orderData = outcome.updatedOrder;
              } else {
                verified = true;
                phaseApplied = outcome.phase;
                orderData = outcome.updatedOrder;
              }
            } catch (valErr: any) {
              if (valErr instanceof PaymentValidationError) {
                amountMismatch = valErr.code === "amount_mismatch";
                errorMessage = valErr.message;
                await dbAdmin.collection("orders").doc(orderDocId).update({
                  webhookLogs: FieldValue.arrayUnion({
                    paymentId: String(mpPaymentId),
                    action: "validation_rejected",
                    statusDetail: valErr.code,
                    reason: valErr.message,
                    amount: Number(paymentDetails.transaction_amount || 0),
                    receivedAt: new Date().toISOString(),
                    approved: false,
                    source: "Retorno",
                  }),
                  updatedAt: new Date(),
                });
                await dbAdmin.collection("audit_logs").add({
                  module: "Pedidos",
                  action: "Validação de Pagamento Rejeitada",
                  documentId: orderDocId,
                  description: valErr.message,
                  companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
                  createdAt: new Date(),
                });
              } else {
                throw valErr;
              }
            }
          } else {
            await dbAdmin.collection("orders").doc(orderDocId).update({
              mpLastPaymentStatus: mpStatus,
              mpLastPaymentDetail: paymentDetails.status_detail || mpStatus,
              webhookLogs: FieldValue.arrayUnion({
                paymentId: String(mpPaymentId),
                action: mpStatus || "unknown",
                statusDetail: paymentDetails.status_detail || mpStatus,
                amount: Number(paymentDetails.transaction_amount || 0),
                receivedAt: new Date().toISOString(),
                approved: false,
                source: "Retorno",
              }),
              updatedAt: new Date(),
            });
          }
        } catch (mpErr: any) {
          console.warn(
            `[paymentController.verifyReturn] Could not query MP payment ${mpPaymentId}:`,
            mpErr?.message || mpErr
          );
        }
      }

      // Reload latest snapshot to stay synced even if webhook arrived first
      const refreshedSnap = await dbAdmin.collection("orders").doc(orderDocId).get();
      if (refreshedSnap.exists) {
        orderData = { id: refreshedSnap.id, ...(refreshedSnap.data() as any) };
      }

      const sanitizedOrder =
        access.role === "admin" ||
        access.role === "customer_owner" ||
        access.role === "checkout_token"
          ? sanitizeOrderForRole(orderDocId, orderData, access.role)
          : sanitizeOrderForPublicPaymentReturn(orderDocId, orderData);

      res.status(200).json({
        success: true,
        verified: verified || orderData.paymentStatus === "paid",
        mpStatus: orderData.paymentStatus === "paid" ? "approved" : mpStatus,
        amountMismatch,
        ...(errorMessage ? { error: errorMessage } : {}),
        phase: phaseApplied,
        order: sanitizedOrder,
      });
    } catch (error: any) {
      console.error("[paymentController.verifyReturn] Error:", error);
      res.status(500).json({
        success: false,
        error: "Erro ao verificar status do pagamento.",
      });
    }
  },

  /**
   * POST /api/payment/webhook
   * Official Mercado Pago webhook handler (handles signal, full, and remaining payments).
   */
  webhook: async (req: Request, res: Response): Promise<void> => {
    try {
      const paymentId = req.body?.data?.id || req.query?.["data.id"] || req.query?.id || req.body?.id;
      const type = req.body?.type || req.query?.topic || req.query?.type || "payment";

      if (!paymentId) {
        res.status(200).json({
          success: true,
          message: "Recebido, porém ID do pagamento ausente.",
        });
        return;
      }

      if (type !== "payment") {
        res.status(200).json({
          success: true,
          message: `Evento do tipo '${type}' ignorado.`,
        });
        return;
      }

      const sigCheck = verifyMercadoPagoWebhookSignature({
        signatureHeader: req.get("x-signature"),
        requestIdHeader: req.get("x-request-id"),
        dataId: String(paymentId),
      });
      if (sigCheck.configError) {
        console.error("[paymentController.webhook] Missing MERCADOPAGO_WEBHOOK_SECRET in production.");
        res.status(503).json({
          success: false,
          code: "WEBHOOK_SECRET_NOT_CONFIGURED",
          error: sigCheck.reason || "Erro de configuração: MERCADOPAGO_WEBHOOK_SECRET ausente em produção.",
        });
        return;
      }
      if (sigCheck.enforced && !sigCheck.valid) {
        console.warn("[paymentController.webhook] Rejected invalid webhook signature:", {
          paymentId: String(paymentId),
          reason: sigCheck.reason,
        });
        res.status(401).json({
          success: false,
          code: "INVALID_WEBHOOK_SIGNATURE",
          error: sigCheck.reason || "Assinatura do webhook inválida ou ausente.",
        });
        return;
      }
      if (!sigCheck.enforced) {
        console.warn(
          "[paymentController.webhook] Ambiente não produtivo sem MERCADOPAGO_WEBHOOK_SECRET; validando exclusivamente via consulta oficial à API do Mercado Pago."
        );
      }

      const mpPayment = await createMpPaymentClient();

      let paymentDetails: any;
      try {
        paymentDetails = await mpPayment.get({ id: String(paymentId) });
      } catch (mpError: any) {
        console.error(`[paymentController.webhook] Error fetching payment ${paymentId}:`, mpError);
        res.status(500).json({
          success: false,
          error: "Erro ao consultar detalhes do pagamento no Mercado Pago.",
          details: mpError.message,
        });
        return;
      }

      const externalReference =
        paymentDetails.external_reference || paymentDetails.metadata?.order_id || paymentDetails.metadata?.orderId;
      const paymentStatus = String(paymentDetails.status || "pending").toLowerCase().trim();
      const statusDetail = String(paymentDetails.status_detail || paymentStatus).trim();

      if (!externalReference) {
        res.status(200).json({
          success: true,
          message: "Notificação recebida, mas o pagamento não possui referência para associar ao pedido.",
        });
        return;
      }

      const located = await locateOrderByReference(String(externalReference));
      if (!located) {
        res.status(404).json({
          success: false,
          error: `Pedido associado '${externalReference}' não encontrado no sistema.`,
        });
        return;
      }

      const { orderDocId, orderSnap } = located;
      const orderData = orderSnap.data() as any;

      if (paymentStatus === "approved") {
        try {
          const outcome = await applyApprovedMercadoPagoPayment({
            orderDocId,
            paymentDetails,
            sourceLabel: "Webhook",
            expectedTransactionId: String(paymentId),
          });

          if (outcome.divergent) {
            res.status(200).json({
              success: false,
              rejected: true,
              pendingReconciliation: true,
              code: outcome.divergenceCode,
              error: outcome.divergenceReason || "Pagamento registrado como pendência para conferência financeira.",
              paymentId,
              status: "approved_divergent",
            });
            return;
          }

          res.status(200).json({
            success: true,
            alreadyProcessed: outcome.alreadyProcessed,
            phase: outcome.phase,
            message: outcome.alreadyProcessed
              ? "Esta transação já foi processada anteriormente."
              : `Pagamento (${outcome.phase}) confirmado e pedido atualizado.`,
            paymentId,
            status: paymentStatus,
          });
          return;
        } catch (valErr: any) {
          if (valErr instanceof PaymentValidationError) {
            await dbAdmin.collection("orders").doc(orderDocId).update({
              webhookLogs: FieldValue.arrayUnion({
                paymentId: String(paymentId),
                action: "validation_rejected",
                statusDetail: valErr.code,
                reason: valErr.message,
                amount: Number(paymentDetails.transaction_amount || 0),
                receivedAt: new Date().toISOString(),
                approved: false,
                source: "Webhook",
              }),
              updatedAt: new Date(),
            });
            await dbAdmin.collection("audit_logs").add({
              module: "Pedidos",
              action: "Webhook Rejeitado (Divergência)",
              documentId: orderDocId,
              description: valErr.message,
              companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
              createdAt: new Date(),
            });
            res.status(200).json({
              success: false,
              rejected: true,
              code: valErr.code,
              error: valErr.message,
              paymentId,
            });
            return;
          }
          throw valErr;
        }
      }

      // Sync individual PIX status when the webhook refers to the order's active PIX charge
      const isMatchingPix = String(orderData.mpPixPaymentId || "") === String(paymentId);
      const isExpiredDate =
        Boolean(paymentDetails.date_of_expiration) &&
        Date.parse(String(paymentDetails.date_of_expiration)) <= Date.now();
      const mappedPixStatus =
        paymentStatus === "cancelled" &&
        (String(statusDetail).toLowerCase().includes("expired") || isExpiredDate)
          ? "expired"
          : paymentStatus;

      // Non-approved status notification (pending / in_process / rejected / cancelled / expired)
      await dbAdmin
        .collection("orders")
        .doc(orderDocId)
        .update({
          mpLastPaymentStatus: mappedPixStatus || "pending",
          mpLastPaymentDetail: statusDetail || mappedPixStatus || "pending",
          ...(isMatchingPix ? { mpPixStatus: mappedPixStatus } : {}),
          webhookLogs: FieldValue.arrayUnion({
            paymentId: String(paymentId),
            action: mappedPixStatus,
            statusDetail: statusDetail || "pending_or_other",
            amount: Number(paymentDetails.transaction_amount || 0),
            receivedAt: new Date().toISOString(),
            approved: false,
            source: "Webhook",
          }),
          updatedAt: new Date(),
        });

      await dbAdmin.collection("audit_logs").add({
        module: "Pedidos",
        action: "Webhook (Atualização de Status)",
        documentId: orderDocId,
        description: `Notificação recebida do Mercado Pago com status '${mappedPixStatus}'. ID: ${paymentId}.`,
        companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
        createdAt: new Date(),
      });

      res.status(200).json({
        success: true,
        message: `Webhook processado. Status do pagamento: ${mappedPixStatus}.`,
        paymentId,
        status: mappedPixStatus,
      });
    } catch (error: any) {
      if (error?.code === "MP_NOT_CONFIGURED") {
        res.status(503).json({
          success: false,
          code: "MP_NOT_CONFIGURED",
          error: "Webhook aguardando configuração de MERCADOPAGO_ACCESS_TOKEN no servidor.",
        });
        return;
      }
      logSafeError("paymentController.webhook", "Erro inesperado ao processar webhook Mercado Pago.", error);
      res.status(500).json({
        success: false,
        error: "Erro interno no servidor ao processar o webhook.",
      });
    }
  },

  async getOrCreateOrderPix(req: Request, res: Response): Promise<void> {
    const rawOrderId = String(req.body?.orderId || req.body?.code || "").trim();
    const forceRenew = Boolean(req.body?.forceRenew);
    if (!rawOrderId) {
      res.status(400).json({
        success: false,
        available: false,
        reason: "missing_order_id",
        error: "ID ou código do pedido é obrigatório.",
      });
      return;
    }

    const resolveOrderDoc = async () => {
      const directSnap = await dbAdmin.collection("orders").doc(rawOrderId).get();
      if (directSnap.exists) return directSnap;
      const byCode = await dbAdmin
        .collection("orders")
        .where("code", "==", rawOrderId)
        .limit(1)
        .get();
      if (!byCode.empty) return byCode.docs[0];
      const byUpperCode = await dbAdmin
        .collection("orders")
        .where("code", "==", rawOrderId.toUpperCase())
        .limit(1)
        .get();
      return byUpperCode.empty ? null : byUpperCode.docs[0];
    };

    try {
      const initialSnap = await resolveOrderDoc();
      if (!initialSnap) {
        res.status(404).json({
          success: false,
          available: false,
          reason: "order_not_found",
          error: "Pedido não encontrado.",
        });
        return;
      }

      const orderDocId = initialSnap.id;
      const initialData = (initialSnap.data() || {}) as Order & Record<string, any>;

      // Strict authorization: verified Admin OR caller holding valid checkout/review/remaining token for THIS order
      const access = await resolveOrderAccess(req, orderDocId, initialData, {
        allowCheckoutToken: true,
        allowReviewToken: true,
        allowRemainingSlug: true,
      });
      if (!access.authorized || !access.role) {
        res.status(401).json({
          success: false,
          available: false,
          reason: "unauthorized",
          error: "Acesso não autorizado para gerar cobrança PIX deste pedido.",
        });
        return;
      }

      const lockKey = `${orderDocId}:pix`;
      const prevLock = inFlightPreferenceLocks.get(lockKey);
      if (prevLock) {
        await prevLock.catch((lockErr) => {
          logSafeWarn("paymentController.getOrCreateOrderPix", "Lock anterior encerrado com aviso.", lockErr);
        });
      }

      let releaseLock: () => void = () => {};
      const lockPromise = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      inFlightPreferenceLocks.set(lockKey, lockPromise);

      try {
        // Re-read inside mutex so concurrent requests reuse the first charge
        const orderRef = dbAdmin.collection("orders").doc(orderDocId);
        const orderSnap = await orderRef.get();
        if (!orderSnap.exists) {
          res.status(404).json({
            success: false,
            available: false,
            reason: "order_not_found",
            error: "Pedido não encontrado.",
          });
          return;
        }

        const orderData = (orderSnap.data() || {}) as Order & Record<string, any>;
        const paymentStatus = String(orderData.paymentStatus || "").toLowerCase().trim();
        const orderStatus = String(orderData.status || "").toLowerCase().trim();
        const isInvestment = Boolean(
          orderData.isInvestment ||
            String(orderData.operationType || "").toLowerCase() === "investment" ||
            String(orderData.orderType || "").toLowerCase() === "investment"
        );
        const isCancelled = orderStatus === "cancelled" || orderStatus === "cancelado";
        const isQuote = orderStatus === "quote" || orderStatus === "orcamento" || orderStatus === "orçamento";

        if (isInvestment || isCancelled || isQuote || paymentStatus === "paid" || orderStatus === "fully_paid") {
          res.status(200).json({
            success: true,
            available: false,
            alreadyPaid: paymentStatus === "paid" || orderStatus === "fully_paid",
            pixStatus: paymentStatus === "paid" || orderStatus === "fully_paid" ? "approved" : "unavailable",
            reason: isInvestment
              ? "investment_order"
              : isCancelled
                ? "order_cancelled"
                : isQuote
                  ? "quote_order"
                  : "order_paid",
          });
          return;
        }

        // Server-side financial calculation ONLY (never trusts client-supplied amount)
        const total = roundCurrency2(Number(orderData.total) || 0);
        const paidAmount = roundCurrency2(resolveOrderPaidAmount(orderData));
        const remainingAmount = roundCurrency2(resolveOrderRemainingAmount(orderData));
        const isRemainingPhase = paidAmount > 0.01 && isLegacySignalOrder(orderData);

        let chargeAmount =
          remainingAmount > 0.01
            ? remainingAmount
            : Math.max(0, roundCurrency2(total - paidAmount));
        let pendingBalanceAmount = 0;

        // Include live prior pending balances for consolidated full-payment orders
        if (!isRemainingPhase && paidAmount <= 0.01 && Array.isArray(orderData.pendingBalanceOrders) && orderData.pendingBalanceOrders.length > 0 && orderData.pendingBalanceSettlementStatus !== "settled") {
          const livePendingSum = roundCurrency2(
            orderData.pendingBalanceOrders.reduce(
              (sum: number, p: any) => sum + Math.max(0, Number(p?.remainingAmount || 0)),
              0
            )
          );
          if (livePendingSum > 0.01) {
            pendingBalanceAmount = livePendingSum;
            chargeAmount = roundCurrency2(total + livePendingSum);
          }
        }

        if (chargeAmount <= 0.01) {
          res.status(200).json({
            success: true,
            available: false,
            alreadyPaid: true,
            pixStatus: "approved",
            reason: "order_paid",
          });
          return;
        }

        const isAdminCaller = access.role === "admin";
        const canReuseExisting =
          isOrderPixChargeValid(orderData, chargeAmount) && !(forceRenew && isAdminCaller);

        if (canReuseExisting) {
          res.status(200).json({
            success: true,
            available: true,
            reused: true,
            qrCode: String(orderData.mpPixQrCode).trim(),
            amount: chargeAmount,
            pendingBalanceAmount,
            expiresAt: orderData.mpPixExpiresAt,
            paymentId: orderData.mpPixPaymentId,
            pixStatus: String(orderData.mpPixStatus || "pending"),
            paymentPhase: isRemainingPhase ? "remaining" : "full",
            externalReference: String(orderData.mpExternalReference || orderData.code || orderDocId),
          });
          return;
        }

        const mpPayment = await createMpPaymentClient();

        // Safety check: before issuing a replacement PIX, verify if the previous charge was actually paid
        const existingPixPaymentId = String(orderData.mpPixPaymentId || "").trim();
        if (existingPixPaymentId) {
          try {
            const existingMpPayment: any = await mpPayment.get({ id: existingPixPaymentId });
            const existingStatus = String(existingMpPayment?.status || "").toLowerCase().trim();
            if (existingStatus === "approved") {
              await applyApprovedMercadoPagoPayment({
                orderDocId,
                paymentDetails: existingMpPayment,
                sourceLabel: "Retorno",
              });
              res.status(200).json({
                success: true,
                available: false,
                alreadyPaid: true,
                pixStatus: "approved",
                paymentId: existingPixPaymentId,
                reason: "order_paid",
              });
              return;
            }
          } catch {
            // Previous payment lookup failed/not found — safe to proceed with issuing new charge
          }
        }

        const orderCode = String(orderData.code || orderDocId).trim();
        const paymentPhase = isRemainingPhase ? "remaining" : "full";
        const externalReference = isRemainingPhase ? `${orderCode}__remaining` : orderCode;
        const expiresDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
        const expiresAtIso = expiresDate.toISOString();

        const rawEmail = String(orderData.customerEmail || "").trim();
        const safeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)
          ? rawEmail
          : `pedido.${orderCode.replace(/[^a-zA-Z0-9]/g, "").toLowerCase() || "cliente"}@madrinhapersonalizados.com.br`;
        const firstName =
          String(orderData.customerName || "Cliente")
            .trim()
            .split(/\s+/)[0]
            ?.slice(0, 60) || "Cliente";

        const webhookOrigin = resolveWebhookOrigin(req);
        const shouldSetNotificationUrl =
          webhookOrigin.startsWith("https://") &&
          !webhookOrigin.includes("localhost") &&
          !webhookOrigin.includes("127.0.0.1");

        const renewalVersion = forceRenew
          ? `renew_${Math.floor(Date.now() / 10000)}`
          : String(orderData.mpPreferenceInvalidatedAt || orderData.mpPixStatus === "expired" ? `exp_${orderData.mpPixPaymentId || "v2"}` : "v1");
        const idempotencyKey = `pix_${orderDocId}_${Math.round(chargeAmount * 100)}_${renewalVersion}`.slice(0, 64);

        const created = await mpPayment.create({
          body: {
            transaction_amount: chargeAmount,
            description: `Pedido #${orderCode} - Madrinha dos Personalizados`,
            payment_method_id: "pix",
            external_reference: externalReference,
            date_of_expiration: expiresAtIso,
            ...(shouldSetNotificationUrl ? { notification_url: `${webhookOrigin}/api/payment/webhook` } : {}),
            payer: {
              email: safeEmail,
              first_name: firstName,
            },
            metadata: {
              orderId: orderDocId,
              order_id: orderDocId,
              orderCode,
              payment_phase: paymentPhase,
              charge_amount: chargeAmount,
              source: "order_pix",
            },
          },
          requestOptions: {
            idempotencyKey,
          },
        });

        const txData = (created as any)?.point_of_interaction?.transaction_data;
        const qrCode = typeof txData?.qr_code === "string" ? txData.qr_code.trim() : "";
        const paymentId = created?.id != null ? String(created.id) : "";
        const createdStatus = String(created?.status || "pending").toLowerCase().trim();
        const resolvedExpiry = String((created as any)?.date_of_expiration || expiresAtIso);

        if (!isValidPixEmvPayload(qrCode) || !paymentId) {
          console.error("[paymentController.getOrCreateOrderPix] Invalid PIX payload returned by MP", {
            orderDocId,
            hasPaymentId: Boolean(paymentId),
            startsWithEmv: qrCode.startsWith("000201"),
          });
          res.status(200).json({
            success: true,
            available: false,
            reason: "invalid_pix_payload",
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const resolvedCollectorId = String(
          (created as any)?.collector_id || process.env.MERCADOPAGO_COLLECTOR_ID?.trim() || ""
        ).trim();
        const replacedPixId =
          existingPixPaymentId && existingPixPaymentId !== paymentId ? existingPixPaymentId : "";

        await orderRef.set(
          {
            mpPixPaymentId: paymentId,
            mpPixQrCode: qrCode,
            mpPixAmount: chargeAmount,
            mpPixExpiresAt: resolvedExpiry,
            mpPixStatus: createdStatus === "approved" ? "approved" : "pending",
            mpPixCreatedAt: nowIso,
            mpExternalReference: externalReference,
            ...(resolvedCollectorId ? { mpCollectorId: resolvedCollectorId } : {}),
            ...(replacedPixId ? { mpPreviousPixPaymentIds: FieldValue.arrayUnion(replacedPixId) } : {}),
            updatedAt: new Date(),
          },
          { merge: true }
        );

        res.status(200).json({
          success: true,
          available: true,
          reused: false,
          qrCode,
          amount: chargeAmount,
          pendingBalanceAmount,
          expiresAt: resolvedExpiry,
          paymentId,
          pixStatus: createdStatus === "approved" ? "approved" : "pending",
          paymentPhase,
          externalReference,
        });
      } finally {
        releaseLock();
        if (inFlightPreferenceLocks.get(lockKey) === lockPromise) {
          inFlightPreferenceLocks.delete(lockKey);
        }
      }
    } catch (error: any) {
      if (error?.code === "MP_NOT_CONFIGURED") {
        res.status(200).json({
          success: true,
          available: false,
          reason: "mp_not_configured",
        });
        return;
      }
      console.error("[paymentController.getOrCreateOrderPix] Error:", error?.message || error);
      res.status(200).json({
        success: true,
        available: false,
        reason: "mp_error",
      });
    }
  },

  /**
   * POST /api/payment/order-pix/status
   * Queries official Mercado Pago API for the order's active PIX charge and reconciles idempotently.
   */
  async checkOrderPixStatus(req: Request, res: Response): Promise<void> {
    const rawOrderId = String(req.body?.orderId || req.body?.code || "").trim();
    if (!rawOrderId) {
      res.status(400).json({
        success: false,
        error: "ID ou código do pedido é obrigatório.",
      });
      return;
    }

    try {
      const located = await locateOrderByReference(rawOrderId);
      if (!located) {
        res.status(404).json({
          success: false,
          error: "Pedido não encontrado.",
        });
        return;
      }

      const { orderDocId, orderSnap } = located;
      const orderData = (orderSnap.data() || {}) as Order & Record<string, any>;

      const access = await resolveOrderAccess(req, orderDocId, orderData, {
        allowCheckoutToken: true,
        allowReviewToken: true,
        allowRemainingSlug: true,
      });
      if (!access.authorized || !access.role) {
        res.status(401).json({
          success: false,
          error: "Acesso não autorizado para consultar o pagamento deste pedido.",
        });
        return;
      }

      const paymentStatus = String(orderData.paymentStatus || "").toLowerCase().trim();
      if (paymentStatus === "paid" || orderData.status === "fully_paid") {
        res.status(200).json({
          success: true,
          pixStatus: "approved",
          alreadyPaid: true,
          paymentId: orderData.mpPixPaymentId || orderData.mpPaymentId || null,
          amount: Number(orderData.mpPixAmount || orderData.total || 0),
          expiresAt: orderData.mpPixExpiresAt || null,
        });
        return;
      }

      const pixPaymentId = String(orderData.mpPixPaymentId || "").trim();
      if (!pixPaymentId) {
        res.status(200).json({
          success: true,
          pixStatus: "none",
          available: false,
        });
        return;
      }

      const mpPayment = await createMpPaymentClient();
      const mpDetails: any = await mpPayment.get({ id: pixPaymentId });
      const rawStatus = String(mpDetails?.status || "pending").toLowerCase().trim();
      const detailStr = String(mpDetails?.status_detail || "").toLowerCase().trim();
      const expiresAt = String(mpDetails?.date_of_expiration || orderData.mpPixExpiresAt || "");
      const isExpiredDate = Boolean(expiresAt) && Date.parse(expiresAt) <= Date.now();

      if (rawStatus === "approved") {
        try {
          const outcome = await applyApprovedMercadoPagoPayment({
            orderDocId,
            paymentDetails: mpDetails,
            sourceLabel: "Retorno",
            expectedTransactionId: pixPaymentId,
          });
          if (outcome.divergent) {
            res.status(200).json({
              success: false,
              pixStatus: "validation_rejected",
              pendingReconciliation: true,
              error: outcome.divergenceReason || "Pagamento registrado para conferência financeira.",
              code: outcome.divergenceCode,
              paymentId: pixPaymentId,
            });
            return;
          }
          res.status(200).json({
            success: true,
            pixStatus: "approved",
            alreadyPaid: true,
            alreadyProcessed: outcome.alreadyProcessed,
            paymentId: pixPaymentId,
            amount: Number(mpDetails.transaction_amount || orderData.mpPixAmount || 0),
            expiresAt: expiresAt || null,
          });
          return;
        } catch (valErr: any) {
          if (valErr instanceof PaymentValidationError) {
            res.status(200).json({
              success: false,
              pixStatus: "validation_rejected",
              error: valErr.message,
              code: valErr.code,
              paymentId: pixPaymentId,
            });
            return;
          }
          throw valErr;
        }
      }

      const effectiveStatus =
        rawStatus === "cancelled" && (detailStr.includes("expired") || isExpiredDate)
          ? "expired"
          : rawStatus === "pending" && isExpiredDate
            ? "expired"
            : rawStatus;

      await dbAdmin.collection("orders").doc(orderDocId).set(
        {
          mpPixStatus: effectiveStatus,
          ...(expiresAt ? { mpPixExpiresAt: expiresAt } : {}),
          mpLastPaymentStatus: effectiveStatus,
          updatedAt: new Date(),
        },
        { merge: true }
      );

      res.status(200).json({
        success: true,
        pixStatus: effectiveStatus,
        alreadyPaid: false,
        paymentId: pixPaymentId,
        amount: Number(orderData.mpPixAmount || mpDetails.transaction_amount || 0),
        expiresAt: expiresAt || null,
        qrCode: effectiveStatus === "pending" ? String(orderData.mpPixQrCode || "").trim() : undefined,
      });
    } catch (error: any) {
      if (error?.code === "MP_NOT_CONFIGURED") {
        res.status(200).json({
          success: false,
          code: "MP_NOT_CONFIGURED",
          error: "Mercado Pago não está configurado no servidor.",
        });
        return;
      }
      console.error("[paymentController.checkOrderPixStatus] Error:", error?.message || error);
      res.status(502).json({
        success: false,
        error: "Não foi possível consultar o status do PIX no Mercado Pago.",
      });
    }
  },

  async getStatus(_req: Request, res: Response): Promise<void> {
    res.status(200).json({
      success: true,
      status: getMercadoPagoServerStatus(),
    });
  },
};
