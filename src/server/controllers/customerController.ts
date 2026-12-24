import crypto from "node:crypto";
import type { Request, Response } from "express";
import { authAdmin, dbAdmin, isSafeFirestoreDocId } from "../config/firebaseAdmin.js";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "../../config/company.js";
import type { Customer, CustomerAddress, Order } from "../../types.js";
import {
  evaluateDocumentDuplicate,
  onlyDigits,
  validateCpfOrCnpj,
} from "../../utils/customerStatus.js";
import { normalizeCustomerAddresses, syncAddressesToLegacy } from "../../lib/addressUtils.js";
import {
  calculateOrderOpenBalance,
  normalizeCpfCnpjDigits,
  normalizeEmailAddress,
  normalizePhoneDigits,
  roundCurrency2,
} from "../../utils/pendingBalances.js";
import { formatCNPJ, formatCPF } from "../../utils/masks.js";

const COLLECTION_CUSTOMERS = "customers";
const COLLECTION_ORDERS = "orders";
const COLLECTION_MEMORIES = "memories";

/**
 * Financial & privileged fields that are strictly server-owned.
 * Clients (and non-recalculation admin updates) must never overwrite them.
 */
export const SERVER_RESERVED_CUSTOMER_FIELDS = new Set([
  "totalSpent",
  "ordersCount",
  "ticketMedio",
  "pendingBalance",
  "authUid",
  "code",
  "createdAt",
]);

/**
 * Fields that a verified customer may update on their own registration record.
 */
export const CUSTOMER_SELF_EDIT_ALLOWED_FIELDS = new Set([
  "name",
  "phone",
  "contact",
  "birthDate",
  "notes",
  "address",
  "street",
  "number",
  "complement",
  "neighborhood",
  "city",
  "state",
  "zipCode",
  "addresses",
  "favoriteProductIds",
  "cpfCnpj",
]);

/**
 * Fields hidden from customer-facing responses (internal CRM / admin-only).
 */
const ADMIN_ONLY_CUSTOMER_FIELDS = new Set([
  "internalNotes",
  "commercialNotes",
  "interactions",
]);

/**
 * Allowed fields for Admin registration/update endpoints (never includes financial totals/counters).
 */
const ADMIN_CUSTOMER_EDIT_ALLOWED_FIELDS = new Set([
  "name",
  "personType",
  "legalName",
  "tradeName",
  "responsibleName",
  "birthDate",
  "contact",
  "phone",
  "email",
  "cpfCnpj",
  "contacts",
  "address",
  "street",
  "number",
  "complement",
  "neighborhood",
  "city",
  "state",
  "zipCode",
  "addresses",
  "notes",
  "internalNotes",
  "commercialNotes",
  "interactions",
  "status",
  "favoriteProductIds",
  "companyId",
  "tags",
  "origin",
  "customerSegment",
]);

export interface StrictVerifiedCustomerCaller {
  uid: string;
  email: string;
  emailVerified: true;
  displayName?: string;
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers?.authorization;
  if (!authHeader || typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match && match[1] ? match[1].trim() : null;
}

/**
 * Strictly verifies a Firebase Auth ID token and requires `email_verified === true`.
 * Unlike permissive helpers, `undefined` is NOT treated as verified.
 */
export async function requireStrictVerifiedCustomerCaller(
  req: Request
): Promise<StrictVerifiedCustomerCaller | null> {
  const token = extractBearerToken(req);
  if (!token || token.length > 4096) return null;

  try {
    const decoded = await authAdmin.verifyIdToken(token);
    const uid = String(decoded.uid || "").trim();
    const email = normalizeEmailAddress(decoded.email);
    if (!uid || !email || decoded.email_verified !== true) {
      return null;
    }
    return {
      uid,
      email,
      emailVerified: true,
      displayName: typeof decoded.name === "string" ? decoded.name.trim() : undefined,
    };
  } catch {
    return null;
  }
}

function generateCustomerCode(): string {
  const digits: string[] = [];
  for (let i = 0; i < 7; i++) {
    digits.push(String(crypto.randomInt(0, 10)));
  }
  return digits.join("");
}

function sanitizeString(value: unknown, maxLen = 300): string {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function sanitizeAddressArray(raw: unknown): CustomerAddress[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .slice(0, 20)
    .filter((item) => item && typeof item === "object")
    .map((item: any, idx: number) => ({
      id: sanitizeString(item.id, 64) || `addr_${Date.now()}_${idx}`,
      alias: sanitizeString(item.alias, 60) || (idx === 0 ? "Principal" : "Endereço"),
      street: sanitizeString(item.street || item.address, 200),
      number: sanitizeString(item.number, 30),
      complement: sanitizeString(item.complement, 120),
      neighborhood: sanitizeString(item.neighborhood, 120),
      city: sanitizeString(item.city, 120),
      state: sanitizeString(item.state, 10).toUpperCase().slice(0, 2),
      zipCode: sanitizeString(item.zipCode, 20),
      isMain: Boolean(item.isMain),
    }));
}

function sanitizeFavoriteIds(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean || clean.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= 200) break;
    }
  }
  return out;
}

function sanitizeContactsArray(raw: unknown): any[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .slice(0, 20)
    .filter((item) => item && typeof item === "object")
    .map((item: any, idx: number) => ({
      id: sanitizeString(item.id, 64) || `cnt_${Date.now()}_${idx}`,
      name: sanitizeString(item.name, 120),
      phone: sanitizeString(item.phone, 40),
      email: normalizeEmailAddress(item.email),
      type: sanitizeString(item.type, 40) || "Principal",
      isMain: Boolean(item.isMain),
      role: sanitizeString(item.role, 80),
      department: sanitizeString(item.department, 120),
    }));
}

