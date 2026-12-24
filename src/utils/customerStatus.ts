import type { Customer, CustomerAddress, Order } from "../types.js";
import { validateCNPJ, validateCPF } from "./validation.js";

export type CustomerAutomaticStatus =
  | "Ativo"
  | "Inativo"
  | "Cadastro incompleto";

export interface CustomerMissingField {
  key:
    | "name"
    | "contact"
    | "cpfCnpj"
    | "email"
    | "zipCode"
    | "address"
    | "number"
    | "neighborhood"
    | "city"
    | "state";
  label: string;
}

export interface CpfCnpjValidationResult {
  valid: boolean;
  type: "PF" | "PJ" | null;
  digits: string;
  error?: string;
}

export interface CustomerCompletenessResult {
  isComplete: boolean;
  missingFields: CustomerMissingField[];
  missingSummary: string;
}

export interface CustomerStatusResult {
  status: CustomerAutomaticStatus;
  isComplete: boolean;
  missingFields: CustomerMissingField[];
  missingSummary: string;
  lastConfirmedPurchaseDate: Date | null;
  confirmedOrdersCount: number;
  confirmedTotalSpent: number;
  daysSinceLastPurchase: number | null;
  activeOrdersCount: number;
  isRecurrent: boolean;
}

export interface CustomerValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

const CONFIRMED_ORDER_STATUSES = new Set([
  "approved",
  "waiting_production",
  "production",
  "conferencing",
  "assembly",
  "ready",
  "waiting_delivery_release",
  "packaging",
  "delivery",
  "delivered",
  "paid",
  "waiting_remaining",
  "planned_active",
  "planned_payment",
  "fully_paid",
  "finalized",
  "em produção",
  "em producao",
  "montagem",
  "pronto para entregar",
  "enviado",
  "entregue",
  "concluído (pagamento completo)",
  "concluido (pagamento completo)",
]);

const EXCLUDED_ORDER_STATUSES = new Set([
  "quote",
  "orcamento",
  "orçamento",
  "cancelled",
  "cancelado",
  "waiting_payment",
  "waiting_deposit",
  "aguardando pagamento",
  "aguardando sinal",
  "pending",
  "pendente",
]);

const ACTIVE_WORKFLOW_STATUSES = new Set([
  "approved",
  "approval",
  "waiting_production",
  "production",
  "conferencing",
  "assembly",
  "ready",
  "waiting_delivery_release",
  "packaging",
  "delivery",
  "processing",
  "shipped",
]);

export function onlyDigits(value?: string | null): string {
  if (!value) return "";
  return String(value).replace(/\D/g, "");
}

/**
 * Validates CPF (11 digits, PF) or CNPJ (14 digits, PJ).
 * Optionally enforces a specific personType ('PF' | 'PJ') when selected.
 */
export function validateCpfOrCnpj(
  value?: string | null,
  expectedType?: "PF" | "PJ"
): CpfCnpjValidationResult {
  const digits = onlyDigits(value);

  if (!digits) {
    return {
      valid: false,
      type: null,
      digits: "",
      error:
        expectedType === "PJ"
          ? "Informe um CNPJ válido."
          : expectedType === "PF"
          ? "Informe um CPF válido."
          : "Informe um CPF ou CNPJ válido.",
    };
  }

  if (expectedType === "PF" && digits.length !== 11) {
    return {
      valid: false,
      type: null,
      digits,
      error: "Para Pessoa Física, informe um CPF com 11 dígitos.",
    };
  }

  if (expectedType === "PJ" && digits.length !== 14) {
    return {
      valid: false,
      type: null,
      digits,
      error: "Para Pessoa Jurídica, informe um CNPJ com 14 dígitos.",
    };
  }

  if (digits.length === 11) {
    if (!validateCPF(digits)) {
      return {
        valid: false,
        type: "PF",
        digits,
        error: "CPF inválido. Confira os 11 dígitos informados.",
      };
    }
    return { valid: true, type: "PF", digits };
  }

  if (digits.length === 14) {
    if (!validateCNPJ(digits)) {
      return {
        valid: false,
        type: "PJ",
        digits,
        error: "CNPJ inválido. Confira os 14 dígitos informados.",
      };
    }
    return { valid: true, type: "PJ", digits };
  }

  return {
    valid: false,
    type: null,
    digits,
    error: "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) completo.",
  };
}

