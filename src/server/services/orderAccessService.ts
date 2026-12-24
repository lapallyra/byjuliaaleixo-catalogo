import crypto from "node:crypto";
import type { Request } from "express";
import { dbAdmin, isSafeFirestoreDocId } from "../config/firebaseAdmin.js";
import { isOfficialOperationRecord } from "../../config/company.js";
import { isRequestVerifiedAdmin } from "../controllers/personalizationFileController.js";
import {
  buildTrackingPath,
  isValidTrackingToken,
  normalizeTrackingToken,
} from "../../utils/orderTracking.js";
import {
  buildRemainingPaymentUrl,
  isLegacySignalOrder,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
} from "../../utils/orderRules.js";
import {
  maskCustomerName,
  normalizeCpfCnpjDigits,
  normalizeEmailAddress,
  normalizePhoneDigits,
} from "../../utils/pendingBalances.js";
import {
  createOwnershipVerificationChallenge,
  extractVerifiedFirebaseCaller,
  hashLookupValue,
  pollOwnershipChallengeStatus,
  timingSafeHexEquals,
  verifyOwnershipChallengeCode,
  type OwnershipChallengeChannel,
  type VerifiedFirebaseCaller,
} from "./pendingOwnershipVerificationService.js";

export type OrderAccessRole =
  | "admin"
  | "customer_owner"
  | "checkout_token"
  | "review_token"
  | "remaining_slug";

export type OrderRecoveryScope = "checkout" | "remaining" | "tracking";

export interface OrderAccessResolution {
  authorized: boolean;
  role: OrderAccessRole | null;
  caller?: VerifiedFirebaseCaller | null;
  checkoutToken?: string;
}

const CHECKOUT_TOKEN_PATTERN = /^[a-f0-9]{32,96}$/i;
const RECOVERY_IP_WINDOW_MS = 10 * 60 * 1000;
const RECOVERY_IP_MAX_REQ = 25;
const recoveryIpBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRecoveryIpRateLimit(req: Request): boolean {
  const ipHash = crypto
    .createHash("sha256")
    .update(`order_recovery:${req.ip || "unknown"}`)
    .digest("hex")
    .slice(0, 16);
  const now = Date.now();
  if (recoveryIpBuckets.size > 4000) {
    for (const [key, entry] of recoveryIpBuckets.entries()) {
      if (now > entry.resetAt) recoveryIpBuckets.delete(key);
    }
  }
  const existing = recoveryIpBuckets.get(ipHash);
  if (!existing || now > existing.resetAt) {
    recoveryIpBuckets.set(ipHash, { count: 1, resetAt: now + RECOVERY_IP_WINDOW_MS });
    return true;
  }
  existing.count += 1;
  return existing.count <= RECOVERY_IP_MAX_REQ;
}

function safeConstantTimeTextEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}

export function generateCheckoutToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

export function isValidCheckoutTokenFormat(raw: unknown): raw is string {
  return typeof raw === "string" && CHECKOUT_TOKEN_PATTERN.test(raw.trim());
}

export function hashCheckoutToken(token: string): string {
  return hashLookupValue(String(token || "").trim().toLowerCase());
}

export function buildCheckoutPath(orderIdOrCode: string, checkoutToken?: string | null): string {
  const base = `/checkout/${encodeURIComponent(String(orderIdOrCode || "").trim())}`;
  const cleanToken = typeof checkoutToken === "string" ? checkoutToken.trim() : "";
  return cleanToken ? `${base}?t=${encodeURIComponent(cleanToken)}` : base;
}

export function extractCheckoutTokenFromRequest(req: Request): string {
  const fromHeader = req.get("x-checkout-token");
  if (typeof fromHeader === "string" && fromHeader.trim()) {
    return fromHeader.trim();
  }
  const fromQueryT = req.query?.t;
  if (typeof fromQueryT === "string" && fromQueryT.trim()) {
    return fromQueryT.trim();
  }
  const fromQueryCheckoutToken = req.query?.checkoutToken;
  if (typeof fromQueryCheckoutToken === "string" && fromQueryCheckoutToken.trim()) {
    return fromQueryCheckoutToken.trim();
  }
  const fromBody =
    req.body && typeof req.body === "object" && typeof req.body.checkoutToken === "string"
      ? req.body.checkoutToken
      : "";
  return fromBody ? fromBody.trim() : "";
}

export function extractReviewTokenFromRequest(req: Request): string {
  const fromHeader = req.get("x-review-token");
  if (typeof fromHeader === "string" && fromHeader.trim()) {
    return fromHeader.trim();
  }
  const fromQuery = req.query?.t;
  if (typeof fromQuery === "string" && fromQuery.trim()) {
    return fromQuery.trim();
  }
  const fromBody =
    req.body && typeof req.body === "object" && typeof req.body.reviewToken === "string"
      ? req.body.reviewToken
      : "";
  return fromBody ? fromBody.trim() : "";
}

