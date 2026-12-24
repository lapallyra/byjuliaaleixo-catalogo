import crypto from "node:crypto";
import type { Request, Response } from "express";
import { dbAdmin } from "../config/firebaseAdmin.js";
import { dispatchTelegramMessage } from "../services/telegramService.js";
import type { Order, CompanyId } from "../../types.js";
import { buildTrackingPath } from "../../utils/orderTracking.js";
import {
  isCityAllowedForDelivery,
  isOrderEligibleForSurpriseCards,
  resolveOrderStatusLabelPT,
  resolvePaymentMethodLabelPT,
} from "../../utils/orderRules.js";
import { formatCurrency } from "../../lib/currencyUtils.js";
import { buildOrderCustomerIdentificationSnapshot } from "../../utils/customerStatus.js";
import { syncGuestCustomerOnServer } from "./customerController.js";
import { formatSafeISODate } from "../../utils/safeData.js";
import { getStoreCheckoutConfig } from "../utils/orderPaymentRules.js";
import { OFFICIAL_COMPANY_ID, isAuthorizedCompanyId } from "../../config/company.js";
import {
  getTodayBrazilISODate,
  validatePickupSelection,
} from "../../utils/pickupScheduling.js";
import {
  addProductionBusinessDaysISO,
  calculateOrderProductionLeadTime,
  getMinPickupDateFromLeadTime,
} from "../../utils/productionLeadTime.js";
import {
  buildSelectedAddonSnapshot,
  isStructuredSelectedAddon,
  roundCurrency,
} from "../../utils/addons.js";
import type { CheckoutAddon, SelectedOrderAddon } from "../../types.js";
import {
  getProductMinPurchaseQty,
  getWholesalePersonalizationConfig,
  normalizePersonalizationList,
  validateItemPersonalizationList,
} from "../../utils/wholesalePricing.js";
import {
  computeOrderVariationRequirements,
  resolveVariationSelectionContext,
  validateAggregateVariationStock,
} from "../../utils/productVariations.js";
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from "../../utils/serviceOrders.js";
import {
  PersonalizationFileError,
  bindPersonalizationFilesToOrder,
  isRequestVerifiedAdmin,
  validateAndPrepareOrderPersonalizationFiles,
} from "./personalizationFileController.js";
import {
  persistLegacyMatchReviewAlert,
  resolveCustomerPendingBalancesFromDb,
} from "../services/pendingBalanceService.js";
import {
  normalizeCpfCnpjDigits,
  roundCurrency2,
} from "../../utils/pendingBalances.js";
import {
  createOwnershipVerificationChallenge,
  extractVerifiedFirebaseCaller,
  hashLookupValue,
  pollOwnershipChallengeStatus,
  verifyOwnershipChallengeCode,
  verifyOwnershipChallengeLink,
  verifyStrongOwnershipForRequest,
  type OwnershipChallengeChannel,
} from "../services/pendingOwnershipVerificationService.js";
import {
  buildCheckoutPath,
  completeOrderLinkRecoveryWithCode,
  findOrderDocByReference,
  generateCheckoutToken,
  hashCheckoutToken,
  issueRecoveryCredentialsForScope,
  pollOrderLinkRecovery,
  recoverOrderLinkByFirebaseSession,
  requestOrderLinkRecovery,
  resolveOrderAccess,
  sanitizeOrderForRole,
} from "../services/orderAccessService.js";
import { resolveServerPublicOrigin } from "../../utils/publicDomain.js";

class CheckoutValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "CheckoutValidationError";
    this.statusCode = statusCode;
  }
}

// Lightweight sliding-window IP rate limiter for public checkout lookup
const pendingLookupRateMap = new Map<string, number[]>();
const PENDING_LOOKUP_WINDOW_MS = 60_000;
const PENDING_LOOKUP_MAX_PER_MIN = 35;

function checkPendingLookupRateLimit(ip: string): boolean {
  const now = Date.now();
  const key = ip || "unknown";
  const timestamps = (pendingLookupRateMap.get(key) || []).filter(
    (t) => now - t < PENDING_LOOKUP_WINDOW_MS
  );
  if (timestamps.length >= PENDING_LOOKUP_MAX_PER_MIN) {
    pendingLookupRateMap.set(key, timestamps);
    return false;
  }
  timestamps.push(now);
  pendingLookupRateMap.set(key, timestamps);
  if (pendingLookupRateMap.size > 2000) {
    for (const [k, list] of pendingLookupRateMap.entries()) {
      if (list.every((t) => now - t >= PENDING_LOOKUP_WINDOW_MS)) {
        pendingLookupRateMap.delete(k);
      }
    }
  }
  return true;
}

/**
 * Validates the order payload received from the client checkout.
 */
function validateOrderPayload(body: any): string | null {
  if (!body) {
    return "O corpo da requisição não pode estar vazio.";
  }

  const { companyId, customerName, customerCpfCnpj, contact, items } = body;

  if (companyId && !isAuthorizedCompanyId(companyId)) {
    return "ID da empresa inválido.";
  }

  if (!customerName || typeof customerName !== "string" || customerName.trim() === "") {
    return "Nome do cliente inválido ou ausente.";
  }

  if (!customerCpfCnpj || typeof customerCpfCnpj !== "string" || customerCpfCnpj.trim() === "") {
    return "CPF/CNPJ do cliente inválido ou ausente.";
  }

  if (!contact || typeof contact !== "string" || contact.trim() === "") {
    return "Contato do cliente inválido ou ausente.";
  }

  if (!items || !Array.isArray(items) || items.length === 0) {
    return "O pedido deve conter pelo menos um item.";
  }

  for (const item of items) {
    if (!item.id && !item.productId) {
      return "Itens do carrinho devem possuir ID de produto válido.";
    }
    if (typeof item.quantity !== "number" || item.quantity <= 0) {
      return "Quantidade do item inválida.";
    }
  }

  return null;
}

/**
 * Generates a random order code: MD + 7 numeric digits (e.g., MD1547289).
 */
function generateOrderCode(companyId: CompanyId = OFFICIAL_COMPANY_ID): string {
  const prefixMap: Record<CompanyId, string> = {
    pallyra: "LP",
    guennita: "CG",
    mimada: "MS",
    tuttymimo: "TM",
    madrinha: "MD",
  };
  const prefix = prefixMap[companyId] || "MD";
  const randomDigits = crypto.randomInt(0, 10_000_000).toString().padStart(7, "0");
  return `${prefix}${randomDigits}`;
}

/**
 * Generates a guaranteed unique order code verified against Firestore.
 */
async function generateUniqueOrderCode(companyId: CompanyId = OFFICIAL_COMPANY_ID): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = generateOrderCode(companyId);
    const snap = await dbAdmin.collection("orders").doc(candidate).get();
    if (!snap.exists) {
      return candidate;
    }
  }
  throw new Error("Não foi possível gerar um código de pedido único. Tente novamente.");
}

function generateTrackingToken(): string {
  return crypto.randomBytes(16).toString("hex");
}

/**
 * Checks whether a pickup date+time is already occupied by an active order.
 */
async function isPickupSlotTaken(
  retiradaDate: string,
  retiradaTime: string,
  excludeOrderId?: string
): Promise<boolean> {
  if (!retiradaDate || !retiradaTime) return false;
  const snap = await dbAdmin
    .collection("orders")
    .where("retiradaDate", "==", retiradaDate)
    .get();

  for (const doc of snap.docs) {
    if (excludeOrderId && doc.id === excludeOrderId) continue;
    const data = doc.data() as any;
    const status = String(data?.status || "").toLowerCase();
    if (status === "cancelled" || status === "cancelado") continue;
    if (data?.deliveryType === "retirada" && data?.retiradaTime === retiradaTime) {
      return true;
    }
  }
  return false;
}

/**
 * Secure Backend Price Validation & Recalculation (Never trust client prices)
 */
