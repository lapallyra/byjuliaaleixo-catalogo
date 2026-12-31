import crypto from "node:crypto";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import type {
  CompanyId,
  Customer,
  LegacyMatchOrderFlag,
  Order,
  PendingDebtReviewAlert,
  PendingOrderBalanceItem,
} from "@lapallyra/contracts";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import {
  calculateOrderOpenBalance,
  identifyCustomerAndPendingBalances,
  normalizeCpfCnpjDigits,
  normalizePhoneDigits,
  roundCurrency2,
  type CustomerPendingLookupResult,
  type LegacyPossibleMatchCandidate,
} from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";

/**
 * Loads Admin customers and candidate orders from Firestore and evaluates
 * customer identity + valid open pending balances authoritatively on the server.
 */
export async function resolveCustomerPendingBalancesFromDb(params: {
  cpfCnpj?: string | null;
  name?: string | null;
  contact?: string | null;
  currentOrderId?: string | null;
  currentOrderCode?: string | null;
  strongOwnershipVerified?: boolean;
  /** Strictly server-resolved customerId (existing order or verified Admin). NEVER raw guest input! */
  trustedCustomerId?: string | null;
  /** Strictly server-verified Firebase Auth caller identity. */
  verifiedCaller?: { uid: string; email: string; emailVerified: boolean } | null;
}): Promise<CustomerPendingLookupResult> {
  const [customersSnap, ordersSnap] = await Promise.all([
    dbAdmin.collection("customers").limit(1500).get(),
    dbAdmin.collection("orders").limit(2500).get(),
  ]);

  const customers = customersSnap.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Partial<Customer>),
  }));

  const orders = ordersSnap.docs.map((doc) => ({
    id: doc.id,
    ...(doc.data() as Partial<Order>),
  }));

  return identifyCustomerAndPendingBalances({
    input: {
      cpfCnpj: params.cpfCnpj,
      name: params.name,
      contact: params.contact,
    },
    customers,
    orders,
    currentOrderId: params.currentOrderId,
    currentOrderCode: params.currentOrderCode,
    strongOwnershipVerified: Boolean(params.strongOwnershipVerified),
    trustedCustomerId: params.trustedCustomerId || null,
    verifiedCaller: params.verifiedCaller || null,
  });
}

/**
 * Creates or updates a deduplicated Admin review alert when a legacy registration
 * without CPF/CNPJ matches a checkout customer by name or phone.
 * NEVER charges the customer automatically.
 */
export async function persistLegacyMatchReviewAlert(params: {
  companyId?: CompanyId;
  checkoutOrderId?: string;
  checkoutOrderCode?: string;
  checkoutCustomerName: string;
  checkoutCustomerCpfCnpj: string;
  checkoutCustomerPhone: string;
  legacyMatches: LegacyPossibleMatchCandidate[];
}): Promise<LegacyMatchOrderFlag | null> {
  const first = params.legacyMatches[0];
  if (!first) return null;
  const isAmbiguousSharedCnpj = first.matchedBy === "shared_cnpj_ambiguous";
  if (!isAmbiguousSharedCnpj && first.pendingOrders.length === 0) return null;

  const cleanCpf = normalizeCpfCnpjDigits(params.checkoutCustomerCpfCnpj);
  const cleanPhone = normalizePhoneDigits(params.checkoutCustomerPhone);
  const dedupeSeed = [
    params.checkoutOrderId || "pre_order",
    first.matchedBy,
    cleanCpf || cleanPhone || params.checkoutCustomerName.trim().toLowerCase(),
    first.customerId || first.customerName.trim().toLowerCase(),
  ].join("__");
  const alertId = `legacy_${crypto.createHash("sha256").update(dedupeSeed).digest("hex").slice(0, 20)}`;

  const now = new Date();
  const nowIso = now.toISOString();
  const alertRef = dbAdmin.collection("pending_debt_review_alerts").doc(alertId);
  const existingSnap = await alertRef.get();

  const matchLabel =
    first.matchedBy === "shared_cnpj_ambiguous"
      ? "CNPJ compartilhado entre múltiplos departamentos"
      : first.matchedBy === "phone_and_name"
        ? "nome e WhatsApp"
        : first.matchedBy === "phone"
          ? "WhatsApp"
          : "nome";

  const reason = isAmbiguousSharedCnpj
    ? `CNPJ compartilhado entre múltiplas secretarias/departamentos (${first.customerName}). Pedido NÃO foi vinculado automaticamente e nenhuma pendência de outra unidade (${formatCurrency(first.pendingTotalAmount)}) foi cobrada — conferir e vincular manualmente à secretaria correta no Admin.`
    : `Possível correspondência por ${matchLabel} com cadastro antigo sem CPF/CNPJ (${first.customerName}). Saldo em aberto de ${formatCurrency(first.pendingTotalAmount)} NÃO foi cobrado automaticamente — conferir titularidade no Admin.`;

  const alertPayload: Omit<PendingDebtReviewAlert, "id"> = {
    companyId: params.companyId || OFFICIAL_COMPANY_ID,
    status: existingSnap.exists
      ? ((existingSnap.data()?.status as PendingDebtReviewAlert["status"]) || "pending_review")
      : "pending_review",
    ...(params.checkoutOrderId ? { checkoutOrderId: params.checkoutOrderId } : {}),
    ...(params.checkoutOrderCode ? { checkoutOrderCode: params.checkoutOrderCode } : {}),
    checkoutCustomerName: params.checkoutCustomerName.trim(),
    checkoutCustomerCpfCnpj: params.checkoutCustomerCpfCnpj.trim(),
    checkoutCustomerPhone: params.checkoutCustomerPhone.trim(),
    ...(first.customerId ? { matchedCustomerId: first.customerId } : {}),
    matchedCustomerName: first.customerName,
    ...(first.customerPhone ? { matchedCustomerPhone: first.customerPhone } : {}),
    matchedBy: first.matchedBy,
    reason,
    pendingOrders: first.pendingOrders,
    pendingTotalAmount: first.pendingTotalAmount,
    createdAt: existingSnap.exists ? existingSnap.data()?.createdAt || now : now,
    updatedAt: now,
  };

  await alertRef.set(alertPayload, { merge: true });

  if (!existingSnap.exists) {
    await dbAdmin.collection("audit_logs").add({
      module: "Clientes",
      action: isAmbiguousSharedCnpj
        ? "Vínculo Ambíguo por CNPJ Compartilhado (Conferência Admin)"
        : "Possível Correspondência sem CPF/CNPJ (Conferência Admin)",
      documentId: params.checkoutOrderId || alertId,
      description: alertPayload.reason,
      companyId: params.companyId || OFFICIAL_COMPANY_ID,
      createdAt: now,
    });
  }

  return {
    alertId,
    ...(first.customerId ? { matchedCustomerId: first.customerId } : {}),
    matchedCustomerName: first.customerName,
    ...(first.customerPhone ? { matchedCustomerPhone: first.customerPhone } : {}),
    matchedBy: first.matchedBy,
    pendingOrdersCount: first.pendingOrders.length,
    pendingTotalAmount: first.pendingTotalAmount,
    pendingOrderCodes: first.pendingOrders.map((o) => o.code),
    flaggedAt: nowIso,
  };
}

