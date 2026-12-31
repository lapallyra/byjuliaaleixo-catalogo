import crypto from "node:crypto";
import type { Customer, CustomerAddress, CustomerContact, Order } from "@lapallyra/contracts";
import {
  calculateCustomerStatus,
  getCustomerCompleteness,
  onlyDigits,
  validateCpfOrCnpj,
  type CustomerAutomaticStatus,
  type CustomerMissingField,
} from "@lapallyra/domain-rules";
import { formatCPFOrCNPJ, formatPhone } from "@lapallyra/domain-rules";
import { formatCep } from "@lapallyra/domain-rules";

export const COMPLETION_TOKEN_TTL_DAYS = 7;
export const COMPLETION_TOKEN_TTL_MS = COMPLETION_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

export type CompletionTokenStatus = "active" | "used" | "revoked";

export interface CompletionTokenRecord {
  customerId: string;
  companyId: string;
  createdAt: string;
  createdAtMs: number;
  expiresAt: string;
  expiresAtMs: number;
  createdBy: string;
  status: CompletionTokenStatus;
  usedAt?: string | null;
  revokedAt?: string | null;
  revokedReason?: "replaced" | "manual" | null;
}

export interface SanitizedCompletionPrefill {
  name: string;
  contact: string;
  personType: "PF" | "PJ";
  hasValidDocumentOnFile: boolean;
  email: string;
  birthDate: string;
  zipCode: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

export interface SanitizedPublicCompletionView {
  customerFirstName: string;
  prefill: SanitizedCompletionPrefill;
  missingFields: CustomerMissingField[];
  missingFieldKeys: string[];
  missingSummary: string;
}

export interface SanitizedCompletionSubmission {
  name: string;
  contact: string;
  personType: "PF" | "PJ";
  legalName?: string;
  tradeName?: string;
  responsibleName?: string;
  cpfCnpj: string;
  email: string;
  birthDate: string;
  zipCode: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

const VALID_UF_SET = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA",
  "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
  "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

const TOKEN_FORMAT_REGEX = /^[A-Za-z0-9_-]{32,128}$/;
const CUSTOMER_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function generateRawCompletionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashCompletionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(String(rawToken || "").trim()).digest("hex");
}

export function isValidCompletionTokenFormat(rawToken: unknown): rawToken is string {
  return typeof rawToken === "string" && TOKEN_FORMAT_REGEX.test(rawToken.trim());
}

export function isValidCustomerId(customerId: unknown): customerId is string {
  return typeof customerId === "string" && CUSTOMER_ID_REGEX.test(customerId.trim());
}

export function buildWhatsappCompletionMessage(customerName: string, linkUrl: string): string {
  const cleanName = String(customerName || "").trim() || "cliente";
  return `Olá, ${cleanName}! Para mantermos seu cadastro atualizado na Madrinha dos Personalizados, precisamos que você complete algumas informações. Acesse: ${linkUrl}`;
}

export function evaluateTokenRecord(
  record: CompletionTokenRecord | null | undefined,
  nowMs: number = Date.now()
):
  | { valid: true }
  | {
      valid: false;
      statusCode: 404 | 410;
      code: "INVALID_TOKEN" | "TOKEN_USED" | "TOKEN_REVOKED" | "TOKEN_EXPIRED";
      error: string;
    } {
  if (!record || typeof record !== "object" || !record.customerId) {
    return {
      valid: false,
      statusCode: 404,
      code: "INVALID_TOKEN",
      error: "Link de cadastro inválido ou não encontrado.",
    };
  }

  if (record.status === "used") {
    return {
      valid: false,
      statusCode: 410,
      code: "TOKEN_USED",
      error: "Este link já foi utilizado e o seu cadastro já foi atualizado.",
    };
  }

  if (record.status === "revoked") {
    return {
      valid: false,
      statusCode: 410,
      code: "TOKEN_REVOKED",
      error: "Este link foi substituído por um link mais recente. Solicite o novo link à nossa equipe.",
    };
  }

  if (typeof record.expiresAtMs !== "number" || nowMs > record.expiresAtMs) {
    return {
      valid: false,
      statusCode: 410,
      code: "TOKEN_EXPIRED",
      error: "Este link expirou (validade de 7 dias). Solicite um novo link à nossa equipe.",
    };
  }

  return { valid: true };
}

function getMainAddressFromCustomer(customer: Partial<Customer>): {
  zipCode: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
} {
  const addresses: CustomerAddress[] = Array.isArray(customer.addresses) ? customer.addresses : [];
  const mainAddr =
    addresses.find((a) => a && a.isMain) ||
    addresses.find((a) => a && (a.street || a.zipCode || a.city || a.neighborhood || a.state || a.number));

  return {
    zipCode: String(customer.zipCode || mainAddr?.zipCode || "").trim(),
    address: String(customer.address || mainAddr?.street || "").trim(),
    number: String(customer.number || mainAddr?.number || "").trim(),
    complement: String(mainAddr?.complement || "").trim(),
    neighborhood: String(customer.neighborhood || mainAddr?.neighborhood || "").trim(),
    city: String(customer.city || mainAddr?.city || "").trim(),
    state: String(customer.state || mainAddr?.state || "").trim().toUpperCase(),
  };
}

/**
 * Builds the strictly minimized public payload for the completion page.
 * NEVER exposes stored CPF/CNPJ digits, financial totals, orders, or administrative notes.
 */
export function buildSanitizedPublicCustomerView(
  customer: Partial<Customer>
): SanitizedPublicCompletionView {
  const completeness = getCustomerCompleteness(customer);
  const rawDoc = String(customer.cpfCnpj || (customer as any)?.cpf || "").trim();
  const docValidation = validateCpfOrCnpj(rawDoc);
  const docDigits = onlyDigits(rawDoc);
  const inferredPersonType: "PF" | "PJ" = docDigits.length === 14 ? "PJ" : "PF";

  const fullName = String(customer.name || "").trim();
  const firstName = fullName.split(/\s+/)[0] || "Cliente";
  const rawContact = String(customer.contact || customer.phone || "").trim();
  const addr = getMainAddressFromCustomer(customer);

  return {
    customerFirstName: firstName,
    prefill: {
      name: fullName,
      contact: rawContact ? formatPhone(rawContact) : "",
      personType: inferredPersonType,
      hasValidDocumentOnFile: docValidation.valid,
      email: String(customer.email || "").trim(),
      birthDate: normalizeBirthDateForInput(String(customer.birthDate || "").trim()),
      zipCode: addr.zipCode ? formatCep(addr.zipCode) : "",
      address: addr.address,
      number: addr.number,
      complement: addr.complement,
      neighborhood: addr.neighborhood,
      city: addr.city,
      state: VALID_UF_SET.has(addr.state) ? addr.state : "",
    },
    missingFields: completeness.missingFields,
    missingFieldKeys: completeness.missingFields.map((f) => f.key),
    missingSummary: completeness.missingSummary,
  };
}

export function normalizeBirthDateForInput(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const brMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) {
    const [, dd, mm, yyyy] = brMatch;
    return `${yyyy}-${mm}-${dd}`;
  }
  return "";
}