function stripAdminOnlyFieldsForCustomerView(docId: string, data: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = { id: docId };
  for (const [k, v] of Object.entries(data)) {
    if (ADMIN_ONLY_CUSTOMER_FIELDS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

function doesCustomerDocBelongToCaller(
  data: Record<string, any>,
  caller: StrictVerifiedCustomerCaller
): boolean {
  const docAuthUid = typeof data.authUid === "string" ? data.authUid.trim() : "";
  if (docAuthUid) {
    return docAuthUid === caller.uid;
  }
  const docEmail = normalizeEmailAddress(data.email);
  if (docEmail && caller.email && docEmail === caller.email) {
    return true;
  }
  return false;
}

async function loadExistingCustomersForDuplicateCheck(): Promise<Customer[]> {
  const snap = await dbAdmin.collection(COLLECTION_CUSTOMERS).limit(2000).get();
  return snap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Record<string, any>),
  })) as Customer[];
}

function pickAdminAllowedFields(raw: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(raw || {})) {
    if (SERVER_RESERVED_CUSTOMER_FIELDS.has(key)) continue;
    if (!ADMIN_CUSTOMER_EDIT_ALLOWED_FIELDS.has(key)) continue;
    if (raw[key] !== undefined) {
      out[key] = raw[key];
    }
  }
  if (out.addresses !== undefined) {
    const cleanAddrs = sanitizeAddressArray(out.addresses);
    if (cleanAddrs) {
      out.addresses = cleanAddrs;
      const legacy = syncAddressesToLegacy(cleanAddrs);
      Object.assign(out, legacy);
    } else {
      delete out.addresses;
    }
  }
  if (out.contacts !== undefined) {
    const cleanContacts = sanitizeContactsArray(out.contacts);
    if (cleanContacts) out.contacts = cleanContacts;
    else delete out.contacts;
  }
  if (out.favoriteProductIds !== undefined) {
    const cleanFavs = sanitizeFavoriteIds(out.favoriteProductIds);
    if (cleanFavs) out.favoriteProductIds = cleanFavs;
    else delete out.favoriteProductIds;
  }
  if (typeof out.email === "string") {
    out.email = normalizeEmailAddress(out.email);
  }
  return out;
}

function isPjPayload(data: Record<string, any>): boolean {
  const digits = onlyDigits(String(data?.cpfCnpj || data?.cpf || ""));
  return data?.personType === "PJ" || digits.length === 14;
}

function formatCpfCnpjIfComplete(raw: string, personType: "PF" | "PJ"): string {
  const digits = onlyDigits(raw);
  if (personType === "PJ" && digits.length === 14) return formatCNPJ(digits);
  if (personType === "PF" && digits.length === 11) return formatCPF(digits);
  return raw.trim();
}

function normalizeStatusKey(status?: string): string {
  const s = String(status || "").toLowerCase().trim();
  if (s === "cancelado" || s === "cancelled") return "cancelled";
  if (s === "orçamento" || s === "orcamento" || s === "quote") return "quote";
  return s;
}

function stripUndefined(obj: Record<string, any>): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) clean[k] = v;
  }
  return clean;
}

/**
 * Finds all customer documents strictly owned by the verified Firebase caller.
 * Never mixes PJ departments sharing a CNPJ or records bound to a different authUid.
 */
async function findCallerCustomerDocs(
  caller: StrictVerifiedCustomerCaller
): Promise<FirebaseFirestore.QueryDocumentSnapshot[]> {
  const resultsById = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();

  const byUidSnap = await dbAdmin
    .collection(COLLECTION_CUSTOMERS)
    .where("authUid", "==", caller.uid)
    .limit(10)
    .get();
  for (const d of byUidSnap.docs) {
    resultsById.set(d.id, d);
  }

  if (caller.email) {
    const byEmailSnap = await dbAdmin
      .collection(COLLECTION_CUSTOMERS)
      .where("email", "==", caller.email)
      .limit(10)
      .get();
    for (const d of byEmailSnap.docs) {
      if (resultsById.has(d.id)) continue;
      const data = d.data() as Record<string, any>;
      // Never leak a record already bound to another authUid
      const existingUid = typeof data.authUid === "string" ? data.authUid.trim() : "";
      if (existingUid && existingUid !== caller.uid) continue;
      resultsById.set(d.id, d);
    }
  }

  return Array.from(resultsById.values());
}

/**
 * Server-side safe registration/lookup for PF guest checkout orders.
 * - Never creates PJ records or departments (only Admin may create PJ departments).
 * - Never overwrites existing customer records from an unauthenticated guest checkout.
 * - Never merges ambiguous records (multiple matches sharing CPF/phone/email).
 * - Always initializes financial indicators to 0.
 */
