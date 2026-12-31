import crypto from "node:crypto";
import type { Request, Response } from "express";
import { isSafeFirestoreDocId } from "../config/firebaseAdmin.js";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { FieldValue } from "firebase-admin/firestore";
import {
  resolveVerifiedAdminSessionFromRequest,
  verifyAdminToken,
} from "../middleware/adminSession.js";
import { getStoreCheckoutConfig, resolveReadyStatusTransition } from "../utils/orderPaymentRules.js";
import {
  CLEARED_MP_PREFERENCE_FIELDS,
  computeOrderFinancials,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
  shouldInvalidatePendingMpPreference,
} from "@lapallyra/domain-rules";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import {
  adjustOrderStockForEditTx,
  cancelAndRecoverOrderStockTx,
  deductOrderStockTx,
  reserveOrderStockTx,
} from "../services/orderStockService.js";
import {
  createProductionStatusEvent,
  deriveDeliveryStatusForStage,
  normalizeProductionStage,
} from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { buildOrderCustomerIdentificationSnapshot } from "@lapallyra/domain-rules";
import {
  appendOrderChangeHistory,
  computeOrderChangeEntries,
  createInitialOrderChangeEntry,
} from "@lapallyra/domain-rules";
import {
  formatDateKeyBR,
  getOrderRescheduleHistory,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
  validateDeliveryRescheduleInput,
} from "@lapallyra/domain-rules";
import {
  buildUnitProductionProgressSummaryFromChecklist,
  computeChecklistStats,
  extractOrderChecklistUnits,
  getChecklistHistoryList,
  validateChecklistMutationInput,
} from "@lapallyra/domain-rules";
import { resolveActorDisplayName } from "@lapallyra/domain-rules";
import {
  completeOrderLinkRecoveryWithCode,
  findOrderDocByReference,
  generateCheckoutToken,
  hashCheckoutToken,
  issueRecoveryCredentialsForScope,
  isValidSecureRemainingSlug,
  pollOrderLinkRecovery,
  recoverOrderLinkByFirebaseSession,
  requestOrderLinkRecovery,
  resolveOrderAccess,
  sanitizeOrderForPublicPaymentReturn,
  sanitizeOrderForRole,
  stripOrderInternalSecurityFields,
} from "../services/orderAccessService.js";
import {
  extractVerifiedFirebaseCaller,
  hashLookupValue,
  type OwnershipChallengeChannel,
} from "../services/pendingOwnershipVerificationService.js";
import { dispatchTelegramMessage } from "../services/telegramService.js";
import {
  buildAdminOrderUrl,
  dispatchNewOrderTelegramNotification,
} from "../services/telegramOrderNotification.js";
import { resolveServerPublicOrigin } from "@lapallyra/domain-rules";

function stripUndefinedDeep<T>(value: T): T {
  if (value === undefined || value === null) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, any>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function normalizeAdminOrderStatus(status: unknown): string {
  if (!status || typeof status !== "string") return "novo pedido";
  const s = status.trim().toLowerCase();
  switch (s) {
    case "novo":
    case "novo_pedido":
    case "novo-pedido":
    case "novo pedido":
      return "novo pedido";
    case "quote":
    case "orcamento":
    case "orçamento":
    case "draft":
      return "quote";
    case "pending":
    case "waiting_payment":
    case "aguardando_pagamento":
    case "aguardando pagamento":
      return "waiting_payment";
    case "approval":
    case "aprovacao":
    case "aprovação":
    case "aprovacao_arte":
    case "aprovacao de arte":
    case "aprovado":
    case "approved":
      return "approval";
    case "waiting_deposit":
    case "sinal_pendente":
    case "aguardando_sinal":
    case "aguardando sinal":
      return "waiting_deposit";
    case "waiting_production":
    case "aguardando_producao":
    case "aguardando produção":
    case "aguardando producao":
      return "waiting_production";
    case "production":
    case "em_producao":
    case "em produção":
    case "producao":
    case "produção":
    case "in_production":
      return "production";
    case "assembly":
    case "montagem":
    case "em_montagem":
    case "em montagem":
      return "assembly";
    case "conferencing":
    case "conferencia":
    case "conferência":
      return "conferencing";
    case "ready":
    case "pronto":
    case "pronto_entrega":
    case "pronto para entrega":
    case "pronto para retirada":
    case "pronto_retirada":
      return "ready";
    case "waiting_delivery_release":
    case "aguardando_liberacao_entrega":
    case "aguardando liberação de entrega":
    case "aguardando liberacao de entrega":
    case "waiting_remaining":
    case "aguardando o pagamento restante":
      return "waiting_delivery_release";
    case "packaging":
    case "embalagem":
    case "em_embalagem":
    case "em embalagem":
      return "packaging";
    case "delivery":
    case "a_caminho":
    case "a caminho":
    case "à caminho":
    case "enviado":
    case "em entrega":
    case "em_entrega":
    case "shipped":
      return "delivery";
    case "delivered":
    case "entregue":
      return "delivered";
    case "finalized":
    case "finalizado":
      return "finalized";
    case "paid":
    case "pago":
    case "fully_paid":
    case "totalmente_pago":
    case "totalmente pago":
      return s === "paid" || s === "pago" ? "paid" : "fully_paid";
    case "cancelled":
    case "cancelado":
    case "canceled":
      return "cancelled";
    default:
      return s;
  }
}

async function generateAdminUniqueOrderCode(isKitOrder: boolean): Promise<string> {
  const prefix = isKitOrder ? "K" : "MD";
  for (let attempt = 0; attempt < 15; attempt++) {
    const digits = String(crypto.randomInt(1000000, 9999999));
    const candidate = `${prefix}${digits}`;
    const snap = await dbAdmin.collection("orders").doc(candidate).get();
    if (!snap.exists) return candidate;
  }
  return `${prefix}${Date.now().toString().slice(-7)}`;
}

async function resolveAdminDirectoryAndName(req: Request, requestedUpdatedBy?: unknown): Promise<{
  displayName: string;
  email: string;
  uid: string;
}> {
  let adminDirectory: Array<{ id?: string; uid?: string; name?: string; email?: string }> = [];
  try {
    const usersSnap = await dbAdmin.collection("admin_users").limit(100).get();
    adminDirectory = usersSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as any),
    }));
  } catch {
    // Non-blocking
  }
  const sessionSub = String((req as any).adminSession?.sub || "").trim();
  const sessionEmail = String((req as any).adminSession?.email || "").trim();
  const displayName = resolveActorDisplayName(
    typeof requestedUpdatedBy === "string" && requestedUpdatedBy.trim() ? requestedUpdatedBy : sessionSub,
    {
      actorType: "admin",
      uid: sessionSub,
      email: sessionEmail,
      adminDirectory,
      fallback: "Administrador",
    }
  );
  return { displayName, email: sessionEmail, uid: sessionSub };
}

async function writeAdminAuditLogServer(params: {
  module?: string;
  action: string;
  entityId: string;
  entityLabel: string;
  oldData?: any;
  newData?: any;
  details?: any;
  companyId?: string;
  adminName: string;
  adminEmail?: string;
}) {
  try {
    await dbAdmin.collection("audit_logs").add(
      stripUndefinedDeep({
        module: params.module || "Pedidos",
        action: params.action,
        entityId: params.entityId,
        entityLabel: params.entityLabel,
        ...(params.oldData !== undefined ? { oldData: stripOrderInternalSecurityFields(params.oldData) } : {}),
        ...(params.newData !== undefined ? { newData: stripOrderInternalSecurityFields(params.newData) } : {}),
        ...(params.details !== undefined ? { details: params.details } : {}),
        user: params.adminName || "Administrador",
        userEmail: params.adminEmail || "",
        companyId: params.companyId || OFFICIAL_COMPANY_ID,
        timestamp: new Date(),
        createdAt: new Date(),
      })
    );
  } catch (err: any) {
    console.warn("[orderController] Non-blocking audit log error:", err?.message || err);
  }
}

async function syncOrderFinanceEntriesServer(params: {
  orderId: string;
  orderCode: string;
  oldStatus: string;
  newStatus: string;
  isPaidNow: boolean;
  newTotal?: number;
}) {
  try {
    const isReopened = params.oldStatus === "cancelled" && params.newStatus !== "cancelled";
    const isCanceledNow = params.newStatus === "cancelled";
    const docsToUpdate = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();

    const q1 = await dbAdmin.collection("finance").where("orderId", "==", params.orderId).get();
    q1.docs.forEach((d) => docsToUpdate.set(d.id, d));
    if (params.orderCode && params.orderCode !== params.orderId) {
      const q2 = await dbAdmin.collection("finance").where("orderId", "==", params.orderCode).get();
      q2.docs.forEach((d) => docsToUpdate.set(d.id, d));
    }

    for (const [fDocId, fDoc] of docsToUpdate.entries()) {
      const fData = fDoc.data() as Record<string, any>;
      if (isCanceledNow) {
        if (fData.status !== "cancelled") {
          await dbAdmin.collection("finance").doc(fDocId).update({ status: "cancelled" });
        }
      } else if (isReopened) {
        let restoredStatus: "paid" | "pending" = "pending";
        if (fData.category === "Quitação de Parcela") {
          restoredStatus = "paid";
        } else if (fData.category === "Venda de Produto") {
          restoredStatus = params.isPaidNow ? "paid" : "pending";
        } else {
          restoredStatus = "paid";
        }
        await dbAdmin.collection("finance").doc(fDocId).update({ status: restoredStatus });
      } else if (params.isPaidNow) {
        if (fData.status !== "paid") {
          await dbAdmin.collection("finance").doc(fDocId).update({ status: "paid" });
        }
      } else if (fData.category === "Venda de Produto") {
        const patch: Record<string, any> = {};
        if (fData.status !== "pending") {
          patch.status = "pending";
        }
        if (
          params.newTotal !== undefined &&
          Math.abs(Number(fData.value || 0) - Number(params.newTotal)) >= 0.01
        ) {
          patch.value = Number(params.newTotal);
        }
        if (Object.keys(patch).length > 0) {
          await dbAdmin.collection("finance").doc(fDocId).update(patch);
        }
      } else if (fData.category === "Quitação de Parcela" && fData.status !== "paid") {
        await dbAdmin.collection("finance").doc(fDocId).update({ status: "paid" });
      }
    }
  } catch (err: any) {
    console.warn("[orderController] Non-blocking finance sync error:", err?.message || err);
  }
}

