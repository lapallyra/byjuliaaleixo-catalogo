/**
 * [TEMPORÁRIO PARA TESTE]
 * Mecanismo temporário e exclusivo de ambiente local/desenvolvimento para permitir
 * que testes automatizados em navegador headless acessem o Admin sem alterar
 * regras do Firestore, permissões ou segurança de produção.
 *
 * COMO REMOVER APÓS OS TESTES:
 * 1. Excluir este arquivo (`src/server/middleware/tempAdminTestAccess.ts`).
 * 2. Remover as rotas `/admin/dev-test-*` em `src/server/routes/api.ts`.
 * 3. Remover os blocos marcados com `[TEMPORÁRIO PARA TESTE]` em `AuthProvider.tsx`,
 *    `AdminOrchestratorSystem.tsx`, `AdminDashboard.tsx` e `OrderWizardModal.tsx`.
 */
import type { Request, Response } from "express";
import { FieldValue } from "firebase-admin/firestore";
import { dbAdmin } from "../config/firebaseAdmin.js";
import { type AdminSessionPayload, signAdminToken } from "./adminSession.js";
import {
  CLEARED_MP_PREFERENCE_FIELDS,
  computeOrderFinancials,
  shouldInvalidatePendingMpPreference,
} from "../../utils/orderRules.js";
import { stripSecretSettings } from "../../utils/settingsSecurity.js";
import { stripOrderInternalSecurityFields } from "../services/orderAccessService.js";

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function extractHostname(rawHost?: string): string {
  if (!rawHost || typeof rawHost !== "string") return "";
  const first = rawHost.split(",")[0].trim().toLowerCase();
  if (first.startsWith("[")) {
    const end = first.indexOf("]");
    return end !== -1 ? first.slice(0, end + 1) : first;
  }
  return first.split(":")[0];
}

