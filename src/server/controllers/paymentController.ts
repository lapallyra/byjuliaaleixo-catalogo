import type { Request, Response } from "express";
import { FieldValue } from "firebase-admin/firestore";
import { MercadoPagoConfig, Preference, Payment } from "mercadopago";
import { dbAdmin } from "../config/firebaseAdmin.js";
import type { Order } from "../../types.js";
import {
  calculateSignalBreakdown,
  isLegacySignalOrder,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
} from "../../utils/orderRules.js";
import { reserveOrderStockTx } from "../services/orderStockService.js";
import { addProductionBusinessDaysISO } from "../../utils/productionLeadTime.js";

import { OFFICIAL_COMPANY_ID } from "../../config/company.js";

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

export function validateMercadoPagoPaymentMatch({
  orderDocId,
  orderCode,
  expectedAmount,
  paymentDetails,
}: {
  orderDocId: string;
  orderCode: string;
  expectedAmount: number;
  paymentDetails: any;
}): {
  valid: boolean;
  reason?: string;
  code?: "reference_mismatch" | "currency_mismatch" | "amount_mismatch" | "invalid_status";
} {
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

  const currencyId = String(paymentDetails?.currency_id || "").trim().toUpperCase();
  if (currencyId && currencyId !== "BRL") {
    return {
      valid: false,
      code: "currency_mismatch",
      reason: `Moeda do pagamento (${currencyId}) inválida; esperado BRL.`,
    };
  }

  const mpAmount = Number(paymentDetails?.transaction_amount || 0);
  const safeExpected = Number(Math.max(0, expectedAmount).toFixed(2));
  if (safeExpected > 0 && (!Number.isFinite(mpAmount) || mpAmount + 0.05 < safeExpected)) {
    return {
      valid: false,
      code: "amount_mismatch",
      reason: `Valor aprovado no Mercado Pago (R$ ${mpAmount.toFixed(2)}) é menor que o total validado do pedido (R$ ${safeExpected.toFixed(2)}).`,
    };
  }

  if (String(paymentDetails?.status || "").toLowerCase() !== "approved") {
    return {
      valid: false,
      code: "invalid_status",
      reason: `Status do pagamento no Mercado Pago não está aprovado (${paymentDetails?.status || "desconhecido"}).`,
    };
  }

  return { valid: true };
}

async function resolveMpAccessToken(companyId?: string): Promise<string> {
  let accessToken = process.env.MP_ACCESS_TOKEN || process.env.MERCADOPAGO_ACCESS_TOKEN;
  const candidateDocs = Array.from(
    new Set([OFFICIAL_COMPANY_ID, companyId, "global", "pallyra"].filter(Boolean) as string[])
  );
  for (const docId of candidateDocs) {
    if (accessToken) break;
    const settingsSnap = await dbAdmin.collection("settings").doc(docId).get();
    if (settingsSnap.exists) {
      accessToken = settingsSnap.data()?.mercadopago_token;
    }
  }
  if (!accessToken) {
    const err = new Error(
      "O token de acesso do Mercado Pago não está configurado nas variáveis de ambiente nem nas configurações do Madrinha."
    ) as Error & { code?: string };
    err.code = "MP_NOT_CONFIGURED";
    throw err;
  }
  return accessToken;
}

function resolveOrigin(req: Request): string {
  const forwardedProto = req.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedOrigin =
    forwardedProto && forwardedHost ? `${forwardedProto}://${forwardedHost}` : undefined;

  const originCandidates = [
    req.get("origin"),
    req.get("referer"),
    forwardedOrigin,
    process.env.PUBLIC_APP_URL,
    process.env.APP_URL,
    "https://ais-pre-yf23zg6gau7wb2z33utrgt-583398540969.us-east1.run.app",
  ];

  for (const candidate of originCandidates) {
    if (!candidate || candidate === "null") continue;
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        parsed.origin &&
        parsed.origin !== "null"
      ) {
        return parsed.origin;
      }
    } catch {
      // ignore malformed origin/referer candidate
    }
  }

  return "https://ais-pre-yf23zg6gau7wb2z33utrgt-583398540969.us-east1.run.app";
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
 * Idempotently applies an approved Mercado Pago payment (signal, full, or remaining) to Firestore.
 */
