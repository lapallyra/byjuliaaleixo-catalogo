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
 * Finds an existing customer with the same normalized CPF or CNPJ (digits only).
 * Optionally excludes a specific customer ID (e.g., the record currently being edited).
 */
export function findDuplicateCustomerByDocument(
  customers: Customer[] | undefined | null,
  rawDoc?: string | null,
  excludeCustomerId?: string | null
): Customer | null {
  const targetDigits = onlyDigits(rawDoc);
  if (targetDigits.length !== 11 && targetDigits.length !== 14) return null;
  if (!Array.isArray(customers) || customers.length === 0) return null;

  for (const customer of customers) {
    if (!customer) continue;
    if (excludeCustomerId && customer.id === excludeCustomerId) continue;
    const customerDigits = onlyDigits(getRawCpfCnpj(customer));
    if (customerDigits && customerDigits === targetDigits) {
      return customer;
    }
  }
  return null;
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
 * Avoids repetitive individual queries while matching orders by customerId, phone, CPF/CNPJ, email, or name.
 */
export function buildCustomerStatusMap(
  customers: Customer[],
  orders: Order[],
  referenceDate: Date = new Date()
): Map<string, CustomerStatusResult & { matchedOrders: Order[] }> {
  const result = new Map<string, CustomerStatusResult & { matchedOrders: Order[] }>();

  const ordersByCustomerId = new Map<string, Order[]>();
  const ordersByPhone = new Map<string, Order[]>();
  const ordersByCpf = new Map<string, Order[]>();
  const ordersByEmail = new Map<string, Order[]>();
  const ordersByName = new Map<string, Order[]>();

  const pushTo = (map: Map<string, Order[]>, key: string, order: Order) => {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(order);
    else map.set(key, [order]);
  };

  for (const order of orders) {
    const orderCustomerId = (order as any).customerId;
    if (orderCustomerId) pushTo(ordersByCustomerId, String(orderCustomerId), order);

    const orderPhone = onlyDigits(order.contact);
    if (orderPhone.length >= 8) pushTo(ordersByPhone, orderPhone, order);

    const orderCpf = onlyDigits(order.customerCpfCnpj);
    if (orderCpf.length >= 11) pushTo(ordersByCpf, orderCpf, order);

    const orderEmail = (order.customerEmail || "").toLowerCase().trim();
    if (orderEmail) pushTo(ordersByEmail, orderEmail, order);

    const orderName = (order.customerName || "").toLowerCase().trim();
    if (orderName) pushTo(ordersByName, orderName, order);
  }

  for (const customer of customers) {
    const matchedSet = new Set<Order>();

    if (customer.id && ordersByCustomerId.has(customer.id)) {
      ordersByCustomerId.get(customer.id)!.forEach((o) => matchedSet.add(o));
    }

    const phone = onlyDigits(getPrimaryContactPhone(customer));
    if (phone.length >= 8 && ordersByPhone.has(phone)) {
      ordersByPhone.get(phone)!.forEach((o) => matchedSet.add(o));
    }

    const cpf = onlyDigits(getRawCpfCnpj(customer));
    if (cpf.length >= 11 && ordersByCpf.has(cpf)) {
      ordersByCpf.get(cpf)!.forEach((o) => matchedSet.add(o));
    }

    const email = getPrimaryEmail(customer).toLowerCase();
    if (email && ordersByEmail.has(email)) {
      ordersByEmail.get(email)!.forEach((o) => matchedSet.add(o));
    }

    const name = (customer.name || "").toLowerCase().trim();
    if (name && ordersByName.has(name)) {
      ordersByName.get(name)!.forEach((o) => matchedSet.add(o));
    }

    const matchedOrders = Array.from(matchedSet);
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