export function extractRemainingSlugFromRequest(req: Request): string {
  const fromHeader = req.get("x-remaining-slug");
  if (typeof fromHeader === "string" && fromHeader.trim()) {
    return fromHeader.trim();
  }
  const fromBody =
    req.body && typeof req.body === "object" && typeof req.body.remainingSlug === "string"
      ? req.body.remainingSlug
      : "";
  if (fromBody && fromBody.trim()) {
    return fromBody.trim();
  }
  const fromQuery = req.query?.slug;
  return typeof fromQuery === "string" ? fromQuery.trim() : "";
}

export function generateSecureRemainingPaymentSlug(orderCode: string): string {
  const cleanCode = String(orderCode || "pedido")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  const randomSuffix = crypto.randomBytes(6).toString("hex");
  return `${cleanCode || "pedido"}-${randomSuffix}`;
}

export function isValidSecureRemainingSlug(
  orderDocId: string,
  orderData: Record<string, any>,
  providedSlug: string
): boolean {
  const cleanProvided = String(providedSlug || "").trim();
  const storedSlug =
    typeof orderData?.remainingPaymentSlug === "string"
      ? orderData.remainingPaymentSlug.trim()
      : "";
  if (!cleanProvided || !storedSlug || storedSlug.length < 8) {
    return false;
  }

  const storedLower = storedSlug.toLowerCase();
  const docLower = String(orderDocId || "").trim().toLowerCase();
  const codeLower = String(orderData?.code || "").trim().toLowerCase();

  // Reject predictable legacy slugs equal to bare order code or document ID
  if (storedLower === docLower || (codeLower && storedLower === codeLower)) {
    return false;
  }

  // Require an additional random suffix beyond just prefixing/lowercasing the code
  if (!storedLower.includes("-") && codeLower && storedLower.length < codeLower.length + 6) {
    return false;
  }

  return safeConstantTimeTextEquals(storedLower, cleanProvided.toLowerCase());
}

export function verifyOrderReviewToken(
  orderData: Record<string, any>,
  rawToken: string
): boolean {
  const expected = typeof orderData?.reviewToken === "string" ? orderData.reviewToken.trim().toLowerCase() : "";
  const provided = String(rawToken || "").trim().toLowerCase();
  if (!expected || expected.length < 16 || !provided || provided.length < 16) {
    return false;
  }
  return timingSafeHexEquals(expected, provided);
}

export async function findOrderDocByReference(
  reference: string
): Promise<FirebaseFirestore.DocumentSnapshot | null> {
  const cleanRef = String(reference || "").replace(/__remaining$/i, "").trim();
  if (!cleanRef || cleanRef.length > 128) return null;

  if (isSafeFirestoreDocId(cleanRef)) {
    const direct = await dbAdmin.collection("orders").doc(cleanRef).get();
    if (direct.exists) return direct;
  }

  const upperCode = cleanRef.toUpperCase();
  if (upperCode !== cleanRef && isSafeFirestoreDocId(upperCode)) {
    const directUpper = await dbAdmin.collection("orders").doc(upperCode).get();
    if (directUpper.exists) return directUpper;
  }

  const byCode = await dbAdmin
    .collection("orders")
    .where("code", "==", upperCode)
    .limit(1)
    .get();
  if (!byCode.empty) {
    return byCode.docs[0];
  }

  return null;
}

async function doesCallerOwnOrder(
  caller: VerifiedFirebaseCaller | null,
  orderData: Record<string, any>
): Promise<boolean> {
  if (!caller || !caller.emailVerified) return false;

  if (
    typeof orderData.customerAuthUid === "string" &&
    orderData.customerAuthUid.trim() &&
    orderData.customerAuthUid.trim() === caller.uid
  ) {
    return true;
  }

  const orderEmail = normalizeEmailAddress(orderData.customerEmail);
  if (orderEmail && caller.email && orderEmail === caller.email) {
    return true;
  }

  const customerId = typeof orderData.customerId === "string" ? orderData.customerId.trim() : "";
  if (customerId && isSafeFirestoreDocId(customerId)) {
    try {
      const custSnap = await dbAdmin.collection("customers").doc(customerId).get();
      if (custSnap.exists) {
        const cust = custSnap.data() as Record<string, any>;
        if (cust.authUid && cust.authUid === caller.uid) return true;
        if (caller.email && normalizeEmailAddress(cust.email) === caller.email) return true;
        if (
          caller.email &&
          Array.isArray(cust.contacts) &&
          cust.contacts.some((c: any) => normalizeEmailAddress(c?.email) === caller.email)
        ) {
          return true;
        }
      }
    } catch {
      // non-fatal
    }
    // Strictly isolated: when an order is already bound to a specific customerId,
    // NEVER fall through to matching by shared CNPJ/CPF!
    return false;
  }

  const orderCpf = normalizeCpfCnpjDigits(orderData.customerCpfCnpj);
  if (orderCpf.length === 11 || orderCpf.length === 14) {
    try {
      // If multiple departments share this CNPJ, never grant ownership based on CNPJ alone
      if (orderCpf.length === 14) {
        const custSnap = await dbAdmin
          .collection("customers")
          .where("cpfCnpj", "==", String(orderData.customerCpfCnpj || "").trim())
          .limit(2)
          .get();
        if (custSnap.size > 1) return false;
      }

      const byUidSnap = await dbAdmin
        .collection("customers")
        .where("authUid", "==", caller.uid)
        .limit(5)
        .get();
      for (const doc of byUidSnap.docs) {
        if (normalizeCpfCnpjDigits(doc.data()?.cpfCnpj) === orderCpf) {
          return true;
        }
      }
      if (caller.email) {
        const byEmailSnap = await dbAdmin
          .collection("customers")
          .where("email", "==", caller.email)
          .limit(5)
          .get();
        for (const doc of byEmailSnap.docs) {
          if (normalizeCpfCnpjDigits(doc.data()?.cpfCnpj) === orderCpf) {
            return true;
          }
        }
      }
    } catch {
      // non-fatal
    }
  }

  return false;
}