function getPrimaryAddress(customer: Partial<Customer>): {
  zipCode: string;
  address: string;
  number: string;
  neighborhood: string;
  city: string;
  state: string;
} {
  const addresses: CustomerAddress[] = Array.isArray(customer.addresses)
    ? customer.addresses
    : [];
  const mainAddr =
    addresses.find((a) => a && a.isMain) ||
    addresses.find(
      (a) =>
        a &&
        (a.street || a.zipCode || a.city || a.neighborhood || a.state || a.number)
    );

  return {
    zipCode: (customer.zipCode || mainAddr?.zipCode || "").trim(),
    address: (customer.address || mainAddr?.street || "").trim(),
    number: (customer.number || mainAddr?.number || "").trim(),
    neighborhood: (customer.neighborhood || mainAddr?.neighborhood || "").trim(),
    city: (customer.city || mainAddr?.city || "").trim(),
    state: (customer.state || mainAddr?.state || "").trim(),
  };
}

function getPrimaryContactPhone(customer: Partial<Customer>): string {
  if (customer.contact && customer.contact.trim()) return customer.contact.trim();
  if (customer.phone && customer.phone.trim()) return customer.phone.trim();
  const mainContact = customer.contacts?.find((c) => c.isMain && c.phone) || customer.contacts?.find((c) => c.phone);
  return (mainContact?.phone || "").trim();
}

function getPrimaryEmail(customer: Partial<Customer>): string {
  if (customer.email && customer.email.trim()) return customer.email.trim();
  const mainContact = customer.contacts?.find((c) => c.isMain && c.email) || customer.contacts?.find((c) => c.email);
  return (mainContact?.email || "").trim();
}

function getRawCpfCnpj(customer: Partial<Customer>): string {
  const legacyCpf = (customer as any)?.cpf;
  return String(customer.cpfCnpj || legacyCpf || "").trim();
}