function readCleanString(obj: Record<string, unknown>, key: string, maxLen: number): string {
  const val = obj[key];
  if (typeof val !== "string") return "";
  return val.replace(/[\0\r\n\t]+/g, " ").trim().slice(0, maxLen);
}

/**
 * Strictly validates and whitelists ONLY permitted customer completion fields.
 * Rejects invalid CPF/CNPJ, malformed email, missing address fields, or invalid UF.
 */
export function validateAndSanitizeCompletionPayload(
  rawBody: unknown,
  options?: { existingValidCpfCnpj?: string }
):
  | { valid: true; data: SanitizedCompletionSubmission }
  | { valid: false; errors: Record<string, string>; error: string } {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return {
      valid: false,
      errors: { form: "Dados inválidos." },
      error: "Formato de dados inválido.",
    };
  }

  const body = rawBody as Record<string, unknown>;
  const errors: Record<string, string> = {};

  const name = readCleanString(body, "name", 160);
  if (name.length < 2) {
    errors.name = "Informe seu nome completo.";
  }

  const rawContact = readCleanString(body, "contact", 32);
  const contactDigits = onlyDigits(rawContact);
  if (contactDigits.length < 10 || contactDigits.length > 13) {
    errors.contact = "Informe um número de WhatsApp válido com DDD.";
  }

  const rawPersonType = readCleanString(body, "personType", 4).toUpperCase();
  const personType: "PF" | "PJ" = rawPersonType === "PJ" ? "PJ" : "PF";
  if (rawPersonType && rawPersonType !== "PF" && rawPersonType !== "PJ") {
    errors.personType = "Selecione Pessoa Física ou Pessoa Jurídica.";
  }

  const rawCpfCnpj = readCleanString(body, "cpfCnpj", 32);
  let resolvedDocDigits = "";
  let resolvedPersonType: "PF" | "PJ" = personType;
  if (!rawCpfCnpj && options?.existingValidCpfCnpj) {
    const existingCheck = validateCpfOrCnpj(options.existingValidCpfCnpj);
    if (existingCheck.valid) {
      resolvedDocDigits = existingCheck.digits;
      resolvedPersonType = existingCheck.digits.length === 14 ? "PJ" : "PF";
    }
  }
  if (!resolvedDocDigits) {
    const docResult = validateCpfOrCnpj(rawCpfCnpj, personType);
    if (!docResult.valid) {
      errors.cpfCnpj =
        docResult.error ||
        (personType === "PJ"
          ? "Informe um CNPJ válido com 14 dígitos."
          : "Informe um CPF válido com 11 dígitos.");
    } else {
      resolvedDocDigits = docResult.digits;
    }
  }

  const email = readCleanString(body, "email", 180).toLowerCase();
  if (!EMAIL_REGEX.test(email)) {
    errors.email = "Informe um endereço de e-mail válido.";
  }

  const rawBirthDate = readCleanString(body, "birthDate", 20);
  let birthDate = "";
  if (rawBirthDate) {
    const normalizedDate = normalizeBirthDateForInput(rawBirthDate);
    if (!normalizedDate) {
      errors.birthDate = "Data de nascimento inválida.";
    } else {
      const parsed = new Date(`${normalizedDate}T12:00:00`);
      const year = parsed.getFullYear();
      const nowYear = new Date().getFullYear();
      if (Number.isNaN(parsed.getTime()) || year < 1900 || year > nowYear) {
        errors.birthDate = "Informe uma data de nascimento válida.";
      } else {
        birthDate = normalizedDate;
      }
    }
  }

  const rawZip = readCleanString(body, "zipCode", 16);
  const zipDigits = onlyDigits(rawZip);
  if (zipDigits.length !== 8) {
    errors.zipCode = "Informe um CEP válido com 8 dígitos.";
  }

  const address = readCleanString(body, "address", 200);
  if (address.length < 2) {
    errors.address = "Informe a rua ou logradouro.";
  }

  const number = readCleanString(body, "number", 30);
  if (!number) {
    errors.number = "Informe o número do endereço.";
  }

  const complement = readCleanString(body, "complement", 120);

  const neighborhood = readCleanString(body, "neighborhood", 120);
  if (neighborhood.length < 2) {
    errors.neighborhood = "Informe o bairro.";
  }

  const city = readCleanString(body, "city", 120);
  if (city.length < 2) {
    errors.city = "Informe a cidade.";
  }

  const state = readCleanString(body, "state", 4).toUpperCase();
  if (!VALID_UF_SET.has(state)) {
    errors.state = "Selecione um estado (UF) válido.";
  }

  if (Object.keys(errors).length > 0) {
    return {
      valid: false,
      errors,
      error: "Verifique os campos obrigatórios destacados antes de enviar.",
    };
  }

  const legalName = readCleanString(body, "legalName", 160);
  const tradeName = readCleanString(body, "tradeName", 160);
  const responsibleName = readCleanString(body, "responsibleName", 160);

  return {
    valid: true,
    data: {
      name: resolvedPersonType === "PJ" ? legalName || name : name,
      contact: formatPhone(contactDigits.length > 11 && contactDigits.startsWith("55") ? contactDigits.slice(2) : contactDigits),
      personType: resolvedPersonType,
      legalName: resolvedPersonType === "PJ" ? legalName || name : "",
      tradeName: resolvedPersonType === "PJ" ? tradeName : "",
      responsibleName: resolvedPersonType === "PJ" ? responsibleName : "",
      cpfCnpj: formatCPFOrCNPJ(resolvedDocDigits),
      email,
      birthDate,
      zipCode: formatCep(zipDigits),
      address,
      number,
      complement,
      neighborhood,
      city,
      state,
    },
  };
}