export async function resolveOrderAccess(
  req: Request,
  orderDocId: string,
  orderData: Record<string, any>,
  options?: {
    allowCheckoutToken?: boolean;
    allowReviewToken?: boolean;
    allowRemainingSlug?: boolean;
    checkoutTokenOverride?: string;
    reviewTokenOverride?: string;
    remainingSlugOverride?: string;
  }
): Promise<OrderAccessResolution> {
  if (await isRequestVerifiedAdmin(req)) {
    return { authorized: true, role: "admin" };
  }

  const caller = await extractVerifiedFirebaseCaller(req);
  if (await doesCallerOwnOrder(caller, orderData)) {
    return { authorized: true, role: "customer_owner", caller };
  }

  if (options?.allowCheckoutToken !== false) {
    const providedCheckoutToken =
      options?.checkoutTokenOverride || extractCheckoutTokenFromRequest(req);
    const storedHash =
      typeof orderData?.checkoutTokenHash === "string" ? orderData.checkoutTokenHash.trim() : "";
    if (
      isValidCheckoutTokenFormat(providedCheckoutToken) &&
      storedHash.length === 64 &&
      timingSafeHexEquals(hashCheckoutToken(providedCheckoutToken), storedHash)
    ) {
      return {
        authorized: true,
        role: "checkout_token",
        checkoutToken: providedCheckoutToken.trim().toLowerCase(),
      };
    }
  }

  if (options?.allowReviewToken) {
    const providedReviewToken =
      options?.reviewTokenOverride || extractReviewTokenFromRequest(req);
    if (verifyOrderReviewToken(orderData, providedReviewToken)) {
      return { authorized: true, role: "review_token" };
    }
  }

  if (options?.allowRemainingSlug) {
    const providedSlug =
      options?.remainingSlugOverride || extractRemainingSlugFromRequest(req);
    if (isValidSecureRemainingSlug(orderDocId, orderData, providedSlug)) {
      return { authorized: true, role: "remaining_slug" };
    }
  }

  return { authorized: false, role: null };
}

function sanitizeOrderItemForCustomer(it: any): Record<string, any> {
  if (!it || typeof it !== "object") return {};
  return {
    id: it.id || it.productId,
    productId: it.productId || it.id,
    ...(it.code ? { code: it.code } : {}),
    product_name: it.product_name || "Produto",
    quantity: Number(it.quantity || 1),
    current_price: Number(it.current_price ?? it.retail_price ?? 0),
    retail_price: Number(it.retail_price ?? it.current_price ?? 0),
    ...(it.wholesale_price !== undefined ? { wholesale_price: Number(it.wholesale_price) } : {}),
    ...(it.baseUnitPrice !== undefined ? { baseUnitPrice: Number(it.baseUnitPrice) } : {}),
    ...(it.addonsTotal !== undefined ? { addonsTotal: Number(it.addonsTotal) } : {}),
    ...(it.totalItem !== undefined ? { totalItem: Number(it.totalItem) } : {}),
    selectedVariation: it.selectedVariation || "",
    selectedVariations:
      it.selectedVariations && typeof it.selectedVariations === "object"
        ? it.selectedVariations
        : {},
    selectedVariationDetails: Array.isArray(it.selectedVariationDetails)
      ? it.selectedVariationDetails
      : [],
    variationKey: it.variationKey || "",
    selectedAddons: Array.isArray(it.selectedAddons) ? it.selectedAddons : [],
    personalizationValues:
      it.personalizationValues && typeof it.personalizationValues === "object"
        ? it.personalizationValues
        : {},
    personalizationList: Array.isArray(it.personalizationList) ? it.personalizationList : [],
    ...(it.appliedWholesaleTierLabel
      ? { appliedWholesaleTierLabel: it.appliedWholesaleTierLabel }
      : {}),
    ...(it.type ? { type: it.type } : {}),
    isCustomerSuppliedService: Boolean(it.isCustomerSuppliedService || it.type === "servico"),
    customerSuppliedProductName: it.customerSuppliedProductName || "",
    customerSuppliedProductDescription: it.customerSuppliedProductDescription || "",
    servicePersonalizationGroups: Array.isArray(it.servicePersonalizationGroups)
      ? it.servicePersonalizationGroups
      : [],
    image: it.image || "",
  };
}