function isValidEmail(email: string): boolean {
  if (!email) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function inferCustomerPersonType(
  customer?: Partial<Customer> | null
): "PF" | "PJ" {
  if (!customer) return "PF";
  if (customer.personType === "PJ") return "PJ";
  if (customer.personType === "PF") {
    const digits = onlyDigits(getRawCpfCnpj(customer));
    if (digits.length === 14) return "PJ";
    return "PF";
  }
  const digits = onlyDigits(getRawCpfCnpj(customer));
  if (digits.length === 14) return "PJ";
  if (customer.legalName?.trim() || customer.tradeName?.trim()) return "PJ";
  return "PF";
}

/**
 * Normalizes a PJ trade name (secretaria/departamento) for accent- and case-insensitive uniqueness checks.
 */
export function normalizeTradeNameKey(raw?: string | null): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns the preferred display label for a customer in Admin lists and selectors.
 * For PJ, prioritizes tradeName (nome fantasia), falling back to legalName and name.
 */
export function getCustomerDisplayName(
  customer: Partial<Customer> | null | undefined
): string {
  if (!customer) return "";
  const isPJ = inferCustomerPersonType(customer) === "PJ";
  if (isPJ) {
    return (
      String(customer.tradeName || "").trim() ||
      String(customer.legalName || "").trim() ||
      String(customer.name || "").trim()
    );
  }
  return (
    String(customer.name || "").trim() ||
    String(customer.legalName || "").trim() ||
    String(customer.tradeName || "").trim()
  );
}

/**
 * Extracts the main responsible name and contact phone from a Customer record
 * without inventing missing data.
 */
export function extractCustomerMainResponsibleAndContact(
  customer?: Partial<Customer> | null
): { responsibleName: string; contact: string } {
  if (!customer) return { responsibleName: "", contact: "" };

  const contacts = Array.isArray(customer.contacts) ? customer.contacts : [];
  const mainContact =
    contacts.find((c) => Boolean(c?.isMain)) ||
    contacts.find((c) => c?.type === "Principal") ||
    contacts.find((c) => String(c?.name || "").trim() || String(c?.phone || "").trim()) ||
    null;

  const responsibleName =
    String(customer.responsibleName || "").trim() ||
    String(mainContact?.name || "").trim();

  const contact =
    String(customer.phone || "").trim() ||
    String(customer.contact || "").trim() ||
    String(mainContact?.phone || "").trim();

  return { responsibleName, contact };
}

/**
 * Builds an immutable documentary identification snapshot from a Customer record
 * to be persisted on new or newly linked orders. Omits empty optional fields so
 * missing data is never invented.
 */
export function buildOrderCustomerIdentificationSnapshot(
  customer?: Partial<Customer> | null
): Partial<
  Pick<
    Order,
    | "customerPersonType"
    | "customerLegalName"
    | "customerTradeName"
    | "customerResponsibleName"
    | "customerResponsibleContact"
  >
> {
  if (!customer) return {};
  const personType = inferCustomerPersonType(customer);
  if (personType !== "PJ") {
    return { customerPersonType: "PF" };
  }

  const legalName = String(customer.legalName || "").trim();
  const tradeName = String(customer.tradeName || "").trim();
  const { responsibleName, contact } = extractCustomerMainResponsibleAndContact(customer);

  return {
    customerPersonType: "PJ",
    ...(legalName ? { customerLegalName: legalName } : {}),
    ...(tradeName ? { customerTradeName: tradeName } : {}),
    ...(responsibleName ? { customerResponsibleName: responsibleName } : {}),
    ...(contact ? { customerResponsibleContact: contact } : {}),
  };
}

/**
 * Returns all existing customers matching the normalized CPF or CNPJ (digits only).
 */
export function getCustomersByDocument(
  customers: Customer[] | undefined | null,
  rawDoc?: string | null,
  excludeCustomerId?: string | null
): Customer[] {
  const targetDigits = onlyDigits(rawDoc);
  if (targetDigits.length !== 11 && targetDigits.length !== 14) return [];
  if (!Array.isArray(customers) || customers.length === 0) return [];

  const matches: Customer[] = [];
  for (const customer of customers) {
    if (!customer) continue;
    if (excludeCustomerId && customer.id === excludeCustomerId) continue;
    const customerDigits = onlyDigits(getRawCpfCnpj(customer));
    if (customerDigits && customerDigits === targetDigits) {
      matches.push(customer);
    }
  }
  return matches;
}

export interface DocumentDuplicateEvaluation {
  blockingDuplicate: Customer | null;
  sameDocumentCustomers: Customer[];
  requiresTradeName: boolean;
  errorField?: "cpfCnpj" | "tradeName";
  message?: string;
}

/**
 * Evaluates CPF/CNPJ uniqueness rules:
 * - PF (CPF, 11 digits): strictly blocks any duplicate CPF.
 * - PJ (CNPJ, 14 digits): allows multiple records sharing the same CNPJ ONLY when
 *   each record has a non-empty, distinct tradeName (nome fantasia / secretaria / departamento).
 */
export function evaluateDocumentDuplicate(
  customers: Customer[] | undefined | null,
  rawDoc?: string | null,
  options?: {
    excludeCustomerId?: string | null;
    personType?: "PF" | "PJ";
    tradeName?: string | null;
  }
): DocumentDuplicateEvaluation {
  const targetDigits = onlyDigits(rawDoc);
  if (targetDigits.length !== 11 && targetDigits.length !== 14) {
    return {
      blockingDuplicate: null,
      sameDocumentCustomers: [],
      requiresTradeName: false,
    };
  }

  const sameDoc = getCustomersByDocument(
    customers,
    rawDoc,
    options?.excludeCustomerId || null
  );

  if (sameDoc.length === 0) {
    return {
      blockingDuplicate: null,
      sameDocumentCustomers: [],
      requiresTradeName: false,
    };
  }

  // PF (CPF) stays strictly blocked
  if (targetDigits.length === 11 || options?.personType === "PF") {
    const first = sameDoc[0];
    const display = getCustomerDisplayName(first) || first.name;
    return {
      blockingDuplicate: first,
      sameDocumentCustomers: sameDoc,
      requiresTradeName: false,
      errorField: "cpfCnpj",
      message: `Este CPF já está cadastrado para ${display}${
        first.code ? ` (Cód. ${first.code})` : ""
      }.`,
    };
  }

  // PJ (CNPJ): allow distinct departments/secretarias via distinct tradeName
  const tradeKey = normalizeTradeNameKey(options?.tradeName);
  if (!tradeKey) {
    const first = sameDoc[0];
    return {
      blockingDuplicate: first,
      sameDocumentCustomers: sameDoc,
      requiresTradeName: true,
      errorField: "tradeName",
      message:
        "Este CNPJ já possui cadastro. Informe um Nome fantasia (secretaria ou departamento) distinto para cadastrar uma nova unidade.",
    };
  }

  const exactTradeMatch = sameDoc.find(
    (c) => normalizeTradeNameKey(c.tradeName) === tradeKey
  );
  if (exactTradeMatch) {
    const display = getCustomerDisplayName(exactTradeMatch) || exactTradeMatch.name;
    return {
      blockingDuplicate: exactTradeMatch,
      sameDocumentCustomers: sameDoc,
      requiresTradeName: false,
      errorField: "tradeName",
      message: `Já existe um cadastro com este CNPJ e nome fantasia (${display}${
        exactTradeMatch.code ? ` · Cód. ${exactTradeMatch.code}` : ""
      }).`,
    };
  }

  return {
    blockingDuplicate: null,
    sameDocumentCustomers: sameDoc,
    requiresTradeName: false,
  };
}

/**
 * Finds an existing customer blocking the given CPF or CNPJ (digits only).
 * For PJ, pass `options.tradeName` to permit distinct departments under the same CNPJ.
 */
export function findDuplicateCustomerByDocument(
  customers: Customer[] | undefined | null,
  rawDoc?: string | null,
  excludeCustomerId?: string | null,
  options?: { personType?: "PF" | "PJ"; tradeName?: string | null }
): Customer | null {
  if (!options) {
    return getCustomersByDocument(customers, rawDoc, excludeCustomerId)[0] || null;
  }
  return evaluateDocumentDuplicate(customers, rawDoc, {
    excludeCustomerId,
    personType: options.personType,
    tradeName: options.tradeName,
  }).blockingDuplicate;
}

/**
 * Evaluates whether a customer has all mandatory registration fields completed.
 * Used as the #1 priority rule for "Cadastro incompleto".
 */
export function getCustomerCompleteness(
  customer: Partial<Customer>
): CustomerCompletenessResult {
  const missingFields: CustomerMissingField[] = [];
  const personType = inferCustomerPersonType(customer);

  const primaryName =
    personType === "PJ"
      ? (customer.legalName || customer.name || "").trim()
      : (customer.name || "").trim();
  if (primaryName.length < 2) {
    missingFields.push({
      key: "name",
      label: personType === "PJ" ? "Razão social" : "Nome completo",
    });
  }

  const phoneDigits = onlyDigits(getPrimaryContactPhone(customer));
  if (phoneDigits.length < 10) {
    missingFields.push({ key: "contact", label: "WhatsApp" });
  }

  const rawDoc = getRawCpfCnpj(customer);
  const docValidation = validateCpfOrCnpj(
    rawDoc,
    customer.personType === "PF" || customer.personType === "PJ"
      ? customer.personType
      : undefined
  );
  if (!rawDoc) {
    missingFields.push({
      key: "cpfCnpj",
      label: personType === "PJ" ? "CNPJ" : "CPF",
    });
  } else if (!docValidation.valid) {
    missingFields.push({
      key: "cpfCnpj",
      label: personType === "PJ" ? "CNPJ válido" : "CPF válido",
    });
  }

  const email = getPrimaryEmail(customer);
  if (!isValidEmail(email)) {
    missingFields.push({ key: "email", label: "E-mail" });
  }

  const addr = getPrimaryAddress(customer);
  const zipDigits = onlyDigits(addr.zipCode);
  if (zipDigits.length !== 8) {
    missingFields.push({ key: "zipCode", label: "CEP" });
  }
  if (!addr.address) {
    missingFields.push({ key: "address", label: "Rua/Logradouro" });
  }
  if (!addr.number) {
    missingFields.push({ key: "number", label: "Número" });
  }
  if (!addr.neighborhood) {
    missingFields.push({ key: "neighborhood", label: "Bairro" });
  }
  if (!addr.city) {
    missingFields.push({ key: "city", label: "Cidade" });
  }
  if (addr.state.length < 2) {
    missingFields.push({ key: "state", label: "UF" });
  }

  const addressKeys = new Set([
    "zipCode",
    "address",
    "number",
    "neighborhood",
    "city",
    "state",
  ]);
  const missingAddressCount = missingFields.filter((f) =>
    addressKeys.has(f.key)
  ).length;

  const summaryLabels: string[] = [];
  for (const field of missingFields) {
    if (missingAddressCount === addressKeys.size && addressKeys.has(field.key)) {
      continue;
    }
    summaryLabels.push(field.label);
  }
  if (missingAddressCount === addressKeys.size) {
    summaryLabels.push("Endereço completo");
  }

  return {
    isComplete: missingFields.length === 0,
    missingFields,
    missingSummary: summaryLabels.join(", "),
  };
}

/**
 * Parses Firestore Timestamps, ISO strings, DD/MM/YYYY strings, epoch ms, or Date instances safely.
 */
export function parseOrderDate(raw: any): Date | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  if (typeof raw?.toDate === "function") {
    const d = raw.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  if (typeof raw?.seconds === "number") {
    const d = new Date(raw.seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "number") {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Support DD/MM/YYYY legacy dates
    const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (brMatch) {
      const [, dd, mm, yyyy] = brMatch;
      const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), 12, 0, 0);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    // Support YYYY-MM-DD without UTC timezone shift
    const isoDayMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoDayMatch) {
      const [, yyyy, mm, dd] = isoDayMatch;
      const d = new Date(Number(yyyy), Number(mm) - 1, Number(dd), 12, 0, 0);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/**
 * Returns true ONLY for genuinely confirmed customer purchases.
 * Explicitly disregards:
 * - quotes ("quote", "orçamento")
 * - cancelled or refunded orders
 * - pending payment orders ("waiting_payment", "waiting_deposit", "pending", paymentStatus === "pending")
 * - internal non-commercial investments (operationType === "investment")
 */
export function isConfirmedPurchaseOrder(order: Partial<Order> | null | undefined): boolean {
  if (!order) return false;
  if (order.operationType === "investment") return false;

  const status = String(order.status || "").toLowerCase().trim();
  const paymentStatus = String(order.paymentStatus || "").toLowerCase().trim();

  if (EXCLUDED_ORDER_STATUSES.has(status)) return false;
  if (paymentStatus === "cancelled" || paymentStatus === "refunded" || paymentStatus === "pending") {
    return false;
  }

  // Explicitly confirmed payment
  if (paymentStatus === "paid" || paymentStatus === "partial") {
    return true;
  }

  // Check if order has concrete recorded payments
  const hasRecordedPayment =
    (Array.isArray(order.payments) &&
      order.payments.some((p) => Number(p?.amount) > 0)) ||
    Number(order.paidAmount || 0) > 0 ||
    (Boolean(order.hasSignal) && Number(order.signalValue || 0) > 0);

  if (hasRecordedPayment) {
    return true;
  }

  // For legacy orders without paymentStatus field: allow confirmed workflow statuses
  // (production, delivered, fully_paid, finalized, etc.), while excluding unconfirmed "novo pedido" / "approval"
  if (CONFIRMED_ORDER_STATUSES.has(status)) {
    return true;
  }

  return false;
}

/**
 * Subtracts exact calendar months while clamping end-of-month days safely
 * (e.g. Aug 31 minus 6 months => Feb 28/29 instead of overflowing to March).
 */
export function subtractCalendarMonths(date: Date, months: number): Date {
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();

  const targetMonthIndex = month - months;
  const firstOfTargetMonth = new Date(year, targetMonthIndex, 1, 0, 0, 0, 0);
  const maxDayInTargetMonth = new Date(
    firstOfTargetMonth.getFullYear(),
    firstOfTargetMonth.getMonth() + 1,
    0
  ).getDate();

  return new Date(
    firstOfTargetMonth.getFullYear(),
    firstOfTargetMonth.getMonth(),
    Math.min(day, maxDayInTargetMonth),
    0,
    0,
    0,
    0
  );
}

function toLocalStartOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

/**
 * Rule:
 * - Less than 6 calendar months since last confirmed purchase => true (Ativo)
 * - 6 calendar months or more since last confirmed purchase => false (Inativo)
 */
export function isPurchaseWithinSixMonths(
  purchaseDate: Date | null | undefined,
  referenceDate: Date = new Date()
): boolean {
  if (!purchaseDate || Number.isNaN(purchaseDate.getTime())) return false;
  const cutoff = subtractCalendarMonths(referenceDate, 6);
  const purchaseDay = toLocalStartOfDay(purchaseDate);
  return purchaseDay.getTime() > cutoff.getTime();
}

/**
 * Centralized single source of truth for a customer's automatic status:
 * 1. Cadastro incompleto (highest priority): any mandatory registration field missing or invalid CPF/CNPJ
 * 2. Ativo: complete registration AND last confirmed purchase < 6 months ago
 * 3. Inativo: complete registration AND (last confirmed purchase >= 6 months ago OR no confirmed purchase)
 */
export function calculateCustomerStatus(
  customer: Partial<Customer>,
  customerOrders: Order[] = [],
  referenceDate: Date = new Date()
): CustomerStatusResult {
  const completeness = getCustomerCompleteness(customer);

  const confirmedOrders = customerOrders.filter((o) =>
    isConfirmedPurchaseOrder(o)
  );

  let lastConfirmedPurchaseDate: Date | null = null;
  let confirmedTotalSpent = 0;

  for (const order of confirmedOrders) {
    confirmedTotalSpent += Number(order.total || 0);
    const d = parseOrderDate(order.createdAt);
    if (d && (!lastConfirmedPurchaseDate || d.getTime() > lastConfirmedPurchaseDate.getTime())) {
      lastConfirmedPurchaseDate = d;
    }
  }

  // Preserve historical records when migrated customers have a stored lastPurchaseDate
  // and no corresponding order documents in the orders collection yet.
  if (!lastConfirmedPurchaseDate && customerOrders.length === 0 && customer.lastPurchaseDate) {
    const legacyDate = parseOrderDate(customer.lastPurchaseDate);
    if (legacyDate) {
      lastConfirmedPurchaseDate = legacyDate;
    }
  }

  const activeOrdersCount = customerOrders.filter((o) =>
    ACTIVE_WORKFLOW_STATUSES.has(String(o.status || "").toLowerCase().trim())
  ).length;

  const daysSinceLastPurchase = lastConfirmedPurchaseDate
    ? Math.max(
        0,
        Math.floor(
          (toLocalStartOfDay(referenceDate).getTime() -
            toLocalStartOfDay(lastConfirmedPurchaseDate).getTime()) /
            (1000 * 60 * 60 * 24)
        )
      )
    : null;

  let status: CustomerAutomaticStatus;
  if (!completeness.isComplete) {
    status = "Cadastro incompleto";
  } else if (isPurchaseWithinSixMonths(lastConfirmedPurchaseDate, referenceDate)) {
    status = "Ativo";
  } else {
    status = "Inativo";
  }

  return {
    status,
    isComplete: completeness.isComplete,
    missingFields: completeness.missingFields,
    missingSummary: completeness.missingSummary,
    lastConfirmedPurchaseDate,
    confirmedOrdersCount: confirmedOrders.length,
    confirmedTotalSpent,
    daysSinceLastPurchase,
    activeOrdersCount,
    isRecurrent: confirmedOrders.length > 1,
  };
}

/**
 * O(N + M) batch calculation for all customers using already-loaded Firestore collections.
 * Strictly isolates orders by `customerId` whenever present so PJ departments sharing a CNPJ
 * never mix histories, paid values, or automatic status. Legacy orders without `customerId`
 * are matched ONLY when unambiguous (exactly 1 customer matches).
 */
export function buildCustomerStatusMap(
  customers: Customer[],
  orders: Order[],
  referenceDate: Date = new Date()
): Map<string, CustomerStatusResult & { matchedOrders: Order[] }> {
  const result = new Map<string, CustomerStatusResult & { matchedOrders: Order[] }>();
  const matchedOrdersByCustomerId = new Map<string, Order[]>();
  const customersById = new Map<string, Customer>();
  const customersByPhone = new Map<string, Customer[]>();
  const customersByCpf = new Map<string, Customer[]>();
  const customersByEmail = new Map<string, Customer[]>();
  const customersByName = new Map<string, Customer[]>();

  const pushCustomer = (map: Map<string, Customer[]>, key: string, customer: Customer) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(customer);
    else map.set(key, [customer]);
  };

  for (const customer of customers) {
    if (!customer?.id) continue;
    customersById.set(customer.id, customer);
    matchedOrdersByCustomerId.set(customer.id, []);

    const email = getPrimaryEmail(customer).toLowerCase().trim();
    if (email) pushCustomer(customersByEmail, email, customer);

    const cpf = onlyDigits(getRawCpfCnpj(customer));
    if (cpf.length >= 11) pushCustomer(customersByCpf, cpf, customer);

    const phone = onlyDigits(getPrimaryContactPhone(customer));
    if (phone.length >= 8) pushCustomer(customersByPhone, phone, customer);

    const nameKeys = new Set<string>();
    const rawName = (customer.name || "").toLowerCase().trim();
    const rawTrade = (customer.tradeName || "").toLowerCase().trim();
    const rawLegal = (customer.legalName || "").toLowerCase().trim();
    if (rawName) nameKeys.add(rawName);
    if (rawTrade) nameKeys.add(rawTrade);
    if (rawLegal) nameKeys.add(rawLegal);
    nameKeys.forEach((nk) => pushCustomer(customersByName, nk, customer));
  }

  const resolveUnique = (map: Map<string, Customer[]>, key: string): Customer | undefined => {
    if (!key) return undefined;
    const list = map.get(key);
    return list && list.length === 1 ? list[0] : undefined;
  };

  for (const order of orders) {
    if (!order) continue;
    const orderCustomerId = String((order as any).customerId || "").trim();

    if (orderCustomerId) {
      // Strictly isolated by customerId — never fall back to CNPJ/email/phone/name
      if (customersById.has(orderCustomerId)) {
        matchedOrdersByCustomerId.get(orderCustomerId)!.push(order);
      }
      continue;
    }

    // Legacy order without customerId: attribute ONLY if match is unambiguous
    const orderEmail = (order.customerEmail || "").toLowerCase().trim();
    const orderCpf = onlyDigits(order.customerCpfCnpj);
    const orderPhone = onlyDigits(order.contact);
    const orderName = (order.customerName || "").toLowerCase().trim();

    const matched =
      (orderEmail ? resolveUnique(customersByEmail, orderEmail) : undefined) ||
      (orderCpf.length >= 11 ? resolveUnique(customersByCpf, orderCpf) : undefined) ||
      (orderPhone.length >= 8 ? resolveUnique(customersByPhone, orderPhone) : undefined) ||
      (orderName ? resolveUnique(customersByName, orderName) : undefined);

    if (matched?.id && matchedOrdersByCustomerId.has(matched.id)) {
      matchedOrdersByCustomerId.get(matched.id)!.push(order);
    }
  }

  for (const customer of customers) {
    if (!customer?.id) continue;
    const matchedOrders = matchedOrdersByCustomerId.get(customer.id) || [];
    const computed = calculateCustomerStatus(customer, matchedOrders, referenceDate);
    result.set(customer.id, { ...computed, matchedOrders });
  }

  return result;
}

/**
 * Validation rules for Admin registration:
 * ONLY Nome completo (PF) / Razão social (PJ) and WhatsApp are required.
 * CPF/CNPJ remain optional, but MUST be valid and match the selected person type when filled.
 */
export function validateAdminCustomerInput(input: {
  name?: string;
  legalName?: string;
  contact?: string;
  personType?: "PF" | "PJ";
  cpfCnpj?: string;
}): CustomerValidationResult {
  const errors: Record<string, string> = {};
  const personType: "PF" | "PJ" = input.personType === "PJ" ? "PJ" : "PF";

  if (personType === "PJ") {
    const legal = (input.legalName ?? input.name ?? "").trim();
    if (legal.length < 2) {
      errors.legalName = "Informe a razão social do cliente.";
    }
  } else {
    if (!input.name || input.name.trim().length < 2) {
      errors.name = "Informe o nome completo do cliente.";
    }
  }

  const phoneDigits = onlyDigits(input.contact);
  if (phoneDigits.length < 10) {
    errors.contact = "Informe o WhatsApp do cliente com DDD.";
  }

  const rawDoc = String(input.cpfCnpj || "").trim();
  const docDigits = onlyDigits(rawDoc);
  if (rawDoc.length > 0 || docDigits.length > 0) {
    const docCheck = validateCpfOrCnpj(rawDoc, personType);
    if (!docCheck.valid) {
      errors.cpfCnpj =
        docCheck.error ||
        (personType === "PJ"
          ? "Informe um CNPJ válido com 14 dígitos."
          : "Informe um CPF válido com 11 dígitos.");
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

/**
 * Validation rules for self-service registration filled by the customer themselves:
 * Requires valid CPF (PF) or CNPJ (PJ) plus all mandatory profile fields.
 */
export function validateSelfServiceCustomerInput(
  input: Partial<Customer>,
  personType?: "PF" | "PJ"
): CustomerValidationResult {
  const errors: Record<string, string> = {};
  const effectiveType: "PF" | "PJ" = personType || inferCustomerPersonType(input);

  const primaryName =
    effectiveType === "PJ"
      ? (input.legalName || input.name || "").trim()
      : (input.name || "").trim();
  if (primaryName.length < 2) {
    errors.name =
      effectiveType === "PJ"
        ? "Informe a razão social."
        : "Informe seu nome completo.";
  }

  const phoneDigits = onlyDigits(getPrimaryContactPhone(input));
  if (phoneDigits.length < 10) {
    errors.contact = "Informe um WhatsApp válido com DDD.";
  }

  const docResult = validateCpfOrCnpj(getRawCpfCnpj(input), effectiveType);
  if (!docResult.valid) {
    errors.cpfCnpj = docResult.error || "Informe um CPF ou CNPJ válido.";
  }

  const email = getPrimaryEmail(input);
  if (!isValidEmail(email)) {
    errors.email = "Informe um e-mail válido.";
  }

  const addr = getPrimaryAddress(input);
  if (onlyDigits(addr.zipCode).length !== 8) {
    errors.zipCode = "Informe um CEP válido com 8 dígitos.";
  }
  if (!addr.address) {
    errors.address = "Informe a rua ou logradouro.";
  }
  if (!addr.number) {
    errors.number = "Informe o número do endereço.";
  }
  if (!addr.neighborhood) {
    errors.neighborhood = "Informe o bairro.";
  }
  if (!addr.city) {
    errors.city = "Informe a cidade.";
  }
  if (addr.state.length < 2) {
    errors.state = "Informe a UF.";
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