export async function syncGuestCustomerOnServer(params: {
  customerName: string;
  contact: string;
  customerCpfCnpj?: string;
  customerEmail?: string;
  personType?: "PF" | "PJ";
  address?: string;
  customerNumber?: string;
  customerNeighborhood?: string;
  customerCity?: string;
  customerState?: string;
  customerCep?: string;
  customerComplement?: string;
  authUid?: string;
}): Promise<{ customerId: string | null; created: boolean }> {
  const docDigits = normalizeCpfCnpjDigits(params.customerCpfCnpj);
  const isPJ = params.personType === "PJ" || docDigits.length === 14;
  if (isPJ) {
    // PJ creation and new departments are strictly Admin-only.
    return { customerId: null, created: false };
  }

  const cleanName = sanitizeString(params.customerName, 160);
  const cleanContact = sanitizeString(params.contact, 40);
  const cleanPhoneDigits = normalizePhoneDigits(cleanContact);
  const cleanEmail = normalizeEmailAddress(params.customerEmail);

  if (!cleanName || (!cleanContact && !docDigits && !cleanEmail)) {
    return { customerId: null, created: false };
  }

  const existingCustomers = await loadExistingCustomersForDuplicateCheck();

  // Check strict CPF match first
  if (docDigits.length === 11) {
    const byDoc = existingCustomers.filter(
      (c) => normalizeCpfCnpjDigits(c.cpfCnpj) === docDigits
    );
    if (byDoc.length === 1) {
      return { customerId: byDoc[0].id, created: false };
    }
    if (byDoc.length > 1) {
      return { customerId: null, created: false };
    }
  }

  // Check unambiguous email match (never cross-bind PJ or conflicting CPF)
  if (cleanEmail) {
    const byEmail = existingCustomers.filter(
      (c) => normalizeEmailAddress(c.email) === cleanEmail
    );
    if (byEmail.length > 1) {
      return { customerId: null, created: false };
    }
    if (byEmail.length === 1) {
      const m = byEmail[0];
      const mDigits = normalizeCpfCnpjDigits(m.cpfCnpj);
      const mIsPJ = m.personType === "PJ" || mDigits.length === 14;
      if (mIsPJ || (docDigits && mDigits && docDigits !== mDigits)) {
        return { customerId: null, created: false };
      }
      return { customerId: m.id, created: false };
    }
  }

  // Check unambiguous phone match (never cross-bind PJ or conflicting CPF)
  if (cleanPhoneDigits.length >= 10) {
    const byPhone = existingCustomers.filter(
      (c) =>
        normalizePhoneDigits(c.contact) === cleanPhoneDigits ||
        normalizePhoneDigits(c.phone) === cleanPhoneDigits
    );
    if (byPhone.length > 1) {
      return { customerId: null, created: false };
    }
    if (byPhone.length === 1) {
      const m = byPhone[0];
      const mDigits = normalizeCpfCnpjDigits(m.cpfCnpj);
      const mIsPJ = m.personType === "PJ" || mDigits.length === 14;
      if (mIsPJ || (docDigits && mDigits && docDigits !== mDigits)) {
        return { customerId: null, created: false };
      }
      return { customerId: m.id, created: false };
    }
  }

  const formattedDoc = docDigits.length === 11 ? formatCPF(docDigits) : "";
  const baseCustomer: Record<string, any> = {
    code: generateCustomerCode(),
    companyId: OFFICIAL_COMPANY_ID,
    personType: "PF",
    name: cleanName,
    contact: cleanContact,
    phone: cleanContact,
    email: cleanEmail,
    cpfCnpj: formattedDoc,
    birthDate: "",
    address: sanitizeString(params.address, 200),
    number: sanitizeString(params.customerNumber, 30),
    complement: sanitizeString(params.customerComplement, 120),
    neighborhood: sanitizeString(params.customerNeighborhood, 120),
    city: sanitizeString(params.customerCity, 120),
    state: sanitizeString(params.customerState, 10).toUpperCase().slice(0, 2),
    zipCode: sanitizeString(params.customerCep, 20),
    ...(params.authUid ? { authUid: params.authUid } : {}),
    totalSpent: 0,
    ordersCount: 0,
    ticketMedio: 0,
    pendingBalance: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const addresses = normalizeCustomerAddresses(baseCustomer as Customer);
  const legacy = syncAddressesToLegacy(addresses);
  const docRef = await dbAdmin
    .collection(COLLECTION_CUSTOMERS)
    .add(stripUndefined({ ...baseCustomer, ...legacy, addresses }));

  return { customerId: docRef.id, created: true };
}

/**
 * Recomputes server-reserved financial indicators (`totalSpent`, `ordersCount`,
 * `ticketMedio`, `pendingBalance`) strictly isolated per `customerId` when a CNPJ
 * is shared across multiple departments.
 */
export async function recomputeCustomerIndicatorsOnServer(customerId: string): Promise<{
  ok: true;
  customerId: string;
  totalSpent: number;
  ordersCount: number;
  ticketMedio: number;
  pendingBalance: number;
} | { ok: false; statusCode: number; error: string }> {
  const safeId = String(customerId || "").trim();
  if (!safeId || !isSafeFirestoreDocId(safeId)) {
    return { ok: false, statusCode: 400, error: "ID de cliente inválido." };
  }

  const custRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(safeId);
  const custSnap = await custRef.get();
  if (!custSnap.exists) {
    return { ok: false, statusCode: 404, error: "Cliente não encontrado." };
  }

  const custData = custSnap.data() as Record<string, any>;
  const custCpf = normalizeCpfCnpjDigits(custData.cpfCnpj);

  const allCustomersSnap = await dbAdmin.collection(COLLECTION_CUSTOMERS).limit(2000).get();
  const sameDocCount = custCpf
    ? allCustomersSnap.docs.filter(
        (d) => normalizeCpfCnpjDigits(d.data()?.cpfCnpj) === custCpf
      ).length
    : 0;
  const isSharedDocument = sameDocCount > 1;

  const ordersSnap = await dbAdmin.collection(COLLECTION_ORDERS).limit(3000).get();

  let totalSpent = 0;
  let ordersCount = 0;
  let pendingBalance = 0;

  for (const orderDoc of ordersSnap.docs) {
    const o = orderDoc.data() as Partial<Order> & Record<string, any>;
    if (!isOfficialOperationRecord(o)) continue;

    const orderCustomerId = typeof o.customerId === "string" ? o.customerId.trim() : "";
    let belongs = false;
    if (orderCustomerId) {
      // Strictly isolated by customerId whenever linked
      belongs = orderCustomerId === safeId;
    } else if (!isSharedDocument) {
      // Legacy unlinked orders match ONLY when document/email/phone is unambiguous
      const oCpf = normalizeCpfCnpjDigits(o.customerCpfCnpj);
      const oEmail = normalizeEmailAddress(o.customerEmail);
      const oPhone = normalizePhoneDigits(o.contact);
      const cEmail = normalizeEmailAddress(custData.email);
      const cPhone = normalizePhoneDigits(custData.contact || custData.phone);
      if (custCpf && oCpf && oCpf === custCpf) {
        belongs = true;
      } else if (!oCpf && cEmail && oEmail && oEmail === cEmail) {
        const emailCount = allCustomersSnap.docs.filter(
          (d) => normalizeEmailAddress(d.data()?.email) === cEmail
        ).length;
        belongs = emailCount === 1;
      } else if (!oCpf && cPhone.length >= 10 && oPhone === cPhone) {
        const phoneCount = allCustomersSnap.docs.filter(
          (d) =>
            normalizePhoneDigits(d.data()?.contact) === cPhone ||
            normalizePhoneDigits(d.data()?.phone) === cPhone
        ).length;
        belongs = phoneCount === 1;
      }
    }

    if (!belongs) continue;

    const st = normalizeStatusKey(o.status);
    if (st !== "cancelled" && st !== "quote") {
      totalSpent = roundCurrency2(totalSpent + (Number(o.total) || 0));
      ordersCount += 1;
    }

    const openEval = calculateOrderOpenBalance(o);
    if (openEval.isEligible && openEval.remainingAmount > 0.01) {
      pendingBalance = roundCurrency2(pendingBalance + openEval.remainingAmount);
    }
  }

  const ticketMedio = ordersCount > 0 ? roundCurrency2(totalSpent / ordersCount) : 0;

  await custRef.update({
    totalSpent,
    ordersCount,
    ticketMedio,
    pendingBalance,
    updatedAt: new Date(),
  });

  return {
    ok: true,
    customerId: safeId,
    totalSpent,
    ordersCount,
    ticketMedio,
    pendingBalance,
  };
}

export const customerController = {
  /**
   * GET /api/customer/me
   * Returns strictly the authenticated, email-verified caller's own customer record(s).
   */
  getMyProfile: async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store, private, max-age=0");
    const caller = await requireStrictVerifiedCustomerCaller(req);
    if (!caller) {
      res.status(401).json({
        success: false,
        error: "Autenticação com e-mail verificado obrigatória.",
      });
      return;
    }

    try {
      const requestedCustomerId =
        typeof req.query.customerId === "string" ? req.query.customerId.trim() : "";

      if (requestedCustomerId) {
        if (!isSafeFirestoreDocId(requestedCustomerId)) {
          res.status(400).json({ success: false, error: "Identificador de cliente inválido." });
          return;
        }
        const snap = await dbAdmin.collection(COLLECTION_CUSTOMERS).doc(requestedCustomerId).get();
        if (!snap.exists) {
          res.status(404).json({ success: false, error: "Perfil não encontrado." });
          return;
        }
        const data = snap.data() as Record<string, any>;
        if (!doesCustomerDocBelongToCaller(data, caller)) {
          res.status(403).json({
            success: false,
            error: "Acesso negado: este cadastro não pertence à sua conta.",
          });
          return;
        }
        const sanitized = stripAdminOnlyFieldsForCustomerView(snap.id, data);
        res.status(200).json({ success: true, customer: sanitized, customers: [sanitized] });
        return;
      }

      const docs = await findCallerCustomerDocs(caller);
      const customers = docs.map((d) =>
        stripAdminOnlyFieldsForCustomerView(d.id, d.data() as Record<string, any>)
      );
      res.status(200).json({
        success: true,
        customer: customers[0] || null,
        customers,
      });
    } catch (error) {
      console.error("[customerController.getMyProfile] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao carregar seu cadastro." });
    }
  },

  /**
   * POST /api/customer/register
   * Public authenticated PF self-registration.
   * - Requires verified Firebase ID token.
   * - Blocks PJ / shared CNPJ department creation (Admin-only).
   * - Binds authUid & email from the verified token (never trusts body email/authUid).
   * - Enforces PF CPF uniqueness.
   * - Always zeroes financial totals/counters/pendingBalance.
   */
  registerCustomer: async (req: Request, res: Response): Promise<void> => {
    const caller = await requireStrictVerifiedCustomerCaller(req);
    if (!caller) {
      res.status(401).json({
        success: false,
        error: "Autenticação com e-mail verificado obrigatória para concluir o cadastro.",
      });
      return;
    }

    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, any>) : {};

    if (isPjPayload(body)) {
      res.status(403).json({
        success: false,
        code: "PJ_ADMIN_ONLY",
        error: "Cadastro de pessoa jurídica e novos departamentos são realizados exclusivamente pela equipe administrativa.",
      });
      return;
    }

    try {
      const existingOwned = await findCallerCustomerDocs(caller);
      if (existingOwned.length > 0) {
        const sanitized = stripAdminOnlyFieldsForCustomerView(
          existingOwned[0].id,
          existingOwned[0].data() as Record<string, any>
        );
        res.status(200).json({
          success: true,
          alreadyExists: true,
          id: existingOwned[0].id,
          customer: sanitized,
        });
        return;
      }

      const rawDoc = sanitizeString(body.cpfCnpj || body.cpf, 30);
      const docDigits = onlyDigits(rawDoc);
      if (rawDoc) {
        const check = validateCpfOrCnpj(rawDoc, "PF");
        if (!check.valid) {
          res.status(400).json({
            success: false,
            error: check.error || "CPF inválido.",
          });
          return;
        }
        const existingCustomers = await loadExistingCustomersForDuplicateCheck();
        const dupEval = evaluateDocumentDuplicate(existingCustomers, rawDoc, {
          personType: "PF",
        });
        if (dupEval.blockingDuplicate) {
          res.status(409).json({
            success: false,
            code: "DUPLICATE_CPF",
            error: dupEval.message || "Este CPF já está cadastrado.",
          });
          return;
        }
      }

      const name = sanitizeString(body.name || caller.displayName || "Cliente", 160);
      const phone = sanitizeString(body.phone || body.contact, 40);
      const cleanAddrs = sanitizeAddressArray(body.addresses);
      const legacy = cleanAddrs ? syncAddressesToLegacy(cleanAddrs) : {};

      const newCustomerData: Record<string, any> = stripUndefined({
        code: generateCustomerCode(),
        companyId: OFFICIAL_COMPANY_ID,
        personType: "PF",
        authUid: caller.uid,
        name: name || "Cliente",
        email: caller.email,
        contact: phone,
        phone,
        cpfCnpj: docDigits.length === 11 ? formatCPF(docDigits) : "",
        birthDate: sanitizeString(body.birthDate, 20),
        notes: sanitizeString(body.notes, 1000),
        address: sanitizeString(legacy.address || body.address || body.street, 200),
        number: sanitizeString(legacy.number || body.number, 30),
        complement: sanitizeString(body.complement, 120),
        neighborhood: sanitizeString(legacy.neighborhood || body.neighborhood, 120),
        city: sanitizeString(legacy.city || body.city, 120),
        state: sanitizeString(legacy.state || body.state, 10).toUpperCase().slice(0, 2),
        zipCode: sanitizeString(legacy.zipCode || body.zipCode, 20),
        addresses: cleanAddrs || normalizeCustomerAddresses({
          address: sanitizeString(body.address || body.street, 200),
          number: sanitizeString(body.number, 30),
          complement: sanitizeString(body.complement, 120),
          neighborhood: sanitizeString(body.neighborhood, 120),
          city: sanitizeString(body.city, 120),
          state: sanitizeString(body.state, 10).toUpperCase().slice(0, 2),
          zipCode: sanitizeString(body.zipCode, 20),
        } as Customer),
        favoriteProductIds: sanitizeFavoriteIds(body.favoriteProductIds) || [],
        contacts: phone || caller.email
          ? [{ id: "1", phone, email: caller.email, type: "Principal", isMain: true }]
          : [],
        // Server-reserved financial indicators ALWAYS start at zero
        totalSpent: 0,
        ordersCount: 0,
        ticketMedio: 0,
        pendingBalance: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const docRef = await dbAdmin.collection(COLLECTION_CUSTOMERS).add(newCustomerData);
      const sanitized = stripAdminOnlyFieldsForCustomerView(docRef.id, newCustomerData);
      res.status(201).json({
        success: true,
        id: docRef.id,
        customer: sanitized,
      });
    } catch (error) {
      console.error("[customerController.registerCustomer] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao criar seu cadastro." });
    }
  },

  /**
   * PATCH /api/customer/me
   * Customer self-update restricted strictly to authorized registration fields
   * and verified ownership (`authUid` / verified `email` + exact `customerId`).
   */
  updateMyProfile: async (req: Request, res: Response): Promise<void> => {
    const caller = await requireStrictVerifiedCustomerCaller(req);
    if (!caller) {
      res.status(401).json({
        success: false,
        error: "Autenticação com e-mail verificado obrigatória.",
      });
      return;
    }

    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, any>) : {};
    const requestedCustomerId = sanitizeString(body.customerId || req.query.customerId, 128);
    const payload: Record<string, any> =
      body.updates && typeof body.updates === "object" ? body.updates : body;

    try {
      let targetDoc: FirebaseFirestore.DocumentSnapshot | null = null;
      if (requestedCustomerId) {
        if (!isSafeFirestoreDocId(requestedCustomerId)) {
          res.status(400).json({ success: false, error: "Identificador de cliente inválido." });
          return;
        }
        const snap = await dbAdmin.collection(COLLECTION_CUSTOMERS).doc(requestedCustomerId).get();
        if (!snap.exists) {
          res.status(404).json({ success: false, error: "Cadastro não encontrado." });
          return;
        }
        targetDoc = snap;
      } else {
        const owned = await findCallerCustomerDocs(caller);
        if (owned.length === 0) {
          res.status(404).json({ success: false, error: "Cadastro não encontrado para esta conta." });
          return;
        }
        if (owned.length > 1) {
          res.status(400).json({
            success: false,
            code: "CUSTOMER_ID_REQUIRED",
            error: "Informe o identificador específico do cadastro a ser atualizado.",
          });
          return;
        }
        targetDoc = owned[0];
      }

      const existingData = targetDoc.data() as Record<string, any>;
      if (!doesCustomerDocBelongToCaller(existingData, caller)) {
        res.status(403).json({
          success: false,
          error: "Acesso negado: você só pode editar o seu próprio cadastro.",
        });
        return;
      }

      // Explicitly reject attempts to mutate server-reserved or privileged identity/financial fields
      const forbiddenKeys = [
        "totalSpent",
        "ordersCount",
        "ticketMedio",
        "pendingBalance",
        "authUid",
        "personType",
        "legalName",
        "tradeName",
        "companyId",
        "code",
        "email",
        "status",
        "internalNotes",
        "commercialNotes",
        "interactions",
      ];
      const attemptedForbidden = forbiddenKeys.filter((k) => {
        if (!(k in payload) || payload[k] === undefined) return false;
        return JSON.stringify(payload[k]) !== JSON.stringify(existingData[k]);
      });
      if (attemptedForbidden.length > 0) {
        res.status(403).json({
          success: false,
          code: "FORBIDDEN_FIELD_UPDATE",
          error: "Alteração não permitida em campos protegidos ou financeiros.",
          fields: attemptedForbidden,
        });
        return;
      }

      const updateData: Record<string, any> = {};
      for (const [key, value] of Object.entries(payload)) {
        if (key === "customerId" || key === "id" || key === "cpf") continue;
        if (!CUSTOMER_SELF_EDIT_ALLOWED_FIELDS.has(key)) continue;
        if (value === undefined) continue;

        if (key === "cpfCnpj") {
          const incomingDigits = onlyDigits(String(value || ""));
          const existingDigits = onlyDigits(String(existingData.cpfCnpj || existingData.cpf || ""));
          // Once a valid CPF/CNPJ is registered, customers cannot alter it themselves
          if (existingDigits.length === 11 || existingDigits.length === 14) {
            if (incomingDigits && incomingDigits !== existingDigits) {
              res.status(403).json({
                success: false,
                code: "DOCUMENT_CHANGE_FORBIDDEN",
                error: "O CPF/CNPJ já cadastrado só pode ser alterado pela equipe administrativa.",
              });
              return;
            }
            continue;
          }
          if (!incomingDigits) continue;
          if (incomingDigits.length === 14) {
            res.status(403).json({
              success: false,
              code: "PJ_ADMIN_ONLY",
              error: "A vinculação de CNPJ é realizada exclusivamente pela equipe administrativa.",
            });
            return;
          }
          const check = validateCpfOrCnpj(String(value), "PF");
          if (!check.valid) {
            res.status(400).json({ success: false, error: check.error || "CPF inválido." });
            return;
          }
          const existingCustomers = await loadExistingCustomersForDuplicateCheck();
          const dupEval = evaluateDocumentDuplicate(existingCustomers, String(value), {
            excludeCustomerId: targetDoc.id,
            personType: "PF",
          });
          if (dupEval.blockingDuplicate) {
            res.status(409).json({
              success: false,
              code: "DUPLICATE_CPF",
              error: dupEval.message || "Este CPF já está cadastrado.",
            });
            return;
          }
          updateData.cpfCnpj = formatCPF(incomingDigits);
          continue;
        }

        if (key === "addresses") {
          const cleanAddrs = sanitizeAddressArray(value);
          if (cleanAddrs) {
            updateData.addresses = cleanAddrs;
            Object.assign(updateData, syncAddressesToLegacy(cleanAddrs));
          }
          continue;
        }

        if (key === "favoriteProductIds") {
          const cleanFavs = sanitizeFavoriteIds(value);
          if (cleanFavs) updateData.favoriteProductIds = cleanFavs;
          continue;
        }

        if (key === "name") {
          const cleanName = sanitizeString(value, 160);
          if (cleanName.length >= 2) updateData.name = cleanName;
          continue;
        }

        if (key === "phone" || key === "contact") {
          const cleanPhone = sanitizeString(value, 40);
          updateData.phone = cleanPhone;
          updateData.contact = cleanPhone;
          continue;
        }

        if (key === "state") {
          updateData.state = sanitizeString(value, 10).toUpperCase().slice(0, 2);
          continue;
        }

        if (key === "street") {
          updateData.address = sanitizeString(value, 200);
          continue;
        }

        if (typeof value === "string") {
          updateData[key] = sanitizeString(value, key === "notes" ? 1000 : 200);
        }
      }

      // Bind authUid on first verified self-update when empty (prevents future email reuse hijacking)
      if (!existingData.authUid) {
        updateData.authUid = caller.uid;
      }

      if (Object.keys(updateData).length === 0) {
        const sanitized = stripAdminOnlyFieldsForCustomerView(targetDoc.id, existingData);
        res.status(200).json({ success: true, customer: sanitized });
        return;
      }

      updateData.updatedAt = new Date();
      await targetDoc.ref.update(updateData);

      const merged = { ...existingData, ...updateData };
      const sanitized = stripAdminOnlyFieldsForCustomerView(targetDoc.id, merged);
      res.status(200).json({ success: true, customer: sanitized });
    } catch (error) {
      console.error("[customerController.updateMyProfile] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao atualizar seu cadastro." });
    }
  },

  /**
   * POST /api/admin/customers
   * Authorized administrator endpoint to create PF or PJ records (including new PJ departments sharing a CNPJ).
   * Financial fields (`totalSpent`, `ordersCount`, `ticketMedio`, `pendingBalance`) are strictly initialized to 0.
   */
  createAdminCustomer: async (req: Request, res: Response): Promise<void> => {
    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, any>) : {};
    const rawData = body.data && typeof body.data === "object" ? body.data : body;

    try {
      const cleanData = pickAdminAllowedFields(rawData);
      const isPJ = isPjPayload(cleanData);
      const personType: "PF" | "PJ" = isPJ ? "PJ" : "PF";
      cleanData.personType = personType;
      cleanData.companyId = OFFICIAL_COMPANY_ID;

      const rawDoc = sanitizeString(cleanData.cpfCnpj, 30);
      const docDigits = onlyDigits(rawDoc);
      if (docDigits.length === 11 || docDigits.length === 14) {
        const existingCustomers = await loadExistingCustomersForDuplicateCheck();
        const dupEval = evaluateDocumentDuplicate(existingCustomers, rawDoc, {
          personType,
          tradeName: cleanData.tradeName,
        });
        if (dupEval.blockingDuplicate) {
          res.status(409).json({
            success: false,
            code: dupEval.errorField === "tradeName" ? "DUPLICATE_PJ_DEPARTMENT" : "DUPLICATE_DOCUMENT",
            errorField: dupEval.errorField,
            error: dupEval.message || "Já existe um cadastro com este documento.",
          });
          return;
        }
        cleanData.cpfCnpj = formatCpfCnpjIfComplete(rawDoc, personType);
      }

      if (!cleanData.name) {
        cleanData.name = isPJ
          ? sanitizeString(cleanData.legalName || cleanData.tradeName || "Empresa", 160)
          : "Cliente";
      }

      const addresses = Array.isArray(cleanData.addresses)
        ? cleanData.addresses
        : normalizeCustomerAddresses(cleanData as Customer);
      const legacy = syncAddressesToLegacy(addresses);

      const docPayload: Record<string, any> = stripUndefined({
        ...cleanData,
        ...legacy,
        addresses,
        code: generateCustomerCode(),
        // Financial totals/counters/pendingBalance are ALWAYS server-initialized to 0
        totalSpent: 0,
        ordersCount: 0,
        ticketMedio: 0,
        pendingBalance: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const docRef = await dbAdmin.collection(COLLECTION_CUSTOMERS).add(docPayload);
      res.status(201).json({
        success: true,
        id: docRef.id,
        customer: { id: docRef.id, ...docPayload },
      });
    } catch (error) {
      console.error("[customerController.createAdminCustomer] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao cadastrar cliente." });
    }
  },

  /**
   * PATCH /api/admin/customers/:id
   * Authorized administrator endpoint to update customer registration/CRM fields.
   * Server-reserved financial fields (`totalSpent`, `ordersCount`, `ticketMedio`, `pendingBalance`)
   * are ignored here and updated strictly via server recalculation endpoints.
   */
  updateAdminCustomer: async (req: Request, res: Response): Promise<void> => {
    const id = sanitizeString(req.params.id, 128);
    if (!id || !isSafeFirestoreDocId(id)) {
      res.status(400).json({ success: false, error: "ID de cliente inválido." });
      return;
    }

    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, any>) : {};
    const rawData = body.data && typeof body.data === "object" ? body.data : body;

    try {
      const custRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(id);
      const snap = await custRef.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Cliente não encontrado." });
        return;
      }
      const existingData = snap.data() as Record<string, any>;
      const cleanUpdates = pickAdminAllowedFields(rawData);

      const effectiveDoc = cleanUpdates.cpfCnpj !== undefined ? cleanUpdates.cpfCnpj : existingData.cpfCnpj;
      const effectivePersonType: "PF" | "PJ" =
        cleanUpdates.personType === "PJ" ||
        existingData.personType === "PJ" ||
        onlyDigits(String(effectiveDoc || "")).length === 14
          ? "PJ"
          : "PF";
      const effectiveTradeName =
        cleanUpdates.tradeName !== undefined ? cleanUpdates.tradeName : existingData.tradeName;

      const docDigits = onlyDigits(String(effectiveDoc || ""));
      if (
        (cleanUpdates.cpfCnpj !== undefined || cleanUpdates.tradeName !== undefined) &&
        (docDigits.length === 11 || docDigits.length === 14)
      ) {
        const existingCustomers = await loadExistingCustomersForDuplicateCheck();
        const dupEval = evaluateDocumentDuplicate(existingCustomers, String(effectiveDoc), {
          excludeCustomerId: id,
          personType: effectivePersonType,
          tradeName: effectiveTradeName,
        });
        if (dupEval.blockingDuplicate) {
          res.status(409).json({
            success: false,
            code: dupEval.errorField === "tradeName" ? "DUPLICATE_PJ_DEPARTMENT" : "DUPLICATE_DOCUMENT",
            errorField: dupEval.errorField,
            error: dupEval.message || "Já existe outro cadastro com este documento.",
          });
          return;
        }
        if (cleanUpdates.cpfCnpj !== undefined) {
          cleanUpdates.cpfCnpj = formatCpfCnpjIfComplete(String(effectiveDoc), effectivePersonType);
        }
      }

      cleanUpdates.updatedAt = new Date();
      await custRef.update(stripUndefined(cleanUpdates));

      res.status(200).json({
        success: true,
        id,
        customer: { id, ...existingData, ...cleanUpdates },
      });
    } catch (error) {
      console.error("[customerController.updateAdminCustomer] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao atualizar cliente." });
    }
  },

  /**
   * DELETE /api/admin/customers/:id
   * Authorized administrator endpoint to delete a customer and linked memories.
   */
  deleteAdminCustomer: async (req: Request, res: Response): Promise<void> => {
    const id = sanitizeString(req.params.id, 128);
    if (!id || !isSafeFirestoreDocId(id)) {
      res.status(400).json({ success: false, error: "ID de cliente inválido." });
      return;
    }

    try {
      const custRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(id);
      const snap = await custRef.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Cliente não encontrado." });
        return;
      }

      const memoriesSnap = await dbAdmin
        .collection(COLLECTION_MEMORIES)
        .where("customerId", "==", id)
        .limit(200)
        .get();

      const batch = dbAdmin.batch();
      for (const mDoc of memoriesSnap.docs) {
        batch.delete(mDoc.ref);
      }
      batch.delete(custRef);
      await batch.commit();

      res.status(200).json({ success: true, id });
    } catch (error) {
      console.error("[customerController.deleteAdminCustomer] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao excluir cliente." });
    }
  },

  /**
   * POST /api/admin/customers/restore
   * Authorized administrator endpoint to restore customers backup securely on the server.
   */
  restoreCustomers: async (req: Request, res: Response): Promise<void> => {
    try {
      const confirmationText =
        typeof req.body?.confirmationText === "string"
          ? req.body.confirmationText.trim().toUpperCase()
          : "";

      if (req.body?.confirmRestore !== true || confirmationText !== "RESTAURAR") {
        res.status(400).json({
          success: false,
          error: 'Confirmação explícita obrigatória (confirmRestore: true e confirmationText: "RESTAURAR") para restaurar clientes.',
        });
        return;
      }

      const rawCustomers = req.body?.customers;
      if (!Array.isArray(rawCustomers)) {
        res.status(400).json({
          success: false,
          error: "Backup inválido: a lista de clientes ('customers') deve ser um array.",
        });
        return;
      }

      const MAX_RESTORE_CUSTOMERS = 5000;
      if (rawCustomers.length > MAX_RESTORE_CUSTOMERS) {
        res.status(400).json({
          success: false,
          error: `Backup excede o limite de segurança de ${MAX_RESTORE_CUSTOMERS} clientes por restauração.`,
        });
        return;
      }

      let restoredCount = 0;
      let batch = dbAdmin.batch();
      let batchCount = 0;

      for (const item of rawCustomers) {
        if (!item || typeof item !== "object") continue;
        const rawId = (item as any).id;
        const cleanId = sanitizeString(typeof rawId === "string" ? rawId : "", 128);
        if (!cleanId || cleanId.includes("/") || cleanId.includes("\\")) continue;

        const { id: _, ...data } = item as any;
        const cleanData = pickAdminAllowedFields(data);
        const docRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(cleanId);

        batch.set(
          docRef,
          {
            ...cleanData,
            updatedAt: new Date(),
          },
          { merge: true }
        );

        restoredCount++;
        batchCount++;

        if (batchCount === 450) {
          await batch.commit();
          batch = dbAdmin.batch();
          batchCount = 0;
        }
      }

      if (batchCount > 0) {
        await batch.commit();
      }

      res.status(200).json({
        success: true,
        restoredCount,
        message: `${restoredCount} clientes restaurados com sucesso.`,
      });
    } catch (error) {
      console.error("[customerController.restoreCustomers] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao restaurar clientes no servidor." });
    }
  },

  /**
   * POST /api/admin/customers/batch-delete
   * Authorized administrator endpoint to delete multiple customers in batch.
   */
  batchDeleteCustomers: async (req: Request, res: Response): Promise<void> => {
    try {
      const ids = req.body?.ids;
      if (!Array.isArray(ids) || ids.length === 0) {
        res.status(400).json({ success: false, error: "Lista de IDs de clientes inválida." });
        return;
      }
      let deletedCount = 0;
      let batch = dbAdmin.batch();
      let batchCount = 0;

      for (const idRaw of ids) {
        const id = sanitizeString(String(idRaw || ""), 128);
        if (!id || !isSafeFirestoreDocId(id)) continue;
        const docRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(id);
        batch.delete(docRef);
        deletedCount++;
        batchCount++;

        if (batchCount === 450) {
          await batch.commit();
          batch = dbAdmin.batch();
          batchCount = 0;
        }
      }
      if (batchCount > 0) {
        await batch.commit();
      }
      res.status(200).json({ success: true, deletedCount });
    } catch (error) {
      console.error("[customerController.batchDeleteCustomers] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao excluir clientes em lote." });
    }
  },

  /**
   * POST /api/admin/customers/:id/recalculate-indicators
   * Recomputes financial indicators strictly on the server, isolated by `customerId`.
   */
  recalculateCustomerIndicators: async (req: Request, res: Response): Promise<void> => {
    const id = sanitizeString(req.params.id, 128);
    try {
      const result = await recomputeCustomerIndicatorsOnServer(id);
      if (result.ok === false) {
        const failed = result as { ok: false; statusCode: number; error: string };
        res.status(failed.statusCode).json({ success: false, error: failed.error });
        return;
      }
      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      console.error("[customerController.recalculateCustomerIndicators] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao recalcular indicadores do cliente." });
    }
  },
};
