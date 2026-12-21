import type {
  Customer,
  Order,
  PendingOrderBalanceItem,
} from "../types.js";
import { validateCNPJ, validateCPF } from "./validation.js";

const NAME_STOPWORDS = new Set(["de", "da", "do", "das", "dos", "e", "di", "du"]);

export function roundCurrency2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function normalizeCpfCnpjDigits(value?: string | null): string {
  if (!value) return "";
  return String(value).replace(/\D/g, "");
}

export function isValidCpfCnpjDigits(digits: string): boolean {
  if (digits.length === 11) return validateCPF(digits);
  if (digits.length === 14) return validateCNPJ(digits);
  return false;
}

/**
 * Normalizes Brazilian phone/WhatsApp strings to 10 or 11 local digits (DDD + number),
 * removing country code (+55) and formatting characters.
 */
export function normalizePhoneDigits(value?: string | null): string {
  if (!value) return "";
  let digits = String(value).replace(/\D/g, "");
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    digits = digits.slice(2);
  }
  if (digits.length > 11 && digits.startsWith("0")) {
    digits = digits.replace(/^0+/, "");
  }
  return digits;
}

export function phonesMatch(rawA?: string | null, rawB?: string | null): boolean {
  const a = normalizePhoneDigits(rawA);
  const b = normalizePhoneDigits(rawB);
  if (a.length < 8 || b.length < 8) return false;
  if (a === b) return true;

  // Handle Brazilian mobile 9th-digit difference when DDD + last 8 digits match
  if (
    (a.length === 10 && b.length === 11) ||
    (a.length === 11 && b.length === 10)
  ) {
    const dddA = a.slice(0, 2);
    const dddB = b.slice(0, 2);
    if (dddA === dddB && a.slice(-8) === b.slice(-8)) {
      return true;
    }
  }
  return false;
}