export const orderController = {
  /**
   * GET /api/customer/orders
   * Strictly protected: requires verified Firebase ID token and returns ONLY orders owned by the caller.
   */
  listCustomerOrders: async (req: Request, res: Response): Promise<void> => {
    try {
      res.setHeader("Cache-Control", "no-store, private, max-age=0");
      const caller = await extractVerifiedFirebaseCaller(req);
      if (!caller || !caller.uid) {
        res.status(401).json({
          success: false,
          error: "Sessão autenticada obrigatória para consultar seus pedidos.",
        });
        return;
      }

      const ordersById = new Map<string, Record<string, any>>();
      const addDocs = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
        for (const doc of docs) {
          if (ordersById.has(doc.id)) continue;
          const data = (doc.data() || {}) as Record<string, any>;
          if (!isOfficialOperationRecord(data)) continue;
          ordersById.set(doc.id, sanitizeOrderForRole(doc.id, data, "customer_owner"));
        }
      };

      const callerUids =
        Array.isArray(caller.linkedAuthUids) && caller.linkedAuthUids.length > 0
          ? caller.linkedAuthUids.slice(0, 5)
          : [caller.uid];

      const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = callerUids.map((uid) =>
        dbAdmin.collection("orders").where("customerAuthUid", "==", uid).limit(100).get()
      );

      if (caller.emailVerified && caller.email) {
        queries.push(
          dbAdmin.collection("orders").where("customerEmail", "==", caller.email).limit(100).get()
        );
        try {
          const customerIds = new Set<string>();
          for (const uid of callerUids) {
            const byUid = await dbAdmin.collection("customers").where("authUid", "==", uid).limit(5).get();
            byUid.docs.forEach((d) => customerIds.add(d.id));
          }
          const byEmail = await dbAdmin.collection("customers").where("email", "==", caller.email).limit(5).get();
          byEmail.docs.forEach((d) => customerIds.add(d.id));
          for (const cid of Array.from(customerIds).slice(0, 5)) {
            queries.push(
              dbAdmin.collection("orders").where("customerId", "==", cid).limit(100).get()
            );
          }
        } catch {
          // Non-fatal: continue with direct uid/email queries
        }
      }

      const snapshots = await Promise.allSettled(queries);
      for (const snap of snapshots) {
        if (snap.status === "fulfilled") {
          addDocs(snap.value.docs);
        }
      }

      const toMillis = (val: any): number => {
        if (!val) return 0;
        if (typeof val?.toMillis === "function") return val.toMillis();
        if (typeof val === "object" && typeof val._seconds === "number") return val._seconds * 1000;
        if (typeof val === "object" && typeof val.seconds === "number") return val.seconds * 1000;
        const parsed = Date.parse(String(val));
        return Number.isFinite(parsed) ? parsed : 0;
      };

      const orders = Array.from(ordersById.values()).sort(
        (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt)
      );

      res.status(200).json({ success: true, orders });
    } catch (error: any) {
      console.error("[orderController.listCustomerOrders] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar seus pedidos." });
    }
  },
  /**
   * GET /api/orders
   * Lists orders for a company.
   */
  listOrders: async (_req: Request, res: Response): Promise<void> => {
    try {
      const ordersSnap = await dbAdmin
        .collection("orders")
        .where("status", "not-in", ["delivered", "cancelled"])
        .get();

      const orders = ordersSnap.docs
        .map((doc) => stripOrderInternalSecurityFields({ id: doc.id, ...doc.data() }))
        .filter((order) => isOfficialOperationRecord(order));
      res.status(200).json({ success: true, orders });
    } catch (error: any) {
      console.error("[orderController.listOrders] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao listar pedidos." });
    }
  },

  /**
   * GET /api/orders/public/:slug
   * Fetches strictly sanitized public order info ONLY by verified random remainingPaymentSlug (never by raw code or doc ID).
   */
  getPublicOrderBySlug: async (req: Request, res: Response): Promise<void> => {
    try {
      res.setHeader("Cache-Control", "no-store, private, max-age=0");
      const rawSlug = String(req.params.slug || "").trim();
      if (!rawSlug || rawSlug.length < 8 || rawSlug.length > 128) {
        res.status(404).json({
          success: false,
          code: "REMAINING_LINK_RECOVERY_REQUIRED",
          error: "Link de pagamento não encontrado ou expirado. Confirme sua titularidade para recuperar o acesso seguro.",
        });
        return;
      }

      const bySlug = await dbAdmin
        .collection("orders")
        .where("remainingPaymentSlug", "==", rawSlug)
        .limit(1)
        .get();

      const orderDoc = !bySlug.empty ? bySlug.docs[0] : null;
      const data = orderDoc?.exists ? (orderDoc.data() as Record<string, any>) : null;

      if (
        !orderDoc ||
        !data ||
        !isOfficialOperationRecord(data) ||
        !isValidSecureRemainingSlug(orderDoc.id, data, rawSlug)
      ) {
        res.status(404).json({
          success: false,
          code: "REMAINING_LINK_RECOVERY_REQUIRED",
          error: "Link de pagamento não encontrado ou expirado. Confirme sua titularidade para recuperar o acesso seguro.",
        });
        return;
      }

      const storeConfig = await getStoreCheckoutConfig(data.companyId);

      res.status(200).json({
        success: true,
        order: sanitizeOrderForPublicPaymentReturn(orderDoc.id, data),
        store: {
          city: storeConfig.storeCity,
          state: storeConfig.storeState,
          whatsapp: storeConfig.storeWhatsapp,
          address: storeConfig.storeAddress,
        },
      });
    } catch (error: any) {
      console.error("[orderController.getPublicOrderBySlug] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar pedido público." });
    }
  },

  /**
   * GET /api/orders/:id
   * Strictly protected: requires verified Admin, verified Customer Owner, or valid cryptographic checkoutToken.
   */
  getOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      res.setHeader("Cache-Control", "no-store, private, max-age=0");
      const id = String(req.params.id || "").trim();
      if (!id || id.length > 128) {
        res.status(400).json({ success: false, error: "ID do pedido inválido." });
        return;
      }

      const orderDoc = await findOrderDocByReference(id);
      if (!orderDoc || !orderDoc.exists) {
        // Uniform anti-enumeration response for unauthenticated callers
        const authHeader = req.headers.authorization;
        const hasAdminAttempt =
          typeof authHeader === "string" && authHeader.startsWith("Bearer ");
        if (hasAdminAttempt) {
          const isAdminCaller = Boolean(await resolveVerifiedAdminSessionFromRequest(req));
          if (isAdminCaller) {
            res.status(404).json({ success: false, error: "Pedido não encontrado." });
            return;
          }
        }
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade para continuar.",
        });
        return;
      }

      const data = orderDoc.data() as Record<string, any>;
      const access = await resolveOrderAccess(req, orderDoc.id, data, {
        allowCheckoutToken: true,
      });

      if (!access.authorized || !access.role) {
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade para continuar.",
        });
        return;
      }

      res.status(200).json({
        success: true,
        accessRole: access.role,
        order: sanitizeOrderForRole(orderDoc.id, data, access.role),
      });
    } catch (error: any) {
      console.error("[orderController.getOrder] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao buscar pedido." });
    }
  },

  /**
   * POST /api/admin/orders
   * Protected by requireAdminAuth.
   * Centralizes manual order creation & duplication strictly on the backend.
   * Always allows saving orders and discounts WITHOUT registering a payment.
   */
  createAdminOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawData = req.body && typeof req.body === "object" ? req.body : {};
      const data = rawData.orderData && typeof rawData.orderData === "object" ? rawData.orderData : rawData;

      if (data.deliveryType && data.deliveryType !== "retirada" && data.deliveryType !== "pickup") {
        const addressVal = String(data.address || "").trim();
        if (!addressVal) {
          res.status(400).json({
            success: false,
            error: "Endereço é obrigatório para pedidos que exigem entrega.",
          });
          return;
        }
        const segments = addressVal.split(",").map((s: string) => s.trim()).filter(Boolean);
        if (segments.length < 3 || addressVal.length < 15) {
          res.status(400).json({
            success: false,
            error: "O endereço fornecido está incompleto. Por favor, forneça o endereço completo (Rua, Número, Bairro, Cidade).",
          });
          return;
        }
      }

      const rawIdempotencyKey =
        typeof rawData.idempotencyKey === "string"
          ? rawData.idempotencyKey.trim().slice(0, 128)
          : typeof data.idempotencyKey === "string"
            ? data.idempotencyKey.trim().slice(0, 128)
            : "";
      const idempotencyKeyHash =
        rawIdempotencyKey.length >= 16 ? hashLookupValue(rawIdempotencyKey) : "";

      if (idempotencyKeyHash) {
        const dupSnap = await dbAdmin
          .collection("orders")
          .where("idempotencyKeyHash", "==", idempotencyKeyHash)
          .limit(1)
          .get();
        if (!dupSnap.empty) {
          const existing = dupSnap.docs[0];
          const existingData = existing.data() as Record<string, any>;
          res.status(200).json({
            success: true,
            deduplicated: true,
            orderId: existing.id,
            code: existingData.code || existing.id,
            order: stripOrderInternalSecurityFields({ id: existing.id, ...existingData }),
            message: "Pedido existente recuperado sem duplicidade.",
          });
          return;
        }
      }

      const adminInfo = await resolveAdminDirectoryAndName(req, data.updatedBy);
      const isKitOrder =
        Array.isArray(data.items) && data.items.some((item: any) => Boolean(item?.isKit));

      let requestedCode =
        typeof data.code === "string" && isSafeFirestoreDocId(data.code.trim())
          ? data.code.trim().toUpperCase()
          : "";
      if (requestedCode) {
        const existingCodeSnap = await dbAdmin.collection("orders").doc(requestedCode).get();
        if (existingCodeSnap.exists) {
          requestedCode = "";
        }
      }
      const code = requestedCode || (await generateAdminUniqueOrderCode(isKitOrder));

      // Strip any stale payment/security/stock fields (essential for clean order duplication)
      const cleanedInput: Record<string, any> = { ...data };
      const stripOnCreate = [
        "id",
        "code",
        "createdAt",
        "updatedAt",
        "payments",
        "paidAmount",
        "remainingValue",
        "remainingAmount",
        "paymentStatus",
        "payAmount",
        "trackingToken",
        "trackingLinkCreatedAt",
        "reviewToken",
        "reviewLinkCreatedAt",
        "checkoutToken",
        "checkoutTokenHash",
        "checkoutTokenCreatedAt",
        "idempotencyKey",
        "idempotencyKeyHash",
        "mpPreferenceId",
        "mpInitPoint",
        "mpPaymentId",
        "mpPreviousPreferences",
        "mpLastPaymentStatus",
        "mpLastPaymentDetail",
        "mpPreferenceInvalidatedAt",
        "hasDivergentPayment",
        "divergentPaymentAlert",
        "roulettePrize",
        "roulettePlayed",
        "roulettePlayedAt",
        "giftInfo",
        "giftName",
        "insumosDeducted",
        "stockControl",
        "remainingPaymentSlug",
        "remainingPaymentUrl",
        "changeHistory",
        "currentVersion",
        "timeline",
        "history",
        "productionStatusHistory",
        "productionStatusUpdatedAt",
        "customerAuthUid",
        "customerConfirmedAt",
        "customerConfirmedBy",
      ];
      for (const k of stripOnCreate) {
        delete cleanedInput[k];
      }

      const isInvestmentOrder = (cleanedInput.operationType || "sale") === "investment";
      const financials = computeOrderFinancials(
        { ...cleanedInput, payments: [] },
        { preserveStoredTotalIfPaid: false }
      );

      const now = new Date();
      const nowIso = now.toISOString();
      const dateFormatted = `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;
      const baseDateForDelivery = cleanedInput.createdAt ? new Date(cleanedInput.createdAt) : now;
      const deliveryFallback = (() => {
        const d = new Date(baseDateForDelivery);
        if (isNaN(d.getTime())) {
          d.setTime(now.getTime());
        }
        d.setDate(d.getDate() + 15);
        return d.toISOString().split("T")[0];
      })();

      const trackingToken = crypto.randomBytes(16).toString("hex");
      const reviewToken = crypto.randomBytes(24).toString("hex");
      const checkoutToken = generateCheckoutToken();
      const checkoutTokenHash = hashCheckoutToken(checkoutToken);
      const normalizedStatus = normalizeAdminOrderStatus(cleanedInput.status || "novo pedido");

      const initialChangeEntry = createInitialOrderChangeEntry(
        { ...cleanedInput, ...financials },
        "admin",
        adminInfo.displayName
      );

      const createdEvent = {
        id: `created_${Date.now()}`,
        date: nowIso.split("T")[0],
        time: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        description: "Pedido criado",
        user: adminInfo.displayName,
        timestamp: Date.now(),
      };

      const orderData: Record<string, any> = stripUndefinedDeep({
        ...cleanedInput,
        id: code,
        code,
        companyId: OFFICIAL_COMPANY_ID,
        operationType: cleanedInput.operationType || "sale",
        subtotal: financials.subtotal,
        productsTotal: financials.subtotal,
        discount: financials.discount,
        shippingCost: financials.shippingCost,
        pickupFee: financials.pickupFee,
        total: financials.total,
        // Strictly save orders & discounts WITHOUT registering payment on creation/duplication
        paidAmount: 0,
        remainingValue: isInvestmentOrder ? 0 : financials.total,
        remainingAmount: isInvestmentOrder ? 0 : financials.total,
        paymentStatus: isInvestmentOrder ? "paid" : "pending",
        paymentModality: "full",
        paymentMode: "full",
        hasSignal: false,
        signalValue: 0,
        payments: [],
        paymentMethod:
          cleanedInput.paymentMethod ||
          (isInvestmentOrder ? "Investimento" : "Mercado Pago (Integral)"),
        timeline: [createdEvent],
        changeHistory: [initialChangeEntry],
        currentVersion: 1,
        approvalStatus: cleanedInput.approvalStatus || "pending",
        createdAt: now,
        updatedAt: now,
        dateFormatted,
        trackingToken,
        trackingLinkCreatedAt: nowIso,
        reviewToken,
        reviewLinkCreatedAt: nowIso,
        checkoutTokenHash,
        checkoutTokenCreatedAt: nowIso,
        ...(idempotencyKeyHash ? { idempotencyKeyHash } : {}),
        status: normalizedStatus,
        source: "admin",
        deliveryDate: cleanedInput.deliveryDate || deliveryFallback,
        estimatedDelivery: deliveryFallback,
        originalDeliveryDate: cleanedInput.deliveryDate || deliveryFallback,
        insumosDeducted: false,
      });

      const orderRef = dbAdmin.collection("orders").doc(code);
      await orderRef.set(orderData);

      // Save immutable Version 1 snapshot
      try {
        await orderRef.collection("versions").add(
          stripUndefinedDeep({
            orderId: code,
            version: 1,
            author: "admin",
            actorName: adminInfo.displayName,
            comment: "Cadastro inicial do pedido (versão original)",
            total: Number(orderData.total || 0),
            itemsCount: Array.isArray(orderData.items) ? orderData.items.length : 0,
            snapshot: {
              customerName: orderData.customerName || "",
              customerCpfCnpj: orderData.customerCpfCnpj || "",
              contact: orderData.contact || "",
              deliveryType: orderData.deliveryType || "delivery",
              address: orderData.address || "",
              retiradaDate: orderData.retiradaDate || "",
              retiradaTime: orderData.retiradaTime || "",
              subtotal: Number(orderData.subtotal ?? orderData.productsTotal ?? 0),
              shippingCost: Number(orderData.shippingCost || 0),
              pickupFee: Number(orderData.pickupFee || 0),
              discount: Number(orderData.discount || 0),
              total: Number(orderData.total || 0),
              items: Array.isArray(orderData.items) ? orderData.items : [],
              observations: orderData.observations || "",
            },
            createdAt: now,
          })
        );
      } catch (verErr: any) {
        console.warn("[orderController.createAdminOrder] Non-blocking v1 snapshot warning:", verErr?.message || verErr);
      }

      // Register pending revenue entry in finance (except investment/barter)
      if (orderData.operationType !== "investment") {
        try {
          await dbAdmin.collection("finance").add(
            stripUndefinedDeep({
              type: "revenue",
              category: "Venda de Produto",
              description: `Pedido ${orderData.code} - ${orderData.customerName || "Cliente"}`,
              value: Number(orderData.total || 0),
              date: nowIso.split("T")[0],
              status: "pending",
              companyId: OFFICIAL_COMPANY_ID,
              orderId: code,
              marketplace: orderData.marketplace || "",
              marketplaceTax: Number(orderData.marketplaceTax || 0),
              createdAt: now,
            })
          );
        } catch (finErr: any) {
          console.warn("[orderController.createAdminOrder] Non-blocking finance warning:", finErr?.message || finErr);
        }
      }

      // Audit log (server-side)
      await writeAdminAuditLogServer({
        action: "Criação",
        entityId: code,
        entityLabel: code,
        newData: orderData,
        companyId: OFFICIAL_COMPANY_ID,
        adminName: adminInfo.displayName,
        adminEmail: adminInfo.email,
      });

      // Non-blocking server-side Telegram automation for new admin orders
      void dispatchNewOrderTelegramNotification({
        order: { ...orderData, id: code, code },
        orderId: code,
        req,
        source: "orderController.createAdminOrder",
      }).catch((err) => {
        console.warn("[orderController.createAdminOrder] Non-blocking Telegram notification error:", (err as any)?.message || err);
      });

      // Handle stock reserve/deduct if admin explicitly created order directly in production/approved status
      const reserveStatuses = ["approved", "paid", "fully_paid", "waiting_production"];
      const consumeStatuses = ["production", "assembly", "conferencing", "packaging", "ready", "waiting_delivery_release", "delivery", "delivered"];
      try {
        if (consumeStatuses.includes(normalizedStatus)) {
          const deductRes = await deductOrderStockTx(code, { userId: adminInfo.displayName, allowPartialStock: true });
          orderData.stockControl = deductRes.stockControl;
          orderData.insumosDeducted = true;
        } else if (reserveStatuses.includes(normalizedStatus)) {
          const resOutcome = await reserveOrderStockTx(code, { userId: adminInfo.displayName });
          orderData.stockControl = resOutcome.stockControl;
        }
      } catch (stockErr: any) {
        console.warn("[orderController.createAdminOrder] Non-fatal stock sync warning:", stockErr?.message || stockErr);
      }

      res.status(201).json({
        success: true,
        orderId: code,
        code,
        order: stripOrderInternalSecurityFields(orderData),
        message: "Pedido criado com sucesso.",
      });
    } catch (error: any) {
      console.error("[orderController.createAdminOrder] Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao criar pedido." });
    }
  },

  /**
   * DELETE /api/admin/orders/:id
   * Protected by requireAdminAuth.
   * Recovers reserved/deducted stock, deletes order document, and writes server-side audit log.
   */
  deleteAdminOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id || "").trim();
      if (!isSafeFirestoreDocId(id)) {
        res.status(400).json({ success: false, error: "ID de pedido inválido." });
        return;
      }

      const orderRef = dbAdmin.collection("orders").doc(id);
      const snap = await orderRef.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const oldData = (snap.data() || {}) as Record<string, any>;
      const adminInfo = await resolveAdminDirectoryAndName(req);

      try {
        if (oldData.insumosDeducted === true || oldData.stockControl?.state === "reserved") {
          await cancelAndRecoverOrderStockTx(id, { userId: adminInfo.displayName, recoveredItems: [] });
        }
      } catch (stockErr: any) {
        console.warn("[orderController.deleteAdminOrder] Non-fatal stock release warning:", stockErr?.message || stockErr);
      }

      await orderRef.delete();

      await writeAdminAuditLogServer({
        action: "Exclusão",
        entityId: id,
        entityLabel: oldData.code ? `Pedido #${oldData.code}` : id,
        oldData,
        companyId: oldData.companyId || OFFICIAL_COMPANY_ID,
        adminName: adminInfo.displayName,
        adminEmail: adminInfo.email,
      });

      res.status(200).json({ success: true, orderId: id, message: "Pedido excluído com sucesso." });
    } catch (error: any) {
      console.error("[orderController.deleteAdminOrder] Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao excluir pedido." });
    }
  },

  /**
   * POST /api/admin/orders/link-customer
   * Protected by requireAdminAuth.
   * Bulk-links orders to customerId (used by MigrationTab & CRM indicator recalculation).
   */
  linkOrdersToCustomer: async (req: Request, res: Response): Promise<void> => {
    try {
      const links = Array.isArray(req.body?.links) ? req.body.links : [];
      if (links.length === 0) {
        res.status(200).json({ success: true, updatedCount: 0 });
        return;
      }
      if (links.length > 400) {
        res.status(400).json({ success: false, error: "Limite máximo de 400 vínculos por lote." });
        return;
      }

      const validLinks: Array<{ orderId: string; customerId: string }> = [];
      for (const entry of links) {
        const orderId = String(entry?.orderId || "").trim();
        const customerId = String(entry?.customerId || "").trim();
        if (isSafeFirestoreDocId(orderId) && isSafeFirestoreDocId(customerId)) {
          validLinks.push({ orderId, customerId });
        }
      }

      if (validLinks.length === 0) {
        res.status(200).json({ success: true, updatedCount: 0 });
        return;
      }

      const batch = dbAdmin.batch();
      let updatedCount = 0;
      const customerDocCache = new Map<
        string,
        { exists: boolean; cpfDigits: string; snapshot: Record<string, any> }
      >();

      for (const link of validLinks) {
        let custInfo = customerDocCache.get(link.customerId);
        if (!custInfo) {
          const custSnap = await dbAdmin.collection("customers").doc(link.customerId).get();
          const custData = custSnap.exists ? (custSnap.data() as any) : null;
          const rawDoc = custData ? String(custData.cpfCnpj || "") : "";
          custInfo = {
            exists: custSnap.exists,
            cpfDigits: rawDoc.replace(/\D/g, ""),
            snapshot: custData
              ? (buildOrderCustomerIdentificationSnapshot({
                  id: custSnap.id,
                  ...custData,
                }) as Record<string, any>)
              : {},
          };
          customerDocCache.set(link.customerId, custInfo);
        }
        if (!custInfo.exists) continue;

        const orderSnap = await dbAdmin.collection("orders").doc(link.orderId).get();
        if (!orderSnap.exists) continue;
        const existingOrderData = (orderSnap.data() as any) || {};
        const orderDocDigits = String(existingOrderData.customerCpfCnpj || "").replace(/\D/g, "");
        if (orderDocDigits && custInfo.cpfDigits && orderDocDigits !== custInfo.cpfDigits) {
          continue;
        }

        const alreadyHasSnapshot = Boolean(
          existingOrderData.customerPersonType ||
            String(existingOrderData.customerLegalName || "").trim() ||
            String(existingOrderData.customerTradeName || "").trim() ||
            String(existingOrderData.customerResponsibleName || "").trim() ||
            String(existingOrderData.customerResponsibleContact || "").trim()
        );

        batch.update(orderSnap.ref, {
          customerId: link.customerId,
          ...(!alreadyHasSnapshot ? custInfo.snapshot : {}),
          updatedAt: new Date(),
        });
        updatedCount++;
      }
      if (updatedCount > 0) {
        await batch.commit();
      }

      const adminInfo = await resolveAdminDirectoryAndName(req);
      await writeAdminAuditLogServer({
        module: "Configurações",
        action: "Alteração",
        entityId: "link-customer",
        entityLabel: "Vínculo Pedido-Cliente",
        details: `${updatedCount} pedido(s) vinculado(s) ao cadastro de cliente.`,
        adminName: adminInfo.displayName,
        adminEmail: adminInfo.email,
      });

      res.status(200).json({ success: true, updatedCount });
    } catch (error: any) {
      console.error("[orderController.linkOrdersToCustomer] Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao vincular pedidos ao cliente." });
    }
  },

  /**
   * POST /api/admin/orders/link-batch
   * Protected by requireAdminAuth.
   * Links orders to a production batchId without direct frontend writes.
   */
  linkOrdersToBatch: async (req: Request, res: Response): Promise<void> => {
    try {
      const batchId = String(req.body?.batchId || "").trim();
      const orderIds = Array.isArray(req.body?.orderIds) ? req.body.orderIds : [];
      if (!isSafeFirestoreDocId(batchId)) {
        res.status(400).json({ success: false, error: "ID de lote inválido." });
        return;
      }
      if (orderIds.length === 0) {
        res.status(200).json({ success: true, updatedCount: 0 });
        return;
      }
      if (orderIds.length > 200) {
        res.status(400).json({ success: false, error: "Limite máximo de 200 pedidos por lote." });
        return;
      }

      const batch = dbAdmin.batch();
      let updatedCount = 0;
      for (const rawId of orderIds) {
        const orderId = String(rawId || "").trim();
        if (isSafeFirestoreDocId(orderId)) {
          batch.update(dbAdmin.collection("orders").doc(orderId), {
            batchId,
            updatedAt: new Date(),
          });
          updatedCount++;
        }
      }
      if (updatedCount > 0) {
        await batch.commit();
      }

      res.status(200).json({ success: true, updatedCount });
    } catch (error: any) {
      console.error("[orderController.linkOrdersToBatch] Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao vincular pedidos ao lote." });
    }
  },

  /**
   * POST /api/orders/:id/update
   * Updates an order, executing atomic stock, financial recomputation, MP preference invalidation,
   * PRONTO transition, timeline, version snapshots, finance sync, audit logs, and automations.
   */
  updateOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id || "").trim();
      const { updateData, expectedUpdatedAt } = req.body || {};

      if (!isSafeFirestoreDocId(id)) {
        res.status(400).json({ success: false, error: "ID do pedido inválido." });
        return;
      }

      if (!updateData || typeof updateData !== "object") {
        res.status(400).json({ success: false, error: "Dados de atualização inválidos." });
        return;
      }

      const sessionRole = (req as Request & { adminSession?: { role?: string } }).adminSession?.role;
      const incomingKeys = Object.keys(updateData).filter(
        (key) => updateData[key] !== undefined && key !== "updatedBy"
      );

      if (sessionRole === "FINANCEIRO") {
        res.status(403).json({
          success: false,
          code: "FIELD_PERMISSION_DENIED",
          error: "O papel FINANCEIRO possui apenas leitura/ações financeiras específicas e não pode editar dados gerais do pedido.",
        });
        return;
      }

      if (sessionRole === "PRODUCAO") {
        const allowedForProduction = new Set([
          "status",
          "productionStage",
          "productionDate",
          "productionStatusHistory",
          "deliveryStatus",
          "deliveryDate",
          "observations",
          "recoveredItems",
          "updatedBy",
          "batchId",
        ]);
        const forbiddenProductionFields = incomingKeys.filter((k) => !allowedForProduction.has(k));
        if (forbiddenProductionFields.length > 0) {
          res.status(403).json({
            success: false,
            code: "FIELD_PERMISSION_DENIED",
            forbiddenFields: forbiddenProductionFields,
            error: `O papel PRODUCAO não tem permissão para alterar os campos: ${forbiddenProductionFields.join(", ")}.`,
          });
          return;
        }
      }

      if (sessionRole && sessionRole !== "ADMINISTRADOR") {
        const financialOnlyFields = new Set([
          "payments",
          "paidAmount",
          "remainingValue",
          "remainingAmount",
          "paymentStatus",
          "hasSignal",
          "signalValue",
          "marketplaceTax",
          "operationType",
        ]);
        const forbiddenFinancialFields = incomingKeys.filter((k) => financialOnlyFields.has(k));
        if (forbiddenFinancialFields.length > 0) {
          res.status(403).json({
            success: false,
            code: "FIELD_PERMISSION_DENIED",
            forbiddenFields: forbiddenFinancialFields,
            error: `O papel ${sessionRole} não possui permissão financeira para alterar: ${forbiddenFinancialFields.join(", ")}.`,
          });
          return;
        }
      }

      const adminInfo = await resolveAdminDirectoryAndName(req, updateData.updatedBy);
      const resolvedAdminDisplayName = adminInfo.displayName;

      const orderRef = dbAdmin.collection("orders").doc(id);
      let updatedSnapshotData: any = null;
      let previousOrderData: any = null;
      let versionSnapshotToSave: any = null;
      let orderMissing = false;
      let versionConflict: { serverUpdatedAt: string } | null = null;

      await dbAdmin.runTransaction(async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists) {
          orderMissing = true;
          return;
        }

        const currentOrder = orderSnap.data() as any;
        previousOrderData = currentOrder;

        if (expectedUpdatedAt) {
          const expectedMs = Date.parse(String(expectedUpdatedAt));
          const serverRaw = currentOrder.updatedAt;
          const serverMs =
            typeof serverRaw?.toMillis === "function"
              ? serverRaw.toMillis()
              : typeof serverRaw?.seconds === "number"
                ? serverRaw.seconds * 1000
                : serverRaw
                  ? Date.parse(String(serverRaw))
                  : NaN;
          if (Number.isFinite(expectedMs) && Number.isFinite(serverMs) && serverMs - expectedMs > 1000) {
            versionConflict = { serverUpdatedAt: new Date(serverMs).toISOString() };
            return;
          }
        }

        const oldStatus = normalizeAdminOrderStatus(currentOrder.status);

        const payload: any = stripUndefinedDeep({ ...updateData, updatedAt: new Date() });
        delete payload.id;
        delete payload.payAmount;
        delete payload.checkoutTokenHash;
        delete payload.idempotencyKeyHash;
        // Reschedule metadata is exclusively managed via /api/admin/orders/:id/reschedule-delivery
        delete payload.originalDeliveryDate;
        delete payload.deliveryRescheduleHistory;
        delete payload.isDeliveryRescheduled;
        delete payload.deliveryRescheduledCount;
        delete payload.lastRescheduledAt;
        delete payload.lastRescheduledBy;
        delete payload.lastRescheduleReason;
        // Individual unit checklist is exclusively managed via /api/admin/orders/:id/production-checklist
        delete payload.productionUnitChecklist;
        delete payload.productionChecklistHistory;
        delete payload.productionChecklistUpdatedAt;

        if (payload.status) {
          payload.status = normalizeAdminOrderStatus(payload.status);
          if (payload.status === "fully_paid") {
            payload.paymentStatus = "paid";
          }
        }

        let newStatus = payload.status || oldStatus;

        if (payload.history) {
          if (Array.isArray(payload.history)) {
            payload.history = payload.history;
          } else {
            payload.history = FieldValue.arrayUnion(payload.history);
          }
        }

        // Preserve existing historical payments; reject arbitrary replacement that erases recorded payments
        const existingPayments = Array.isArray(currentOrder.payments) ? currentOrder.payments : [];
        if (existingPayments.length > 0 && Array.isArray(payload.payments)) {
          const incomingIds = new Set(payload.payments.map((p: any) => p?.id).filter(Boolean));
          const missingOld = existingPayments.filter((p: any) => p?.id && !incomingIds.has(p.id));
          if (missingOld.length > 0) {
            payload.payments = existingPayments;
          }
        }

        // Recompute & persist unified financial summary when any financial field changes.
        // Never registers a payment when saving discounts, freight, or item edits on unpaid orders.
        const financialKeys = [
          "items",
          "discount",
          "shippingCost",
          "pickupFee",
          "deliveryType",
          "total",
          "subtotal",
          "productsTotal",
          "operationType",
        ];
        const hasFinancialChange = financialKeys.some((k) =>
          Object.prototype.hasOwnProperty.call(payload, k)
        );
        const explicitEdit =
          Object.prototype.hasOwnProperty.call(payload, "discount") ||
          Object.prototype.hasOwnProperty.call(payload, "items") ||
          Object.prototype.hasOwnProperty.call(payload, "shippingCost");
        const currentIsPaid =
          String(currentOrder.paymentStatus || "").toLowerCase().trim() === "paid" ||
          String(currentOrder.status || "").toLowerCase().trim() === "fully_paid";

        if (hasFinancialChange && (!currentIsPaid || explicitEdit)) {
          const mergedForFinancials = {
            ...currentOrder,
            ...payload,
            payments: Array.isArray(payload.payments) ? payload.payments : existingPayments,
          };
          const financials = computeOrderFinancials(mergedForFinancials, {
            preserveStoredTotalIfPaid: currentIsPaid && !explicitEdit,
          });

          payload.subtotal = financials.subtotal;
          payload.productsTotal = financials.subtotal;
          payload.discount = financials.discount;
          payload.shippingCost = financials.shippingCost;
          payload.pickupFee = financials.pickupFee;
          payload.total = financials.total;
          payload.paidAmount = financials.paidAmount;
          payload.remainingValue = financials.remainingValue;
          payload.remainingAmount = financials.remainingAmount;
          payload.paymentStatus = financials.paymentStatus;

          // Keep full-payment policy for orders without legacy partial payments
          if (!currentOrder.hasSignal || currentOrder.paymentStatus !== "partial") {
            payload.hasSignal = false;
            payload.signalValue = 0;
            payload.paymentModality = "full";
            payload.paymentMode = "full";
          }

          // Safely invalidate stale pending Mercado Pago preferences when unpaid total changes (preserving history)
          if (shouldInvalidatePendingMpPreference(currentOrder, financials.total)) {
            const prevPrefs = Array.isArray(currentOrder.mpPreviousPreferences)
              ? [...currentOrder.mpPreviousPreferences]
              : [];
            if (currentOrder.mpPreferenceId) {
              prevPrefs.push({
                preferenceId: currentOrder.mpPreferenceId,
                amount: currentOrder.mpPreferenceAmount || Number(currentOrder.total || 0),
                previousTotal: Number(currentOrder.total || 0),
                newTotal: financials.total,
                createdAt: currentOrder.mpPreferenceCreatedAt || new Date().toISOString(),
                invalidatedAt: new Date().toISOString(),
                reason: "admin_order_total_changed",
              });
            }
            Object.assign(payload, CLEARED_MP_PREFERENCE_FIELDS, {
              mpPreferenceInvalidatedAt: new Date().toISOString(),
              ...(prevPrefs.length > 0 ? { mpPreviousPreferences: prevPrefs.slice(-20) } : {}),
            });
          }
        }

        const now = new Date();
        const dateStr = now.toISOString().split("T")[0];
        const timeStr = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
        let existingTimeline: any[] = Array.isArray(currentOrder.timeline)
          ? [...currentOrder.timeline]
          : [];
        if (existingTimeline.length === 0) {
          existingTimeline.push({
            id: `imported_${Date.now()}`,
            date: dateStr,
            time: timeStr,
            description: "Pedido importado para o novo sistema de Timeline",
            user: "Sistema",
            timestamp: Date.now(),
          });
        }
        let timelineAdded = false;

        // Apply automatic PRONTO rule when transitioning to "ready"
        if (payload.status === "ready") {
          const readyResolution = resolveReadyStatusTransition(
            { ...currentOrder, ...payload },
            id
          );
          newStatus = readyResolution.targetStatus;
          payload.status = readyResolution.targetStatus;
          payload.paidAmount = readyResolution.paidAmount;
          payload.remainingValue = readyResolution.remainingValue;
          payload.remainingAmount = readyResolution.remainingAmount;
          if (readyResolution.remainingPaymentSlug) {
            payload.remainingPaymentSlug = readyResolution.remainingPaymentSlug;
            payload.remainingPaymentUrl = readyResolution.remainingPaymentUrl;
          }
          existingTimeline.push({
            id: `ready_${Date.now()}`,
            date: dateStr,
            time: timeStr,
            description: readyResolution.timelineDescription,
            user: resolvedAdminDisplayName,
            timestamp: Date.now(),
          });
          timelineAdded = true;
        } else if (payload.status && payload.status !== oldStatus) {
          const statusMap: Record<string, string> = {
            "novo pedido": "Novo pedido",
            quote: "Orçamento",
            waiting_payment: "Aguardando pagamento",
            waiting_deposit: "Aguardando sinal (legado)",
            approval: "Aguardando aprovação",
            waiting_production: "Aguardando produção",
            production: "Pedido enviado para produção",
            assembly: "Montagem",
            conferencing: "Conferência",
            packaging: "Embalagem",
            ready: "Pronto para entrega",
            waiting_delivery_release: "Aguardando liberação",
            delivery: "Em entrega",
            delivered: "Pedido entregue",
            fully_paid: "Pedido concluído",
            finalized: "Pedido concluído",
            cancelled: "Pedido cancelado",
          };
          const desc =
            payload.status === "production" ||
            payload.status === "delivered" ||
            payload.status === "cancelled" ||
            payload.status === "fully_paid" ||
            payload.status === "finalized"
              ? statusMap[payload.status]
              : `Status alterado para: ${statusMap[payload.status] || payload.status}`;
          existingTimeline.push({
            id: `status_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            date: dateStr,
            time: timeStr,
            description: desc,
            user: resolvedAdminDisplayName,
            timestamp: Date.now(),
          });
          timelineAdded = true;
        }

        // Timeline event for newly registered payment
        const oldPayLen = Array.isArray(currentOrder.payments) ? currentOrder.payments.length : 0;
        const newPayLen = Array.isArray(payload.payments) ? payload.payments.length : oldPayLen;
        if (newPayLen > oldPayLen) {
          const newPay = payload.payments[newPayLen - 1];
          const amountStr =
            newPay && typeof newPay.amount === "number"
              ? ` no valor de ${formatCurrency(newPay.amount)}`
              : "";
          const methodStr = newPay?.method ? ` via ${String(newPay.method).toUpperCase()}` : "";
          existingTimeline.push({
            id: `payment_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            date: dateStr,
            time: timeStr,
            description: `Pagamento registrado${amountStr}${methodStr}`,
            user: resolvedAdminDisplayName,
            timestamp: Date.now(),
          });
          timelineAdded = true;
        }

        // Timeline event for general edits
        if (
          !timelineAdded &&
          ((payload.items && JSON.stringify(payload.items) !== JSON.stringify(currentOrder.items)) ||
            (payload.deliveryDate && payload.deliveryDate !== currentOrder.deliveryDate) ||
            (payload.observations !== undefined && payload.observations !== currentOrder.observations) ||
            (payload.discount !== undefined && Number(payload.discount) !== Number(currentOrder.discount || 0)) ||
            (payload.shippingCost !== undefined && Number(payload.shippingCost) !== Number(currentOrder.shippingCost || 0)) ||
            (payload.total !== undefined && Number(payload.total) !== Number(currentOrder.total || 0)))
        ) {
          existingTimeline.push({
            id: `edit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            date: dateStr,
            time: timeStr,
            description: "Pedido editado",
            user: resolvedAdminDisplayName,
            timestamp: Date.now(),
          });
          timelineAdded = true;
        }

        if (timelineAdded) {
          payload.timeline = existingTimeline;
        }

        // Synchronize productionStage + deliveryStatus with automatic timestamp without touching paymentStatus
        if (payload.status && payload.status !== oldStatus) {
          const derivedStage = normalizeProductionStage(payload.productionStage, newStatus);
          const event = createProductionStatusEvent(
            derivedStage,
            resolvedAdminDisplayName,
            undefined,
            now
          );
          const existingProdHistory = Array.isArray(currentOrder.productionStatusHistory)
            ? [...currentOrder.productionStatusHistory]
            : [];
          if (
            [
              "waiting_production",
              "production",
              "assembly",
              "conferencing",
              "packaging",
              "ready",
              "waiting_delivery_release",
              "delivery",
              "delivered",
            ].includes(String(newStatus))
          ) {
            payload.productionStage = derivedStage;
            payload.productionStatusUpdatedAt = event.isoTimestamp;
            existingProdHistory.push(event);
            payload.productionStatusHistory = existingProdHistory;
            payload.deliveryStatus =
              newStatus === "delivery"
                ? "em_transito"
                : deriveDeliveryStatusForStage(
                    derivedStage,
                    payload.deliveryType || currentOrder.deliveryType
                  );
          } else if (newStatus === "cancelled") {
            payload.deliveryStatus = "cancelado";
          }
        }

        // Prevent clients from accidentally overwriting server-authoritative stock flags
        delete payload.insumosDeducted;
        delete payload.stockControl;

        // Compute & append structured Admin field-level change history (never overwrite)
        const nextVersion = Math.max(1, Number(currentOrder.currentVersion || 1)) + 1;
        const adminDiffs = computeOrderChangeEntries(currentOrder, payload, {
          actor: "admin",
          actorName: resolvedAdminDisplayName,
          version: nextVersion,
        });
        if (adminDiffs.length > 0) {
          const baseHistory =
            Array.isArray(currentOrder.changeHistory) && currentOrder.changeHistory.length > 0
              ? currentOrder.changeHistory
              : [createInitialOrderChangeEntry(currentOrder, "admin", "Administrador")];
          payload.changeHistory = appendOrderChangeHistory(baseHistory, adminDiffs);
          payload.currentVersion = nextVersion;

          const mergedOrder = { ...currentOrder, ...payload };
          versionSnapshotToSave = stripUndefinedDeep({
            orderId: id,
            version: nextVersion,
            author: "admin",
            actorName: resolvedAdminDisplayName,
            comment: "Alteração realizada pelo painel administrativo",
            total: Number(mergedOrder.total || 0),
            itemsCount: Array.isArray(mergedOrder.items) ? mergedOrder.items.length : 0,
            snapshot: {
              customerName: mergedOrder.customerName || "",
              customerCpfCnpj: mergedOrder.customerCpfCnpj || "",
              contact: mergedOrder.contact || "",
              deliveryType: mergedOrder.deliveryType || "delivery",
              address: mergedOrder.address || "",
              retiradaDate: mergedOrder.retiradaDate || "",
              retiradaTime: mergedOrder.retiradaTime || "",
              subtotal: Number(mergedOrder.subtotal ?? mergedOrder.productsTotal ?? 0),
              shippingCost: Number(mergedOrder.shippingCost || 0),
              pickupFee: Number(mergedOrder.pickupFee || 0),
              discount: Number(mergedOrder.discount || 0),
              total: Number(mergedOrder.total || 0),
              items: Array.isArray(mergedOrder.items) ? mergedOrder.items : [],
              observations: mergedOrder.observations || "",
            },
            createdAt: now,
          });
        }

        transaction.update(orderRef, payload);
        updatedSnapshotData = {
          id,
          ...currentOrder,
          ...payload,
          _prevStatus: oldStatus,
          _newStatus: newStatus,
          _hadItemsUpdate: Array.isArray(updateData.items),
        };
      });

      if (orderMissing) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      if (versionConflict) {
        res.status(409).json({
          success: false,
          code: "ORDER_VERSION_CONFLICT",
          serverUpdatedAt: (versionConflict as { serverUpdatedAt: string }).serverUpdatedAt,
          error: "Conflito de edição: este pedido foi alterado em outro dispositivo antes da sincronização.",
        });
        return;
      }

      const oldStatus = updatedSnapshotData?._prevStatus;
      const newStatus = updatedSnapshotData?._newStatus;
      const hadItemsUpdate = updatedSnapshotData?._hadItemsUpdate === true;
      delete updatedSnapshotData._prevStatus;
      delete updatedSnapshotData._newStatus;
      delete updatedSnapshotData._hadItemsUpdate;

      // Persist immutable version snapshot (non-blocking)
      if (versionSnapshotToSave) {
        try {
          await orderRef.collection("versions").add(versionSnapshotToSave);
        } catch (verErr: any) {
          console.warn("[orderController.updateOrder] Non-blocking version snapshot error:", verErr?.message || verErr);
        }
      }

      // Delegate ALL stock movements to centralized orderStockService (prevents duplicate or divergent deductions)
      const reserveStatuses = ["approved", "paid", "fully_paid", "waiting_production"];
      const consumeStatuses = [
        "production",
        "assembly",
        "conferencing",
        "packaging",
        "ready",
        "waiting_delivery_release",
        "delivery",
        "delivered",
      ];
      const actor = resolvedAdminDisplayName;

      try {
        if (newStatus === "cancelled" && oldStatus !== "cancelled") {
          const cancelRes = await cancelAndRecoverOrderStockTx(id, {
            userId: actor,
            recoveredItems: Array.isArray(updateData.recoveredItems) ? updateData.recoveredItems : [],
          });
          updatedSnapshotData.stockControl = cancelRes.stockControl;
          updatedSnapshotData.insumosDeducted =
            cancelRes.state === "deducted" || cancelRes.state === "partially_recovered";
        } else if (consumeStatuses.includes(newStatus)) {
          if (updatedSnapshotData.insumosDeducted !== true) {
            const deductRes = await deductOrderStockTx(id, {
              userId: actor,
              allowPartialStock: true,
            });
            updatedSnapshotData.stockControl = deductRes.stockControl;
            updatedSnapshotData.insumosDeducted = true;
          } else if (hadItemsUpdate) {
            const adjRes = await adjustOrderStockForEditTx(id, updateData.items, { userId: actor });
            updatedSnapshotData.stockControl = adjRes.stockControl;
          }
        } else if (reserveStatuses.includes(newStatus)) {
          if (
            updatedSnapshotData.stockControl?.state !== "reserved" &&
            updatedSnapshotData.insumosDeducted !== true
          ) {
            const resOutcome = await reserveOrderStockTx(id, { userId: actor });
            updatedSnapshotData.stockControl = resOutcome.stockControl;
          } else if (hadItemsUpdate) {
            const adjRes = await adjustOrderStockForEditTx(id, updateData.items, { userId: actor });
            updatedSnapshotData.stockControl = adjRes.stockControl;
          }
        } else if (
          hadItemsUpdate &&
          (updatedSnapshotData.stockControl?.state === "reserved" ||
            updatedSnapshotData.insumosDeducted === true)
        ) {
          const adjRes = await adjustOrderStockForEditTx(id, updateData.items, { userId: actor });
          updatedSnapshotData.stockControl = adjRes.stockControl;
        }
      } catch (stockErr: any) {
        console.warn("[orderController.updateOrder] Non-fatal stock sync warning:", stockErr?.message || stockErr);
      }

      // Sync linked finance entries on server (ERP-087/088/103)
      const isPaidNow =
        updatedSnapshotData.paymentStatus === "paid" ||
        ["paid", "fully_paid"].includes(String(newStatus || ""));
      await syncOrderFinanceEntriesServer({
        orderId: id,
        orderCode: updatedSnapshotData.code || id,
        oldStatus,
        newStatus,
        isPaidNow,
        newTotal:
          typeof updatedSnapshotData.total === "number" ? updatedSnapshotData.total : undefined,
      });

      // Server-side audit log
      await writeAdminAuditLogServer({
        action: newStatus !== oldStatus ? "Mudança de Status" : "Alteração",
        entityId: id,
        entityLabel: updatedSnapshotData.code || id,
        oldData: newStatus !== oldStatus ? oldStatus : previousOrderData,
        newData: newStatus !== oldStatus ? newStatus : updatedSnapshotData,
        details:
          newStatus !== oldStatus
            ? { observations: `Status alterado de ${oldStatus} para ${newStatus}` }
            : undefined,
        companyId: updatedSnapshotData.companyId || OFFICIAL_COMPANY_ID,
        adminName: resolvedAdminDisplayName,
        adminEmail: adminInfo.email,
      });

      // Non-blocking server-side Telegram automations for status transitions
      if (newStatus && newStatus !== oldStatus) {
        const orderCode = updatedSnapshotData.code || id;
        const adminOrderUrl = buildAdminOrderUrl(String(orderCode));
        const customerName = updatedSnapshotData.customerName || "Não informado";
        if (
          ["production", "paid", "fully_paid"].includes(newStatus) &&
          ["waiting_payment", "novo pedido"].includes(oldStatus)
        ) {
          void dispatchTelegramMessage({
            type: "payment_confirmed",
            dedupKey: `order_status_paid_${id}_${newStatus}`,
            message: `💰 PAGAMENTO CONFIRMADO\n\nPedido: #${orderCode}\nCliente: ${customerName}\nValor: ${formatCurrency(Number(updatedSnapshotData.total || 0))}\n\nAbrir Pedido: ${adminOrderUrl}`,
            source: "orderController.updateOrder",
          }).catch((tgErr) => {
            console.warn("[orderController.updateOrder] Falha não bloqueante no envio Telegram (payment_confirmed):", tgErr?.message || "erro desconhecido");
          });
        } else if (newStatus === "cancelled") {
          void dispatchTelegramMessage({
            type: "order_canceled",
            dedupKey: `order_status_cancelled_${id}`,
            message: `❌ PEDIDO CANCELADO\n\nPedido: #${orderCode}\nCliente: ${customerName}\n\nAbrir Pedido: ${adminOrderUrl}`,
            source: "orderController.updateOrder",
          }).catch((tgErr) => {
            console.warn("[orderController.updateOrder] Falha não bloqueante no envio Telegram (order_canceled):", tgErr?.message || "erro desconhecido");
          });
        } else if (newStatus === "delivered") {
          void dispatchTelegramMessage({
            type: "order_completed",
            dedupKey: `order_status_delivered_${id}`,
            message: `📦 PEDIDO FINALIZADO\n\nPedido: #${orderCode}\nCliente: ${customerName}\n\nAbrir Pedido: ${adminOrderUrl}`,
            source: "orderController.updateOrder",
          }).catch((tgErr) => {
            console.warn("[orderController.updateOrder] Falha não bloqueante no envio Telegram (order_completed):", tgErr?.message || "erro desconhecido");
          });
        }
      }

      res.status(200).json({
        success: true,
        order: stripOrderInternalSecurityFields(updatedSnapshotData),
        message: "Pedido atualizado e transação executada com sucesso.",
      });
    } catch (error: any) {
      console.error("[orderController.updateOrder] Transaction Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao atualizar pedido com transação atômica." });
    }
  },

  /**
   * POST /api/orders/:id/version
   * Adds a validated artwork/adjustment version entry to order history (requires authorization).
   */
  addVersion: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id || "").trim();
      const { versionData } = req.body || {};

      if (!id || id.length > 128 || !versionData || typeof versionData !== "object") {
        res.status(400).json({ success: false, error: "Dados de versão inválidos." });
        return;
      }

      const comment = typeof versionData.comment === "string" ? versionData.comment.trim() : "";
      if (comment.length > 2000) {
        res.status(400).json({ success: false, error: "Comentário excede o limite de 2000 caracteres." });
        return;
      }

      const orderSnap = await findOrderDocByReference(id);
      if (!orderSnap || !orderSnap.exists) {
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Autorização necessária para registrar versão neste pedido.",
        });
        return;
      }

      const orderData = (orderSnap.data() || {}) as Record<string, any>;
      const access = await resolveOrderAccess(req, orderSnap.id, orderData, {
        allowCheckoutToken: true,
        allowReviewToken: true,
      });

      if (!access.authorized || !access.role) {
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Autorização necessária para registrar versão neste pedido.",
        });
        return;
      }

      const versionNumber = Number.isFinite(Number(versionData.version))
        ? Math.max(1, Math.floor(Number(versionData.version)))
        : 1;

      await orderSnap.ref.collection("versions").add({
        orderId: orderSnap.id,
        version: versionNumber,
        comment,
        author: access.role === "admin" ? "admin" : "customer",
        createdAt: new Date(),
      });

      res.status(200).json({ success: true, message: "Versão adicionada." });
    } catch (error: any) {
      console.error("[orderController.addVersion] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao adicionar versão." });
    }
  },

  /**
   * POST /api/admin/orders/:id/remaining-link
   * Protected by requireAdminAuth.
   * Ensures a cryptographically random remainingPaymentSlug for legacy partial orders.
   */
  getOrCreateAdminRemainingLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawId = String(req.params.id || "").trim();
      const orderDoc = await findOrderDocByReference(rawId);
      if (!orderDoc || !orderDoc.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }
      const issued = await issueRecoveryCredentialsForScope(orderDoc, "remaining");
      if (!issued.ok) {
        res.status((issued as any).statusCode || 400).json({ success: false, error: (issued as any).error });
        return;
      }
      const origin = resolveServerPublicOrigin(req);
      res.status(200).json({
        success: true,
        orderId: issued.orderId,
        code: issued.code,
        remainingPaymentSlug: issued.remainingPaymentSlug,
        remainingPaymentUrl: issued.remainingPaymentUrl,
        fullUrl: `${origin}${issued.remainingPaymentUrl}`,
      });
    } catch (error: any) {
      console.error("[orderController.getOrCreateAdminRemainingLink] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao gerar link seguro de saldo restante." });
    }
  },

  /**
   * POST /api/admin/orders/:id/reschedule-delivery
   * Protected by requireAdminAuth.
   * Atomically updates the active delivery forecast while preserving the immutable original
   * 15-calendar-day forecast, full reschedule audit history, statuses, financials, and versions.
   */
  rescheduleDelivery: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawId = String(req.params.id || "").trim();
      if (!isSafeFirestoreDocId(rawId)) {
        res.status(400).json({ success: false, error: "ID do pedido inválido." });
        return;
      }

      const body = req.body && typeof req.body === "object" ? req.body : {};
      const orderRef = dbAdmin.collection("orders").doc(rawId);

      // Verify caller identity strictly from the authenticated admin session
      const adminInfo = await resolveAdminDirectoryAndName(req);

      let orderMissing = false;
      let validationError: { error: string; field: string } | null = null;
      let updatedSnapshotData: any = null;
      let createdEntry: any = null;

      await dbAdmin.runTransaction(async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists) {
          orderMissing = true;
          return;
        }

        const currentOrder = orderSnap.data() as Record<string, any>;
        const currentDate = resolveOrderActiveDeliveryDate(currentOrder);
        const originalDeliveryDate = resolveOrderOriginalDeliveryDate(currentOrder);

        const validation = validateDeliveryRescheduleInput({
          newDate: body.newDate,
          reason: body.reason,
          currentDate,
        });

        if ("error" in validation) {
          validationError = { error: validation.error, field: validation.field };
          return;
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const entryId = `resched_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
        const previousHistory = getOrderRescheduleHistory(currentOrder);

        const entry = {
          id: entryId,
          previousDate: currentDate || originalDeliveryDate || "",
          newDate: validation.normalizedDate,
          reason: validation.normalizedReason,
          changedAt: nowIso,
          changedBy: adminInfo.displayName || "Administrador",
          ...(adminInfo.email ? { changedByEmail: adminInfo.email } : {}),
        };
        createdEntry = entry;

        const nextHistory = [...previousHistory, entry];
        const prevLabel = entry.previousDate ? formatDateKeyBR(entry.previousDate) : "Não definida";
        const newLabel = formatDateKeyBR(entry.newDate);

        const existingTimeline = Array.isArray(currentOrder.timeline) ? currentOrder.timeline : [];
        const timelineEvent = {
          id: `reschedule_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          date: nowIso.split("T")[0],
          time: now.toLocaleTimeString("pt-BR", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "America/Sao_Paulo",
          }),
          description: `Entrega reagendada de ${prevLabel} para ${newLabel}. Justificativa: ${validation.normalizedReason}`,
          user: adminInfo.displayName || "Administrador",
          timestamp: Date.now(),
        };

        const currentVersion = Number(currentOrder.currentVersion || 1) || 1;
        const changeEntry = {
          id: `chg_resched_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          timestamp: nowIso,
          actor: "admin" as const,
          actorName: adminInfo.displayName || "Administrador",
          field: "deliveryDate",
          fieldLabel: "Entrega reagendada",
          previousValue: prevLabel,
          newValue: `${newLabel}\nJustificativa: ${validation.normalizedReason}`,
          version: currentVersion,
        };
        const nextChangeHistory = appendOrderChangeHistory(currentOrder.changeHistory, [changeEntry]);

        const deliveryTypeNorm = String(currentOrder.deliveryType || "").trim().toLowerCase();
        const isPickup = deliveryTypeNorm === "retirada" || deliveryTypeNorm === "pickup";

        const updateFields: Record<string, any> = {
          deliveryDate: validation.normalizedDate,
          originalDeliveryDate: originalDeliveryDate || currentDate || validation.normalizedDate,
          isDeliveryRescheduled: true,
          deliveryRescheduledCount: nextHistory.length,
          lastRescheduledAt: nowIso,
          lastRescheduledBy: adminInfo.displayName || "Administrador",
          lastRescheduleReason: validation.normalizedReason,
          deliveryRescheduleHistory: nextHistory,
          timeline: [...existingTimeline, timelineEvent],
          changeHistory: nextChangeHistory,
          updatedAt: now,
          updatedBy: adminInfo.displayName || "Administrador",
        };

        if (isPickup) {
          updateFields.retiradaDate = validation.normalizedDate;
        }

        transaction.update(orderRef, stripUndefinedDeep(updateFields));
        updatedSnapshotData = {
          id: rawId,
          ...currentOrder,
          ...updateFields,
        };
      });

      if (orderMissing) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      if (validationError) {
        const ve = validationError as { error: string; field: string };
        res.status(400).json({
          success: false,
          field: ve.field,
          error: ve.error,
        });
        return;
      }

      if (updatedSnapshotData && createdEntry) {
        await writeAdminAuditLogServer({
          module: "Pedidos",
          action: "Alteração de Prazo",
          entityId: rawId,
          entityLabel: `Pedido #${updatedSnapshotData.code || rawId}`,
          oldData: { deliveryDate: createdEntry.previousDate },
          newData: {
            deliveryDate: createdEntry.newDate,
            originalDeliveryDate: updatedSnapshotData.originalDeliveryDate,
            reason: createdEntry.reason,
          },
          details: {
            previousDate: createdEntry.previousDate,
            newDate: createdEntry.newDate,
            originalDeliveryDate: updatedSnapshotData.originalDeliveryDate,
            reason: createdEntry.reason,
            rescheduleCount: updatedSnapshotData.deliveryRescheduledCount,
          },
          companyId: updatedSnapshotData.companyId,
          adminName: adminInfo.displayName,
          adminEmail: adminInfo.email,
        });
      }

      res.status(200).json({
        success: true,
        order: stripOrderInternalSecurityFields(updatedSnapshotData),
        rescheduleEntry: createdEntry,
      });
    } catch (error: any) {
      console.error("[orderController.rescheduleDelivery] Error:", error);
      res.status(500).json({
        success: false,
        error: "Erro ao reagendar a entrega do pedido.",
      });
    }
  },

  /**
   * POST /api/admin/orders/:id/production-checklist
   * Protected by requireAdminAuth.
   * Atomically completes, reopens, or classifies an individual personalization unit
   * using its stable unique identifier (never raw name strings), preserving history
   * and synchronizing producedUnits/totalUnits/unitProductionProgress across modules.
   */
  updateProductionChecklist: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawId = String(req.params.id || "").trim();
      if (!isSafeFirestoreDocId(rawId)) {
        res.status(400).json({ success: false, error: "ID do pedido inválido." });
        return;
      }

      const validation = validateChecklistMutationInput(req.body);
      if ("error" in validation) {
        res.status(400).json({
          success: false,
          field: validation.field,
          error: validation.error,
        });
        return;
      }

      const adminInfo = await resolveAdminDirectoryAndName(req);
      const actorName = adminInfo.displayName || "Administrador";
      const orderRef = dbAdmin.collection("orders").doc(rawId);

      let orderMissing = false;
      let unitMissing = false;
      let conflictError: string | null = null;
      let conflictServerUpdatedAt: string | undefined;
      let updatedSnapshotData: any = null;
      let updatedStats: any = null;
      let updatedUnit: any = null;

      await dbAdmin.runTransaction(async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists) {
          orderMissing = true;
          return;
        }

        const currentOrder = orderSnap.data() as Record<string, any>;
        const units = extractOrderChecklistUnits(currentOrder);
        const unitIdx = units.findIndex((u) => u.id === validation.unitId);
        if (unitIdx < 0) {
          unitMissing = true;
          return;
        }

        const target = units[unitIdx];

        const expectedUpdatedAt = req.body?.expectedUpdatedAt;
        if (expectedUpdatedAt) {
          const expectedMs = Date.parse(String(expectedUpdatedAt));
          const serverRaw = currentOrder.updatedAt;
          const serverMs =
            typeof serverRaw?.toMillis === "function"
              ? serverRaw.toMillis()
              : typeof serverRaw?.seconds === "number"
                ? serverRaw.seconds * 1000
                : serverRaw
                  ? Date.parse(String(serverRaw))
                  : NaN;
          if (Number.isFinite(expectedMs) && Number.isFinite(serverMs) && serverMs - expectedMs > 1000) {
            conflictServerUpdatedAt = new Date(serverMs).toISOString();
            conflictError = "Conflito de edição: este pedido foi alterado em outro dispositivo antes da sincronização.";
            return;
          }
        }

        const now = new Date();
        const nowIso = now.toISOString();
        const previousCompleted = Boolean(target.completed);
        const previousGender = target.gender;

        let nextUnit = { ...target };
        let historyAction: "complete" | "reopen" | "classify" = "complete";

        if (validation.action === "classify") {
          if (previousCompleted || target.locked) {
            conflictError = "Esta unidade já foi concluída e está bloqueada. Desfaça a marcação antes de alterar a classificação.";
            return;
          }
          nextUnit = {
            ...nextUnit,
            gender: validation.gender!,
            genderConfirmed: true,
          };
          historyAction = "classify";
        } else {
          const nextCompleted =
            validation.action === "complete"
              ? true
              : validation.action === "reopen"
                ? false
                : Boolean(validation.completed);

          if (nextCompleted === previousCompleted) {
            updatedStats = computeChecklistStats(units);
            updatedUnit = nextUnit;
            updatedSnapshotData = { id: rawId, ...currentOrder, productionUnitChecklist: units };
            return;
          }

          historyAction = nextCompleted ? "complete" : "reopen";
          nextUnit = {
            ...nextUnit,
            completed: nextCompleted,
            locked: nextCompleted,
            ...(nextCompleted
              ? { completedAt: nowIso, completedBy: actorName }
              : { reopenedAt: nowIso, reopenedBy: actorName }),
          };
        }

        const nextUnits = [...units];
        nextUnits[unitIdx] = nextUnit;

        const stats = computeChecklistStats(nextUnits);
        const existingHistory = getChecklistHistoryList(currentOrder);
        const historyEntry = {
          id: `chk_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
          unitId: nextUnit.id,
          unitName: nextUnit.name,
          action: historyAction,
          previousCompleted,
          nextCompleted: nextUnit.completed,
          previousGender,
          nextGender: nextUnit.gender,
          timestamp: nowIso,
          actorName,
          ...(adminInfo.email ? { actorEmail: adminInfo.email } : {}),
        };

        // Keep history bounded at 1000 recent entries to stay comfortably inside Firestore 1MB limit
        const nextHistory = [...existingHistory, historyEntry].slice(-1000);
        const unitProductionProgress = buildUnitProductionProgressSummaryFromChecklist(
          nextUnits,
          nowIso,
          actorName
        );

        const updateFields: Record<string, any> = {
          productionUnitChecklist: nextUnits,
          productionChecklistHistory: nextHistory,
          productionChecklistUpdatedAt: nowIso,
          producedUnits: stats.produced,
          totalUnits: stats.total,
          unitProductionProgress,
          updatedAt: now,
          updatedBy: actorName,
        };

        transaction.update(orderRef, stripUndefinedDeep(updateFields));

        updatedStats = stats;
        updatedUnit = nextUnit;
        updatedSnapshotData = {
          id: rawId,
          ...currentOrder,
          ...updateFields,
        };
      });

      if (orderMissing) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      if (unitMissing) {
        res.status(404).json({ success: false, error: "Unidade personalizada não encontrada neste pedido." });
        return;
      }

      if (conflictError) {
        res.status(409).json({
          success: false,
          code: "CHECKLIST_VERSION_CONFLICT",
          ...(conflictServerUpdatedAt ? { serverUpdatedAt: conflictServerUpdatedAt } : {}),
          error: conflictError,
        });
        return;
      }

      res.status(200).json({
        success: true,
        order: stripOrderInternalSecurityFields(updatedSnapshotData),
        unit: updatedUnit,
        stats: updatedStats,
      });
    } catch (error: any) {
      console.error("[orderController.updateProductionChecklist] Error:", error);
      res.status(500).json({
        success: false,
        error: "Erro ao atualizar checklist de produção.",
      });
    }
  },

  /**
   * POST /api/orders/public/recovery/request-challenge
   */
  requestRemainingRecovery: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, cpfCnpj, channel } = req.body || {};
      const resolvedChannel: OwnershipChallengeChannel =
        channel === "email" ? "email" : "whatsapp";
      const result = await requestOrderLinkRecovery({
        req,
        orderCodeOrId: String(orderId || ""),
        cpfCnpj: String(cpfCnpj || ""),
        channel: resolvedChannel,
        scope: "remaining",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({
          success: false,
          code: (result as any).code,
          error: (result as any).error,
        });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[orderController.requestRemainingRecovery] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao solicitar recuperação do link de pagamento." });
    }
  },

  /**
   * POST /api/orders/public/recovery/verify-code
   */
  verifyRemainingRecoveryCode: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, challengeId, code, cpfCnpj } = req.body || {};
      const result = await completeOrderLinkRecoveryWithCode({
        req,
        orderCodeOrId: String(orderId || ""),
        challengeId: String(challengeId || ""),
        code: String(code || ""),
        cpfCnpj: String(cpfCnpj || ""),
        scope: "remaining",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[orderController.verifyRemainingRecoveryCode] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao validar código de recuperação." });
    }
  },

  /**
   * POST /api/orders/public/recovery/poll
   */
  pollRemainingRecovery: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, challengeId, pollSecret, cpfCnpj } = req.body || {};
      const result = await pollOrderLinkRecovery({
        orderCodeOrId: String(orderId || ""),
        challengeId: String(challengeId || ""),
        pollSecret: String(pollSecret || ""),
        cpfCnpj: String(cpfCnpj || ""),
        scope: "remaining",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[orderController.pollRemainingRecovery] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar verificação do link de pagamento." });
    }
  },

  /**
   * POST /api/orders/public/recovery/session
   */
  recoverRemainingWithSession: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.body || {};
      const result = await recoverOrderLinkByFirebaseSession({
        req,
        orderCodeOrId: String(orderId || ""),
        scope: "remaining",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[orderController.recoverRemainingWithSession] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao recuperar link pela conta autenticada." });
    }
  },

  /**
   * POST /api/admin/orders/reset-versions
   * Protected by requireAdminAuth.
   * Deletes nested orders/{id}/versions subcollections exclusively via backend Admin SDK
   * during explicit system reset operations (requires confirmReset === true).
   */
  resetOrderVersions: async (req: Request, res: Response): Promise<void> => {
    try {
      const adminSession = (req as Request & { adminSession?: { role?: string } }).adminSession;
      if (!adminSession || adminSession.role !== "ADMINISTRADOR") {
        res.status(403).json({
          success: false,
          error: "Acesso negado: apenas administradores autorizados podem executar o reset de versões.",
        });
        return;
      }

      if (req.body?.confirmReset !== true) {
        res.status(400).json({
          success: false,
          error: "Confirmação explícita (confirmReset: true) obrigatória para remover versões de pedidos.",
        });
        return;
      }

      const ordersSnap = await dbAdmin.collection("orders").get();
      let deletedCount = 0;

      for (const orderDoc of ordersSnap.docs) {
        const versionsSnap = await orderDoc.ref.collection("versions").get();
        if (versionsSnap.empty) continue;
        for (let i = 0; i < versionsSnap.docs.length; i += 400) {
          const batch = dbAdmin.batch();
          const chunk = versionsSnap.docs.slice(i, i + 400);
          for (const vDoc of chunk) {
            batch.delete(vDoc.ref);
          }
          await batch.commit();
          deletedCount += chunk.length;
        }
      }

      const adminInfo = await resolveAdminDirectoryAndName(req);
      await writeAdminAuditLogServer({
        module: "Configurações",
        action: "Exclusão",
        entityId: "orders_versions_reset",
        entityLabel: "Reset de Versões de Pedidos",
        details: `${deletedCount} versão(ões) de pedido removida(s) via reset administrativo.`,
        adminName: adminInfo.displayName,
        adminEmail: adminInfo.email,
      });

      res.status(200).json({ success: true, deletedCount });
    } catch (error: any) {
      console.error("[orderController.resetOrderVersions] Error:", error);
      res.status(500).json({
        success: false,
        error: error.message || "Erro ao limpar histórico de versões dos pedidos.",
      });
    }
  },

  /**
   * POST /api/admin/orders/reset
   * Protected by requireAdminAuth.
   * Deletes all nested orders/{id}/versions subcollections and parent orders documents
   * exclusively via backend Admin SDK during explicit system reset operations.
   * Requires ADMINISTRADOR role, confirmReset === true, and confirmationText === "RESETAR SISTEMA".
   */
  resetOrders: async (req: Request, res: Response): Promise<void> => {
    try {
      const adminSession = (req as Request & { adminSession?: { role?: string } }).adminSession;
      if (!adminSession || adminSession.role !== "ADMINISTRADOR") {
        res.status(403).json({
          success: false,
          error: "Acesso negado: apenas administradores autorizados podem executar o reset de pedidos.",
        });
        return;
      }

      const confirmationText =
        typeof req.body?.confirmationText === "string"
          ? req.body.confirmationText.trim().toUpperCase()
          : "";

      if (req.body?.confirmReset !== true || confirmationText !== "RESETAR SISTEMA") {
        res.status(400).json({
          success: false,
          error:
            'Confirmação explícita obrigatória (confirmReset: true e confirmationText: "RESETAR SISTEMA") para remover pedidos.',
        });
        return;
      }

      const ordersSnap = await dbAdmin.collection("orders").get();
      let deletedVersionsCount = 0;
      let deletedOrdersCount = 0;

      // 1. Delete nested versions subcollections first
      for (const orderDoc of ordersSnap.docs) {
        const versionsSnap = await orderDoc.ref.collection("versions").get();
        if (versionsSnap.empty) continue;
        for (let i = 0; i < versionsSnap.docs.length; i += 400) {
          const batch = dbAdmin.batch();
          const chunk = versionsSnap.docs.slice(i, i + 400);
          for (const vDoc of chunk) {
            batch.delete(vDoc.ref);
          }
          await batch.commit();
          deletedVersionsCount += chunk.length;
        }
      }

      // 2. Delete parent orders documents
      for (let i = 0; i < ordersSnap.docs.length; i += 400) {
        const batch = dbAdmin.batch();
        const chunk = ordersSnap.docs.slice(i, i + 400);
        for (const orderDoc of chunk) {
          batch.delete(orderDoc.ref);
        }
        await batch.commit();
        deletedOrdersCount += chunk.length;
      }

      const deletedCount = deletedOrdersCount + deletedVersionsCount;
      const adminInfo = await resolveAdminDirectoryAndName(req);
      await writeAdminAuditLogServer({
        module: "Configurações",
        action: "Exclusão",
        entityId: "orders_reset",
        entityLabel: "Reset de Pedidos",
        details: `${deletedOrdersCount} pedido(s) e ${deletedVersionsCount} versão(ões) removido(s) via reset administrativo.`,
        adminName: adminInfo.displayName,
        adminEmail: adminInfo.email,
      });

      res.status(200).json({
        success: true,
        deletedOrdersCount,
        deletedVersionsCount,
        deletedCount,
      });
    } catch (error: any) {
      console.error("[orderController.resetOrders] Error:", error);
      res.status(500).json({
        success: false,
        error: error.message || "Erro ao limpar pedidos durante o reset do sistema.",
      });
    }
  },

  /**
   * POST /api/admin/orders/restore
   * Protected by requireAdminAuth.
   * Restores orders documents from a validated backup payload exclusively via backend Admin SDK.
   * Requires ADMINISTRADOR role, confirmRestore === true, confirmationText === "RESTAURAR",
   * and validates EVERY order document before performing any write (zero partial writes on invalid input).
   * Supports optional validateOnly: true for preflight verification prior to restoring other collections.
   */
  restoreOrders: async (req: Request, res: Response): Promise<void> => {
    try {
      const adminSession = (req as Request & { adminSession?: { role?: string } }).adminSession;
      if (!adminSession || adminSession.role !== "ADMINISTRADOR") {
        res.status(403).json({
          success: false,
          error: "Acesso negado: apenas administradores autorizados podem restaurar pedidos.",
        });
        return;
      }

      const confirmationText =
        typeof req.body?.confirmationText === "string"
          ? req.body.confirmationText.trim().toUpperCase()
          : "";

      if (req.body?.confirmRestore !== true || confirmationText !== "RESTAURAR") {
        res.status(400).json({
          success: false,
          error:
            'Confirmação explícita obrigatória (confirmRestore: true e confirmationText: "RESTAURAR") para restaurar pedidos.',
        });
        return;
      }

      const rawOrders = req.body?.orders;
      if (!Array.isArray(rawOrders)) {
        res.status(400).json({
          success: false,
          error: "Backup inválido: a lista de pedidos ('orders') deve ser um array.",
        });
        return;
      }

      const MAX_RESTORE_ORDERS = 5000;
      if (rawOrders.length > MAX_RESTORE_ORDERS) {
        res.status(400).json({
          success: false,
          error: `Backup excede o limite de segurança de ${MAX_RESTORE_ORDERS} pedidos por restauração.`,
        });
        return;
      }

      const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
      const MAX_NESTING_DEPTH = 20;
      const MAX_DOC_BYTES = 900 * 1024;

      const sanitizeRestoreValue = (value: unknown, depth: number, fieldPath: string): any => {
        if (depth > MAX_NESTING_DEPTH) {
          throw new Error(`Profundidade máxima excedida em '${fieldPath}'.`);
        }
        if (value === null || value === undefined) return value;
        if (typeof value === "number") {
          if (!Number.isFinite(value)) {
            throw new Error(`Número inválido em '${fieldPath}'.`);
          }
          return value;
        }
        if (typeof value === "string" || typeof value === "boolean") {
          return value;
        }
        if (Array.isArray(value)) {
          return value
            .filter((item) => item !== undefined)
            .map((item, idx) => sanitizeRestoreValue(item, depth + 1, `${fieldPath}[${idx}]`));
        }
        if (typeof value === "object") {
          const proto = Object.getPrototypeOf(value);
          if (proto !== Object.prototype && proto !== null) {
            throw new Error(`Tipo de objeto inválido em '${fieldPath}'.`);
          }
          const out: Record<string, any> = {};
          for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
            if (!key || FORBIDDEN_KEYS.has(key) || key.startsWith("$")) {
              throw new Error(`Chave proibida ou inválida ('${key}') em '${fieldPath}'.`);
            }
            if (val !== undefined) {
              out[key] = sanitizeRestoreValue(val, depth + 1, `${fieldPath}.${key}`);
            }
          }
          return out;
        }
        throw new Error(`Valor não suportado em '${fieldPath}'.`);
      };

      // Validate ALL order documents before performing ANY Firestore write
      const validatedEntries: Array<{ id: string; data: Record<string, any> }> = [];
      const seenIds = new Set<string>();

      for (let i = 0; i < rawOrders.length; i++) {
        const rawDoc = rawOrders[i];
        if (!rawDoc || typeof rawDoc !== "object" || Array.isArray(rawDoc)) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o pedido na posição ${i} não é um objeto válido.`,
          });
          return;
        }

        const { id: rawId, ...rest } = rawDoc as Record<string, unknown>;
        if (typeof rawId !== "string") {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o pedido na posição ${i} não possui um 'id' textual válido.`,
          });
          return;
        }

        const cleanId = rawId.trim();
        if (
          !cleanId ||
          cleanId.length > 128 ||
          cleanId.includes("/") ||
          cleanId.includes("\\") ||
          cleanId === "." ||
          cleanId === ".." ||
          /^__.*__$/.test(cleanId) ||
          FORBIDDEN_KEYS.has(cleanId)
        ) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o identificador '${cleanId || rawId}' na posição ${i} não é seguro ou permitido.`,
          });
          return;
        }

        if (seenIds.has(cleanId)) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: identificador de pedido duplicado ('${cleanId}').`,
          });
          return;
        }
        seenIds.add(cleanId);

        let sanitizedData: Record<string, any>;
        try {
          sanitizedData = sanitizeRestoreValue(rest, 0, `orders.${cleanId}`);
        } catch (validationErr: any) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: ${validationErr?.message || `dados inválidos no pedido '${cleanId}'.`}`,
          });
          return;
        }

        if (!sanitizedData || Object.keys(sanitizedData).length === 0) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o pedido '${cleanId}' não contém dados para restauração.`,
          });
          return;
        }

        if ("total" in sanitizedData && sanitizedData.total !== null) {
          if (typeof sanitizedData.total !== "number" || !Number.isFinite(sanitizedData.total) || sanitizedData.total < 0) {
            res.status(400).json({
              success: false,
              error: `Backup inválido: o campo 'total' do pedido '${cleanId}' é inválido.`,
            });
            return;
          }
        }

        if ("items" in sanitizedData && sanitizedData.items !== null && !Array.isArray(sanitizedData.items)) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o campo 'items' do pedido '${cleanId}' deve ser uma lista.`,
          });
          return;
        }

        if ("code" in sanitizedData && sanitizedData.code !== null && typeof sanitizedData.code !== "string") {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o campo 'code' do pedido '${cleanId}' deve ser texto.`,
          });
          return;
        }

        const serializedBytes = Buffer.byteLength(JSON.stringify(sanitizedData), "utf8");
        if (serializedBytes > MAX_DOC_BYTES) {
          res.status(400).json({
            success: false,
            error: `Backup inválido: o pedido '${cleanId}' excede o tamanho máximo permitido por documento.`,
          });
          return;
        }

        validatedEntries.push({ id: cleanId, data: sanitizedData });
      }

      if (req.body?.validateOnly === true) {
        res.status(200).json({
          success: true,
          validatedCount: validatedEntries.length,
          validateOnly: true,
        });
        return;
      }

      let restoredCount = 0;
      for (let i = 0; i < validatedEntries.length; i += 400) {
        const batch = dbAdmin.batch();
        const chunk = validatedEntries.slice(i, i + 400);
        for (const entry of chunk) {
          batch.set(dbAdmin.collection("orders").doc(entry.id), entry.data);
        }
        await batch.commit();
        restoredCount += chunk.length;
      }

      const sourceFileName =
        typeof req.body?.sourceFileName === "string"
          ? req.body.sourceFileName.trim().slice(0, 160)
          : "";

      const adminInfo = await resolveAdminDirectoryAndName(req);
      await writeAdminAuditLogServer({
        module: "Configurações",
        action: "Restauração",
        entityId: "orders_restore",
        entityLabel: "Restauração de Pedidos",
        details: `${restoredCount} pedido(s) restaurado(s) via backend administrativo${sourceFileName ? ` (arquivo: ${sourceFileName})` : ""}.`,
        adminName: adminInfo.displayName,
        adminEmail: adminInfo.email,
      });

      res.status(200).json({
        success: true,
        restoredCount,
      });
    } catch (error: any) {
      console.error("[orderController.restoreOrders] Error:", error);
      res.status(500).json({
        success: false,
        error: error.message || "Erro ao restaurar pedidos no servidor.",
      });
    }
  },
};