export function stripOrderInternalSecurityFields<T extends Record<string, any>>(data: T): T {
  if (!data || typeof data !== "object") return data;
  const copy: Record<string, any> = { ...data };
  delete copy.checkoutTokenHash;
  delete copy.idempotencyKeyHash;
  return copy as T;
}

export function sanitizeOrderForPublicPaymentReturn(
  orderDocId: string,
  orderData: Record<string, any>
): Record<string, any> {
  const orderCode = String(orderData.code || orderDocId).trim();
  const trackingToken =
    typeof orderData.trackingToken === "string" && isValidTrackingToken(orderData.trackingToken)
      ? normalizeTrackingToken(orderData.trackingToken)
      : "";
  const paidAmount = resolveOrderPaidAmount(orderData);
  const remainingValue = resolveOrderRemainingAmount(orderData);
  const hasValidSlug =
    typeof orderData.remainingPaymentSlug === "string" &&
    isValidSecureRemainingSlug(orderDocId, orderData, orderData.remainingPaymentSlug);

  return {
    id: orderDocId,
    code: orderCode,
    companyId: orderData.companyId || "madrinha",
    customerName: String(orderData.customerName || "Cliente").trim(),
    status: orderData.status,
    productionStage: orderData.productionStage || "aguardando_producao",
    deliveryStatus: orderData.deliveryStatus || "pendente",
    deliveryType: orderData.deliveryType || "delivery",
    deliveryDate: orderData.deliveryDate || "",
    retiradaDate: orderData.retiradaDate || "",
    retiradaTime: orderData.retiradaTime || "",
    shippingCost: Number(orderData.shippingCost || 0),
    pickupFee: Number(orderData.pickupFee || 0),
    pickupHolidayName: orderData.pickupHolidayName || "",
    productsTotal: Number(orderData.productsTotal ?? orderData.subtotal ?? 0),
    subtotal: Number(orderData.subtotal ?? 0),
    discount: Number(orderData.discount || 0),
    total: Number(orderData.total || 0),
    paidAmount,
    remainingValue,
    remainingAmount: remainingValue,
    paymentStatus: orderData.paymentStatus || "pending",
    paymentModality: orderData.paymentModality || (orderData.hasSignal ? "signal" : "full"),
    hasSignal: Boolean(orderData.hasSignal),
    signalValue: Number(orderData.signalValue || 0),
    mpLastPaymentStatus: orderData.mpLastPaymentStatus || "",
    ...(trackingToken
      ? {
          trackingToken,
          trackingPath: buildTrackingPath(orderCode, trackingToken),
        }
      : {}),
    ...(hasValidSlug
      ? {
          remainingPaymentSlug: orderData.remainingPaymentSlug,
          remainingPaymentUrl: buildRemainingPaymentUrl(orderData.remainingPaymentSlug),
        }
      : {}),
    roulettePrize: orderData.roulettePrize || "",
    roulettePlayed: Boolean(orderData.roulettePlayed),
    giftInfo: orderData.giftInfo || "",
    items: Array.isArray(orderData.items)
      ? orderData.items.map(sanitizeOrderItemForCustomer)
      : [],
    createdAt: orderData.createdAt || null,
    updatedAt: orderData.updatedAt || null,
  };
}