export function normalizePersonName(value?: string | null): string {
  if (!value) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeSignificantName(value?: string | null): string[] {
  const norm = normalizePersonName(value);
  if (!norm) return [];
  return norm
    .split(" ")
    .filter((token) => token.length > 1 && !NAME_STOPWORDS.has(token));
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function tokensCompatible(t1: string, t2: string): boolean {
  if (t1 === t2) return true;
  const shorter = t1.length <= t2.length ? t1 : t2;
  const longer = t1.length <= t2.length ? t2 : t1;

  // Common nicknames / abbreviations (e.g. "dani" -> "daniela", "ju" -> "julia" when >=3 or explicit prefix >=3)
  if (shorter.length >= 3 && longer.startsWith(shorter)) {
    return true;
  }

  // Minor typos / spelling variations (e.g. "siqueira"/"siquera", "daniela"/"daniella")
  if (shorter.length >= 4 && levenshteinDistance(t1, t2) <= 1) {
    return true;
  }
  if (shorter.length >= 7 && levenshteinDistance(t1, t2) <= 2) {
    return true;
  }

  return false;
}

export type NameMatchStrength = "exact" | "compatible" | "mismatch";

/**
 * Evaluates whether an input checkout name matches a registered customer name,
 * tolerating abbreviations (e.g. "Dani Siqueira" vs "Daniela Silva Siqueira")
 * and minor spelling differences while rejecting unrelated names.
 */
export function evaluateNameMatch(
  inputName?: string | null,
  registeredName?: string | null
): NameMatchStrength {
  const normA = normalizePersonName(inputName);
  const normB = normalizePersonName(registeredName);
  if (!normA || !normB) return "mismatch";
  if (normA === normB) return "exact";

  const tokensA = tokenizeSignificantName(normA);
  const tokensB = tokenizeSignificantName(normB);
  if (tokensA.length === 0 || tokensB.length === 0) return "mismatch";

  // Single-token input (e.g., first name or nickname only): only treat as compatible if strong prefix of first name
  if (tokensA.length === 1) {
    return tokensA[0].length >= 4 && tokensCompatible(tokensA[0], tokensB[0])
      ? "compatible"
      : "mismatch";
  }

  const firstMatches = tokensCompatible(tokensA[0], tokensB[0]);
  const lastA = tokensA[tokensA.length - 1];
  const lastB = tokensB[tokensB.length - 1];
  const lastMatchesAnyB = tokensB.some((tb) => tokensCompatible(lastA, tb));
  const lastBMatchesAnyA = tokensA.some((ta) => tokensCompatible(lastB, ta));

  // Count how many tokens from input match any distinct token in registered name
  const usedB = new Set<number>();
  let matchedCount = 0;
  for (const ta of tokensA) {
    const idx = tokensB.findIndex((tb, i) => !usedB.has(i) && tokensCompatible(ta, tb));
    if (idx >= 0) {
      usedB.add(idx);
      matchedCount++;
    }
  }

  if (firstMatches && (lastMatchesAnyB || lastBMatchesAnyA)) {
    return "compatible";
  }

  if (matchedCount >= 2 && matchedCount >= Math.ceil(Math.min(tokensA.length, tokensB.length) * 0.6)) {
    return "compatible";
  }

  return "mismatch";
}

/**
 * Privacy-safe display mask for registered names (e.g. "Daniela S*** Siqueira").
 */
export function maskCustomerName(name?: string | null): string {
  const clean = String(name || "").trim().replace(/\s+/g, " ");
  if (!clean) return "Cliente cadastrado";
  const parts = clean.split(" ");
  if (parts.length === 1) {
    return `${parts[0].slice(0, 3)}***`;
  }
  const first = parts[0];
  const last = parts[parts.length - 1];
  if (parts.length === 2) {
    return `${first} ${last.slice(0, 2)}***`;
  }
  return `${first} ${parts[1][0]}***. ${last}`;
}

export function extractCustomerPhones(customer: Partial<Customer> | null | undefined): string[] {
  if (!customer) return [];
  const raw: string[] = [];
  if (customer.contact) raw.push(customer.contact);
  if (customer.phone) raw.push(customer.phone);
  if (Array.isArray(customer.contacts)) {
    for (const c of customer.contacts) {
      if (c?.phone) raw.push(c.phone);
    }
  }
  return Array.from(
    new Set(raw.map((p) => normalizePhoneDigits(p)).filter((p) => p.length >= 10))
  );
}

export function normalizeEmailAddress(value?: string | null): string {
  const clean = String(value || "").trim().toLowerCase();
  if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return "";
  return clean;
}

export function maskEmailAddress(email?: string | null): string {
  const clean = normalizeEmailAddress(email);
  if (!clean) return "";
  const [local, domain] = clean.split("@");
  if (!local || !domain) return "";
  const visibleLocal = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  const domainParts = domain.split(".");
  const domainMain = domainParts[0] || "";
  const domainRest = domainParts.slice(1).join(".");
  const visibleDomain = domainMain.length <= 2 ? domainMain : `${domainMain.slice(0, 2)}***`;
  return `${visibleLocal}***@${visibleDomain}${domainRest ? `.${domainRest}` : ""}`;
}

export function maskPhoneNumber(phone?: string | null): string {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 10) return "";
  const ddd = digits.slice(0, 2);
  const last2 = digits.slice(-2);
  return digits.length === 11
    ? `(${ddd}) 9****-**${last2}`
    : `(${ddd}) ****-**${last2}`;
}

export function extractOrderTimestampISO(raw: any): string {
  if (!raw) return "";
  if (typeof raw === "string") return raw;
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw?.toDate === "function") {
    try {
      return raw.toDate().toISOString();
    } catch {
      return "";
    }
  }
  if (typeof raw?._seconds === "number") {
    return new Date(raw._seconds * 1000).toISOString();
  }
  if (typeof raw?.seconds === "number") {
    return new Date(raw.seconds * 1000).toISOString();
  }
  return "";
}

export interface OrderOpenBalanceEvaluation {
  isEligible: boolean;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  reason?: string;
}

const EXCLUDED_ORDER_STATUSES = new Set([
  "cancelled",
  "cancelado",
  "refunded",
  "estornado",
  "reembolsado",
  "quote",
  "orçamento",
  "orcamento",
  "approval",
  "adjustments_requested",
]);