export async function applyApprovedMercadoPagoPayment({
  orderDocId,
  paymentDetails,
  sourceLabel,
}: {
  orderDocId: string;
  paymentDetails: any;
  sourceLabel: "Webhook" | "Retorno";
}): Promise<{
  alreadyProcessed: boolean;
  phase: "signal" | "full" | "remaining";
  updatedOrder: Record<string, any>;
}> {
  const paymentId = String(paymentDetails.id);
  const statusDetail = paymentDetails.status_detail || "accredited";
  const mpAmount = Number(paymentDetails.transaction_amount || 0);
  const extRef = String(paymentDetails.external_reference || "");
  const metaPhase = paymentDetails.metadata?.payment_phase;
  const metaModality = paymentDetails.metadata?.payment_modality;

  let outcomeAlreadyProcessed = false;
  let outcomePhase: "signal" | "full" | "remaining" = "full";
  let outcomeOrder: Record<string, any> = {};
  let financeToInsert: Record<string, any> | null = null;
  let auditDescription = "";

  const orderRef = dbAdmin.collection("orders").doc(orderDocId);

  await dbAdmin.runTransaction(async (transaction) => {
    const snap = await transaction.get(orderRef);
    if (!snap.exists) {
      throw new Error(`Pedido '${orderDocId}' não encontrado para confirmação.`);
    }

    const current = snap.data() as any;
    const webhookLogs = Array.isArray(current.webhookLogs) ? current.webhookLogs : [];
    const alreadyProcessed = webhookLogs.some(
      (log: any) => String(log.paymentId) === paymentId && log.approved === true
    );

    if (alreadyProcessed) {
      outcomeAlreadyProcessed = true;
      outcomeOrder = { id: snap.id, ...current };
      return;
    }

    const total = Math.max(0, Number(current.total || 0));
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
      return;
    }

    // Strict server-side validation: reference, currency, exact expected amount, and approved status
    const expectedAmount =
      phase === "remaining"
        ? resolveOrderRemainingAmount(current)
        : phase === "signal"
          ? signalBreakdown.signalValue
          : Number(total.toFixed(2));

    const matchCheck = validateMercadoPagoPaymentMatch({
      orderDocId,
      orderCode: current.code || orderDocId,
      expectedAmount,
      paymentDetails,
    });

    if (!matchCheck.valid) {
      throw new PaymentValidationError(
        matchCheck.reason || "Pagamento não passou na validação de integridade do pedido.",
        matchCheck.code || "payment_validation_error",
        400
      );
    }

    const now = new Date();
    const dateStr = now.toISOString().split("T")[0];
    const timeStr = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const existingPayments = Array.isArray(current.payments) ? [...current.payments] : [];
    const existingTimeline = Array.isArray(current.timeline) ? [...current.timeline] : [];
    const existingHistory = Array.isArray(current.history) ? [...current.history] : [];

    let paidIncrement = 0;
    let nextPaidAmount = total;
    let nextRemainingValue = 0;
    let nextPaymentStatus: "partial" | "paid" = "paid";
    let nextStatus = current.status;
    let financeCategory = "Venda de Produto";
    let financeDesc = "";
    let timelineDesc = "";

    if (phase === "signal") {
      paidIncrement = mpAmount > 0 ? Math.min(mpAmount, total) : signalBreakdown.signalValue;
      // Preserve exact expected signal if MP rounded identically
      if (Math.abs(paidIncrement - signalBreakdown.signalValue) < 0.05) {
        paidIncrement = signalBreakdown.signalValue;
      }
      nextPaidAmount = Number(paidIncrement.toFixed(2));
      nextRemainingValue = Math.max(0, Number((total - nextPaidAmount).toFixed(2)));
      nextPaymentStatus = nextRemainingValue <= 0.009 ? "paid" : "partial";
      nextStatus = "waiting_production";
      financeCategory = "Sinal de Pedido";
      financeDesc = `Sinal via Mercado Pago - Pedido #${current.code || orderDocId}`;
      timelineDesc = `Sinal de R$ ${nextPaidAmount.toFixed(2).replace(".", ",")} pago via Mercado Pago — pedido liberado para produção`;
      auditDescription = `Sinal aprovado (${sourceLabel} MP). ID: ${paymentId}. Valor: R$ ${nextPaidAmount.toFixed(2)}. Saldo restante: R$ ${nextRemainingValue.toFixed(2)}.`;
    } else if (phase === "remaining") {
      const previousPaid = resolveOrderPaidAmount(current);
      const expectedRemaining = resolveOrderRemainingAmount(current);
      paidIncrement = mpAmount > 0 ? mpAmount : expectedRemaining;
      if (expectedRemaining > 0 && Math.abs(paidIncrement - expectedRemaining) < 0.05) {
        paidIncrement = expectedRemaining;
      }
      nextPaidAmount = Number(Math.max(total, previousPaid + paidIncrement).toFixed(2));
      nextRemainingValue = 0;
      nextPaymentStatus = "paid";
      // Transition AGUARDANDO LIBERAÇÃO DE ENTREGA / PRONTO -> À CAMINHO ('delivery')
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
      financeDesc = `Pagamento restante via Mercado Pago - Pedido #${current.code || orderDocId}`;
      timelineDesc = `Saldo restante de R$ ${paidIncrement.toFixed(2).replace(".", ",")} quitado via Mercado Pago — status atualizado para À Caminho`;
      auditDescription = `Pagamento restante aprovado (${sourceLabel} MP). ID: ${paymentId}. Valor: R$ ${paidIncrement.toFixed(2)}. Pedido movido para À Caminho.`;
    } else {
      paidIncrement = mpAmount > 0 ? mpAmount : total;
      if (total > 0 && Math.abs(paidIncrement - total) < 0.05) {
        paidIncrement = total;
      }
      nextPaidAmount = Number(total.toFixed(2));
      nextRemainingValue = 0;
      nextPaymentStatus = "paid";
      nextStatus = "waiting_production";
      financeCategory = "Venda de Produto";
      financeDesc = `Pagamento integral via Mercado Pago - Pedido #${current.code || orderDocId}`;
      timelineDesc = `Pagamento integral de R$ ${nextPaidAmount.toFixed(2).replace(".", ",")} aprovado via Mercado Pago — pedido liberado para produção`;
      auditDescription = `Pagamento completo aprovado (${sourceLabel} MP). ID: ${paymentId}. Valor: R$ ${nextPaidAmount.toFixed(2)}.`;
    }

    existingPayments.push({
      id: `mp_${paymentId}`,
      date: dateStr,
      amount: Number(paidIncrement.toFixed(2)),
      method: "mercadopago",
      notes:
        phase === "signal"
          ? `Sinal Mercado Pago #${paymentId}`
          : phase === "remaining"
            ? `Saldo restante Mercado Pago #${paymentId}`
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
        timestamp: now.toISOString(),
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
      status: nextStatus,
      ...(shouldReleaseProduction
        ? {
            productionStage: "aguardando_producao",
            productionStatusUpdatedAt: now.toISOString(),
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
        amount: paidIncrement,
        receivedAt: now.toISOString(),
        approved: true,
        source: sourceLabel,
      }),
    };

    transaction.update(orderRef, updatePayload);

    financeToInsert = {
      type: "revenue",
      category: financeCategory,
      description: financeDesc,
      value: Number(paidIncrement.toFixed(2)),
      date: dateStr,
      status: "paid",
      paymentMethod: "mercadopago",
      companyId: current.companyId || OFFICIAL_COMPANY_ID,
      orderId: orderDocId,
      mpPaymentId: paymentId,
      createdAt: now,
    };

    outcomeOrder = { id: snap.id, ...current, ...updatePayload };
  });

  if (!outcomeAlreadyProcessed && financeToInsert) {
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

    await dbAdmin.collection("finance").add(financeToInsert);
    await dbAdmin.collection("audit_logs").add({
      module: "Pedidos",
      action: `${sourceLabel} Mercado Pago (Aprovado)`,
      documentId: orderDocId,
      description: auditDescription,
      companyId: outcomeOrder.companyId || OFFICIAL_COMPANY_ID,
      createdAt: new Date(),
    });
  }

  return {
    alreadyProcessed: outcomeAlreadyProcessed,
    phase: outcomePhase,
    updatedOrder: outcomeOrder,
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
        res.status(404).json({
          success: false,
          error: `Pedido com o ID '${orderId}' não foi encontrado no sistema.`,
        });
        return;
      }

      const { orderDocId, orderSnap } = located;
      const orderData = orderSnap.data() as Order & Record<string, any>;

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

      const isLegacyOrder = isLegacySignalOrder(orderData);
      const isRemainingPhase =
        isLegacyOrder &&
        (requestedPhase === "remaining" ||
          (orderData.paymentStatus === "partial" && requestedPhase !== "initial"));

      // Official rule: reject signal/deposit requests for ALL new orders
      if (!isRemainingPhase && requestedModality === "signal") {
        res.status(400).json({
          success: false,
          error:
            "A opção de sinal não está mais disponível para novos pedidos. O pagamento corresponde a 100% do valor final.",
        });
        return;
      }

      const productsTotal = getOrderProductsSubtotal(orderData);
      const safeOrigin = resolveOrigin(req);
      const encodedOrderId = encodeURIComponent(orderDocId);
      const orderCode = orderData.code || orderDocId;

      let chargeAmount = 0;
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
        chargeAmount = Number(remainingValue.toFixed(2));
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

        const slug = orderData.remainingPaymentSlug || orderCode;
        const encodedSlug = encodeURIComponent(slug);
        backUrls = {
          success: `${safeOrigin}/pagamento-restante/${encodedSlug}?payment_status=approved&order_id=${encodedOrderId}`,
          failure: `${safeOrigin}/pagamento-restante/${encodedSlug}?payment_status=failed&order_id=${encodedOrderId}`,
          pending: `${safeOrigin}/pagamento-restante/${encodedSlug}?payment_status=pending&order_id=${encodedOrderId}`,
        };
      } else {
        effectivePhase = "full";
        chargeAmount = Number(totalValue.toFixed(2));
        externalReference = orderCode;
        preferenceItems = [
          {
            id: `${orderCode}_full`,
            title: `Pedido #${orderCode} - Pagamento Integral`,
            quantity: 1,
            unit_price: chargeAmount,
            currency_id: "BRL",
          },
        ];
        orderUpdatePatch = {
          paymentModality: "full",
          paymentMode: "full",
          hasSignal: false,
          signalValue: 0,
          productsTotal,
          fullPaymentConditionAccepted: true,
          remainingValue: chargeAmount,
          remainingAmount: chargeAmount,
        };

        backUrls = {
          success: `${safeOrigin}/checkout/${encodedOrderId}?payment_status=approved&order_id=${encodedOrderId}`,
          failure: `${safeOrigin}/checkout/${encodedOrderId}?payment_status=rejected&order_id=${encodedOrderId}`,
          pending: `${safeOrigin}/checkout/${encodedOrderId}?payment_status=pending&order_id=${encodedOrderId}`,
        };
      }

      // Reuse active Mercado Pago preference for the exact same order, phase, and amount
      const canReusePreference =
        !forceNewPreference &&
        Boolean(orderData.mpPreferenceId) &&
        Boolean(orderData.mpInitPoint) &&
        orderData.mpPreferencePhase === effectivePhase &&
        Math.abs(Number(orderData.mpPreferenceAmount || 0) - chargeAmount) < 0.01 &&
        orderData.mpLastPaymentStatus !== "rejected" &&
        orderData.mpLastPaymentStatus !== "cancelled";

      if (canReusePreference) {
        res.status(200).json({
          success: true,
          reused: true,
          preferenceId: orderData.mpPreferenceId,
          initPoint: orderData.mpInitPoint,
          chargeAmount,
          paymentPhase: effectivePhase,
          externalReference,
          message: "Preferência de pagamento existente recuperada com sucesso.",
        });
        return;
      }

      const accessToken = await resolveMpAccessToken(orderData.companyId || OFFICIAL_COMPANY_ID);
      const client = new MercadoPagoConfig({ accessToken });
      const mpPreference = new Preference(client);

      const parsedSuccessUrl = new URL(backUrls.success);
      const isPublicHttpsBackUrl =
        parsedSuccessUrl.protocol === "https:" &&
        !["localhost", "127.0.0.1", "0.0.0.0"].includes(parsedSuccessUrl.hostname);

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
          metadata: {
            orderId: orderDocId,
            orderCode,
            companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
            payment_phase: effectivePhase,
            payment_modality: effectivePhase === "remaining" ? "signal" : "full",
            charge_amount: chargeAmount,
          },
        },
      };

      console.log(
        `[paymentController.createPreference] Creating MP preference for '${orderDocId}' (${effectivePhase}) amount R$ ${chargeAmount}...`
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
          mpPreferenceCreatedAt: new Date().toISOString(),
          mpExternalReference: externalReference,
          updatedAt: new Date(),
        });

      res.status(200).json({
        success: true,
        reused: false,
        preferenceId: result.id,
        initPoint: result.init_point,
        chargeAmount,
        paymentPhase: effectivePhase,
        externalReference,
        message: "Preferência de pagamento criada com sucesso.",
      });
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
            "Erro de autenticação com o provedor de pagamento. Verifique o token de acesso nas configurações do Madrinha.",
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
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const { orderDocId, orderSnap } = located;
      let orderData = { id: orderSnap.id, ...(orderSnap.data() as any) };
      let verified = false;
      let amountMismatch = false;
      let mpStatus = String(orderData.mpLastPaymentStatus || "");
      let phaseApplied: "signal" | "full" | "remaining" | null = null;
      let errorMessage = "";

      if (mpPaymentId && String(mpPaymentId) !== "null" && String(mpPaymentId) !== "undefined") {
        try {
          const accessToken = await resolveMpAccessToken(orderData.companyId || OFFICIAL_COMPANY_ID);
          const client = new MercadoPagoConfig({ accessToken });
          const mpPayment = new Payment(client);
          const paymentDetails = await mpPayment.get({ id: String(mpPaymentId) });

          mpStatus = String(paymentDetails.status || "").toLowerCase();

          if (mpStatus === "approved") {
            try {
              const outcome = await applyApprovedMercadoPagoPayment({
                orderDocId,
                paymentDetails,
                sourceLabel: "Retorno",
              });
              verified = true;
              phaseApplied = outcome.phase;
              orderData = outcome.updatedOrder;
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

      res.status(200).json({
        success: true,
        verified: verified || orderData.paymentStatus === "paid",
        mpStatus: orderData.paymentStatus === "paid" ? "approved" : mpStatus,
        amountMismatch,
        ...(errorMessage ? { error: errorMessage } : {}),
        phase: phaseApplied,
        order: orderData,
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
      console.log("[paymentController.webhook] Received webhook event:", JSON.stringify(req.body));

      const paymentId = req.body?.data?.id || req.query?.id || req.body?.id;
      const type = req.body?.type || req.query?.topic || "payment";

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

      const accessToken = await resolveMpAccessToken(OFFICIAL_COMPANY_ID);
      const client = new MercadoPagoConfig({ accessToken });
      const mpPayment = new Payment(client);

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
      const paymentStatus = paymentDetails.status;
      const statusDetail = paymentDetails.status_detail;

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
          });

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

      // Non-approved status notification (pending / in_process / rejected / cancelled)
      await dbAdmin
        .collection("orders")
        .doc(orderDocId)
        .update({
          mpLastPaymentStatus: paymentStatus || "pending",
          mpLastPaymentDetail: statusDetail || paymentStatus || "pending",
          webhookLogs: FieldValue.arrayUnion({
            paymentId: String(paymentId),
            action: paymentStatus,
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
        description: `Notificação recebida do Mercado Pago com status '${paymentStatus}'. ID: ${paymentId}.`,
        companyId: orderData.companyId || OFFICIAL_COMPANY_ID,
        createdAt: new Date(),
      });

      res.status(200).json({
        success: true,
        message: `Webhook processado. Status do pagamento: ${paymentStatus}.`,
        paymentId,
        status: paymentStatus,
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
      console.error("[paymentController.webhook] Unexpected error:", error);
      res.status(500).json({
        success: false,
        error: "Erro interno no servidor ao processar o webhook.",
      });
    }
  },
};