async function validateAndRecalculateOrder(
  items: any[],
  isWholesale: boolean,
  shippingCost: number,
  discount: number = 0,
  pickupFee: number = 0,
  options?: { enforceStock?: boolean }
) {
  const enforceStock = options?.enforceStock !== false;
  let subtotal = 0;
  const validatedItems = [];
  const loadedProductsById = new Map<string, any>();

  for (const item of items) {
    const rawId = typeof item.id === "string" ? item.id : String(item.id || "");
    const fallbackPid = rawId.includes("__") ? rawId.split("__")[0] : rawId.split("_")[0];
    const productId = item.productId || fallbackPid;
    const qty = Math.max(1, Number(item.quantity) || 1);
    let officialBasePrice = Number(
      item.baseUnitPrice ?? item.current_price ?? item.retail_price ?? item.unit_price ?? 0
    );
    let productName = item.product_name || item.title || "Produto";
    let officialInsumos = item.insumos || [];
    let linkedAddonIds = new Set<string>();
    let hasProdDoc = false;
    let appliedWholesaleTierLabel = "";
    let itemIsWholesaleApplied = false;
    let normalizedPersonalizationList = normalizePersonalizationList(item.personalizationList);
    let resolvedVariationText = typeof item.selectedVariation === "string" ? item.selectedVariation.slice(0, 400) : "";
    let resolvedVariationsMap: Record<string, string> =
      item.selectedVariations && typeof item.selectedVariations === "object"
        ? item.selectedVariations
        : {};
    let resolvedVariationDetails: any[] = Array.isArray(item.selectedVariationDetails)
      ? item.selectedVariationDetails
      : [];
    let resolvedVariationKey = typeof item.variationKey === "string" ? item.variationKey : "";
    let resolvedIsService = isServiceProduct(item);
    let resolvedCustomerSuppliedName =
      typeof item.customerSuppliedProductName === "string"
        ? item.customerSuppliedProductName.trim().slice(0, 160)
        : "";
    let resolvedCustomerSuppliedDesc =
      typeof item.customerSuppliedProductDescription === "string"
        ? item.customerSuppliedProductDescription.trim().slice(0, 600)
        : "";
    let resolvedServiceGroups = resolvedIsService
      ? normalizeServicePersonalizationGroups(item.servicePersonalizationGroups)
      : [];
    let leadTimeSourceData: Record<string, any> = {
      id: productId,
      productId,
      product_name: productName,
      quantity: qty,
    };

    if (productId) {
      let prodData = loadedProductsById.get(productId);
      if (!prodData) {
        const prodSnap = await dbAdmin.collection("products").doc(productId).get();
        if (prodSnap.exists) {
          prodData = { id: prodSnap.id, ...(prodSnap.data() as any) };
          loadedProductsById.set(productId, prodData);
        }
      }
      if (prodData) {
        hasProdDoc = true;
        productName = prodData.product_name || productName;
        officialInsumos = prodData.insumos || officialInsumos;
        if (Array.isArray(prodData.availableAddonIds)) {
          linkedAddonIds = new Set(
            prodData.availableAddonIds
              .map((id: any) => String(id || "").trim())
              .filter(Boolean)
          );
        }
        leadTimeSourceData = {
          id: productId,
          productId,
          product_name: productName,
          quantity: qty,
          type: prodData.type,
          productionTime: prodData.productionTime,
          ...(Array.isArray(prodData.productionLeadTimeTiers)
            ? { productionLeadTimeTiers: prodData.productionLeadTimeTiers }
            : {}),
          personalizationSettings: prodData.personalizationSettings,
          wholesalePersonalizationEnabled: prodData.wholesalePersonalizationEnabled,
        };

        // Enforce authoritative minimum purchase quantity
        const minPurchaseQty = getProductMinPurchaseQty(prodData);
        if (qty < minPurchaseQty) {
          throw new CheckoutValidationError(
            `A quantidade mínima de compra para "${productName}" é ${minPurchaseQty} unidade(s).`
          );
        }

        // Enforce authoritative per-unit personalization list (including charLimit truncation)
        const persConfig = getWholesalePersonalizationConfig(prodData);
        normalizedPersonalizationList = normalizePersonalizationList(
          item.personalizationList,
          persConfig.charLimit
        );
        const listCheck = validateItemPersonalizationList(
          prodData,
          qty,
          normalizedPersonalizationList
        );
        if (!listCheck.isValid) {
          throw new CheckoutValidationError(
            `${productName}: ${listCheck.error || "Personalização individual incompleta."}`
          );
        }

        resolvedIsService = isServiceProduct(prodData, item);
        if (resolvedIsService) {
          resolvedServiceGroups = normalizeServicePersonalizationGroups(
            item.servicePersonalizationGroups
          );
          const srvPricing = resolveServiceItemPricing({
            product: prodData,
            quantity: qty,
            servicePersonalizationGroups: resolvedServiceGroups,
            selectedVariations: item.selectedVariations,
            selectedVariationText: item.selectedVariation,
            enforceSelection: true,
          });
          if (!srvPricing.baseContext.isAvailable) {
            throw new CheckoutValidationError(
              `${productName}: ${srvPricing.baseContext.unavailableReason || "Variação indisponível ou obrigatória."}`
            );
          }

          const calculated = srvPricing.unitPrice;
          appliedWholesaleTierLabel = srvPricing.baseContext.wholesaleTierLabel || "";
          itemIsWholesaleApplied = srvPricing.baseContext.isWholesaleTierApplied;
          resolvedVariationText = srvPricing.baseContext.selectedVariationText.slice(0, 400);
          resolvedVariationsMap = srvPricing.baseContext.selectedVariations;
          resolvedVariationDetails = srvPricing.baseContext.selectedVariationDetails;
          resolvedVariationKey = srvPricing.baseContext.variationKey;

          if (calculated > 0 && officialBasePrice < calculated) {
            officialBasePrice = calculated;
          } else if (officialBasePrice <= 0) {
            officialBasePrice = calculated;
          }
        } else {
          // Authoritative variation selection, pricing (with progressive wholesale tier compatibility), & stock
          const varCtx = resolveVariationSelectionContext({
            product: prodData,
            quantity: qty,
            selectedVariations: item.selectedVariations,
            selectedVariationText: item.selectedVariation,
            enforceSelection: true,
            enforceStock,
          });
          if (!varCtx.isAvailable) {
            throw new CheckoutValidationError(
              `${productName}: ${varCtx.unavailableReason || "Variação indisponível ou obrigatória."}`
            );
          }

          const calculated = varCtx.unitPrice;
          appliedWholesaleTierLabel = varCtx.wholesaleTierLabel || "";
          itemIsWholesaleApplied = varCtx.isWholesaleTierApplied;
          resolvedVariationText = varCtx.selectedVariationText.slice(0, 400);
          resolvedVariationsMap = varCtx.selectedVariations;
          resolvedVariationDetails = varCtx.selectedVariationDetails;
          resolvedVariationKey = varCtx.variationKey;

          if (calculated > 0 && officialBasePrice < calculated) {
            officialBasePrice = calculated;
          } else if (officialBasePrice <= 0) {
            officialBasePrice = calculated;
          }
        }
      }
    }

    // Validate structured selected addons strictly against product link + authoritative Firestore /addons price
    const validatedAddons: SelectedOrderAddon[] = [];
    if (Array.isArray(item.selectedAddons) && item.selectedAddons.length > 0) {
      const seenAddonIds = new Map<string, number>();
      for (const rawEntry of item.selectedAddons) {
        if (!isStructuredSelectedAddon(rawEntry)) continue;
        const addonId = String(rawEntry.addonId).trim();
        const addonQty = Math.max(1, Math.floor(Number(rawEntry.quantity) || 1));
        seenAddonIds.set(addonId, (seenAddonIds.get(addonId) || 0) + addonQty);
      }

      for (const [addonId, addonQty] of seenAddonIds.entries()) {
        if (hasProdDoc && !linkedAddonIds.has(addonId)) {
          console.warn(
            `[checkoutController] Addon "${addonId}" is not linked to product "${productId}". Ignoring.`
          );
          continue;
        }

        const addonSnap = await dbAdmin.collection("addons").doc(addonId).get();
        if (!addonSnap.exists) {
          console.warn(`[checkoutController] Addon "${addonId}" not found. Ignoring.`);
          continue;
        }

        const addonData = { id: addonSnap.id, ...(addonSnap.data() as any) } as CheckoutAddon;
        if (addonData.active === false) {
          console.warn(`[checkoutController] Addon "${addonId}" is inactive. Ignoring.`);
          continue;
        }

        validatedAddons.push(buildSelectedAddonSnapshot(addonData, addonQty, qty));
      }
    }

    const baseUnitPrice = roundCurrency(Math.max(0, officialBasePrice));
    const addonsTotal = roundCurrency(
      validatedAddons.reduce((sum, a) => sum + a.totalPrice, 0)
    );
    const itemTotal = roundCurrency(baseUnitPrice * qty + addonsTotal);
    subtotal = roundCurrency(subtotal + itemTotal);

    validatedItems.push({
      ...item,
      id: productId,
      productId: productId,
      product_name: productName,
      retail_price: baseUnitPrice,
      current_price: baseUnitPrice,
      unit_price: baseUnitPrice,
      baseUnitPrice,
      addonsTotal,
      selectedAddons: validatedAddons,
      selectedVariation: resolvedVariationText,
      selectedVariations: resolvedVariationsMap,
      selectedVariationDetails: resolvedVariationDetails,
      variationKey: resolvedVariationKey,
      personalizationList: normalizedPersonalizationList,
      appliedWholesaleTierLabel,
      insumos: officialInsumos,
      totalItem: itemTotal,
      ...(Array.isArray(leadTimeSourceData.productionLeadTimeTiers)
        ? { productionLeadTimeTiers: leadTimeSourceData.productionLeadTimeTiers }
        : {}),
      ...(leadTimeSourceData.productionTime !== undefined
        ? { productionTime: leadTimeSourceData.productionTime }
        : {}),
      ...(leadTimeSourceData.type !== undefined ? { type: leadTimeSourceData.type } : {}),
      ...(resolvedIsService
        ? {
            type: "servico" as const,
            isCustomerSuppliedService: true,
            customerSuppliedProductName: resolvedCustomerSuppliedName,
            customerSuppliedProductDescription: resolvedCustomerSuppliedDesc,
            servicePersonalizationGroups: resolvedServiceGroups,
          }
        : {}),
    });
  }

  // Enforce aggregate variation stock across repeated lines in the same order
  if (enforceStock && loadedProductsById.size > 0) {
    const varReqs = computeOrderVariationRequirements(
      validatedItems,
      Array.from(loadedProductsById.values())
    );
    const aggCheck = validateAggregateVariationStock({
      requirements: varReqs,
      productsById: loadedProductsById,
    });
    if (!aggCheck.valid) {
      throw new CheckoutValidationError(
        aggCheck.error || "Estoque insuficiente para a variação selecionada."
      );
    }
  }

  const shipping = Math.max(0, Number(shippingCost) || 0);
  const pickupFeeVal = Math.max(0, Number(pickupFee) || 0);
  const grossBeforeDiscount = Number((subtotal + shipping + pickupFeeVal).toFixed(2));
  const rawDiscount = Math.max(0, Number(discount) || 0);
  const discountVal = Number(Math.min(rawDiscount, grossBeforeDiscount).toFixed(2));
  const finalTotal = Math.max(
    0,
    Number((subtotal - discountVal + shipping + pickupFeeVal).toFixed(2))
  );
  const computedIsWholesale = validatedItems.some((it) => Boolean(it.appliedWholesaleTierLabel));
  const leadTime = calculateOrderProductionLeadTime(validatedItems);

  return {
    items: validatedItems,
    subtotal,
    discount: discountVal,
    shippingCost: shipping,
    pickupFee: pickupFeeVal,
    total: finalTotal,
    isWholesale: computedIsWholesale,
    leadTime,
  };
}