const ABANDONABLE_UNPAID_STATUSES = new Set([
  "pending",
  "waiting_payment",
  "novo pedido",
  "waiting_deposit",
]);

const ACTIVE_PRODUCTION_OR_DELIVERY_STAGES = new Set([
  "em_producao",
  "em_acabamento",
  "pronto",
  "aguardando_retirada_envio",
  "entregue",
]);

const ACTIVE_DELIVERY_STATUSES = new Set([
  "aguardando_retirada",
  "aguardando_envio",
  "em_transito",
  "entregue",
  "retirado",
]);

/**
 * Authoritatively determines whether a previous order represents a valid open debt
 * and calculates its exact remaining balance (discounting all payments already recorded).
 *
 * Excludes:
 * - Internal investment orders
 * - Cancelled or refunded orders
 * - Quotes / unapproved art drafts
 * - Already fully paid orders
 * - Abandoned public checkouts (unpaid storefront checkouts that never entered production/delivery)
 */
export function calculateOrderOpenBalance(
  order: Partial<Order> & Record<string, any>
): OrderOpenBalanceEvaluation {
  if (!order) {
    return { isEligible: false, total: 0, paidAmount: 0, remainingAmount: 0, reason: "empty" };
  }

  if (order.operationType === "investment" || (order.operationType as any) === "investimento") {
    return { isEligible: false, total: 0, paidAmount: 0, remainingAmount: 0, reason: "investment_order" };
  }

  const status = String(order.status || "").trim().toLowerCase();
  const paymentStatus = String(order.paymentStatus || "").trim().toLowerCase();
  const approvalStatus = String(order.approvalStatus || "").trim().toLowerCase();
  const productionStage = String(order.productionStage || "").trim().toLowerCase();
  const deliveryStatus = String(order.deliveryStatus || "").trim().toLowerCase();

  if (EXCLUDED_ORDER_STATUSES.has(status)) {
    return { isEligible: false, total: 0, paidAmount: 0, remainingAmount: 0, reason: `excluded_status:${status}` };
  }

  if (paymentStatus === "cancelled" || paymentStatus === "refunded") {
    return { isEligible: false, total: 0, paidAmount: 0, remainingAmount: 0, reason: `excluded_payment_status:${paymentStatus}` };
  }

  if (approvalStatus === "adjustments_requested") {
    return { isEligible: false, total: 0, paidAmount: 0, remainingAmount: 0, reason: "adjustments_requested" };
  }

  if (paymentStatus === "paid" || status === "fully_paid") {
    return { isEligible: false, total: roundCurrency2(Number(order.total || 0)), paidAmount: roundCurrency2(Number(order.total || 0)), remainingAmount: 0, reason: "already_paid" };
  }

  const total = roundCurrency2(Math.max(0, Number(order.total || 0)));
  if (total <= 0.009) {
    return { isEligible: false, total: 0, paidAmount: 0, remainingAmount: 0, reason: "zero_total" };
  }

  // Sum all recorded payments
  const paymentsArraySum = Array.isArray(order.payments)
    ? roundCurrency2(
        order.payments.reduce((sum: number, p: any) => {
          const amt = Number(p?.amount || 0);
          return Number.isFinite(amt) && amt > 0 ? sum + amt : sum;
        }, 0)
      )
    : 0;

  const explicitPaid =
    typeof order.paidAmount === "number" && Number.isFinite(order.paidAmount) && order.paidAmount > 0
      ? roundCurrency2(order.paidAmount)
      : 0;

  const legacySignalPaid =
    order.hasSignal === true &&
    typeof order.signalValue === "number" &&
    Number.isFinite(order.signalValue) &&
    order.signalValue > 0 &&
    (paymentStatus === "partial" ||
      status === "waiting_production" ||
      status === "production" ||
      status === "assembly" ||
      status === "ready" ||
      status === "waiting_delivery_release" ||
      status === "waiting_remaining" ||
      status === "delivery" ||
      status === "delivered")
      ? roundCurrency2(order.signalValue)
      : 0;

  const paidAmount = roundCurrency2(
    Math.min(total, Math.max(paymentsArraySum, explicitPaid, legacySignalPaid))
  );

  // If status === "paid" and there's no explicit partial indicator, treat as paid
  if (status === "paid" && paymentStatus !== "partial" && paidAmount <= 0.009) {
    return { isEligible: false, total, paidAmount: total, remainingAmount: 0, reason: "status_paid" };
  }

  const remainingAmount = roundCurrency2(Math.max(0, total - paidAmount));
  if (remainingAmount <= 0.01) {
    return { isEligible: false, total, paidAmount: total, remainingAmount: 0, reason: "fully_settled" };
  }

  // Exclude abandoned storefront checkouts (public catalog orders never paid and never moved into production/delivery)
  const isUnpaid = paidAmount <= 0.009 && (paymentStatus === "" || paymentStatus === "pending");
  const isPublicCheckout = order.source !== "admin";
  const hasOperationalProgress =
    ACTIVE_PRODUCTION_OR_DELIVERY_STAGES.has(productionStage) ||
    ACTIVE_DELIVERY_STATUSES.has(deliveryStatus);

  if (isUnpaid && isPublicCheckout && ABANDONABLE_UNPAID_STATUSES.has(status) && !hasOperationalProgress) {
    return {
      isEligible: false,
      total,
      paidAmount,
      remainingAmount: 0,
      reason: "abandoned_checkout",
    };
  }

  // Also exclude unapproved admin drafts waiting for art approval before confirmation
  if (isUnpaid && order.source === "admin" && status === "waiting_payment" && approvalStatus === "pending") {
    return {
      isEligible: false,
      total,
      paidAmount,
      remainingAmount: 0,
      reason: "unapproved_admin_draft",
    };
  }

  return {
    isEligible: true,
    total,
    paidAmount,
    remainingAmount,
  };
}