/**
 * Produces the strict whitelisted update patch for the EXISTING customer document
 * and recalculates automatic status using Stage 91 rules.
 */
export function buildCustomerUpdatePayload(
  existingCustomer: Partial<Customer>,
  sanitized: SanitizedCompletionSubmission,
  customerOrders: Order[],
  referenceDate: Date = new Date()
): {
  updateData: Record<string, unknown>;
  recalculatedStatus: CustomerAutomaticStatus;
} {
  const existingAddresses: CustomerAddress[] = Array.isArray(existingCustomer.addresses)
    ? existingCustomer.addresses.map((a) => ({ ...a }))
    : [];

  const mainAddressIndex = existingAddresses.findIndex((a) => a && a.isMain);
  const updatedMainAddress: CustomerAddress = {
    id:
      mainAddressIndex >= 0 && existingAddresses[mainAddressIndex]?.id
        ? existingAddresses[mainAddressIndex].id
        : "main",
    zipCode: sanitized.zipCode,
    street: sanitized.address,
    number: sanitized.number,
    complement: sanitized.complement,
    neighborhood: sanitized.neighborhood,
    city: sanitized.city,
    state: sanitized.state,
    isMain: true,
  };

  let nextAddresses: CustomerAddress[];
  if (mainAddressIndex >= 0) {
    nextAddresses = existingAddresses.map((addr, idx) =>
      idx === mainAddressIndex ? updatedMainAddress : { ...addr, isMain: false }
    );
  } else if (existingAddresses.length > 0) {
    nextAddresses = [
      updatedMainAddress,
      ...existingAddresses.map((addr) => ({ ...addr, isMain: false })),
    ];
  } else {
    nextAddresses = [updatedMainAddress];
  }

  const existingContacts: CustomerContact[] = Array.isArray(existingCustomer.contacts)
    ? existingCustomer.contacts.map((c) => ({ ...c }))
    : [];
  const mainContactIndex = existingContacts.findIndex((c) => c && c.isMain);
  const updatedMainContact: CustomerContact = {
    id:
      mainContactIndex >= 0 && existingContacts[mainContactIndex]?.id
        ? existingContacts[mainContactIndex].id
        : "main",
    phone: sanitized.contact,
    email: sanitized.email,
    type: mainContactIndex >= 0 && existingContacts[mainContactIndex]?.type
      ? existingContacts[mainContactIndex].type
      : "Principal",
    isMain: true,
  };

  let nextContacts: CustomerContact[];
  if (mainContactIndex >= 0) {
    nextContacts = existingContacts.map((c, idx) =>
      idx === mainContactIndex ? updatedMainContact : { ...c, isMain: false }
    );
  } else if (existingContacts.length > 0) {
    nextContacts = [
      updatedMainContact,
      ...existingContacts.map((c) => ({ ...c, isMain: false })),
    ];
  } else {
    nextContacts = [updatedMainContact];
  }

  const mergedForStatus: Partial<Customer> = {
    ...existingCustomer,
    name: sanitized.name,
    personType: sanitized.personType,
    legalName: sanitized.legalName ?? existingCustomer.legalName,
    tradeName: sanitized.tradeName ?? existingCustomer.tradeName,
    responsibleName: sanitized.responsibleName ?? existingCustomer.responsibleName,
    contact: sanitized.contact,
    phone: sanitized.contact,
    cpfCnpj: sanitized.cpfCnpj,
    email: sanitized.email,
    birthDate: sanitized.birthDate || existingCustomer.birthDate || "",
    zipCode: sanitized.zipCode,
    address: sanitized.address,
    number: sanitized.number,
    neighborhood: sanitized.neighborhood,
    city: sanitized.city,
    state: sanitized.state,
    addresses: nextAddresses,
    contacts: nextContacts,
  };

  const statusResult = calculateCustomerStatus(
    mergedForStatus,
    customerOrders,
    referenceDate
  );

  const updateData: Record<string, unknown> = {
    name: sanitized.name,
    personType: sanitized.personType,
    contact: sanitized.contact,
    phone: sanitized.contact,
    cpfCnpj: sanitized.cpfCnpj,
    email: sanitized.email,
    zipCode: sanitized.zipCode,
    address: sanitized.address,
    number: sanitized.number,
    neighborhood: sanitized.neighborhood,
    city: sanitized.city,
    state: sanitized.state,
    addresses: nextAddresses,
    contacts: nextContacts,
    status: statusResult.status,
    updatedAt: referenceDate.toISOString(),
  };

  if (sanitized.personType === "PJ") {
    updateData.legalName = sanitized.legalName || sanitized.name;
    if (sanitized.tradeName) updateData.tradeName = sanitized.tradeName;
    if (sanitized.responsibleName) updateData.responsibleName = sanitized.responsibleName;
  }

  if (sanitized.birthDate) {
    updateData.birthDate = sanitized.birthDate;
  }

  return {
    updateData,
    recalculatedStatus: statusResult.status,
  };
}