export function sanitizeOrderForRole(
  orderDocId: string,
  orderData: Record<string, any>,
  role: OrderAccessRole
): Record<string, any> {
  if (role === "admin") {
    return stripOrderInternalSecurityFields({ id: orderDocId, ...orderData });
  }

  if (role === "review_token" || role === "remaining_slug") {
    return sanitizeOrderForPublicPaymentReturn(orderDocId, orderData);
  }

  const orderCode = String(orderData.code || orderDocId).trim();
  const trackingToken =
    typeof orderData.trackingToken === "string" && isValidTrackingToken(orderData.trackingToken)
      ? normalizeTrackingToken(orderData.trackingToken)
      : "";
  const hasValidRemainingSlug =
    typeof orderData.remainingPaymentSlug === "string" &&
    isValidSecureRemainingSlug(orderDocId, orderData, orderData.remainingPaymentSlug);

  return {
    id: orderDocId,
    code: orderCode,
    companyId: orderData.companyId || "madrinha",
    customerName: orderData.customerName || "",
    contact: orderData.contact || "",
    customerCpfCnpj: orderData.customerCpfCnpj || "",
    customerEmail: orderData.customerEmail || "",
    status: orderData.status,
    productionStage: orderData.productionStage || "aguardando_producao",
    deliveryStatus: orderData.deliveryStatus || "pendente",
    deliveryType: orderData.deliveryType || "delivery",
    deliveryDate: orderData.deliveryDate || "",
    retiradaDate: orderData.retiradaDate || "",
    retiradaTime: orderData.retiradaTime || "",
    pickupFee: Number(orderData.pickupFee || 0),
    pickupHolidayName: orderData.pickupHolidayName || "",
    shippingCost: Number(orderData.shippingCost || 0),
    address: orderData.address || orderData.customerAddress || "",
    customerAddress: orderData.customerAddress || orderData.address || "",
    customerCep: orderData.customerCep || "",
    customerNumber: orderData.customerNumber || "",
    customerNeighborhood: orderData.customerNeighborhood || "",
    customerCity: orderData.customerCity || "",
    customerState: orderData.customerState || "",
    customerComplement: orderData.customerComplement || "",
    estimatedProductionDays: orderData.estimatedProductionDays ?? null,
    productionLeadTimeLabel: orderData.productionLeadTimeLabel || "",
    productionLeadTimePending: Boolean(orderData.productionLeadTimePending),
    discount: Number(orderData.discount || 0),
    productsTotal: Number(orderData.productsTotal ?? orderData.subtotal ?? 0),
    subtotal: Number(orderData.subtotal ?? 0),
    total: Number(orderData.total || 0),
    paymentStatus: orderData.paymentStatus || "pending",
    paymentModality: orderData.paymentModality || (orderData.hasSignal ? "signal" : "full"),
    paymentMode: orderData.paymentMode || "full",
    hasSignal: Boolean(orderData.hasSignal),
    signalValue: Number(orderData.signalValue || 0),
    fullPaymentConditionAccepted: Boolean(orderData.fullPaymentConditionAccepted),
    paidAmount: resolveOrderPaidAmount(orderData),
    remainingValue: resolveOrderRemainingAmount(orderData),
    remainingAmount: resolveOrderRemainingAmount(orderData),
    pendingBalanceAmount: Number(orderData.pendingBalanceAmount || 0),
    pendingBalanceOrders: Array.isArray(orderData.pendingBalanceOrders)
      ? orderData.pendingBalanceOrders
      : [],
    consolidatedTotal: Number(orderData.consolidatedTotal ?? orderData.total ?? 0),
    pendingBalanceOwnershipConfirmed: Boolean(orderData.pendingBalanceOwnershipConfirmed),
    pendingBalanceSettlementStatus: orderData.pendingBalanceSettlementStatus || "none",
    approvalStatus: orderData.approvalStatus || "",
    currentVersion: Number(orderData.currentVersion || 1),
    source: orderData.source || "catalog",
    observations: orderData.observations || "",
    isEmergency: Boolean(orderData.isEmergency),
    isWholesale: Boolean(orderData.isWholesale),
    roulettePrize: orderData.roulettePrize || "",
    roulettePlayed: Boolean(orderData.roulettePlayed),
    giftInfo: orderData.giftInfo || "",
    giftName: orderData.giftName || "",
    mpLastPaymentStatus: orderData.mpLastPaymentStatus || "",
    mpLastPaymentDetail: orderData.mpLastPaymentDetail || "",
    ...(trackingToken
      ? {
          trackingToken,
          trackingPath: buildTrackingPath(orderCode, trackingToken),
        }
      : {}),
    ...(hasValidRemainingSlug
      ? {
          remainingPaymentSlug: orderData.remainingPaymentSlug,
          remainingPaymentUrl: buildRemainingPaymentUrl(orderData.remainingPaymentSlug),
        }
      : {}),
    items: Array.isArray(orderData.items)
      ? orderData.items.map(sanitizeOrderItemForCustomer)
      : [],
    createdAt: orderData.createdAt || null,
    updatedAt: orderData.updatedAt || null,
  };
}

// ============================================================================
// SAFE LEGACY / GUEST LINK RECOVERY HELPERS (CHALLENGE OR AUTHENTICATED SESSION)
// ============================================================================