export function isLocalDevTestEnvironment(req: Request): boolean {
  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    return false;
  }

  const remoteAddr = (req.socket?.remoteAddress || "").toLowerCase();
  const isLoopbackSocket =
    remoteAddr === "127.0.0.1" ||
    remoteAddr === "::1" ||
    remoteAddr === "::ffff:127.0.0.1";
  if (!isLoopbackSocket) {
    return false;
  }

  const hostName = extractHostname(req.headers.host) || extractHostname(req.hostname);
  if (!LOCAL_HOSTNAMES.has(hostName)) {
    return false;
  }

  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    try {
      const originHost = new URL(origin).hostname.toLowerCase();
      if (!LOCAL_HOSTNAMES.has(originHost)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function assertTempTestSession(req: Request, res: Response): boolean {
  if (!isLocalDevTestEnvironment(req)) {
    res.status(403).json({
      success: false,
      error: "Acesso temporário de teste disponível apenas em ambiente local de desenvolvimento.",
    });
    return false;
  }

  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  if (!session || session.sub !== "temp-dev-test") {
    res.status(403).json({
      success: false,
      error: "Sessão de teste local inválida.",
    });
    return false;
  }

  return true;
}

function serializeFirestoreValue(value: any): any {
  if (value === null || value === undefined) return value;
  if (typeof value?.toDate === "function") {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(serializeFirestoreValue);
  }
  if (typeof value === "object") {
    if (typeof value._seconds === "number" && typeof value._nanoseconds === "number") {
      return new Date(value._seconds * 1000).toISOString();
    }
    if (typeof value.seconds === "number" && typeof value.nanoseconds === "number") {
      return new Date(value.seconds * 1000).toISOString();
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = serializeFirestoreValue(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * [TEMPORÁRIO PARA TESTE] POST /api/admin/dev-test-session
 * Emite um token efêmero de sessão de teste apenas em localhost + NODE_ENV !== production.
 */
export function createDevTestSessionHandler(req: Request, res: Response): void {
  if (!isLocalDevTestEnvironment(req)) {
    res.status(403).json({
      success: false,
      error: "Acesso temporário de teste disponível apenas em ambiente local de desenvolvimento.",
    });
    return;
  }

  const { token, expiresAt, payload } = signAdminToken(1800, "temp-dev-test");
  res.status(200).json({
    success: true,
    token,
    expiresAt,
    role: payload.role,
    isTempTest: true,
  });
}

/**
 * [TEMPORÁRIO PARA TESTE] GET /api/admin/dev-test-bootstrap
 * Lê dados iniciais via Admin SDK no servidor local para evitar permission-denied
 * no painel Admin durante testes automatizados sem alterar as regras do Firestore.
 */
export async function getDevTestBootstrapHandler(req: Request, res: Response): Promise<void> {
  if (!assertTempTestSession(req, res)) return;

  const scope = typeof req.query.scope === "string" ? req.query.scope : "all";
  const includeCore = scope === "all" || scope === "core";
  const includeSecondary = scope === "all" || scope === "secondary";

  try {
    const emptySnap = { docs: [] as any[] };
    const [
      productsSnap,
      ordersSnap,
      customersSnap,
      insumosSnap,
      equipamentosSnap,
      settingsSnap,
      suggestionsSnap,
      feedbacksSnap,
      funnelSnap,
      auditSnap,
    ] = await Promise.all([
      includeCore ? dbAdmin.collection("products").limit(200).get() : Promise.resolve(emptySnap),
      includeCore ? dbAdmin.collection("orders").limit(200).get() : Promise.resolve(emptySnap),
      includeCore ? dbAdmin.collection("customers").limit(200).get() : Promise.resolve(emptySnap),
      includeSecondary ? dbAdmin.collection("insumos").limit(200).get() : Promise.resolve(emptySnap),
      includeSecondary ? dbAdmin.collection("equipamentos").limit(200).get() : Promise.resolve(emptySnap),
      includeCore ? dbAdmin.collection("settings").limit(100).get() : Promise.resolve(emptySnap),
      includeSecondary ? dbAdmin.collection("suggestions").limit(100).get() : Promise.resolve(emptySnap),
      includeSecondary ? dbAdmin.collection("feedbacks").limit(100).get() : Promise.resolve(emptySnap),
      includeSecondary ? dbAdmin.collection("checkout_funnel_logs").limit(100).get() : Promise.resolve(emptySnap),
      includeSecondary ? dbAdmin.collection("audit_logs").limit(100).get() : Promise.resolve(emptySnap),
    ]);

    const products = productsSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
    const orders = ordersSnap.docs
      .map((d) => stripOrderInternalSecurityFields(serializeFirestoreValue({ id: d.id, ...d.data() })))
      .sort((a: any, b: any) => {
        const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return tb - ta;
      });
    const customers = customersSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
    const insumos = insumosSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
    const equipamentos = equipamentosSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));

    const settings: Record<string, any> = {};
    settingsSnap.docs.forEach((d) => {
      settings[d.id] = stripSecretSettings(serializeFirestoreValue({ id: d.id, ...d.data() }));
    });

    const suggestions = suggestionsSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
    const feedbacks = feedbacksSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
    const checkoutEvents = funnelSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));
    const auditLogs = auditSnap.docs.map((d) => serializeFirestoreValue({ id: d.id, ...d.data() }));

    res.status(200).json({
      success: true,
      scope,
      products,
      orders,
      customers,
      insumos,
      equipamentos,
      settings,
      suggestions,
      feedbacks,
      checkoutEvents,
      auditLogs,
    });
  } catch (error: any) {
    console.error("[TEMP TEST] Bootstrap error:", error);
    const msg = String(error?.message || "");
    const isQuotaError = error?.code === 8 || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("Quota exceeded");
    if (isQuotaError) {
      console.warn("[TEMP TEST] Firestore quota exceeded. Returning graceful fallback empty data.");
      res.status(200).json({
        success: true,
        quotaExceeded: true,
        products: [],
        orders: [],
        customers: [],
        insumos: [],
        equipamentos: [],
        settings: {},
        suggestions: [],
        feedbacks: [],
        checkoutEvents: [],
        auditLogs: [],
      });
      return;
    }
    res.status(500).json({ success: false, error: "Falha ao carregar dados locais de teste." });
  }
}

function generateTempOrderCode(companyId: string = "madrinha"): string {
  const prefixMap: Record<string, string> = {
    pallyra: "LP",
    guennita: "CG",
    mimada: "MS",
    tuttymimo: "TM",
    madrinha: "MD",
  };
  const prefix = prefixMap[companyId] || "MD";
  const random = Math.floor(10000 + Math.random() * 90000).toString();
  return `${prefix}${random}`;
}

/**
 * [TEMPORÁRIO PARA TESTE] POST /api/admin/dev-test-orders
 */
export async function createDevTestOrderHandler(req: Request, res: Response): Promise<void> {
  if (!assertTempTestSession(req, res)) return;

  try {
    const data = req.body || {};
    const code = String(data.code || generateTempOrderCode(data.companyId)).trim();
    const now = new Date();
    const financials = computeOrderFinancials({ ...data, payments: [] }, { preserveStoredTotalIfPaid: false });
    const orderPayload = {
      ...data,
      subtotal: financials.subtotal,
      productsTotal: financials.subtotal,
      discount: financials.discount,
      shippingCost: financials.shippingCost,
      pickupFee: financials.pickupFee,
      total: financials.total,
      paidAmount: 0,
      remainingValue: financials.remainingValue,
      remainingAmount: financials.remainingAmount,
      paymentStatus: financials.paymentStatus,
      paymentModality: "full",
      paymentMode: "full",
      hasSignal: false,
      signalValue: 0,
      payments: [],
      code,
      companyId: data.companyId || "madrinha",
      status: data.status || "novo pedido",
      operationType: data.operationType || "sale",
      createdAt: FieldValue.serverTimestamp(),
      dateFormatted: now.toLocaleDateString("pt-BR"),
      timeline: [
        {
          id: `created_${Date.now()}`,
          date: now.toISOString().split("T")[0],
          time: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
          description: "Pedido criado (Teste Local Admin)",
          user: "Teste Local Admin",
          timestamp: Date.now(),
        },
      ],
    };

    await dbAdmin.collection("orders").doc(code).set(orderPayload);
    const saved = await dbAdmin.collection("orders").doc(code).get();
    res.status(200).json({
      success: true,
      orderId: code,
      order: stripOrderInternalSecurityFields(serializeFirestoreValue({ id: saved.id, ...saved.data() })),
    });
  } catch (error: any) {
    console.error("[TEMP TEST] Create order error:", error);
    res.status(500).json({ success: false, error: error?.message || "Erro ao salvar pedido de teste." });
  }
}

/**
 * [TEMPORÁRIO PARA TESTE] PATCH /api/admin/dev-test-orders/:id
 */
export async function updateDevTestOrderHandler(req: Request, res: Response): Promise<void> {
  if (!assertTempTestSession(req, res)) return;

  try {
    const id = String(req.params.id || "").trim();
    if (!id) {
      res.status(400).json({ success: false, error: "ID do pedido ausente." });
      return;
    }

    const docRef = dbAdmin.collection("orders").doc(id);
    const existingSnap = await docRef.get();
    const existingData = existingSnap.exists ? (existingSnap.data() as Record<string, any>) : {};

    const updateData: Record<string, any> = { ...(req.body || {}) };
    delete updateData.id;

    // Preserve historical payments if present
    const existingPayments = Array.isArray(existingData.payments) ? existingData.payments : [];
    if (existingPayments.length > 0 && Array.isArray(updateData.payments)) {
      const incomingIds = new Set(updateData.payments.map((p: any) => p?.id).filter(Boolean));
      const missingOld = existingPayments.filter((p: any) => p?.id && !incomingIds.has(p.id));
      if (missingOld.length > 0) {
        updateData.payments = existingPayments;
      }
    }

    const financials = computeOrderFinancials(
      { ...existingData, ...updateData, payments: updateData.payments ?? existingPayments },
      { preserveStoredTotalIfPaid: false }
    );
    updateData.subtotal = financials.subtotal;
    updateData.productsTotal = financials.subtotal;
    updateData.discount = financials.discount;
    updateData.shippingCost = financials.shippingCost;
    updateData.pickupFee = financials.pickupFee;
    updateData.total = financials.total;
    updateData.paidAmount = financials.paidAmount;
    updateData.remainingValue = financials.remainingValue;
    updateData.remainingAmount = financials.remainingAmount;
    updateData.paymentStatus = financials.paymentStatus;
    if (!existingData.hasSignal || existingData.paymentStatus !== "partial") {
      updateData.hasSignal = false;
      updateData.signalValue = 0;
      updateData.paymentModality = "full";
      updateData.paymentMode = "full";
    }
    if (shouldInvalidatePendingMpPreference(existingData, financials.total)) {
      Object.assign(updateData, CLEARED_MP_PREFERENCE_FIELDS, {
        mpPreferenceInvalidatedAt: new Date().toISOString(),
      });
    }
    updateData.updatedAt = FieldValue.serverTimestamp();

    await docRef.set(updateData, { merge: true });
    res.status(200).json({ success: true, orderId: id });
  } catch (error: any) {
    console.error("[TEMP TEST] Update order error:", error);
    res.status(500).json({ success: false, error: error?.message || "Erro ao atualizar pedido de teste." });
  }
}

/**
 * [TEMPORÁRIO PARA TESTE] DELETE /api/admin/dev-test-orders/:id
 */
export async function deleteDevTestOrderHandler(req: Request, res: Response): Promise<void> {
  if (!assertTempTestSession(req, res)) return;

  try {
    const id = String(req.params.id || "").trim();
    if (!id) {
      res.status(400).json({ success: false, error: "ID do pedido ausente." });
      return;
    }

    await dbAdmin.collection("orders").doc(id).delete();
    res.status(200).json({ success: true, orderId: id });
  } catch (error: any) {
    console.error("[TEMP TEST] Delete order error:", error);
    res.status(500).json({ success: false, error: error?.message || "Erro ao excluir pedido de teste." });
  }
}

/**
 * [TEMPORÁRIO PARA TESTE] POST /api/admin/dev-test-customers
 */
export async function createDevTestCustomerHandler(req: Request, res: Response): Promise<void> {
  if (!assertTempTestSession(req, res)) return;

  try {
    const data = req.body || {};
    const customerCode = Array.from({ length: 7 }, () => Math.floor(Math.random() * 10)).join("");
    const ref = await dbAdmin.collection("customers").add({
      ...data,
      code: customerCode,
      companyId: data.companyId || "madrinha",
      status: data.status || "Ativo",
      totalSpent: Number(data.totalSpent || 0),
      ordersCount: Number(data.ordersCount || 0),
      createdAt: FieldValue.serverTimestamp(),
    });
    const saved = await ref.get();
    res.status(200).json({
      success: true,
      customerId: ref.id,
      customer: serializeFirestoreValue({ id: saved.id, ...saved.data() }),
    });
  } catch (error: any) {
    console.error("[TEMP TEST] Create customer error:", error);
    res.status(500).json({ success: false, error: error?.message || "Erro ao cadastrar cliente de teste." });
  }
}