export interface LegacyPossibleMatchCandidate {
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  matchedBy: "phone" | "name" | "phone_and_name";
  pendingOrders: PendingOrderBalanceItem[];
  pendingTotalAmount: number;
}

export type CustomerPendingLookupStatus =
  | "no_match"
  | "awaiting_cpf_confirmation"
  | "ownership_verification_required"
  | "confirmed_clear"
  | "confirmed_with_pending"
  | "legacy_match_admin_review";

export interface CustomerPendingLookupVerificationHints {
  hasRegisteredEmail: boolean;
  maskedEmail: string;
  hasRegisteredPhone: boolean;
  maskedPhone: string;
  nameCompatible: boolean;
}

export interface CustomerPendingLookupResult {
  status: CustomerPendingLookupStatus;
  ownershipConfirmed: boolean;
  hasPendingBalances: boolean;
  matchedCustomerId?: string;
  matchedCustomerName?: string;
  maskedCustomerName?: string;
  pendingOrders: PendingOrderBalanceItem[];
  pendingTotalAmount: number;
  possibleLegacyMatches: LegacyPossibleMatchCandidate[];
  verificationHints?: CustomerPendingLookupVerificationHints;
  /** Server-internal registered channels for ownership verification dispatch — NEVER return raw values to clients */
  registeredEmails?: string[];
  registeredPhones?: string[];
  registeredAuthUids?: string[];
  message?: string;
}

/**
 * Pure matching & pending-balance identification engine used by both Backend API and tests.
 *
 * Reinforced ownership rules:
 * 1. CPF/CNPJ (digits only) is the primary identifier.
 * 2. Name abbreviations / minor spelling differences are tolerated (e.g. "Dani Siqueira" vs "Daniela Silva Siqueira").
 * 3. Customers WITHOUT open pending balances proceed normally with ZERO login or verification required.
 * 4. Before revealing or charging ANY pending balance, strong ownership confirmation MUST be established
 *    via either an authenticated session linked to the customer OR a verification code/link sent to the
 *    previously registered contact (never via phone last-4 digits or form field matching alone).
 * 5. If CPF/CNPJ is DIFFERENT from the registered customer's CPF/CNPJ, NEVER associate debts,
 *    even when name and/or phone are identical.
 * 6. If an old Admin customer / legacy order has NO CPF/CNPJ and matches by name/phone,
 *    flag as `possibleLegacyMatches` for Admin review WITHOUT charging automatically or disclosing amounts.
 */