async function resolveOrderRecoveryContacts(
  orderData: Record<string, any>,
  providedCpfDigits: string
): Promise<{
  cpfMatched: boolean;
  hasCpfOnRecord: boolean;
  matchedCustomerId?: string;
  matchedCustomerName: string;
  registeredEmails: string[];
  registeredPhones: string[];
}> {
  const orderCpf = normalizeCpfCnpjDigits(orderData.customerCpfCnpj);
  let linkedCustomerDoc: FirebaseFirestore.DocumentSnapshot | null = null;

  const customerId = typeof orderData.customerId === "string" ? orderData.customerId.trim() : "";
  if (customerId && isSafeFirestoreDocId(customerId)) {
    try {
      const snap = await dbAdmin.collection("customers").doc(customerId).get();
      if (snap.exists) linkedCustomerDoc = snap;
    } catch {
      // non-fatal
    }
  }

  const linkedCustomerData = linkedCustomerDoc?.data() as Record<string, any> | undefined;
  const linkedCustomerCpf = normalizeCpfCnpjDigits(linkedCustomerData?.cpfCnpj);

  const effectiveCpf = orderCpf || linkedCustomerCpf;
  const hasCpfOnRecord = effectiveCpf.length === 11 || effectiveCpf.length === 14;
  const cpfMatched = hasCpfOnRecord && effectiveCpf === providedCpfDigits;

  const linkedEmailSet = new Set<string>();
  const linkedPhoneSet = new Set<string>();
  const orderEmailSet = new Set<string>();
  const orderPhoneSet = new Set<string>();

  const pushEmailTo = (set: Set<string>, val: unknown) => {
    const clean = normalizeEmailAddress(typeof val === "string" ? val : "");
    if (clean && clean.includes("@")) set.add(clean);
  };
  const pushPhoneTo = (set: Set<string>, val: unknown) => {
    const clean = normalizePhoneDigits(typeof val === "string" ? val : "");
    if (clean.length >= 10) set.add(clean);
  };

  if (linkedCustomerData) {
    pushEmailTo(linkedEmailSet, linkedCustomerData.email);
    pushPhoneTo(linkedPhoneSet, linkedCustomerData.contact);
    pushPhoneTo(linkedPhoneSet, linkedCustomerData.phone);
    if (Array.isArray(linkedCustomerData.contacts)) {
      for (const c of linkedCustomerData.contacts) {
        pushEmailTo(linkedEmailSet, c?.email);
        pushPhoneTo(linkedPhoneSet, c?.phone);
      }
    }
  }

  pushEmailTo(orderEmailSet, orderData.customerEmail);
  pushPhoneTo(orderPhoneSet, orderData.contact);

  // Only fall back to CNPJ lookup when the order has NO customerId bound at all and match is unambiguous
  if (cpfMatched && !customerId && !linkedCustomerDoc) {
    try {
      const custSnap = await dbAdmin
        .collection("customers")
        .where("cpfCnpj", "==", providedCpfDigits)
        .limit(2)
        .get();
      if (custSnap.size === 1) {
        const doc = custSnap.docs[0];
        const d = doc.data() as Record<string, any>;
        pushEmailTo(linkedEmailSet, d.email);
        pushPhoneTo(linkedPhoneSet, d.contact);
        pushPhoneTo(linkedPhoneSet, d.phone);
        if (Array.isArray(d.contacts)) {
          for (const c of d.contacts) {
            pushEmailTo(linkedEmailSet, c?.email);
            pushPhoneTo(linkedPhoneSet, c?.phone);
          }
        }
        linkedCustomerDoc = doc;
      }
    } catch {
      // non-fatal
    }
  }

  // Restrict verification strictly to authorized contacts of the linked customer record
  // (falling back to order contacts only when that linked record has none in that channel).
  const registeredEmails = linkedEmailSet.size > 0
    ? Array.from(linkedEmailSet)
    : Array.from(orderEmailSet);
  const registeredPhones = linkedPhoneSet.size > 0
    ? Array.from(linkedPhoneSet)
    : Array.from(orderPhoneSet);

  return {
    cpfMatched,
    hasCpfOnRecord,
    matchedCustomerId: linkedCustomerDoc?.id || (customerId || undefined),
    matchedCustomerName: String(
      linkedCustomerData?.tradeName ||
        linkedCustomerData?.legalName ||
        linkedCustomerData?.name ||
        orderData.customerName ||
        "Cliente"
    ).trim(),
    registeredEmails,
    registeredPhones,
  };
}

export async function issueRecoveryCredentialsForScope(
  orderDoc: FirebaseFirestore.DocumentSnapshot,
  scope: OrderRecoveryScope
): Promise<
  | {
      ok: true;
      scope: OrderRecoveryScope;
      orderId: string;
      code: string;
      checkoutToken?: string;
      checkoutPath?: string;
      remainingPaymentSlug?: string;
      remainingPaymentUrl?: string;
      trackingToken?: string;
      trackingPath?: string;
    }
  | { ok: false; statusCode: number; error: string }