export const checkoutController = {
  /**
   * POST /api/checkout/check-pending-balances
   * Checks Admin customers & valid prior open orders while the customer fills checkout data.
   * Privacy-safe: never exposes amounts or order codes before CPF/CNPJ ownership confirmation,
   * and never auto-charges legacy registrations without CPF/CNPJ (flags for Admin review instead).
   */
  checkPendingBalances: async (req: Request, res: Response): Promise<void> => {
    try {
      const clientIp = String(
        req.ip || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown"
      );
      if (!checkPendingLookupRateLimit(clientIp)) {
        res.status(429).json({
          success: false,
          error: "Muitas consultas em sequência. Aguarde alguns instantes e tente novamente.",
        });
        return;
      }

      const {
        cpfCnpj = "",
        name = "",
        contact = "",
        currentOrderId = "",
        currentOrderCode = "",
        ownershipVerificationToken = "",
      } = req.body || {};

      const safeCpf = typeof cpfCnpj === "string" ? cpfCnpj.slice(0, 32) : "";
      const safeName = typeof name === "string" ? name.slice(0, 140) : "";
      const safeContact = typeof contact === "string" ? contact.slice(0, 32) : "";
      const safeOrderId = typeof currentOrderId === "string" ? currentOrderId.slice(0, 80) : "";
      const safeOrderCode = typeof currentOrderCode === "string" ? currentOrderCode.slice(0, 80) : "";
      const safeOwnershipToken =
        typeof ownershipVerificationToken === "string"
          ? ownershipVerificationToken.trim().slice(0, 1024)
          : "";

      // Never trust client-supplied customerId on public lookup — only server-verified Firebase session
      const verifiedCaller = await extractVerifiedFirebaseCaller(req);

      // Step 1: Identify customer & inspect whether open pending balances exist (never disclosing amounts yet)
      let lookup = await resolveCustomerPendingBalancesFromDb({
        cpfCnpj: safeCpf,
        name: safeName,
        contact: safeContact,
        currentOrderId: safeOrderId,
        currentOrderCode: safeOrderCode,
        strongOwnershipVerified: false,
        verifiedCaller,
      });

      let verificationMethod: string | undefined;
      let issuedOwnershipToken: string | undefined;

      // Step 2: ONLY if customer has open pending balances, evaluate strong ownership proof
      // (authenticated Firebase session linked to customer OR signed verification token from code/link).
      // Customers WITHOUT pending balances proceed immediately with zero login/challenge!
      if (lookup.hasPendingBalances) {
        const strongProof = await verifyStrongOwnershipForRequest({
          req,
          cpfCnpj: safeCpf,
          ownershipVerificationToken: safeOwnershipToken,
          registeredEmails: lookup.registeredEmails || [],
          registeredAuthUids: lookup.registeredAuthUids || [],
          matchedCustomerId: lookup.matchedCustomerId,
        });

        if (strongProof.verified) {
          verificationMethod = strongProof.method;
          issuedOwnershipToken = strongProof.issuedToken;
          lookup = await resolveCustomerPendingBalancesFromDb({
            cpfCnpj: safeCpf,
            name: safeName,
            contact: safeContact,
            currentOrderId: safeOrderId,
            currentOrderCode: safeOrderCode,
            strongOwnershipVerified: true,
            trustedCustomerId: lookup.matchedCustomerId || null,
            verifiedCaller,
          });
        }
      }

      // Flag legacy (no-CPF) or ambiguous shared-CNPJ matches for Admin review ONLY — never charge automatically
      if (
        lookup.possibleLegacyMatches.length > 0 &&
        (safeCpf.replace(/\D/g, "").length === 11 || safeCpf.replace(/\D/g, "").length === 14)
      ) {
        try {
          await persistLegacyMatchReviewAlert({
            companyId: OFFICIAL_COMPANY_ID,
            checkoutOrderId: safeOrderId || undefined,
            checkoutOrderCode: safeOrderCode || undefined,
            checkoutCustomerName: safeName,
            checkoutCustomerCpfCnpj: safeCpf,
            checkoutCustomerPhone: safeContact,
            legacyMatches: lookup.possibleLegacyMatches,
          });
        } catch (alertErr) {
          console.warn("[checkoutController.checkPendingBalances] Non-blocking legacy alert error:", alertErr);
        }
      }

      // Never return internal possibleLegacyMatches, raw registered contacts, or unverified amounts to clients
      res.status(200).json({
        success: true,
        status:
          lookup.status === "legacy_match_admin_review"
            ? "confirmed_clear"
            : lookup.status,
        ownershipConfirmed: lookup.ownershipConfirmed,
        hasPendingBalances: lookup.hasPendingBalances,
        requiresAdminReview: Boolean(lookup.requiresAdminReview),
        maskedCustomerName: lookup.maskedCustomerName || "",
        pendingOrders: lookup.ownershipConfirmed ? lookup.pendingOrders : [],
        pendingTotalAmount: lookup.ownershipConfirmed ? lookup.pendingTotalAmount : 0,
        ...(lookup.verificationHints ? { verificationHints: lookup.verificationHints } : {}),
        ...(verificationMethod ? { verificationMethod } : {}),
        ...(issuedOwnershipToken ? { ownershipVerificationToken: issuedOwnershipToken } : {}),
        ...(lookup.message ? { message: lookup.message } : {}),
      });
    } catch (error: any) {
      console.error("[checkoutController.checkPendingBalances] Error:", error);
      res.status(500).json({
        success: false,
        error: "Não foi possível consultar pendências cadastrais no momento.",
      });
    }
  },

  /**
   * POST /api/checkout/pending-ownership/request-challenge
   * Dispatches a 6-digit verification code and one-click confirmation link strictly
   * to the customer's PREVIOUSLY REGISTERED contact (email or WhatsApp).
   * Never returns the code or verification link in the HTTP response.
   */
  requestPendingOwnershipChallenge: async (req: Request, res: Response): Promise<void> => {
    try {
      const {
        cpfCnpj = "",
        name = "",
        contact = "",
        channel = "whatsapp",
        currentOrderId = "",
        currentOrderCode = "",
      } = req.body || {};

      const safeCpf = typeof cpfCnpj === "string" ? cpfCnpj.slice(0, 32) : "";
      const safeName = typeof name === "string" ? name.slice(0, 140) : "";
      const safeContact = typeof contact === "string" ? contact.slice(0, 32) : "";
      const safeChannel: OwnershipChallengeChannel =
        channel === "email" ? "email" : "whatsapp";

      const verifiedCaller = await extractVerifiedFirebaseCaller(req);
      const lookup = await resolveCustomerPendingBalancesFromDb({
        cpfCnpj: safeCpf,
        name: safeName,
        contact: safeContact,
        currentOrderId: typeof currentOrderId === "string" ? currentOrderId.slice(0, 80) : "",
        currentOrderCode: typeof currentOrderCode === "string" ? currentOrderCode.slice(0, 80) : "",
        strongOwnershipVerified: false,
        verifiedCaller,
      });

      if (lookup.status === "ambiguous_department_review") {
        res.status(409).json({
          success: false,
          code: "AMBIGUOUS_DEPARTMENT_REVIEW",
          error:
            "Este CNPJ possui múltiplos departamentos cadastrados. Por segurança, o vínculo e eventuais pendências serão conferidos manualmente pelo ateliê.",
        });
        return;
      }

      if (!lookup.hasPendingBalances) {
        res.status(200).json({
          success: true,
          noPendingBalances: true,
          message: "Nenhuma pendência em aberto foi encontrada para este CPF/CNPJ.",
        });
        return;
      }

      const challengeResult = await createOwnershipVerificationChallenge({
        req,
        cpfCnpj: safeCpf,
        channel: safeChannel,
        matchedCustomerId: lookup.matchedCustomerId,
        matchedCustomerName: lookup.matchedCustomerName,
        maskedCustomerName: lookup.maskedCustomerName,
        registeredEmails: lookup.registeredEmails || [],
        registeredPhones: lookup.registeredPhones || [],
      });

      if ("error" in challengeResult) {
        res.status(challengeResult.statusCode).json({
          success: false,
          error: challengeResult.error,
          ...(challengeResult.retryAfterSec ? { retryAfterSec: challengeResult.retryAfterSec } : {}),
        });
        return;
      }

      res.status(200).json({
        success: true,
        challengeId: challengeResult.challengeId,
        pollSecret: challengeResult.pollSecret,
        channel: challengeResult.channel,
        maskedDestination: challengeResult.maskedDestination,
        deliveryMode: challengeResult.deliveryMode,
        expiresInSeconds: challengeResult.expiresInSeconds,
        resendCooldownSeconds: challengeResult.resendCooldownSeconds,
        message: challengeResult.message,
      });
    } catch (error: any) {
      console.error("[checkoutController.requestPendingOwnershipChallenge] Error:", error);
      res.status(500).json({
        success: false,
        error: "Não foi possível enviar o código de verificação no momento.",
      });
    }
  },

  /**
   * POST /api/checkout/pending-ownership/verify-code
   * Validates the 6-digit code sent to the previously registered contact and returns
   * a signed, CPF-bound ownership proof token.
   */
  verifyPendingOwnershipCode: async (req: Request, res: Response): Promise<void> => {
    try {
      const { challengeId = "", code = "", cpfCnpj = "" } = req.body || {};
      const result = await verifyOwnershipChallengeCode({
        req,
        challengeId: String(challengeId || ""),
        code: String(code || ""),
        cpfCnpj: String(cpfCnpj || ""),
      });

      if ("error" in result) {
        res.status(result.statusCode).json({ success: false, error: result.error });
        return;
      }

      res.status(200).json({
        success: true,
        ownershipVerificationToken: result.ownershipVerificationToken,
        expiresAt: result.expiresAt,
      });
    } catch (error: any) {
      console.error("[checkoutController.verifyPendingOwnershipCode] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao validar o código de verificação." });
    }
  },

  /**
   * POST /api/checkout/pending-ownership/verify-link
   * Marks a verification challenge as confirmed when the customer opens the
   * one-click link sent to their previously registered contact.
   */
  verifyPendingOwnershipLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawToken =
        typeof req.body?.token === "string"
          ? req.body.token
          : typeof req.query?.token === "string"
            ? req.query.token
            : "";

      const result = await verifyOwnershipChallengeLink({ rawToken });
      if ("error" in result) {
        res.status(result.statusCode).json({ success: false, error: result.error });
        return;
      }

      res.status(200).json({
        success: true,
        maskedCustomerName: result.maskedCustomerName,
        maskedDestination: result.maskedDestination,
        message: result.message,
      });
    } catch (error: any) {
      console.error("[checkoutController.verifyPendingOwnershipLink] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao validar o link de confirmação." });
    }
  },

  /**
   * POST /api/checkout/pending-ownership/poll
   * Allows the browser tab that originated the challenge (proving `pollSecret`)
   * to collect the signed ownership token once the customer clicks the verification link.
   */
  pollPendingOwnershipChallenge: async (req: Request, res: Response): Promise<void> => {
    try {
      const { challengeId = "", pollSecret = "", cpfCnpj = "" } = req.body || {};
      const result = await pollOwnershipChallengeStatus({
        challengeId: String(challengeId || ""),
        pollSecret: String(pollSecret || ""),
        cpfCnpj: String(cpfCnpj || ""),
      });

      if ("error" in result) {
        res.status(result.statusCode).json({ success: false, error: result.error });
        return;
      }

      if ("ownershipVerificationToken" in result) {
        res.status(200).json({
          success: true,
          verified: true,
          ownershipVerificationToken: result.ownershipVerificationToken,
          expiresAt: result.expiresAt,
        });
        return;
      }

      res.status(200).json({
        success: true,
        verified: false,
        status: result.status,
      });
    } catch (error: any) {
      console.error("[checkoutController.pollPendingOwnershipChallenge] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar status da verificação." });
    }
  },

  /**
   * GET /api/admin/pending-debt-alerts
   * Lists possible legacy matches (customers without CPF/CNPJ) flagged for Admin review.
   */
  listPendingDebtAlerts: async (_req: Request, res: Response): Promise<void> => {
    try {
      const snap = await dbAdmin
        .collection("pending_debt_review_alerts")
        .orderBy("createdAt", "desc")
        .limit(100)
        .get();
      const alerts = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      res.status(200).json({ success: true, alerts });
    } catch (error: any) {
      console.error("[checkoutController.listPendingDebtAlerts] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao carregar alertas de conferência." });
    }
  },

  /**
   * PATCH /api/admin/pending-debt-alerts/:id
   * Marks a legacy match review alert as resolved or dismissed.
   */
  updatePendingDebtAlert: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id || "").trim();
      const status = String(req.body?.status || "").trim();
      const reviewNotes = typeof req.body?.reviewNotes === "string" ? req.body.reviewNotes.slice(0, 500) : "";

      if (!id || !["pending_review", "resolved", "dismissed"].includes(status)) {
        res.status(400).json({ success: false, error: "Parâmetros inválidos." });
        return;
      }

      const ref = dbAdmin.collection("pending_debt_review_alerts").doc(id);
      const snap = await ref.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Alerta não encontrado." });
        return;
      }

      const now = new Date();
      await ref.update({
        status,
        reviewNotes,
        reviewedBy: (req as any).adminUser?.email || "Admin",
        reviewedAt: now.toISOString(),
        updatedAt: now,
      });

      res.status(200).json({ success: true, id, status });
    } catch (error: any) {
      console.error("[checkoutController.updatePendingDebtAlert] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao atualizar alerta de conferência." });
    }
  },

  /**
   * POST /api/checkout/create-order
   * Creates a new order in Firestore using the Firebase Admin SDK with strict backend price, city & pickup validation.
   */
  createOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      console.log("[checkoutController.createOrder] Received order request");

      const validationError = validateOrderPayload(req.body);
      if (validationError) {
        res.status(400).json({ success: false, error: validationError });
        return;
      }

      const {
        companyId,
        customerName,
        customerCpfCnpj,
        contact,
        customerEmail,
        items,
        deliveryType = "delivery",
        shippingCost = 0,
        discount = 0,
        address = "",
        customerCep = "",
        customerNumber = "",
        customerNeighborhood = "",
        customerCity = "",
        customerState = "",
        customerComplement = "",
        isEmergency = false,
        isWholesale = false,
        deliveryDate: requestedDeliveryDate = "",
        retiradaDate = "",
        retiradaTime = "",
        observations = "",
        source = "catalog",
        idempotencyKey = "",
        ownershipVerificationToken = "",
      } = req.body;

      const isCallerAdmin = await isRequestVerifiedAdmin(req);
      const callerUser = isCallerAdmin ? null : await extractVerifiedFirebaseCaller(req);

      if (source === "admin" && !isCallerAdmin) {
        res.status(403).json({
          success: false,
          error: "A criação de pedidos em modo administrativo requer autenticação de administrador.",
        });
        return;
      }
      const effectiveSource = isCallerAdmin && source === "admin" ? "admin" : "catalog";

      const normalizedIdempotencyKey =
        typeof idempotencyKey === "string" ? idempotencyKey.trim().slice(0, 128) : "";
      const idempotencyKeyHash =
        normalizedIdempotencyKey.length >= 20
          ? hashLookupValue(normalizedIdempotencyKey)
          : "";

      if (idempotencyKeyHash) {
        const existingSnap = await dbAdmin
          .collection("orders")
          .where("idempotencyKeyHash", "==", idempotencyKeyHash)
          .limit(1)
          .get();
        if (!existingSnap.empty) {
          const existingDoc = existingSnap.docs[0];
          const existingData = existingDoc.data() as any;
          const existingCode = existingData.code || existingDoc.id;
          const existingTrackingToken =
            typeof existingData.trackingToken === "string" ? existingData.trackingToken : "";

          const replayAccess = await resolveOrderAccess(req, existingDoc.id, existingData, {
            allowCheckoutToken: true,
          });
          const createdAtMs = existingData.createdAt?.toMillis
            ? existingData.createdAt.toMillis()
            : Date.parse(String(existingData.createdAt || "")) || 0;
          const isRecentPendingRetry =
            existingData.paymentStatus === "pending" &&
            createdAtMs > 0 &&
            Date.now() - createdAtMs <= 5 * 60 * 1000 &&
            normalizeCpfCnpjDigits(customerCpfCnpj) ===
              normalizeCpfCnpjDigits(existingData.customerCpfCnpj);

          if (!replayAccess.authorized && !isRecentPendingRetry) {
            res.status(403).json({
              success: false,
              code: "CHECKOUT_AUTH_REQUIRED",
              error: "Acesso protegido para recuperar este pedido existente.",
            });
            return;
          }

          let issuedCheckoutToken: string | undefined;
          let workingData = existingData;
          if (!replayAccess.authorized && isRecentPendingRetry) {
            // Network drop retry within 5 minutes by matching CPF + high-entropy idempotency key: rotate token once
            issuedCheckoutToken = generateCheckoutToken();
            const rotatedAt = new Date().toISOString();
            await existingDoc.ref.update({
              checkoutTokenHash: hashCheckoutToken(issuedCheckoutToken),
              checkoutTokenCreatedAt: rotatedAt,
            });
            workingData = { ...existingData, checkoutTokenCreatedAt: rotatedAt };
          } else if (replayAccess.checkoutToken) {
            issuedCheckoutToken = replayAccess.checkoutToken;
          } else if (isCallerAdmin) {
            issuedCheckoutToken = generateCheckoutToken();
            const rotatedAt = new Date().toISOString();
            await existingDoc.ref.update({
              checkoutTokenHash: hashCheckoutToken(issuedCheckoutToken),
              checkoutTokenCreatedAt: rotatedAt,
            });
            workingData = { ...existingData, checkoutTokenCreatedAt: rotatedAt };
          }

          const roleForPayload = replayAccess.role || "checkout_token";
          res.status(200).json({
            success: true,
            deduplicated: true,
            orderId: existingDoc.id,
            code: existingCode,
            ...(issuedCheckoutToken
              ? {
                  checkoutToken: issuedCheckoutToken,
                  checkoutPath: buildCheckoutPath(existingDoc.id, issuedCheckoutToken),
                }
              : {}),
            trackingToken: existingTrackingToken,
            trackingPath: existingTrackingToken
              ? buildTrackingPath(existingCode, existingTrackingToken)
              : "",
            productsTotal: Number(workingData.productsTotal ?? workingData.subtotal ?? 0),
            shippingCost: Number(workingData.shippingCost || 0),
            pickupFee: Number(workingData.pickupFee || 0),
            pickupHolidayName: workingData.pickupHolidayName || "",
            total: Number(workingData.total || 0),
            pendingBalanceAmount: Number(workingData.pendingBalanceAmount || 0),
            pendingBalanceOrders: Array.isArray(workingData.pendingBalanceOrders)
              ? workingData.pendingBalanceOrders
              : [],
            consolidatedTotal: Number(
              workingData.consolidatedTotal ?? workingData.total ?? 0
            ),
            order: sanitizeOrderForRole(existingDoc.id, workingData, roleForPayload),
            message: "Pedido existente recuperado com sucesso.",
          });
          return;
        }
      }

      const resolvedCompanyId: CompanyId = OFFICIAL_COMPANY_ID;
      const isPickup = deliveryType === "retirada" || deliveryType === "pickup";

      let calculatedPickupFee = 0;
      let calculatedPickupHolidayName = "";

      if (isPickup) {
        const pickupValidation = validatePickupSelection(retiradaDate, retiradaTime);
        if (!pickupValidation.valid) {
          res.status(400).json({
            success: false,
            error: pickupValidation.error || "Selecione uma data válida e um horário entre 18:00 e 21:00 para retirada no ateliê.",
          });
          return;
        }
        calculatedPickupFee = pickupValidation.pickupFee;
        calculatedPickupHolidayName = pickupValidation.holidayName || "";
      }

      const storeConfig = await getStoreCheckoutConfig(resolvedCompanyId);

      if (isPickup) {
        if (retiradaDate && retiradaTime) {
          const taken = await isPickupSlotTaken(retiradaDate, retiradaTime);
          if (taken) {
            res.status(409).json({
              success: false,
              error: "Este horário de retirada já está reservado. Escolha outro horário disponível.",
            });
            return;
          }
        }
      } else {
        if (effectiveSource !== "admin" && !isCityAllowedForDelivery(customerCity, storeConfig.storeCity)) {
          res.status(400).json({
            success: false,
            error: `Entrega local disponível apenas para ${storeConfig.storeCity}/${storeConfig.storeState}. Para outras localidades, selecione Retirada agendada.`,
          });
          return;
        }
      }

      const effectiveShipping = isPickup
        ? 0
        : effectiveSource === "admin" && typeof shippingCost === "number" && shippingCost >= 0
          ? Number(shippingCost)
          : storeConfig.deliveryFee;

      // Only admin-created manual orders may specify a manual discount directly
      const safeDiscount = effectiveSource === "admin" ? Math.max(0, Number(discount) || 0) : 0;

      const recalculated = await validateAndRecalculateOrder(
        items,
        Boolean(isWholesale),
        effectiveShipping,
        safeDiscount,
        isPickup ? calculatedPickupFee : 0
      );

      const todayBrazilIso = getTodayBrazilISODate();
      if (isPickup && effectiveSource !== "admin") {
        const minPickupDate = getMinPickupDateFromLeadTime(
          todayBrazilIso,
          recalculated.leadTime.minSchedulingDays
        );
        const leadTimePickupCheck = validatePickupSelection(retiradaDate, retiradaTime, {
          minPickupDate,
        });
        if (!leadTimePickupCheck.valid) {
          res.status(400).json({
            success: false,
            error: leadTimePickupCheck.error || "A retirada não pode ser agendada antes da conclusão da produção.",
          });
          return;
        }
      }

      const orderCode = await generateUniqueOrderCode(resolvedCompanyId);
      const callerSessionId =
        req.get("x-personalization-session")?.trim() ||
        (typeof req.body?.personalizationSessionId === "string"
          ? req.body.personalizationSessionId.trim()
          : "");
      const validatedPers = await validateAndPrepareOrderPersonalizationFiles({
        items: recalculated.items,
        sessionId: callerSessionId,
        orderId: orderCode,
        isAdmin: isCallerAdmin,
      });
      recalculated.items = validatedPers.normalizedItems;

      const trackingToken = generateTrackingToken();
      const trackingLinkCreatedAt = new Date().toISOString();
      const checkoutToken = generateCheckoutToken();
      const checkoutTokenHash = hashCheckoutToken(checkoutToken);
      const checkoutTokenCreatedAt = new Date().toISOString();

      const deliveryDateStr = isPickup && retiradaDate
        ? retiradaDate
        : effectiveSource === "admin" && requestedDeliveryDate
          ? requestedDeliveryDate
          : !recalculated.leadTime.isPending && recalculated.leadTime.days !== null
            ? addProductionBusinessDaysISO(todayBrazilIso, recalculated.leadTime.days)
            : "";

      // Authoritative server-side customer identification & pending balances calculation.
      // NEVER trust client-supplied customerId from public checkout; allow ONLY verified Admin to specify it.
      let adminTrustedCustomerId: string | null = null;
      const requestedAdminCustomerId =
        isCallerAdmin && typeof req.body?.customerId === "string"
          ? req.body.customerId.trim()
          : "";
      if (requestedAdminCustomerId && /^[A-Za-z0-9_-]{1,120}$/.test(requestedAdminCustomerId)) {
        const custSnap = await dbAdmin.collection("customers").doc(requestedAdminCustomerId).get();
        if (custSnap.exists) {
          const custDocDigits = normalizeCpfCnpjDigits((custSnap.data() as any)?.cpfCnpj);
          const reqDocDigits = normalizeCpfCnpjDigits(customerCpfCnpj);
          if (!custDocDigits || !reqDocDigits || custDocDigits === reqDocDigits) {
            adminTrustedCustomerId = custSnap.id;
          }
        }
      }

      // Stage 1: check if CPF/CNPJ (or Admin-bound customerId) has open pending balances
      let pendingLookup = await resolveCustomerPendingBalancesFromDb({
        cpfCnpj: customerCpfCnpj,
        name: customerName,
        contact,
        currentOrderId: orderCode,
        currentOrderCode: orderCode,
        strongOwnershipVerified: false,
        trustedCustomerId: adminTrustedCustomerId,
        verifiedCaller: callerUser,
      });

      // Stage 2: ONLY if open pending balances exist, enforce strong ownership proof
      // (authenticated Firebase session linked to customer OR verified code/link token).
      if (pendingLookup.hasPendingBalances) {
        const strongProof = await verifyStrongOwnershipForRequest({
          req,
          cpfCnpj: customerCpfCnpj,
          ownershipVerificationToken:
            typeof ownershipVerificationToken === "string"
              ? ownershipVerificationToken.trim()
              : "",
          registeredEmails: pendingLookup.registeredEmails || [],
          registeredAuthUids: pendingLookup.registeredAuthUids || [],
          matchedCustomerId: pendingLookup.matchedCustomerId,
        });

        if (!strongProof.verified && !isCallerAdmin) {
          res.status(403).json({
            success: false,
            code: "OWNERSHIP_VERIFICATION_REQUIRED",
            error:
              "Confirme sua titularidade (pela conta autenticada vinculada ou código/link enviado ao contato previamente cadastrado) antes de finalizar a compra com pendências em aberto.",
          });
          return;
        }

        pendingLookup = await resolveCustomerPendingBalancesFromDb({
          cpfCnpj: customerCpfCnpj,
          name: customerName,
          contact,
          currentOrderId: orderCode,
          currentOrderCode: orderCode,
          strongOwnershipVerified: true,
          trustedCustomerId: adminTrustedCustomerId || pendingLookup.matchedCustomerId || null,
          verifiedCaller: callerUser,
        });
      }

      const resolvedPendingAmount =
        pendingLookup.status === "confirmed_with_pending" && pendingLookup.ownershipConfirmed
          ? pendingLookup.pendingTotalAmount
          : 0;
      const resolvedPendingOrders =
        pendingLookup.status === "confirmed_with_pending" && pendingLookup.ownershipConfirmed
          ? pendingLookup.pendingOrders
          : [];
      const resolvedConsolidatedTotal = roundCurrency2(recalculated.total + resolvedPendingAmount);

      let legacyMatchFlag = null;
      if (pendingLookup.possibleLegacyMatches.length > 0) {
        try {
          legacyMatchFlag = await persistLegacyMatchReviewAlert({
            companyId: resolvedCompanyId,
            checkoutOrderId: orderCode,
            checkoutOrderCode: orderCode,
            checkoutCustomerName: customerName.trim(),
            checkoutCustomerCpfCnpj: customerCpfCnpj.trim(),
            checkoutCustomerPhone: contact.trim(),
            legacyMatches: pendingLookup.possibleLegacyMatches,
          });
        } catch (alertErr) {
          console.warn("[checkoutController.createOrder] Non-blocking legacy match alert error:", alertErr);
        }
      }

      // Preserve documentary PJ/PF identification snapshot ONLY from the exact verified customerId.
      let customerIdentificationSnapshot: Record<string, any> = {};
      if (pendingLookup.matchedCustomerId) {
        try {
          const matchedSnap = await dbAdmin
            .collection("customers")
            .doc(pendingLookup.matchedCustomerId)
            .get();
          if (matchedSnap.exists) {
            const matchedData = (matchedSnap.data() as any) || {};
            const matchedDocDigits = normalizeCpfCnpjDigits(matchedData.cpfCnpj);
            const orderDocDigits = normalizeCpfCnpjDigits(customerCpfCnpj);
            if (!matchedDocDigits || !orderDocDigits || matchedDocDigits === orderDocDigits) {
              customerIdentificationSnapshot = buildOrderCustomerIdentificationSnapshot({
                id: matchedSnap.id,
                ...matchedData,
              }) as Record<string, any>;
            }
          }
        } catch (snapErr) {
          console.warn("[checkoutController.createOrder] Non-blocking snapshot error:", snapErr);
        }
      }

      // Official 100% full-payment policy: NO signal/deposit allowed on any new order.
      const orderData: Omit<Order, "id"> & Record<string, any> = {
        code: orderCode,
        trackingToken,
        trackingLinkCreatedAt,
        companyId: resolvedCompanyId,
        customerName: customerName.trim(),
        customerCpfCnpj: customerCpfCnpj.trim(),
        contact: contact.trim(),
        customerEmail: customerEmail || "",
        ...(pendingLookup.matchedCustomerId ? { customerId: pendingLookup.matchedCustomerId } : {}),
        ...customerIdentificationSnapshot,
        items: recalculated.items,
        productsTotal: recalculated.subtotal,
        subtotal: recalculated.subtotal,
        discount: recalculated.discount,
        total: recalculated.total,
        pendingBalanceAmount: resolvedPendingAmount,
        pendingBalanceOrders: resolvedPendingOrders,
        consolidatedTotal: resolvedConsolidatedTotal,
        ...(pendingLookup.matchedCustomerId
          ? { pendingBalanceCustomerId: pendingLookup.matchedCustomerId }
          : {}),
        ...(pendingLookup.matchedCustomerName
          ? { pendingBalanceCustomerName: pendingLookup.matchedCustomerName }
          : {}),
        pendingBalanceOwnershipConfirmed: pendingLookup.ownershipConfirmed,
        pendingBalanceSettlementStatus: resolvedPendingAmount > 0 ? "pending" : "none",
        ...(legacyMatchFlag ? { possibleLegacyMatchAlert: legacyMatchFlag } : {}),
        status: "waiting_payment",
        productionStage: "aguardando_producao",
        deliveryStatus: "pendente",
        deliveryType: isPickup ? "retirada" : "delivery",
        shippingCost: recalculated.shippingCost,
        pickupFee: recalculated.pickupFee,
        pickupHolidayName: isPickup ? calculatedPickupHolidayName : "",
        address: isPickup ? `Retirada no ateliê - ${retiradaDate} às ${retiradaTime}` : address,
        customerAddress: isPickup ? `Retirada no ateliê - ${retiradaDate} às ${retiradaTime}` : address,
        customerCep: isPickup ? "" : customerCep,
        customerNumber: isPickup ? "" : customerNumber,
        customerNeighborhood: isPickup ? "" : customerNeighborhood,
        customerCity: isPickup ? storeConfig.storeCity : customerCity,
        customerState: isPickup ? storeConfig.storeState : customerState,
        customerComplement: isPickup ? "" : customerComplement,
        retiradaDate: isPickup ? retiradaDate : "",
        retiradaTime: isPickup ? retiradaTime : "",
        isEmergency: Boolean(isEmergency),
        isWholesale: Boolean(recalculated.isWholesale || isWholesale),
        deliveryDate: deliveryDateStr,
        estimatedProductionDays: recalculated.leadTime.days,
        productionLeadTimeLabel: recalculated.leadTime.label,
        productionLeadTimePending: recalculated.leadTime.isPending,
        paymentStatus: "pending",
        paymentModality: "full",
        paymentMode: "full",
        hasSignal: false,
        signalValue: 0,
        fullPaymentConditionAccepted: true,
        paidAmount: 0,
        remainingValue: recalculated.total,
        remainingAmount: recalculated.total,
        ...(callerUser?.uid && callerUser.emailVerified
          ? { customerAuthUid: callerUser.uid }
          : {}),
        checkoutTokenHash,
        checkoutTokenCreatedAt,
        ...(idempotencyKeyHash ? { idempotencyKeyHash } : {}),
        source: effectiveSource,
        observations: observations || "",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const orderRef = dbAdmin.collection("orders").doc(orderCode);
      if (validatedPers.bindFileIds.length > 0) {
        const nowIso = new Date().toISOString();
        const batch = dbAdmin.batch();
        batch.set(orderRef, {
          ...orderData,
          id: orderCode,
        });
        for (const fileId of validatedPers.bindFileIds) {
          batch.update(dbAdmin.collection("personalization_files").doc(fileId), {
            orderId: orderCode,
            status: "attached",
            updatedAt: nowIso,
          });
        }
        await batch.commit();
      } else {
        await orderRef.set({
          ...orderData,
          id: orderCode,
        });
      }

      console.log(
        `[checkoutController.createOrder] Created validated 100%-payment order successfully. ID: ${orderCode}, ProductsTotal: R$ ${recalculated.subtotal}, Discount: R$ ${recalculated.discount}, Shipping: R$ ${recalculated.shippingCost}, PickupFee: R$ ${recalculated.pickupFee}, Total: R$ ${recalculated.total}, PendingBalance: R$ ${resolvedPendingAmount}, ConsolidatedTotal: R$ ${resolvedConsolidatedTotal}`
      );

      // Server-side safe PF guest customer registration (never creates PJ departments or merges ambiguous records)
      if (!pendingLookup.matchedCustomerId && effectiveSource !== "admin") {
        void syncGuestCustomerOnServer({
          customerName: customerName.trim(),
          contact: contact.trim(),
          customerCpfCnpj: customerCpfCnpj.trim(),
          customerEmail: customerEmail || "",
          personType: req.body?.personType === "PJ" ? "PJ" : "PF",
          address: isPickup ? "" : address,
          customerNumber: isPickup ? "" : customerNumber,
          customerNeighborhood: isPickup ? "" : customerNeighborhood,
          customerCity: isPickup ? "" : customerCity,
          customerState: isPickup ? "" : customerState,
          customerCep: isPickup ? "" : customerCep,
          customerComplement: isPickup ? "" : customerComplement,
          ...(callerUser?.uid && callerUser.emailVerified ? { authUid: callerUser.uid } : {}),
        })
          .then(async (syncRes) => {
            if (syncRes.customerId) {
              await orderRef.update({ customerId: syncRes.customerId });
            }
          })
          .catch((syncErr) => {
            console.warn(
              "[checkoutController.createOrder] Non-blocking guest customer sync warning:",
              (syncErr as any)?.message || syncErr
            );
          });
      }

      void dispatchTelegramMessage({
        type: "new_order",
        source: "checkout_server",
        logToFirestore: true,
        message: [
          "🛒 NOVO PEDIDO",
          "",
          `Pedido: #${orderCode}`,
          `Cliente: ${orderData.customerName || "Não informado"}`,
          `Valor: ${formatCurrency(recalculated.total || 0)}`,
          `Pagamento: ${resolvePaymentMethodLabelPT(orderData.paymentMethod, "Não informado")}`,
          `Entrega: ${formatSafeISODate(orderData.deliveryDate, "A combinar")}`,
          `Status: ${resolveOrderStatusLabelPT(orderData.status)}`,
        ].join("\n"),
      }).catch((err) => {
        console.warn("[checkoutController.createOrder] Non-blocking Telegram notification error:", (err as any)?.message || err);
      });

      const responseRole = isCallerAdmin ? "admin" : "checkout_token";
      res.status(201).json({
        success: true,
        orderId: orderCode,
        code: orderCode,
        checkoutToken,
        checkoutPath: buildCheckoutPath(orderCode, checkoutToken),
        trackingToken,
        trackingPath: buildTrackingPath(orderCode, trackingToken),
        productsTotal: recalculated.subtotal,
        discount: recalculated.discount,
        shippingCost: recalculated.shippingCost,
        pickupFee: recalculated.pickupFee,
        pickupHolidayName: isPickup ? calculatedPickupHolidayName : "",
        total: recalculated.total,
        pendingBalanceAmount: resolvedPendingAmount,
        pendingBalanceOrders: resolvedPendingOrders,
        consolidatedTotal: resolvedConsolidatedTotal,
        order: sanitizeOrderForRole(orderCode, orderData, responseRole),
        message: "Pedido criado e validado com sucesso.",
      });
    } catch (error: any) {
      if (error instanceof CheckoutValidationError || error instanceof PersonalizationFileError) {
        res.status(error.statusCode).json({
          success: false,
          error: error.message,
        });
        return;
      }
      console.error("[checkoutController.createOrder] Error creating order:", error);
      res.status(500).json({
        success: false,
        error: "Ocorreu um erro interno ao criar e validar o pedido.",
        details: error.message,
      });
    }
  },

  /**
   * POST /api/checkout/update-order
   * Updates an existing order in Firestore while enforcing delivery city, pickup slot, and surprise card integrity.
   */
  updateOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId: rawOrderRef, updateData } = req.body;
      if (!rawOrderRef || typeof rawOrderRef !== "string" || !updateData || typeof updateData !== "object") {
        res.status(400).json({ success: false, error: "ID do pedido ou dados de atualização ausentes." });
        return;
      }

      const existingSnap = await findOrderDocByReference(rawOrderRef);
      if (!existingSnap || !existingSnap.exists) {
        res.status(401).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso protegido. Abra pelo link exclusivo do seu pedido ou confirme sua titularidade para continuar.",
        });
        return;
      }

      const orderId = existingSnap.id;
      const orderRef = existingSnap.ref;
      const existingData = existingSnap.data() as any;

      const access = await resolveOrderAccess(req, orderId, existingData, {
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

      const isCallerAdmin = access.role === "admin";
      const isOrderPaidOrCancelled =
        existingData.paymentStatus === "paid" ||
        existingData.status === "fully_paid" ||
        existingData.status === "cancelled" ||
        existingData.status === "cancelado";

      const storeConfig = await getStoreCheckoutConfig(existingData.companyId);
      const sanitizedPatch: Record<string, any> = { ...updateData };

      // Guard against client-side payment, pricing, credential, and stock tampering
      const protectedFields = [
        "id",
        "code",
        "companyId",
        "paymentStatus",
        "paidAmount",
        "remainingValue",
        "remainingAmount",
        "hasSignal",
        "signalValue",
        "paymentModality",
        "paymentMode",
        "total",
        "productsTotal",
        "subtotal",
        "discount",
        "mpPaymentId",
        "mpPreferenceId",
        "mpExternalReference",
        "mpInitPoint",
        "webhookLogs",
        "insumosDeducted",
        "stockReserved",
        "stockDeducted",
        "productionStage",
        "status",
        "source",
        "trackingToken",
        "trackingLinkCreatedAt",
        "checkoutToken",
        "checkoutTokenHash",
        "checkoutTokenCreatedAt",
        "idempotencyKey",
        "idempotencyKeyHash",
        "customerAuthUid",
        "customerId",
        "internalObservations",
        "estimatedProductionDays",
        "productionLeadTimeLabel",
        "productionLeadTimePending",
        "productionStartDate",
        "estimatedCompletionDate",
        "productionLeadTimeCustom",
        "pendingBalanceAmount",
        "pendingBalanceOrders",
        "consolidatedTotal",
        "pendingBalanceCustomerId",
        "pendingBalanceCustomerName",
        "pendingBalanceOwnershipConfirmed",
        "pendingBalanceSettlementStatus",
        "pendingBalanceSettledAt",
        "pendingBalanceSettledPaymentId",
        "settledPendingOrders",
        "settledByOrderId",
        "settledByOrderCode",
        "settledByMpPaymentId",
        "settledAt",
        "possibleLegacyMatchAlert",
        "reviewToken",
        "reviewLinkCreatedAt",
        "customerConfirmedAt",
        "customerConfirmedBy",
        "changeHistory",
      ];
      for (const field of protectedFields) {
        delete sanitizedPatch[field];
      }

      // Surprise Card draws are strictly centralized in POST /api/checkout/play-roulette
      if (!isCallerAdmin) {
        delete sanitizedPatch.roulettePrize;
        delete sanitizedPatch.roulettePlayed;
        delete sanitizedPatch.roulettePlayedAt;
        delete sanitizedPatch.giftInfo;
        delete sanitizedPatch.giftName;
      }

      // If financially locked (paid/cancelled), non-admins cannot mutate the order via update-order
      if (!isCallerAdmin && isOrderPaidOrCancelled) {
        res.status(409).json({
          success: false,
          error: "Este pedido já foi pago ou encerrado e não aceita alterações.",
        });
        return;
      }

      // Controlled customer quote approval/adjustment state transitions
      if (!isCallerAdmin) {
        if (sanitizedPatch.approvalStatus !== undefined) {
          if (
            sanitizedPatch.approvalStatus === "approved" ||
            sanitizedPatch.approvalStatus === "adjustments_requested"
          ) {
            // Allowed transition on unpaid order/quote
          } else {
            delete sanitizedPatch.approvalStatus;
          }
        }
        if (sanitizedPatch.currentVersion !== undefined) {
          if (sanitizedPatch.approvalStatus === "adjustments_requested") {
            sanitizedPatch.currentVersion = Math.max(1, Number(existingData.currentVersion || 1)) + 1;
          } else {
            delete sanitizedPatch.currentVersion;
          }
        }
      }

      const requestedOwnershipToken =
        typeof req.body?.ownershipVerificationToken === "string"
          ? req.body.ownershipVerificationToken.trim().slice(0, 1024)
          : "";

      // Enforce surprise card eligibility & anti-replay (uses central rule: paid for new orders, partial only for legacy)
      if (sanitizedPatch.roulettePrize || sanitizedPatch.roulettePlayed) {
        const eligible = isOrderEligibleForSurpriseCards({
          ...existingData,
          roulettePlayed: false,
          roulettePrize: undefined,
        });
        if (!eligible) {
          res.status(400).json({
            success: false,
            error: "Os Cards Surpresa são liberados apenas após pagamento aprovado em compras acima de R$ 500,00.",
          });
          return;
        }
        if (existingData.roulettePlayed && existingData.roulettePrize) {
          res.status(200).json({
            success: true,
            orderId,
            roulettePrize: existingData.roulettePrize,
            message: "Brinde já registrado anteriormente.",
          });
          return;
        }
        sanitizedPatch.roulettePlayed = true;
        if (sanitizedPatch.roulettePrize) {
          sanitizedPatch.giftInfo = sanitizedPatch.roulettePrize;
          sanitizedPatch.giftName = sanitizedPatch.roulettePrize;
        }
      }

      // Validate delivery / pickup changes if deliveryType or city/slot is in updateData
      const nextDeliveryType = sanitizedPatch.deliveryType ?? existingData.deliveryType;
      const isPickup = nextDeliveryType === "retirada" || nextDeliveryType === "pickup";

      if (sanitizedPatch.deliveryType !== undefined || sanitizedPatch.customerCity !== undefined || sanitizedPatch.retiradaDate !== undefined || sanitizedPatch.retiradaTime !== undefined) {
        if (isPickup) {
          const nextDate = sanitizedPatch.retiradaDate ?? existingData.retiradaDate ?? "";
          const nextTime = sanitizedPatch.retiradaTime ?? existingData.retiradaTime ?? "";
          const pickupValidation = validatePickupSelection(nextDate, nextTime);
          if (!pickupValidation.valid) {
            res.status(400).json({
              success: false,
              error: pickupValidation.error || "Selecione uma data válida e um horário entre 18:00 e 21:00 para retirada no ateliê.",
            });
            return;
          }
          const taken = await isPickupSlotTaken(nextDate, nextTime, orderId);
          if (taken) {
            res.status(409).json({
              success: false,
              error: "Este horário de retirada já está reservado. Escolha outro horário disponível.",
            });
            return;
          }
          sanitizedPatch.deliveryDate = nextDate;
          sanitizedPatch.deliveryType = "retirada";
          sanitizedPatch.shippingCost = 0;
          sanitizedPatch.pickupFee = pickupValidation.pickupFee;
          sanitizedPatch.pickupHolidayName = pickupValidation.holidayName || "";
          sanitizedPatch.address = `Retirada no ateliê - ${nextDate} às ${nextTime}`;
          sanitizedPatch.customerAddress = `Retirada no ateliê - ${nextDate} às ${nextTime}`;
        } else {
          const nextCity = sanitizedPatch.customerCity ?? existingData.customerCity ?? "";
          if (existingData.source !== "admin" && !isCityAllowedForDelivery(nextCity, storeConfig.storeCity)) {
            res.status(400).json({
              success: false,
              error: `Entrega local disponível apenas para ${storeConfig.storeCity}/${storeConfig.storeState}. Para outras localidades, selecione Retirada agendada.`,
            });
            return;
          }
          sanitizedPatch.deliveryType = "delivery";
          if (!isCallerAdmin) {
            sanitizedPatch.shippingCost =
              existingData.source === "admin" && Number(existingData.shippingCost) > 0
                ? Number(existingData.shippingCost)
                : storeConfig.deliveryFee;
          }
          sanitizedPatch.retiradaDate = "";
          sanitizedPatch.retiradaTime = "";
          sanitizedPatch.pickupFee = 0;
          sanitizedPatch.pickupHolidayName = "";
        }
      }

      // Recalculate totals server-side if items, discount, shipping, pickupFee, or deliveryType changed
      if (
        sanitizedPatch.items !== undefined ||
        sanitizedPatch.shippingCost !== undefined ||
        sanitizedPatch.pickupFee !== undefined ||
        sanitizedPatch.discount !== undefined ||
        sanitizedPatch.deliveryType !== undefined
      ) {
        const itemsToCalc = sanitizedPatch.items ?? existingData.items ?? [];
        const shipToCalc =
          sanitizedPatch.shippingCost !== undefined
            ? Number(sanitizedPatch.shippingCost)
            : Number(existingData.shippingCost || 0);
        const pickupFeeToCalc =
          sanitizedPatch.pickupFee !== undefined
            ? Number(sanitizedPatch.pickupFee)
            : Number(existingData.pickupFee || 0);
        const discToCalc =
          sanitizedPatch.discount !== undefined
            ? Number(sanitizedPatch.discount)
            : Number(existingData.discount || 0);

        const recalculated = await validateAndRecalculateOrder(
          itemsToCalc,
          Boolean(existingData.isWholesale),
          shipToCalc,
          discToCalc,
          pickupFeeToCalc,
          {
            enforceStock:
              existingData?.stockControl?.state !== "reserved" &&
              existingData?.insumosDeducted !== true,
          }
        );
        sanitizedPatch.items = recalculated.items;
        sanitizedPatch.productsTotal = recalculated.subtotal;
        sanitizedPatch.subtotal = recalculated.subtotal;
        sanitizedPatch.discount = recalculated.discount;
        sanitizedPatch.shippingCost = recalculated.shippingCost;
        sanitizedPatch.pickupFee = recalculated.pickupFee;
        sanitizedPatch.total = recalculated.total;
        sanitizedPatch.estimatedProductionDays = recalculated.leadTime.days;
        sanitizedPatch.productionLeadTimeLabel = recalculated.leadTime.label;
        sanitizedPatch.productionLeadTimePending = recalculated.leadTime.isPending;

        if (recalculated.total !== Number(existingData.total || 0) && existingData.paymentStatus !== "paid") {
          const prevPrefs = Array.isArray(existingData.mpPreviousPreferences) ? [...existingData.mpPreviousPreferences] : [];
          if (existingData.mpPreferenceId) {
            prevPrefs.push({
              preferenceId: existingData.mpPreferenceId,
              amount: existingData.mpPreferenceAmount || existingData.total,
              createdAt: existingData.mpPreferenceCreatedAt || new Date().toISOString(),
              invalidatedAt: new Date().toISOString(),
              reason: "order_total_changed",
            });
          }
          sanitizedPatch.mpPreviousPreferences = prevPrefs;
          sanitizedPatch.mpPreferenceId = null;
          sanitizedPatch.mpInitPoint = null;
          sanitizedPatch.mpPaymentId = null;
          sanitizedPatch.paymentStatus = "pending";
        }

        if (isPickup && existingData.source !== "admin") {
          const nextDate = sanitizedPatch.retiradaDate ?? existingData.retiradaDate ?? "";
          const nextTime = sanitizedPatch.retiradaTime ?? existingData.retiradaTime ?? "";
          const allowSameHistoricalDate = Boolean(
            nextDate && nextDate === existingData.retiradaDate
          );
          if (!allowSameHistoricalDate) {
            const minPickupDate = getMinPickupDateFromLeadTime(
              getTodayBrazilISODate(),
              recalculated.leadTime.minSchedulingDays
            );
            const leadTimePickupCheck = validatePickupSelection(nextDate, nextTime, {
              minPickupDate,
            });
            if (!leadTimePickupCheck.valid) {
              res.status(400).json({
                success: false,
                error: leadTimePickupCheck.error || "A retirada não pode ser agendada antes da conclusão da produção.",
              });
              return;
            }
          }
        }

        if (existingData.paymentStatus !== "paid" && existingData.paymentStatus !== "partial") {
          sanitizedPatch.remainingValue = recalculated.total;
          sanitizedPatch.remainingAmount = recalculated.total;
        }
      }

      let persFileIdsToBind: string[] = [];
      if (sanitizedPatch.items !== undefined) {
        const isCallerAdmin = await isRequestVerifiedAdmin(req);
        const callerSessionId =
          req.get("x-personalization-session")?.trim() ||
          (typeof req.body?.personalizationSessionId === "string"
            ? req.body.personalizationSessionId.trim()
            : "");
        const validatedPers = await validateAndPrepareOrderPersonalizationFiles({
          items: sanitizedPatch.items,
          sessionId: callerSessionId,
          orderId,
          allowExistingOrderId: orderId,
          isAdmin: isCallerAdmin,
        });
        sanitizedPatch.items = validatedPers.normalizedItems;
        persFileIdsToBind = validatedPers.bindFileIds;
      }

      // Re-evaluate customer pending balances authoritatively whenever identity or total changes on an unpaid order
      const identityOrTotalTouched =
        sanitizedPatch.customerCpfCnpj !== undefined ||
        sanitizedPatch.customerName !== undefined ||
        sanitizedPatch.contact !== undefined ||
        sanitizedPatch.total !== undefined ||
        requestedOwnershipToken.length > 0;

      if (
        identityOrTotalTouched &&
        existingData.paymentStatus !== "paid" &&
        existingData.paymentStatus !== "partial"
      ) {
        const nextCpf = sanitizedPatch.customerCpfCnpj ?? existingData.customerCpfCnpj ?? "";
        const nextName = sanitizedPatch.customerName ?? existingData.customerName ?? "";
        const nextContact = sanitizedPatch.contact ?? existingData.contact ?? "";
        const nextOrderTotal = Number(sanitizedPatch.total ?? existingData.total ?? 0);
        const boundCustomerId =
          typeof existingData.customerId === "string" && existingData.customerId.trim()
            ? existingData.customerId.trim()
            : null;
        const verifiedCallerForUpdate = await extractVerifiedFirebaseCaller(req);

        // Prevent non-admins from switching CPF/CNPJ on an order already linked to a specific customerId
        const existingCpfDigits = normalizeCpfCnpjDigits(existingData.customerCpfCnpj);
        const nextCpfDigits = normalizeCpfCnpjDigits(nextCpf);
        if (
          !isCallerAdmin &&
          boundCustomerId &&
          existingCpfDigits &&
          nextCpfDigits &&
          existingCpfDigits !== nextCpfDigits
        ) {
          res.status(403).json({
            success: false,
            code: "BOUND_CUSTOMER_IMMUTABLE",
            error:
              "Este pedido já está vinculado a uma unidade cadastrada. Para alterar o CPF/CNPJ ou o departamento, solicite ao ateliê.",
          });
          return;
        }

        let pendingLookup = await resolveCustomerPendingBalancesFromDb({
          cpfCnpj: nextCpf,
          name: nextName,
          contact: nextContact,
          currentOrderId: orderId,
          currentOrderCode: existingData.code || orderId,
          strongOwnershipVerified: false,
          trustedCustomerId: boundCustomerId,
          verifiedCaller: verifiedCallerForUpdate,
        });

        if (pendingLookup.hasPendingBalances) {
          const isCallerAdminForPending = await isRequestVerifiedAdmin(req);
          const alreadyVerifiedSameCustomer =
            existingData.pendingBalanceOwnershipConfirmed === true &&
            existingCpfDigits === nextCpfDigits &&
            (!boundCustomerId || existingData.pendingBalanceCustomerId === boundCustomerId);

          const strongProof = alreadyVerifiedSameCustomer
            ? { verified: true }
            : await verifyStrongOwnershipForRequest({
                req,
                cpfCnpj: nextCpf,
                ownershipVerificationToken: requestedOwnershipToken,
                registeredEmails: pendingLookup.registeredEmails || [],
                registeredAuthUids: pendingLookup.registeredAuthUids || [],
                matchedCustomerId: pendingLookup.matchedCustomerId,
              });

          if (!strongProof.verified && !isCallerAdminForPending) {
            res.status(403).json({
              success: false,
              code: "OWNERSHIP_VERIFICATION_REQUIRED",
              error:
                "Confirme sua titularidade (pela conta autenticada vinculada ou código/link enviado ao contato previamente cadastrado) antes de prosseguir com pendências em aberto.",
            });
            return;
          }

          pendingLookup = await resolveCustomerPendingBalancesFromDb({
            cpfCnpj: nextCpf,
            name: nextName,
            contact: nextContact,
            currentOrderId: orderId,
            currentOrderCode: existingData.code || orderId,
            strongOwnershipVerified: true,
            trustedCustomerId: boundCustomerId || pendingLookup.matchedCustomerId || null,
            verifiedCaller: verifiedCallerForUpdate,
          });
        }

        const nextPendingAmount =
          pendingLookup.status === "confirmed_with_pending" && pendingLookup.ownershipConfirmed
            ? pendingLookup.pendingTotalAmount
            : 0;
        const nextPendingOrders =
          pendingLookup.status === "confirmed_with_pending" && pendingLookup.ownershipConfirmed
            ? pendingLookup.pendingOrders
            : [];

        sanitizedPatch.pendingBalanceAmount = nextPendingAmount;
        sanitizedPatch.pendingBalanceOrders = nextPendingOrders;
        sanitizedPatch.consolidatedTotal = roundCurrency2(nextOrderTotal + nextPendingAmount);
        sanitizedPatch.pendingBalanceOwnershipConfirmed = pendingLookup.ownershipConfirmed;
        sanitizedPatch.pendingBalanceSettlementStatus = nextPendingAmount > 0 ? "pending" : "none";
        if (pendingLookup.matchedCustomerId) {
          sanitizedPatch.pendingBalanceCustomerId = pendingLookup.matchedCustomerId;
        }
        if (pendingLookup.matchedCustomerName) {
          sanitizedPatch.pendingBalanceCustomerName = pendingLookup.matchedCustomerName;
        }

        if (pendingLookup.possibleLegacyMatches.length > 0) {
          try {
            const legacyFlag = await persistLegacyMatchReviewAlert({
              companyId: existingData.companyId || OFFICIAL_COMPANY_ID,
              checkoutOrderId: orderId,
              checkoutOrderCode: existingData.code || orderId,
              checkoutCustomerName: String(nextName).trim(),
              checkoutCustomerCpfCnpj: String(nextCpf).trim(),
              checkoutCustomerPhone: String(nextContact).trim(),
              legacyMatches: pendingLookup.possibleLegacyMatches,
            });
            if (legacyFlag) {
              sanitizedPatch.possibleLegacyMatchAlert = legacyFlag;
            }
          } catch (alertErr) {
            console.warn("[checkoutController.updateOrder] Non-blocking legacy alert error:", alertErr);
          }
        }
      }

      await orderRef.update({ ...sanitizedPatch, updatedAt: new Date() });
      if (persFileIdsToBind.length > 0) {
        await bindPersonalizationFilesToOrder(persFileIdsToBind, orderId);
      }

      res.status(200).json({
        success: true,
        orderId,
        order: sanitizeOrderForRole(orderId, { ...existingData, ...sanitizedPatch }, access.role),
        message: "Pedido atualizado.",
      });
    } catch (error: any) {
      if (error instanceof CheckoutValidationError || error instanceof PersonalizationFileError) {
        res.status(error.statusCode).json({ success: false, error: error.message });
        return;
      }
      console.error("[checkoutController.updateOrder] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao atualizar pedido." });
    }
  },

  /**
   * POST /api/admin/orders/:id/checkout-link
   * Protected by requireAdminAuth.
   * Generates/rotates a cryptographic checkoutToken and returns shareable checkout links.
   */
  getOrCreateAdminCheckoutLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawId = String(req.params.id || "").trim();
      const orderDoc = await findOrderDocByReference(rawId);
      if (!orderDoc || !orderDoc.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }
      const issued = await issueRecoveryCredentialsForScope(orderDoc, "checkout");
      if (!issued.ok) {
        res.status((issued as any).statusCode || 400).json({ success: false, error: (issued as any).error });
        return;
      }
      const origin = resolveServerPublicOrigin(req);
      res.status(200).json({
        success: true,
        orderId: issued.orderId,
        code: issued.code,
        checkoutToken: issued.checkoutToken,
        checkoutPath: issued.checkoutPath,
        checkoutUrl: `${origin}${issued.checkoutPath}`,
      });
    } catch (error: any) {
      console.error("[checkoutController.getOrCreateAdminCheckoutLink] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao gerar link de checkout do pedido." });
    }
  },

  /**
   * POST /api/checkout/recovery/request-challenge
   */
  requestCheckoutRecovery: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, cpfCnpj, channel } = req.body || {};
      const resolvedChannel: OwnershipChallengeChannel =
        channel === "email" ? "email" : "whatsapp";
      const result = await requestOrderLinkRecovery({
        req,
        orderCodeOrId: String(orderId || ""),
        cpfCnpj: String(cpfCnpj || ""),
        channel: resolvedChannel,
        scope: "checkout",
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
      console.error("[checkoutController.requestCheckoutRecovery] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao solicitar recuperação do checkout." });
    }
  },

  /**
   * POST /api/checkout/recovery/verify-code
   */
  verifyCheckoutRecoveryCode: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, challengeId, code, cpfCnpj } = req.body || {};
      const result = await completeOrderLinkRecoveryWithCode({
        req,
        orderCodeOrId: String(orderId || ""),
        challengeId: String(challengeId || ""),
        code: String(code || ""),
        cpfCnpj: String(cpfCnpj || ""),
        scope: "checkout",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[checkoutController.verifyCheckoutRecoveryCode] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao validar código de recuperação." });
    }
  },

  /**
   * POST /api/checkout/recovery/poll
   */
  pollCheckoutRecovery: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, challengeId, pollSecret, cpfCnpj } = req.body || {};
      const result = await pollOrderLinkRecovery({
        orderCodeOrId: String(orderId || ""),
        challengeId: String(challengeId || ""),
        pollSecret: String(pollSecret || ""),
        cpfCnpj: String(cpfCnpj || ""),
        scope: "checkout",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[checkoutController.pollCheckoutRecovery] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar verificação do checkout." });
    }
  },

  /**
   * POST /api/checkout/recovery/session
   */
  recoverCheckoutWithSession: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.body || {};
      const result = await recoverOrderLinkByFirebaseSession({
        req,
        orderCodeOrId: String(orderId || ""),
        scope: "checkout",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[checkoutController.recoverCheckoutWithSession] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao recuperar checkout pela conta autenticada." });
    }
  },

  /**
   * POST /api/checkout/play-roulette
   * Centralizes Surprise Card draw exclusively on the backend with strict payment, ownership, and concurrency checks.
   */
  playRoulette: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId: rawOrderRef } = req.body || {};
      if (!rawOrderRef || typeof rawOrderRef !== "string" || !rawOrderRef.trim()) {
        res.status(400).json({ success: false, error: "ID ou código do pedido ausente." });
        return;
      }

      const existingSnap = await findOrderDocByReference(rawOrderRef.trim());
      if (!existingSnap || !existingSnap.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const orderId = existingSnap.id;
      const orderRef = existingSnap.ref;
      const existingData = existingSnap.data() as any;

      // 1. Validate order access (ownership / admin / checkout token)
      const access = await resolveOrderAccess(req, orderId, existingData, {
        allowCheckoutToken: true,
      });
      if (!access.authorized || !access.role) {
        res.status(403).json({
          success: false,
          code: "CHECKOUT_AUTH_REQUIRED",
          error: "Acesso não autorizado para sortear o brinde deste pedido.",
        });
        return;
      }

      // 2. Validate eligibility: strictly full payment ONLY, and total > 500.00
      const orderTotal = Number(existingData.total || 0);
      const isFullyPaid =
        existingData.paymentStatus === "paid" ||
        existingData.status === "fully_paid";

      if (orderTotal <= 500.00 || !isFullyPaid) {
        res.status(400).json({
          success: false,
          error: "Os Cards Surpresa estão disponíveis apenas para pedidos integralmente pagos com valor final superior a R$ 500,00.",
        });
        return;
      }

      // 3. Firestore transaction to guarantee single draw per order even under concurrent requests
      let selectedPrizeName = "";
      await dbAdmin.runTransaction(async (transaction) => {
        const freshSnap = await transaction.get(orderRef);
        if (!freshSnap.exists) {
          throw new Error("Pedido não encontrado na transação.");
        }
        const freshData = freshSnap.data() as any;

        // If already played/redeemed, return existing prize idempotently (preserves history)
        if (freshData.roulettePlayed && freshData.roulettePrize) {
          selectedPrizeName = freshData.roulettePrize;
          return;
        }

        // Re-verify strict full-payment eligibility against fresh transactional state
        const freshTotal = Number(freshData.total || 0);
        const freshIsFullyPaid =
          freshData.paymentStatus === "paid" ||
          freshData.status === "fully_paid";
        if (freshTotal <= 500.00 || !freshIsFullyPaid) {
          const eligibilityErr = new Error(
            "Os Cards Surpresa estão disponíveis apenas para pedidos integralmente pagos com valor final superior a R$ 500,00."
          ) as Error & { statusCode?: number };
          eligibilityErr.statusCode = 400;
          throw eligibilityErr;
        }

        // Fetch active prizes from Firestore settings
        const companyId = freshData.companyId || "madrinha";
        const settingsSnap = await transaction.get(dbAdmin.collection("settings").doc(companyId));
        const globalSettingsSnap = await transaction.get(dbAdmin.collection("settings").doc("global"));

        const settingsData = settingsSnap.exists ? settingsSnap.data() as any : {};
        const globalData = globalSettingsSnap.exists ? globalSettingsSnap.data() as any : {};

        const rawPrizes = Array.isArray(settingsData.roulette_prizes)
          ? settingsData.roulette_prizes
          : Array.isArray(globalData.roulette_prizes)
            ? globalData.roulette_prizes
            : [];

        const activePool = rawPrizes.filter(
          (p: any) => p && typeof p.name === "string" && p.name.trim() && p.active !== false
        );

        if (activePool.length === 0) {
          throw new Error("Nenhum brinde ativo cadastrado no sistema.");
        }

        // Cryptographically uniform selection on the backend
        const randomIndex = crypto.randomInt(activePool.length);
        selectedPrizeName = String(activePool[randomIndex].name).trim();

        const nowIso = new Date().toISOString();
        transaction.update(orderRef, {
          roulettePlayed: true,
          roulettePrize: selectedPrizeName,
          giftInfo: selectedPrizeName,
          giftName: selectedPrizeName,
          roulettePlayedAt: nowIso,
          updatedAt: new Date(),
        });
      });

      res.status(200).json({
        success: true,
        roulettePrize: selectedPrizeName,
        message: "Brinde sorteado com sucesso pelo servidor.",
      });
    } catch (error: any) {
      const statusCode = Number(error?.statusCode) === 400 ? 400 : 500;
      if (statusCode >= 500) {
        console.error("[checkoutController.playRoulette] Error:", error);
      }
      res.status(statusCode).json({
        success: false,
        error: error.message || "Erro interno ao sortear Card Surpresa.",
      });
    }
  },
};