export function identifyCustomerAndPendingBalances({
  input,
  customers,
  orders,
  currentOrderId,
  currentOrderCode,
  strongOwnershipVerified = false,
}: {
  input: {
    cpfCnpj?: string | null;
    name?: string | null;
    contact?: string | null;
  };
  customers: Array<Partial<Customer> & { id: string }>;
  orders: Array<Partial<Order> & { id: string }>;
  currentOrderId?: string | null;
  currentOrderCode?: string | null;
  strongOwnershipVerified?: boolean;
}): CustomerPendingLookupResult {
  const inputCpf = normalizeCpfCnpjDigits(input.cpfCnpj);
  const hasCompleteCpf = inputCpf.length === 11 || inputCpf.length === 14;
  const inputPhone = normalizePhoneDigits(input.contact);
  const inputName = String(input.name || "").trim();

  const normalizedCurrentOrderId = String(currentOrderId || "").trim();
  const normalizedCurrentOrderCode = String(currentOrderCode || "").trim().toUpperCase();

  const isNotCurrentOrder = (o: Partial<Order> & { id: string }): boolean => {
    if (normalizedCurrentOrderId && o.id === normalizedCurrentOrderId) return false;
    if (normalizedCurrentOrderCode && String(o.code || "").trim().toUpperCase() === normalizedCurrentOrderCode) {
      return false;
    }
    return true;
  };

  // Pre-evaluate all eligible pending orders once
  const eligiblePendingOrders: Array<{
    order: Partial<Order> & { id: string };
    evalResult: OrderOpenBalanceEvaluation;
    orderCpf: string;
    orderPhone: string;
  }> = [];

  for (const o of orders || []) {
    if (!o?.id || !isNotCurrentOrder(o)) continue;
    const evalResult = calculateOrderOpenBalance(o);
    if (!evalResult.isEligible || evalResult.remainingAmount <= 0.01) continue;
    eligiblePendingOrders.push({
      order: o,
      evalResult,
      orderCpf: normalizeCpfCnpjDigits(o.customerCpfCnpj),
      orderPhone: normalizePhoneDigits(o.contact),
    });
  }

  const toPendingItem = (entry: {
    order: Partial<Order> & { id: string };
    evalResult: OrderOpenBalanceEvaluation;
  }): PendingOrderBalanceItem => ({
    orderId: entry.order.id,
    code: String(entry.order.code || entry.order.id),
    createdAt: extractOrderTimestampISO(entry.order.createdAt),
    status: String(entry.order.status || ""),
    paymentStatus: String(entry.order.paymentStatus || "pending"),
    originalTotal: entry.evalResult.total,
    paidAmount: entry.evalResult.paidAmount,
    remainingAmount: entry.evalResult.remainingAmount,
  });

  // Helper to find legacy (no-CPF) matches for Admin review
  const findLegacyMatchesWithoutCpf = (): LegacyPossibleMatchCandidate[] => {
    const candidates: LegacyPossibleMatchCandidate[] = [];
    const seenOrderIds = new Set<string>();

    // 1. Registered Admin customers without CPF/CNPJ
    for (const cust of customers || []) {
      const custCpf = normalizeCpfCnpjDigits(cust.cpfCnpj);
      if (custCpf.length > 0) continue; // Has CPF — handled strictly by CPF matching

      const custPhones = extractCustomerPhones(cust);
      const phoneMatched =
        inputPhone.length >= 8 && custPhones.some((p) => phonesMatch(inputPhone, p));
      const nameStrength =
        inputName.length >= 3 ? evaluateNameMatch(inputName, cust.name) : "mismatch";
      const nameMatched = nameStrength !== "mismatch";

      if (!phoneMatched && !nameMatched) continue;

      const custPending = eligiblePendingOrders.filter((e) => {
        if (e.orderCpf.length > 0) {
          // Order itself has a CPF -> never mix if different from inputCpf
          if (hasCompleteCpf && e.orderCpf !== inputCpf) return false;
        }
        if (e.order.customerId && e.order.customerId === cust.id) return true;
        if (e.orderCpf.length === 0) {
          const ordPhoneMatchesCust =
            e.orderPhone.length >= 8 && custPhones.some((p) => phonesMatch(e.orderPhone, p));
          const ordNameMatchesCust = evaluateNameMatch(e.order.customerName, cust.name) !== "mismatch";
          if (ordPhoneMatchesCust || ordNameMatchesCust) return true;
        }
        return false;
      });

      if (custPending.length === 0) continue;

      for (const e of custPending) seenOrderIds.add(e.order.id);
      const pendingItems = custPending.map(toPendingItem);
      const totalAmt = roundCurrency2(
        pendingItems.reduce((sum, item) => sum + item.remainingAmount, 0)
      );

      candidates.push({
        customerId: cust.id,
        customerName: String(cust.name || "Cadastro sem nome"),
        customerPhone: custPhones[0] || cust.contact || cust.phone || "",
        matchedBy: phoneMatched && nameMatched ? "phone_and_name" : phoneMatched ? "phone" : "name",
        pendingOrders: pendingItems,
        pendingTotalAmount: totalAmt,
      });
    }

    // 2. Orphan legacy orders without CPF/CNPJ (not already covered by an Admin customer)
    const orphanGroups = new Map<string, typeof eligiblePendingOrders>();
    for (const e of eligiblePendingOrders) {
      if (seenOrderIds.has(e.order.id)) continue;
      if (e.orderCpf.length > 0) continue;

      const phoneMatched = inputPhone.length >= 8 && phonesMatch(inputPhone, e.orderPhone);
      const nameStrength =
        inputName.length >= 3 ? evaluateNameMatch(inputName, e.order.customerName) : "mismatch";
      const nameMatched = nameStrength !== "mismatch";
      if (!phoneMatched && !nameMatched) continue;

      const key = `${e.orderPhone || "nophone"}__${normalizePersonName(e.order.customerName)}`;
      const list = orphanGroups.get(key) || [];
      list.push(e);
      orphanGroups.set(key, list);
    }

    for (const group of orphanGroups.values()) {
      const sample = group[0];
      const phoneMatched = inputPhone.length >= 8 && phonesMatch(inputPhone, sample.orderPhone);
      const nameMatched =
        inputName.length >= 3 && evaluateNameMatch(inputName, sample.order.customerName) !== "mismatch";
      const pendingItems = group.map(toPendingItem);
      const totalAmt = roundCurrency2(
        pendingItems.reduce((sum, item) => sum + item.remainingAmount, 0)
      );
      candidates.push({
        customerName: String(sample.order.customerName || "Pedido legado sem CPF"),
        customerPhone: sample.orderPhone || sample.order.contact || "",
        matchedBy: phoneMatched && nameMatched ? "phone_and_name" : phoneMatched ? "phone" : "name",
        pendingOrders: pendingItems,
        pendingTotalAmount: totalAmt,
      });
    }

    return candidates;
  };

  // CASE 1: Customer has provided a complete CPF/CNPJ (primary identifier)
  if (hasCompleteCpf) {
    const cpfMatchedCustomers = (customers || []).filter(
      (c) => normalizeCpfCnpjDigits(c.cpfCnpj) === inputCpf
    );
    const matchedCustomerIds = new Set(cpfMatchedCustomers.map((c) => c.id));

    // All eligible pending orders strictly belonging to this CPF/CNPJ (or matched customerId without conflicting CPF)
    const cpfPendingEntries = eligiblePendingOrders.filter((e) => {
      if (e.orderCpf === inputCpf) return true;
      if (
        e.order.customerId &&
        matchedCustomerIds.has(e.order.customerId) &&
        (e.orderCpf === "" || e.orderCpf === inputCpf)
      ) {
        return true;
      }
      return false;
    });

    const primaryCustomer = cpfMatchedCustomers[0];
    const hasCpfRecord = Boolean(primaryCustomer) || cpfPendingEntries.length > 0;

    // Also inspect legacy customers/orders WITHOUT CPF/CNPJ for Admin review (never auto-charged)
    const legacyMatches = findLegacyMatchesWithoutCpf();

    if (hasCpfRecord) {
      // Gather known names, phones, emails, and auth UIDs strictly from previously registered records
      const candidateNames = new Set<string>();
      const registeredPhonesSet = new Set<string>();
      const registeredEmailsSet = new Set<string>();
      const registeredAuthUidsSet = new Set<string>();

      for (const c of cpfMatchedCustomers) {
        if (c.name) candidateNames.add(c.name);
        for (const p of extractCustomerPhones(c)) registeredPhonesSet.add(p);
        const normEmail = normalizeEmailAddress(c.email);
        if (normEmail) registeredEmailsSet.add(normEmail);
        const authUid = String((c as any).authUid || (c as any).uid || "").trim();
        if (authUid) registeredAuthUidsSet.add(authUid);
      }
      for (const e of cpfPendingEntries) {
        if (e.order.customerName) candidateNames.add(e.order.customerName);
        if (e.orderPhone && e.orderPhone.length >= 10) registeredPhonesSet.add(e.orderPhone);
        const ordEmail = normalizeEmailAddress(e.order.customerEmail);
        if (ordEmail) registeredEmailsSet.add(ordEmail);
      }

      const nameCompatible =
        candidateNames.size === 0 ||
        (inputName.length >= 2 &&
          Array.from(candidateNames).some((n) => evaluateNameMatch(inputName, n) !== "mismatch"));

      const bestName =
        primaryCustomer?.name ||
        cpfPendingEntries[0]?.order.customerName ||
        inputName;

      // Sort pending orders oldest-first for transparent checkout display
      const pendingItems = cpfPendingEntries
        .map(toPendingItem)
        .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

      const pendingTotalAmount = roundCurrency2(
        pendingItems.reduce((sum, item) => sum + item.remainingAmount, 0)
      );

      const registeredEmails = Array.from(registeredEmailsSet);
      const registeredPhones = Array.from(registeredPhonesSet);
      const registeredAuthUids = Array.from(registeredAuthUidsSet);

      const verificationHints: CustomerPendingLookupVerificationHints = {
        hasRegisteredEmail: registeredEmails.length > 0,
        maskedEmail: registeredEmails[0] ? maskEmailAddress(registeredEmails[0]) : "",
        hasRegisteredPhone: registeredPhones.length > 0,
        maskedPhone: registeredPhones[0] ? maskPhoneNumber(registeredPhones[0]) : "",
        nameCompatible,
      };

      // Customers WITHOUT pending balances proceed normally — NO login or ownership challenge required!
      if (pendingItems.length === 0 || pendingTotalAmount <= 0.01) {
        return {
          status: legacyMatches.length > 0 ? "legacy_match_admin_review" : "confirmed_clear",
          ownershipConfirmed: true,
          hasPendingBalances: false,
          matchedCustomerId: primaryCustomer?.id,
          matchedCustomerName: bestName,
          maskedCustomerName: maskCustomerName(bestName),
          pendingOrders: [],
          pendingTotalAmount: 0,
          possibleLegacyMatches: legacyMatches,
          verificationHints,
          registeredEmails,
          registeredPhones,
          registeredAuthUids,
        };
      }

      // Customer HAS open pending balances -> REQUIRE strong ownership confirmation
      // (authenticated session linked to customer OR verified code/link sent to previously registered contact).
      if (!strongOwnershipVerified) {
        return {
          status: "ownership_verification_required",
          ownershipConfirmed: false,
          hasPendingBalances: true,
          matchedCustomerId: primaryCustomer?.id,
          matchedCustomerName: bestName,
          maskedCustomerName: maskCustomerName(bestName),
          pendingOrders: [],
          pendingTotalAmount: 0,
          possibleLegacyMatches: legacyMatches,
          verificationHints,
          registeredEmails,
          registeredPhones,
          registeredAuthUids,
          message:
            "Para sua segurança, confirme a titularidade deste CPF/CNPJ entrando na sua conta vinculada ou validando o código/link enviado ao seu contato previamente cadastrado antes de visualizar e somar pendências financeiras.",
        };
      }

      return {
        status: "confirmed_with_pending",
        ownershipConfirmed: true,
        hasPendingBalances: true,
        matchedCustomerId: primaryCustomer?.id,
        matchedCustomerName: bestName,
        maskedCustomerName: maskCustomerName(bestName),
        pendingOrders: pendingItems,
        pendingTotalAmount,
        possibleLegacyMatches: legacyMatches,
        verificationHints,
        registeredEmails,
        registeredPhones,
        registeredAuthUids,
      };
    }

    // Input CPF/CNPJ did NOT match any registered CPF/CNPJ.
    // Rule: If a registered customer has a DIFFERENT CPF/CNPJ, NEVER associate debts even if name/phone match!
    // Only flag customers/orders that have NO CPF/CNPJ for Admin review (without charging automatically).
    if (legacyMatches.length > 0) {
      return {
        status: "legacy_match_admin_review",
        ownershipConfirmed: false,
        hasPendingBalances: false,
        pendingOrders: [],
        pendingTotalAmount: 0,
        possibleLegacyMatches: legacyMatches,
      };
    }

    return {
      status: "no_match",
      ownershipConfirmed: false,
      hasPendingBalances: false,
      pendingOrders: [],
      pendingTotalAmount: 0,
      possibleLegacyMatches: [],
    };
  }

  // CASE 2: Shopper has typed Name or WhatsApp, but hasn't finished typing CPF/CNPJ yet.
  // Check if any Admin customer (by phone or name) has open balances, and prompt for CPF/CNPJ
  // WITHOUT disclosing any values before CPF/CNPJ identification & strong ownership confirmation!
  if (inputPhone.length >= 10 || inputName.length >= 4) {
    let foundAnyCandidateWithPending = false;

    for (const cust of customers || []) {
      const custPhones = extractCustomerPhones(cust);
      const phoneMatched =
        inputPhone.length >= 10 && custPhones.some((p) => phonesMatch(inputPhone, p));
      const nameMatched =
        inputName.length >= 4 && evaluateNameMatch(inputName, cust.name) !== "mismatch";
      if (!phoneMatched && !nameMatched) continue;

      const custCpf = normalizeCpfCnpjDigits(cust.cpfCnpj);
      const hasPending = eligiblePendingOrders.some(
        (e) =>
          (e.order.customerId && e.order.customerId === cust.id) ||
          (custCpf.length > 0 && e.orderCpf === custCpf) ||
          (custCpf.length === 0 &&
            e.orderCpf === "" &&
            ((e.orderPhone && custPhones.some((p) => phonesMatch(e.orderPhone, p))) ||
              evaluateNameMatch(e.order.customerName, cust.name) !== "mismatch"))
      );
      if (hasPending) {
        foundAnyCandidateWithPending = true;
        break;
      }
    }

    if (!foundAnyCandidateWithPending) {
      foundAnyCandidateWithPending = eligiblePendingOrders.some(
        (e) =>
          (inputPhone.length >= 10 && phonesMatch(inputPhone, e.orderPhone)) ||
          (inputName.length >= 4 && evaluateNameMatch(inputName, e.order.customerName) !== "mismatch")
      );
    }

    if (foundAnyCandidateWithPending) {
      return {
        status: "awaiting_cpf_confirmation",
        ownershipConfirmed: false,
        hasPendingBalances: false,
        pendingOrders: [],
        pendingTotalAmount: 0,
        possibleLegacyMatches: [],
        message:
          "Informe seu CPF/CNPJ completo para confirmar sua titularidade e verificar seu histórico cadastral.",
      };
    }
  }

  return {
    status: "no_match",
    ownershipConfirmed: false,
    hasPendingBalances: false,
    pendingOrders: [],
    pendingTotalAmount: 0,
    possibleLegacyMatches: [],
  };
}