> {
  const orderData = (orderDoc.data() || {}) as Record<string, any>;
  if (!isOfficialOperationRecord(orderData)) {
    return {
      ok: false,
      statusCode: 404,
      error: "Não foi possível recuperar o acesso a este pedido.",
    };
  }
  const orderCode = String(orderData.code || orderDoc.id).trim().toUpperCase();
  const nowIso = new Date().toISOString();

  if (scope === "checkout") {
    const newToken = generateCheckoutToken();
    await orderDoc.ref.update({
      checkoutTokenHash: hashCheckoutToken(newToken),
      checkoutTokenCreatedAt: nowIso,
      updatedAt: new Date(),
    });
    return {
      ok: true,
      scope: "checkout",
      orderId: orderDoc.id,
      code: orderCode,
      checkoutToken: newToken,
      checkoutPath: buildCheckoutPath(orderDoc.id, newToken),
    };
  }

  if (scope === "remaining") {
    const remainingAmount = resolveOrderRemainingAmount(orderData);
    const isEligible =
      orderData.paymentStatus !== "paid" &&
      remainingAmount > 0.009 &&
      (isLegacySignalOrder(orderData) || Boolean(orderData.remainingPaymentSlug));

    if (!isEligible && orderData.paymentStatus !== "paid") {
      return {
        ok: false,
        statusCode: 400,
        error: "Este pedido não possui link de saldo restante elegível.",
      };
    }

    let slug =
      typeof orderData.remainingPaymentSlug === "string"
        ? orderData.remainingPaymentSlug.trim()
        : "";
    if (!isValidSecureRemainingSlug(orderDoc.id, orderData, slug)) {
      slug = generateSecureRemainingPaymentSlug(orderCode);
      await orderDoc.ref.update({
        remainingPaymentSlug: slug,
        remainingPaymentUrl: buildRemainingPaymentUrl(slug),
        remainingSlugRotatedAt: nowIso,
        updatedAt: new Date(),
      });
    }

    return {
      ok: true,
      scope: "remaining",
      orderId: orderDoc.id,
      code: orderCode,
      remainingPaymentSlug: slug,
      remainingPaymentUrl: buildRemainingPaymentUrl(slug),
    };
  }

  // scope === "tracking"
  let trackingToken =
    typeof orderData.trackingToken === "string"
      ? normalizeTrackingToken(orderData.trackingToken)
      : "";
  if (!isValidTrackingToken(trackingToken)) {
    trackingToken = crypto.randomBytes(16).toString("hex");
    await orderDoc.ref.update({
      trackingToken,
      trackingLinkCreatedAt: nowIso,
      updatedAt: new Date(),
    });
  }

  return {
    ok: true,
    scope: "tracking",
    orderId: orderDoc.id,
    code: orderCode,
    trackingToken,
    trackingPath: buildTrackingPath(orderCode, trackingToken),
  };
}

export async function requestOrderLinkRecovery(params: {
  req: Request;
  orderCodeOrId: string;
  cpfCnpj: string;
  channel: OwnershipChallengeChannel;
  scope: OrderRecoveryScope;
}): Promise<
  | {
      ok: true;
      challengeId: string;
      pollSecret: string;
      channel: OwnershipChallengeChannel;
      maskedDestination: string;
      deliveryMode: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
      message: string;
    }
  | { ok: false; statusCode: number; error: string; code?: string }
> {
  if (!checkRecoveryIpRateLimit(params.req)) {
    return {
      ok: false,
      statusCode: 429,
      error: "Muitas tentativas de recuperação em pouco tempo. Aguarde alguns minutos.",
    };
  }

  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return {
      ok: false,
      statusCode: 400,
      error: "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.",
    };
  }

  const orderDoc = await findOrderDocByReference(params.orderCodeOrId);
  const genericMismatchError =
    "Não foi possível confirmar a titularidade com os dados informados. Verifique o código e o CPF/CNPJ ou solicite um novo link ao ateliê pelo WhatsApp.";

  if (!orderDoc || !orderDoc.exists) {
    return {
      ok: false,
      statusCode: 403,
      code: "RECOVERY_VERIFICATION_FAILED",
      error: genericMismatchError,
    };
  }

  const orderData = (orderDoc.data() || {}) as Record<string, any>;
  if (!isOfficialOperationRecord(orderData)) {
    return {
      ok: false,
      statusCode: 403,
      code: "RECOVERY_VERIFICATION_FAILED",
      error: genericMismatchError,
    };
  }

  const contactInfo = await resolveOrderRecoveryContacts(orderData, cpfDigits);
  if (!contactInfo.hasCpfOnRecord || !contactInfo.cpfMatched) {
    return {
      ok: false,
      statusCode: 403,
      code: "RECOVERY_VERIFICATION_FAILED",
      error: genericMismatchError,
    };
  }

  if (
    params.channel === "email" &&
    contactInfo.registeredEmails.length === 0
  ) {
    return {
      ok: false,
      statusCode: 400,
      error:
        "Não há e-mail cadastrado neste pedido. Tente receber o código pelo WhatsApp cadastrado.",
    };
  }

  if (
    params.channel === "whatsapp" &&
    contactInfo.registeredPhones.length === 0
  ) {
    return {
      ok: false,
      statusCode: 400,
      error:
        "Não há WhatsApp cadastrado neste pedido. Tente receber o código pelo e-mail cadastrado.",
    };
  }

  const challenge = await createOwnershipVerificationChallenge({
    req: params.req,
    cpfCnpj: cpfDigits,
    channel: params.channel,
    matchedCustomerId: contactInfo.matchedCustomerId,
    matchedCustomerName: contactInfo.matchedCustomerName,
    maskedCustomerName: maskCustomerName(contactInfo.matchedCustomerName),
    registeredEmails: contactInfo.registeredEmails,
    registeredPhones: contactInfo.registeredPhones,
  });

  if (!challenge.ok) {
    return {
      ok: false,
      statusCode: (challenge as any).statusCode || 500,
      error: (challenge as any).error || "Erro ao criar desafio de verificação.",
    };
  }

  return challenge;
}