export interface RevalidatedOrderBillingResult {
  currentOrderTotal: number;
  pendingBalanceAmount: number;
  pendingBalanceOrders: PendingOrderBalanceItem[];
  consolidatedTotal: number;
  ownershipConfirmed: boolean;
  requiresOwnershipVerification: boolean;
  requiresAdminDepartmentReview?: boolean;
  possibleLegacyMatches?: LegacyPossibleMatchCandidate[];
  matchedCustomerId?: string;
  matchedCustomerName?: string;
  changed: boolean;
}

/**
 * Revalidates live open balances from Firestore immediately before generating
 * a Mercado Pago preference so paid/updated/cancelled prior orders are never
 * charged twice or with stale balances, and unverified debts cannot be bypassed.
 */
export async function revalidateOrderPendingBalances(
  orderDocId: string,
  orderData: Partial<Order> & Record<string, any>,
  options?: {
    strongOwnershipVerified?: boolean;
    verifiedCaller?: { uid: string; email: string; emailVerified: boolean } | null;
  }
): Promise<RevalidatedOrderBillingResult> {
  const currentOrderTotal = roundCurrency2(Math.max(0, Number(orderData.total || 0)));
  const prevPendingAmount = roundCurrency2(Math.max(0, Number(orderData.pendingBalanceAmount || 0)));
  const prevPendingIds = Array.isArray(orderData.pendingBalanceOrders)
    ? orderData.pendingBalanceOrders.map((p: any) => `${p.orderId}:${roundCurrency2(Number(p.remainingAmount || 0))}`).sort().join("|")
    : "";

  const cpfDigits = normalizeCpfCnpjDigits(orderData.customerCpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return {
      currentOrderTotal,
      pendingBalanceAmount: 0,
      pendingBalanceOrders: [],
      consolidatedTotal: currentOrderTotal,
      ownershipConfirmed: false,
      requiresOwnershipVerification: false,
      changed: prevPendingAmount > 0,
    };
  }

  // Server-persisted `pendingBalanceOwnershipConfirmed` (strictly protected from client writes)
  // OR freshly verified strong ownership passed from the current authenticated request
  const hasServerVerifiedOwnership =
    Boolean(options?.strongOwnershipVerified) ||
    orderData.pendingBalanceOwnershipConfirmed === true;

  const lookup = await resolveCustomerPendingBalancesFromDb({
    cpfCnpj: orderData.customerCpfCnpj,
    name: orderData.customerName,
    contact: orderData.contact,
    currentOrderId: orderDocId,
    currentOrderCode: orderData.code || orderDocId,
    strongOwnershipVerified: hasServerVerifiedOwnership,
    trustedCustomerId: typeof orderData.customerId === "string" ? orderData.customerId.trim() : null,
    verifiedCaller: options?.verifiedCaller || null,
  });

  const requiresAdminDepartmentReview = lookup.status === "ambiguous_department_review";
  const requiresOwnershipVerification =
    !requiresAdminDepartmentReview &&
    lookup.status === "ownership_verification_required" &&
    lookup.hasPendingBalances;

  const ownershipConfirmed = requiresAdminDepartmentReview ? false : lookup.ownershipConfirmed;
  const livePendingOrders: PendingOrderBalanceItem[] = requiresAdminDepartmentReview
    ? []
    : lookup.pendingOrders;
  const livePendingTotal = requiresAdminDepartmentReview ? 0 : lookup.pendingTotalAmount;
  const matchedCustomerId = requiresAdminDepartmentReview
    ? undefined
    : lookup.matchedCustomerId || orderData.customerId || orderData.pendingBalanceCustomerId;
  const matchedCustomerName = requiresAdminDepartmentReview
    ? undefined
    : lookup.matchedCustomerName || orderData.pendingBalanceCustomerName;

  const pendingBalanceAmount = ownershipConfirmed ? livePendingTotal : 0;
  const pendingBalanceOrders = ownershipConfirmed ? livePendingOrders : [];
  const consolidatedTotal = roundCurrency2(currentOrderTotal + pendingBalanceAmount);

  const nextPendingIds = pendingBalanceOrders
    .map((p) => `${p.orderId}:${roundCurrency2(p.remainingAmount)}`)
    .sort()
    .join("|");

  const changed =
    Math.abs(pendingBalanceAmount - prevPendingAmount) >= 0.01 ||
    prevPendingIds !== nextPendingIds;

  return {
    currentOrderTotal,
    pendingBalanceAmount,
    pendingBalanceOrders,
    consolidatedTotal,
    ownershipConfirmed,
    requiresOwnershipVerification,
    requiresAdminDepartmentReview,
    possibleLegacyMatches: lookup.possibleLegacyMatches,
    matchedCustomerId,
    matchedCustomerName,
    changed,
  };
}

