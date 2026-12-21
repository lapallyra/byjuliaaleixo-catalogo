import crypto from "node:crypto";
import { dbAdmin } from "../config/firebaseAdmin.js";
import type {
  CompanyId,
  Customer,
  LegacyMatchOrderFlag,
  Order,
  PendingDebtReviewAlert,
  PendingOrderBalanceItem,
} from "../../types.js";
import { OFFICIAL_COMPANY_ID } from "../../config/company.js";
import {
  calculateOrderOpenBalance,
  identifyCustomerAndPendingBalances,
  normalizeCpfCnpjDigits,
  normalizePhoneDigits,
  roundCurrency2,
  type CustomerPendingLookupResult,
  type LegacyPossibleMatchCandidate,
} from "../../utils/pendingBalances.js";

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
  ownershipPhoneLast4?: string | null;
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
    ownershipPhoneLast4: params.ownershipPhoneLast4,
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
  if (!first || first.pendingOrders.length === 0) return null;

  const cleanCpf = normalizeCpfCnpjDigits(params.checkoutCustomerCpfCnpj);
  const cleanPhone = normalizePhoneDigits(params.checkoutCustomerPhone);
  const dedupeSeed = [
    params.checkoutOrderId || "pre_order",
    cleanCpf || cleanPhone || params.checkoutCustomerName.trim().toLowerCase(),
    first.customerId || first.customerName.trim().toLowerCase(),
  ].join("__");
  const alertId = `legacy_${crypto.createHash("sha256").update(dedupeSeed).digest("hex").slice(0, 20)}`;

  const now = new Date();
  const nowIso = now.toISOString();
  const alertRef = dbAdmin.collection("pending_debt_review_alerts").doc(alertId);
  const existingSnap = await alertRef.get();

  const matchLabel =
    first.matchedBy === "phone_and_name"
      ? "nome e WhatsApp"
      : first.matchedBy === "phone"
        ? "WhatsApp"
        : "nome";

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
    reason: `Possível correspondência por ${matchLabel} com cadastro antigo sem CPF/CNPJ (${first.customerName}). Saldo em aberto de R$ ${first.pendingTotalAmount.toFixed(2).replace(".", ",")} NÃO foi cobrado automaticamente — conferir titularidade no Admin.`,
    pendingOrders: first.pendingOrders,
    pendingTotalAmount: first.pendingTotalAmount,
    createdAt: existingSnap.exists ? existingSnap.data()?.createdAt || now : now,
    updatedAt: now,
  };

  await alertRef.set(alertPayload, { merge: true });

  if (!existingSnap.exists) {
    await dbAdmin.collection("audit_logs").add({
      module: "Clientes",
      action: "Possível Correspondência sem CPF/CNPJ (Conferência Admin)",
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
  matchedCustomerId?: string;
  matchedCustomerName?: string;
  changed: boolean;
}

/**
 * Revalidates live open balances from Firestore immediately before generating
 * a Mercado Pago preference so paid/updated/cancelled prior orders are never
 * charged twice or with stale balances.
 */
export async function revalidateOrderPendingBalances(
  orderDocId: string,
  orderData: Partial<Order> & Record<string, any>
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
      changed: prevPendingAmount > 0,
    };
  }

  const lookup = await resolveCustomerPendingBalancesFromDb({
    cpfCnpj: orderData.customerCpfCnpj,
    name: orderData.customerName,
    contact: orderData.contact,
    currentOrderId: orderDocId,
    currentOrderCode: orderData.code || orderDocId,
  });

  // Respect previously verified ownership (e.g., if customer confirmed phone last-4 in Step 2)
  // while still verifying live remaining amounts from Firestore for each pending order.
  let ownershipConfirmed = lookup.ownershipConfirmed;
  let livePendingOrders: PendingOrderBalanceItem[] = lookup.pendingOrders;
  let livePendingTotal = lookup.pendingTotalAmount;
  let matchedCustomerId = lookup.matchedCustomerId || orderData.pendingBalanceCustomerId;
  let matchedCustomerName = lookup.matchedCustomerName || orderData.pendingBalanceCustomerName;

  if (
    !ownershipConfirmed &&
    orderData.pendingBalanceOwnershipConfirmed === true &&
    Array.isArray(orderData.pendingBalanceOrders) &&
    orderData.pendingBalanceOrders.length > 0
  ) {
    // Re-read each previously confirmed pending order directly from Firestore to get live balance
    const refreshed: PendingOrderBalanceItem[] = [];
    for (const prevItem of orderData.pendingBalanceOrders as PendingOrderBalanceItem[]) {
      if (!prevItem?.orderId || prevItem.orderId === orderDocId) continue;
      const snap = await dbAdmin.collection("orders").doc(prevItem.orderId).get();
      if (!snap.exists) continue;
      const data = { id: snap.id, ...(snap.data() as any) };
      const orderCpf = normalizeCpfCnpjDigits(data.customerCpfCnpj);
      if (orderCpf && orderCpf !== cpfDigits) continue;
      const evalRes = calculateOrderOpenBalance(data);
      if (!evalRes.isEligible || evalRes.remainingAmount <= 0.01) continue;
      refreshed.push({
        orderId: snap.id,
        code: String(data.code || snap.id),
        createdAt: prevItem.createdAt || "",
        status: String(data.status || ""),
        paymentStatus: String(data.paymentStatus || "pending"),
        originalTotal: evalRes.total,
        paidAmount: evalRes.paidAmount,
        remainingAmount: evalRes.remainingAmount,
      });
    }
    ownershipConfirmed = true;
    livePendingOrders = refreshed;
    livePendingTotal = roundCurrency2(
      refreshed.reduce((sum, item) => sum + item.remainingAmount, 0)
    );
  }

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
    matchedCustomerId,
    matchedCustomerName,
    changed,
  };
}

/**
 * Recomputes and syncs a customer's `pendingBalance` summary field after settlement.
 */
export async function syncCustomerPendingBalanceAfterSettlement(params: {
  customerId?: string;
  cpfCnpj?: string;
}): Promise<void> {
  try {
    const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
    let targetCustomerDocId = params.customerId || "";

    if (!targetCustomerDocId && (cpfDigits.length === 11 || cpfDigits.length === 14)) {
      const snap = await dbAdmin.collection("customers").limit(1500).get();
      const found = snap.docs.find(
        (d) => normalizeCpfCnpjDigits(d.data()?.cpfCnpj) === cpfDigits
      );
      if (found) targetCustomerDocId = found.id;
    }

    if (!targetCustomerDocId) return;

    const custSnap = await dbAdmin.collection("customers").doc(targetCustomerDocId).get();
    if (!custSnap.exists) return;
    const custData = custSnap.data() as Partial<Customer>;
    const resolvedCpf = cpfDigits || normalizeCpfCnpjDigits(custData.cpfCnpj);
    if (!resolvedCpf) return;

    const ordersSnap = await dbAdmin.collection("orders").limit(2500).get();
    let totalOpen = 0;
    for (const doc of ordersSnap.docs) {
      const o = doc.data() as Partial<Order>;
      const oCpf = normalizeCpfCnpjDigits(o.customerCpfCnpj);
      const belongs =
        oCpf === resolvedCpf ||
        (o.customerId === targetCustomerDocId && (!oCpf || oCpf === resolvedCpf));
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