export async function completeOrderLinkRecoveryWithCode(params: {
  req: Request;
  orderCodeOrId: string;
  challengeId: string;
  code: string;
  cpfCnpj: string;
  scope: OrderRecoveryScope;
}) {
  if (!checkRecoveryIpRateLimit(params.req)) {
    return {
      ok: false as const,
      statusCode: 429,
      error: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
    };
  }

  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return { ok: false as const, statusCode: 400, error: "CPF/CNPJ inválido." };
  }

  const orderDoc = await findOrderDocByReference(params.orderCodeOrId);
  if (!orderDoc || !orderDoc.exists) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "Não foi possível confirmar a titularidade deste pedido.",
    };
  }

  const orderData = (orderDoc.data() || {}) as Record<string, any>;
  const contactInfo = await resolveOrderRecoveryContacts(orderData, cpfDigits);
  if (!contactInfo.cpfMatched) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "O CPF/CNPJ informado não confere com o pedido.",
    };
  }

  const verified = await verifyOwnershipChallengeCode({
    req: params.req,
    challengeId: params.challengeId,
    code: params.code,
    cpfCnpj: cpfDigits,
    expectedCustomerId: contactInfo.matchedCustomerId || null,
  });
  if (!verified.ok) {
    return verified;
  }

  return issueRecoveryCredentialsForScope(orderDoc, params.scope);
}

export async function pollOrderLinkRecovery(params: {
  orderCodeOrId: string;
  challengeId: string;
  pollSecret: string;
  cpfCnpj: string;
  scope: OrderRecoveryScope;
}) {
  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return { ok: false as const, statusCode: 400, error: "CPF/CNPJ inválido." };
  }

  const orderDoc = await findOrderDocByReference(params.orderCodeOrId);
  if (!orderDoc || !orderDoc.exists) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "Não foi possível confirmar a titularidade deste pedido.",
    };
  }

  const orderData = (orderDoc.data() || {}) as Record<string, any>;
  const contactInfo = await resolveOrderRecoveryContacts(orderData, cpfDigits);
  if (!contactInfo.cpfMatched) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "O CPF/CNPJ informado não confere com o pedido.",
    };
  }

  const polled = await pollOwnershipChallengeStatus({
    challengeId: params.challengeId,
    pollSecret: params.pollSecret,
    cpfCnpj: cpfDigits,
    expectedCustomerId: contactInfo.matchedCustomerId || null,
  });
  if (!polled.ok || !polled.verified) {
    return polled;
  }

  const issued = await issueRecoveryCredentialsForScope(orderDoc, params.scope);
  if (!issued.ok) {
    return issued;
  }

  return {
    ...issued,
    verified: true as const,
  };
}

export async function recoverOrderLinkByFirebaseSession(params: {
  req: Request;
  orderCodeOrId: string;
  scope: OrderRecoveryScope;
}) {
  const orderDoc = await findOrderDocByReference(params.orderCodeOrId);
  if (!orderDoc || !orderDoc.exists) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "Não foi possível confirmar a titularidade deste pedido na conta conectada.",
    };
  }

  const orderData = (orderDoc.data() || {}) as Record<string, any>;
  const isAdmin = await isRequestVerifiedAdmin(params.req);
  const caller = isAdmin ? null : await extractVerifiedFirebaseCaller(params.req);
  const isOwner = isAdmin || (await doesCallerOwnOrder(caller, orderData));

  if (!isOwner) {
    return {
      ok: false as const,
      statusCode: 403,
      error: "A conta conectada não corresponde ao titular deste pedido.",
    };
  }

  return issueRecoveryCredentialsForScope(orderDoc, params.scope);
}