/**
 * Recomputes and syncs a customer's `pendingBalance` summary field after settlement.
 * Strictly isolated per `customerId` when a CNPJ is shared across multiple departments.
 */
export async function syncCustomerPendingBalanceAfterSettlement(params: {
  customerId?: string;
  cpfCnpj?: string;
}): Promise<void> {
  try {
    const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
    let targetCustomerDocId = String(params.customerId || "").trim();

    const customersSnap = await dbAdmin.collection("customers").limit(1500).get();
    const matchingDocs = (cpfDigits.length === 11 || cpfDigits.length === 14)
      ? customersSnap.docs.filter((d) => normalizeCpfCnpjDigits(d.data()?.cpfCnpj) === cpfDigits)
      : [];

    if (!targetCustomerDocId) {
      // Never pick arbitrarily if multiple departments share this CNPJ
      if (matchingDocs.length !== 1) return;
      targetCustomerDocId = matchingDocs[0].id;
    }

    const targetDoc = customersSnap.docs.find((d) => d.id === targetCustomerDocId);
    if (!targetDoc) return;
    const custData = targetDoc.data() as Partial<Customer>;
    const resolvedCpf = cpfDigits || normalizeCpfCnpjDigits(custData.cpfCnpj);

    const sameDocCount = resolvedCpf
      ? customersSnap.docs.filter((d) => normalizeCpfCnpjDigits(d.data()?.cpfCnpj) === resolvedCpf).length
      : 0;
    const isSharedDocument = sameDocCount > 1;

    const ordersSnap = await dbAdmin.collection("orders").limit(2500).get();
    let totalOpen = 0;
    for (const doc of ordersSnap.docs) {
      const o = doc.data() as Partial<Order>;
      const oCpf = normalizeCpfCnpjDigits(o.customerCpfCnpj);
      const belongs = isSharedDocument
        ? o.customerId === targetCustomerDocId
        : o.customerId === targetCustomerDocId ||
          (!o.customerId && Boolean(resolvedCpf) && oCpf === resolvedCpf);
      if (!belongs) continue;
      const evalRes = calculateOrderOpenBalance(o);
      if (evalRes.isEligible && evalRes.remainingAmount > 0.01) {
        totalOpen = roundCurrency2(totalOpen + evalRes.remainingAmount);
      }
    }

    await dbAdmin.collection("customers").doc(targetCustomerDocId).update({
      pendingBalance: totalOpen,
      updatedAt: new Date(),
    });
  } catch (err) {
    console.warn("[pendingBalanceService] Non-blocking customer pendingBalance sync error:", err);
  }
}
