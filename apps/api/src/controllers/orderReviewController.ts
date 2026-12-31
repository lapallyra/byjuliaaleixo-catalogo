import crypto from "node:crypto";
import type { Request, Response } from "express";
import {
  classifyFirebaseAdminError,
  getFirebaseAdminDiagnosticSummary,
  isSafeFirestoreDocId,
} from "../config/firebaseAdmin.js";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import type { CheckoutAddon, Order, OrderChangeLogEntry, SelectedOrderAddon } from "@lapallyra/contracts";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import { resolveServerPublicOrigin } from "@lapallyra/domain-rules";
import {
  appendOrderChangeHistory,
  buildOrderReviewPath,
  buildOrderReviewWhatsappMessage,
  buildOrderReviewWhatsappUrl,
  computeOrderChangeEntries,
  createInitialOrderChangeEntry,
  isOrderFinanciallyLocked,
  isValidReviewCode,
  isValidReviewToken,
  normalizeReviewToken,
} from "@lapallyra/domain-rules";
import { buildTrackingPath } from "@lapallyra/domain-rules";
import { resolvePublicOrderObservations } from "@lapallyra/domain-rules";
import { getStoreCheckoutConfig } from "../utils/orderPaymentRules.js";
import {
  isCityAllowedForDelivery,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
} from "@lapallyra/domain-rules";
import {
  getTodayBrazilISODate,
  validatePickupSelection,
} from "@lapallyra/domain-rules";
import {
  addProductionBusinessDaysISO,
  calculateOrderProductionLeadTime,
  getMinPickupDateFromLeadTime,
} from "@lapallyra/domain-rules";
import {
  buildSelectedAddonSnapshot,
  isStructuredSelectedAddon,
  roundCurrency,
} from "@lapallyra/domain-rules";
import {
  getProductMinPurchaseQty,
  getWholesalePersonalizationConfig,
  normalizePersonalizationList,
  validateItemPersonalizationList,
} from "@lapallyra/domain-rules";
import {
  computeOrderVariationRequirements,
  formatSelectedVariationString,
  resolveVariationSelectionContext,
  validateAggregateVariationStock,
} from "@lapallyra/domain-rules";
import {
  isServiceProduct,
  normalizeServicePersonalizationGroups,
  resolveServiceItemPricing,
} from "@lapallyra/domain-rules";
import {
  onlyDigits,
  validateCpfOrCnpj,
} from "@lapallyra/domain-rules";
import { formatCPFOrCNPJ, formatPhone } from "@lapallyra/domain-rules";
import { formatCep } from "@lapallyra/domain-rules";
import {
  persistLegacyMatchReviewAlert,
  resolveCustomerPendingBalancesFromDb,
} from "../services/pendingBalanceService.js";
import { roundCurrency2 } from "@lapallyra/domain-rules";

const COLLECTION_ORDERS = "orders";
const COLLECTION_CUSTOMERS = "customers";
const COLLECTION_PRODUCTS = "products";
const COLLECTION_ADDONS = "addons";

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_GET = 60;
const RATE_MAX_MUTATE = 25;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const VALID_UFS = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA",
  "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
  "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

function isRateLimited(req: Request, bucket: "get" | "mutate", maxReq: number): boolean {
  const ipHash = crypto
    .createHash("sha256")
    .update(`order-review:${bucket}:${req.ip || "unknown"}`)
    .digest("hex")
    .slice(0, 16);
  const now = Date.now();
  if (rateBuckets.size > 4000) {
    for (const [key, entry] of rateBuckets.entries()) {
      if (now > entry.resetAt) rateBuckets.delete(key);
    }
  }
  const current = rateBuckets.get(ipHash);
  if (!current || now > current.resetAt) {
    rateBuckets.set(ipHash, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > maxReq;
}

export function reviewTokensMatchSafely(expected: string, provided: string): boolean {
  const normExpected = normalizeReviewToken(expected);
  const normProvided = normalizeReviewToken(provided);
  if (!isValidReviewToken(normExpected) || !isValidReviewToken(normProvided)) {
    return false;
  }
  const bufA = Buffer.from(normExpected, "utf8");
  const bufB = Buffer.from(normProvided, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function findOrderDocByCodeOrId(
  identifier: string
): Promise<FirebaseFirestore.DocumentSnapshot | null> {
  const cleanId = String(identifier || "").trim();
  if (!cleanId || cleanId.length > 120) return null;

  const upperCode = cleanId.toUpperCase();
  if (isSafeFirestoreDocId(upperCode)) {
    const directUpper = await dbAdmin.collection(COLLECTION_ORDERS).doc(upperCode).get();
    if (directUpper.exists) return directUpper;
  }

  if (cleanId !== upperCode && isSafeFirestoreDocId(cleanId)) {
    const directExact = await dbAdmin.collection(COLLECTION_ORDERS).doc(cleanId).get();
    if (directExact.exists) return directExact;
  }

  const byCode = await dbAdmin
    .collection(COLLECTION_ORDERS)
    .where("code", "==", upperCode)
    .limit(1)
    .get();
  if (!byCode.empty) return byCode.docs[0];

  return null;
}

async function isPickupSlotTaken(
  retiradaDate: string,
  retiradaTime: string,
  excludeOrderId?: string
): Promise<boolean> {
  if (!retiradaDate || !retiradaTime) return false;
  const snap = await dbAdmin
    .collection(COLLECTION_ORDERS)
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

function cleanStr(val: unknown, maxLen: number): string {
  if (typeof val !== "string") return "";
  return val.replace(/[\0\r\t]+/g, " ").trim().slice(0, maxLen);
}

function normalizeAddonIdSet(addons: unknown): string {
  if (!Array.isArray(addons)) return "";
  return addons
    .map((a: any) => String(a?.addonId || a?.id || a?.name || "").trim())
    .filter(Boolean)
    .sort()
    .join("|");
}

function normalizeVariationFingerprint(item: any): string {
  if (item?.selectedVariations && typeof item.selectedVariations === "object") {
    const pairs = Object.entries(item.selectedVariations)
      .map(([k, v]) => [String(k).trim().toLowerCase(), String(v || "").trim().toLowerCase()] as const)
      .filter(([k, v]) => Boolean(k) && Boolean(v))
      .sort(([a], [b]) => a.localeCompare(b));
    if (pairs.length > 0) {
      return pairs.map(([k, v]) => `${k}:${v}`).join("|");
    }
  }
  const raw = String(item?.selectedVariation || "").trim().toLowerCase();
  if (!raw) return "";
  return raw
    .split(/\s*[|,]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .sort()
    .join("|");
}

/**
 * Pure helper detecting whether a customer payload attempts any financial modification
 * (items/quantities/addons or delivery fee change) on a paid order.
 */
export function detectFinancialChangeAttempt(
  existingOrder: Record<string, any>,
  proposedItems: any[] | undefined,
  proposedDeliveryType: string | undefined,
  recalculatedTotal?: number
): boolean {
  const existingItems = Array.isArray(existingOrder.items) ? existingOrder.items : [];
  if (Array.isArray(proposedItems)) {
    if (proposedItems.length !== existingItems.length) return true;
    for (let i = 0; i < existingItems.length; i++) {
      const prev = existingItems[i];
      const next = proposedItems[i];
      if (!prev || !next) return true;
      const prevProd = String(prev.productId || prev.id || "");
      const nextProd = String(next.productId || next.id || "");
      if (prevProd && nextProd && prevProd !== nextProd) return true;
      if (Number(prev.quantity || 1) !== Number(next.quantity || 1)) return true;
      if (normalizeAddonIdSet(prev.selectedAddons) !== normalizeAddonIdSet(next.selectedAddons)) {
        return true;
      }
      if (normalizeVariationFingerprint(prev) !== normalizeVariationFingerprint(next)) {
        return true;
      }
      if (isServiceProduct(prev)) {
        const prevGroups = normalizeServicePersonalizationGroups(prev.servicePersonalizationGroups);
        const nextGroups = normalizeServicePersonalizationGroups(next.servicePersonalizationGroups);
        if (prevGroups.length !== nextGroups.length) return true;
        for (let gIdx = 0; gIdx < prevGroups.length; gIdx++) {
          const pg = prevGroups[gIdx];
          const ng = nextGroups[gIdx];
          if (!pg || !ng) return true;
          if (Number(pg.quantity || 0) !== Number(ng.quantity || 0)) return true;
          const pAllocs = Array.isArray(pg.allocations) ? pg.allocations : [];
          const nAllocs = Array.isArray(ng.allocations) ? ng.allocations : [];
          if (pAllocs.length !== nAllocs.length) return true;
          for (let aIdx = 0; aIdx < pAllocs.length; aIdx++) {
            if (Number(pAllocs[aIdx]?.quantity || 0) !== Number(nAllocs[aIdx]?.quantity || 0)) {
              return true;
            }
            const pKey = JSON.stringify(pAllocs[aIdx]?.selectedVariations || {});
            const nKey = JSON.stringify(nAllocs[aIdx]?.selectedVariations || {});
            if (pKey !== nKey) return true;
          }
        }
      }
    }
  }

  if (
    proposedDeliveryType &&
    String(proposedDeliveryType).toLowerCase() !== String(existingOrder.deliveryType || "delivery").toLowerCase()
  ) {
    return true;
  }

  if (
    typeof recalculatedTotal === "number" &&
    Math.abs(recalculatedTotal - Number(existingOrder.total || 0)) >= 0.01
  ) {
    return true;
  }

  return false;
}

async function fetchStoreBrandingAndConfig(companyId?: string) {
  let checkoutCfg = {
    storeCity: "Querência do Norte",
    storeState: "PR",
    storeAddress: "Querência do Norte - PR",
    storeWhatsapp: "44 97400 2857",
    deliveryFee: 0,
  };
  try {
    const loaded = await getStoreCheckoutConfig(companyId);
    checkoutCfg = {
      storeCity: loaded.storeCity,
      storeState: loaded.storeState,
      storeAddress: loaded.storeAddress,
      storeWhatsapp: loaded.storeWhatsapp,
      deliveryFee: loaded.deliveryFee,
    };
  } catch (err) {
    console.warn("[orderReviewController] Non-fatal store checkout config warning:", {
      errorName: (err as any)?.name,
      errorCode: (err as any)?.code,
    });
  }
  let storeName = "Madrinha dos Personalizados";
  let storeLogo = "";
  try {
    let snap = await dbAdmin.collection("settings").doc("madrinha").get();
    if (!snap.exists) {
      snap = await dbAdmin.collection("settings").doc("pallyra").get();
    }
    if (snap.exists) {
      const d = snap.data() as Record<string, any>;
      storeName = String(d.store_name || d.storeName || d.name || storeName).trim();
      storeLogo = String(d.store_logo || d.logoUrl || d.logo || d.storeLogo || "").trim();
    }
  } catch {
    // non-fatal
  }

  return {
    storeName,
    storeLogo,
    storeCity: checkoutCfg.storeCity,
    storeState: checkoutCfg.storeState,
    storeAddress: checkoutCfg.storeAddress,
    storeWhatsapp: checkoutCfg.storeWhatsapp,
    deliveryFee: checkoutCfg.deliveryFee,
  };
}

/**
 * Loads sanitized catalog products & active addons relevant to the order's items
 * so the customer review page can display live prices/tiers/personalizations/addons safely.
 */
async function loadSanitizedOrderCatalogContext(items: any[]) {
  const safeItems = (Array.isArray(items) ? items : []).filter(
    (it) => it && typeof it === "object"
  );
  const productIds = Array.from(
    new Set(
      safeItems
        .map((it) =>
          String(
            it?.productId ||
              (typeof it?.id === "string"
                ? it.id.includes("__")
                  ? it.id.split("__")[0]
                  : it.id.split("_")[0]
                : it?.id) ||
              ""
          ).trim()
        )
        .filter((pid) => isSafeFirestoreDocId(pid))
    )
  );

  const catalogProducts: Record<string, any> = {};
  const addonIdSet = new Set<string>();

  for (const pid of productIds) {
    try {
      const snap = await dbAdmin.collection(COLLECTION_PRODUCTS).doc(pid).get();
      if (!snap.exists) continue;
      const p = snap.data() as Record<string, any>;
      const availAddons: string[] = Array.isArray(p.availableAddonIds)
        ? p.availableAddonIds
            .map((x: any) => String(x || "").trim())
            .filter((aid: string) => isSafeFirestoreDocId(aid))
        : [];
      availAddons.forEach((aid) => addonIdSet.add(aid));

      catalogProducts[pid] = {
        id: pid,
        product_name: p.product_name || "Produto",
        image: p.image || p.main_image || "",
        retail_price: Number(p.retail_price ?? p.current_price ?? 0),
        wholesale_price: Number(p.wholesale_price ?? 0),
        wholesale_min_qty: Number(p.wholesale_min_qty ?? 0),
        wholesaleTiers: Array.isArray(p.wholesaleTiers) ? p.wholesaleTiers : [],
        minPurchaseQty: getProductMinPurchaseQty(p as any),
        type: p.type || "fabricado",
        productionTime: p.productionTime,
        productionLeadTimeTiers: Array.isArray(p.productionLeadTimeTiers) ? p.productionLeadTimeTiers : [],
        personalizationSettings: Array.isArray(p.personalizationSettings) ? p.personalizationSettings : [],
        wholesalePersonalizationEnabled: Boolean(p.wholesalePersonalizationEnabled),
        wholesalePersonalizationCharLimit: p.wholesalePersonalizationCharLimit,
        variations: Array.isArray(p.variations) ? p.variations : [],
        variationStockMode: p.variationStockMode === "per_combination" ? "per_combination" : "per_option",
        variationCombinations: Array.isArray(p.variationCombinations) ? p.variationCombinations : [],
        availableAddonIds: availAddons,
      };
    } catch (err) {
      console.warn("[orderReviewController] Non-fatal product catalog lookup warning:", {
        errorName: (err as any)?.name,
        errorCode: (err as any)?.code,
      });
    }
  }

  // Also include addons already selected on the order so they remain visible
  for (const it of safeItems) {
    if (Array.isArray(it?.selectedAddons)) {
      for (const a of it.selectedAddons) {
        if (!a || typeof a !== "object") continue;
        const aid = String(a?.addonId || a?.id || "").trim();
        if (isSafeFirestoreDocId(aid)) addonIdSet.add(aid);
      }
    }
  }

  const availableAddons: Array<{
    id: string;
    name: string;
    description: string;
    price: number;
    chargeMode: CheckoutAddon["chargeMode"];
  }> = [];

  for (const aid of addonIdSet) {
    try {
      const snap = await dbAdmin.collection(COLLECTION_ADDONS).doc(aid).get();
      if (!snap.exists) continue;
      const data = snap.data() as Record<string, any>;
      if (data.active === false) continue;
      availableAddons.push({
        id: snap.id,
        name: String(data.name || "Adicional").trim(),
        description: String(data.description || "").trim(),
        price: Number(data.price ?? data.salePrice ?? 0),
        chargeMode: (data.chargeMode || "per_unit") as CheckoutAddon["chargeMode"],
      });
    } catch (err) {
      console.warn("[orderReviewController] Non-fatal addon lookup warning:", {
        errorName: (err as any)?.name,
        errorCode: (err as any)?.code,
      });
    }
  }

  return { catalogProducts, availableAddons };
}

/**
 * Recalculates items, addons, totals, and production lead time strictly server-side
 * using catalog prices & rules. Never trusts client-submitted prices or costs.
 */
async function recalculateOrderItemsServerSide(
  existingItems: any[],
  incomingItems: any[],
  shippingCost: number,
  discount: number,
  pickupFee: number,
  options?: { enforceStock?: boolean; ownReservedVariations?: any[] }
) {
  const enforceStock = options?.enforceStock !== false;
  let subtotal = 0;
  const validatedItems: any[] = [];
  const loadedProductsById = new Map<string, any>();

  for (let idx = 0; idx < incomingItems.length; idx++) {
    const incoming = incomingItems[idx] || {};
    const existingItem = existingItems[idx] || existingItems.find(
      (it) =>
        String(it?.productId || it?.id || "") ===
        String(incoming.productId || incoming.id || "")
    );

    const rawExistingId = typeof existingItem?.id === "string" ? existingItem.id : "";
    const rawIncomingId = typeof incoming.id === "string" ? incoming.id : "";
    const productId = String(
      existingItem?.productId ||
        incoming.productId ||
        (rawExistingId.includes("__") ? rawExistingId.split("__")[0] : rawExistingId.split("_")[0]) ||
        (rawIncomingId.includes("__") ? rawIncomingId.split("__")[0] : rawIncomingId.split("_")[0]) ||
        ""
    ).trim();

    const qty = Math.max(1, Math.min(9999, Math.floor(Number(incoming.quantity ?? existingItem?.quantity ?? 1) || 1)));

    // Default to original admin-set unit price ONLY if product doc no longer exists in catalog
    let officialBasePrice = Number(
      existingItem?.baseUnitPrice ?? existingItem?.current_price ?? existingItem?.retail_price ?? 0
    );
    let productName = String(existingItem?.product_name || incoming.product_name || "Produto").trim();
    let officialInsumos = existingItem?.insumos || [];
    let image = existingItem?.image || "";
    let linkedAddonIds = new Set<string>();
    let hasProdDoc = false;
    let appliedWholesaleTierLabel = "";
    let itemIsWholesaleApplied = false;
    let normalizedPersonalizationList = normalizePersonalizationList(
      incoming.personalizationList ?? existingItem?.personalizationList
    );
    let resolvedVariationText = cleanStr(
      incoming.selectedVariation ?? existingItem?.selectedVariation ?? "",
      400
    );
    let resolvedVariationsMap: Record<string, string> =
      incoming.selectedVariations && typeof incoming.selectedVariations === "object"
        ? incoming.selectedVariations
        : existingItem?.selectedVariations && typeof existingItem.selectedVariations === "object"
          ? existingItem.selectedVariations
          : {};
    let resolvedVariationDetails: any[] = Array.isArray(incoming.selectedVariationDetails)
      ? incoming.selectedVariationDetails
      : Array.isArray(existingItem?.selectedVariationDetails)
        ? existingItem.selectedVariationDetails
        : [];
    let resolvedVariationKey = cleanStr(
      incoming.variationKey ?? existingItem?.variationKey ?? "",
      240
    );
    let resolvedIsService = isServiceProduct(existingItem, incoming);
    const resolvedCustomerSuppliedName = cleanStr(
      incoming.customerSuppliedProductName ?? existingItem?.customerSuppliedProductName ?? "",
      160
    );
    const resolvedCustomerSuppliedDesc = cleanStr(
      incoming.customerSuppliedProductDescription ??
        existingItem?.customerSuppliedProductDescription ??
        "",
      600
    );
    let resolvedServiceGroups = resolvedIsService
      ? normalizeServicePersonalizationGroups(
          incoming.servicePersonalizationGroups ?? existingItem?.servicePersonalizationGroups
        )
      : [];
    let leadTimeSourceData: Record<string, any> = {
      id: productId,
      productId,
      product_name: productName,
      quantity: qty,
      type: existingItem?.type,
      productionTime: existingItem?.productionTime,
      productionLeadTimeTiers: existingItem?.productionLeadTimeTiers,
    };

    if (productId) {
      let prodData = loadedProductsById.get(productId);
      if (!prodData) {
        const prodSnap = await dbAdmin.collection(COLLECTION_PRODUCTS).doc(productId).get();
        if (prodSnap.exists) {
          prodData = { id: prodSnap.id, ...(prodSnap.data() as Record<string, any>) };
          loadedProductsById.set(productId, prodData);
        }
      }
      if (prodData) {
        hasProdDoc = true;
        productName = String(prodData.product_name || productName).trim();
        officialInsumos = prodData.insumos || officialInsumos;
        image = prodData.image || prodData.main_image || image;
        if (Array.isArray(prodData.availableAddonIds)) {
          linkedAddonIds = new Set(
            prodData.availableAddonIds.map((id: any) => String(id || "").trim()).filter(Boolean)
          );
        }

        const minPurchaseQty = getProductMinPurchaseQty(prodData as any);
        if (qty < minPurchaseQty) {
          throw Object.assign(
            new Error(`A quantidade mínima de compra para "${productName}" é ${minPurchaseQty} unidade(s).`),
            { statusCode: 400 }
          );
        }

        const persConfig = getWholesalePersonalizationConfig(prodData as any);
        normalizedPersonalizationList = normalizePersonalizationList(
          incoming.personalizationList ?? existingItem?.personalizationList,
          persConfig.charLimit
        );
        const listCheck = validateItemPersonalizationList(
          prodData as any,
          qty,
          normalizedPersonalizationList
        );
        if (!listCheck.isValid) {
          throw Object.assign(
            new Error(`${productName}: ${listCheck.error || "Personalização inválida."}`),
            { statusCode: 400 }
          );
        }

        resolvedIsService = isServiceProduct(prodData as any, existingItem || incoming);
        if (resolvedIsService) {
          resolvedServiceGroups = normalizeServicePersonalizationGroups(
            incoming.servicePersonalizationGroups ?? existingItem?.servicePersonalizationGroups
          );
          const srvPricing = resolveServiceItemPricing({
            product: prodData as any,
            quantity: qty,
            servicePersonalizationGroups: resolvedServiceGroups,
            selectedVariations:
              incoming.selectedVariations && typeof incoming.selectedVariations === "object"
                ? incoming.selectedVariations
                : existingItem?.selectedVariations,
            selectedVariationText:
              incoming.selectedVariation ?? existingItem?.selectedVariation ?? "",
            enforceSelection: true,
          });
          if (!srvPricing.baseContext.isAvailable) {
            throw Object.assign(
              new Error(`${productName}: ${srvPricing.baseContext.unavailableReason || "Variação indisponível."}`),
              { statusCode: 400 }
            );
          }

          officialBasePrice = srvPricing.unitPrice;
          appliedWholesaleTierLabel = srvPricing.baseContext.wholesaleTierLabel || "";
          itemIsWholesaleApplied = srvPricing.baseContext.isWholesaleTierApplied;
          resolvedVariationText = cleanStr(
            srvPricing.baseContext.selectedVariationText ||
              formatSelectedVariationString(prodData, srvPricing.baseContext.selectedVariations),
            400
          );
          resolvedVariationsMap = srvPricing.baseContext.selectedVariations;
          resolvedVariationDetails = srvPricing.baseContext.selectedVariationDetails;
          resolvedVariationKey = srvPricing.baseContext.variationKey;
        } else {
          const varCtx = resolveVariationSelectionContext({
            product: prodData as any,
            quantity: qty,
            selectedVariations:
              incoming.selectedVariations && typeof incoming.selectedVariations === "object"
                ? incoming.selectedVariations
                : existingItem?.selectedVariations,
            selectedVariationText:
              incoming.selectedVariation ?? existingItem?.selectedVariation ?? "",
            enforceSelection: true,
            enforceStock: false, // aggregate check below includes ownReservedVariations cleanly
          });
          if (!varCtx.isAvailable) {
            throw Object.assign(
              new Error(`${productName}: ${varCtx.unavailableReason || "Variação indisponível."}`),
              { statusCode: 400 }
            );
          }

          officialBasePrice = varCtx.unitPrice;
          appliedWholesaleTierLabel = varCtx.wholesaleTierLabel || "";
          itemIsWholesaleApplied = varCtx.isWholesaleTierApplied;
          resolvedVariationText = cleanStr(
            varCtx.selectedVariationText ||
              formatSelectedVariationString(prodData, varCtx.selectedVariations),
            400
          );
          resolvedVariationsMap = varCtx.selectedVariations;
          resolvedVariationDetails = varCtx.selectedVariationDetails;
          resolvedVariationKey = varCtx.variationKey;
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
      }
    }

    // Revalidate addons strictly from `addons` collection
    const validatedSelectedAddons: SelectedOrderAddon[] = [];
    const seenAddonIds = new Set<string>();
    const rawSelectedAddons = Array.isArray(incoming.selectedAddons)
      ? incoming.selectedAddons
      : Array.isArray(existingItem?.selectedAddons)
        ? existingItem.selectedAddons
        : [];

    for (const rawAddon of rawSelectedAddons) {
      const addonId = String(rawAddon?.addonId || rawAddon?.id || "").trim();
      if (!addonId || seenAddonIds.has(addonId)) continue;
      seenAddonIds.add(addonId);

      // Allow if linked to product OR already present on the original admin order
      const wasOnOriginalOrder = Array.isArray(existingItem?.selectedAddons) &&
        existingItem.selectedAddons.some((oa: any) => String(oa?.addonId || oa?.id || "").trim() === addonId);

      if (hasProdDoc && linkedAddonIds.size > 0 && !linkedAddonIds.has(addonId) && !wasOnOriginalOrder) {
        continue;
      }

      const addonSnap = await dbAdmin.collection(COLLECTION_ADDONS).doc(addonId).get();
      if (addonSnap.exists) {
        const addonDoc = { id: addonSnap.id, ...(addonSnap.data() as any) } as CheckoutAddon;
        if (addonDoc.active === false && !wasOnOriginalOrder) continue;
        const requestedAddonQty = Math.max(1, Math.floor(Number((rawAddon as any)?.quantity || 1)));
        validatedSelectedAddons.push(buildSelectedAddonSnapshot(addonDoc, requestedAddonQty, qty));
      } else if (wasOnOriginalOrder && isStructuredSelectedAddon(rawAddon)) {
        // Legacy addon already on order
        const origAddon = existingItem.selectedAddons.find(
          (oa: any) => String(oa?.addonId || oa?.id || "").trim() === addonId
        );
        if (origAddon) {
          const unitPrice = Number(origAddon.unitPrice ?? origAddon.price ?? 0);
          const chargeMode = origAddon.chargeMode === "per_item" ? "per_item" : "per_unit";
          const addonQty = Math.max(1, Math.floor(Number(origAddon.quantity || 1)));
          const totalAddonPrice =
            chargeMode === "per_item"
              ? roundCurrency(unitPrice * addonQty)
              : roundCurrency(unitPrice * addonQty * qty);
          validatedSelectedAddons.push({
            addonId,
            name: String(origAddon.name || "Adicional"),
            unitPrice,
            chargeMode,
            sourceType: origAddon.sourceType === "stock" ? "stock" : "service",
            quantity: addonQty,
            totalPrice: totalAddonPrice,
          });
        }
      }
    }

    // Sanitize personalization values map
    const nextPersonalizationValues: Record<string, string> = {};
    const rawPersValues =
      incoming.personalizationValues && typeof incoming.personalizationValues === "object"
        ? incoming.personalizationValues
        : existingItem?.personalizationValues && typeof existingItem.personalizationValues === "object"
          ? existingItem.personalizationValues
          : {};
    for (const [k, v] of Object.entries(rawPersValues)) {
      const safeKey = cleanStr(k, 80);
      const safeVal = cleanStr(String(v ?? ""), 500);
      if (safeKey) nextPersonalizationValues[safeKey] = safeVal;
    }

    const addonsTotal = roundCurrency(
      validatedSelectedAddons.reduce((sum, a) => sum + Number(a.totalPrice || 0), 0)
    );
    const totalItem = roundCurrency(officialBasePrice * qty + addonsTotal);
    subtotal = roundCurrency(subtotal + totalItem);

    validatedItems.push({
      ...(existingItem || {}),
      id: existingItem?.id || productId || `item_${idx}`,
      productId: productId || existingItem?.productId || existingItem?.id || `item_${idx}`,
      product_name: productName,
      image,
      quantity: qty,
      baseUnitPrice: officialBasePrice,
      retail_price: officialBasePrice,
      current_price: officialBasePrice,
      addonsTotal,
      totalItem,
      selectedAddons: validatedSelectedAddons,
      selectedVariation: resolvedVariationText,
      selectedVariations: resolvedVariationsMap,
      selectedVariationDetails: resolvedVariationDetails,
      variationKey: resolvedVariationKey,
      personalizationList: normalizedPersonalizationList,
      personalizationValues: nextPersonalizationValues,
      observations: cleanStr(incoming.observations ?? existingItem?.observations ?? "", 500),
      appliedWholesaleTierLabel,
      insumos: officialInsumos,
      ...(resolvedIsService
        ? {
            type: "servico" as const,
            isCustomerSuppliedService: true,
            customerSuppliedProductName: resolvedCustomerSuppliedName,
            customerSuppliedProductDescription: resolvedCustomerSuppliedDesc,
            servicePersonalizationGroups: resolvedServiceGroups,
          }
        : {}),
      _leadTimeSource: leadTimeSourceData,
      _isWholesaleApplied: itemIsWholesaleApplied,
    });
  }

  if (enforceStock && loadedProductsById.size > 0) {
    const varReqs = computeOrderVariationRequirements(
      validatedItems,
      Array.from(loadedProductsById.values())
    );
    const stockCheck = validateAggregateVariationStock({
      requirements: varReqs,
      productsById: loadedProductsById,
      ownReserved: Array.isArray(options?.ownReservedVariations)
        ? options!.ownReservedVariations
        : [],
    });
    if (!stockCheck.valid) {
      throw Object.assign(
        new Error(stockCheck.error || "Estoque insuficiente para a variação selecionada."),
        { statusCode: 400 }
      );
    }
  }

  const leadTime = calculateOrderProductionLeadTime(
    validatedItems.map((it) => it._leadTimeSource)
  );
  const isWholesale = validatedItems.some((it) => Boolean(it._isWholesaleApplied));
  const cleanItems = validatedItems.map(({ _leadTimeSource, _isWholesaleApplied, ...rest }) => rest);

  const safeShipping = Math.max(0, roundCurrency(Number(shippingCost) || 0));
  const safePickupFee = Math.max(0, roundCurrency(Number(pickupFee) || 0));
  const safeDiscount = Math.max(0, roundCurrency(Number(discount) || 0));
  const total = Math.max(0, roundCurrency(subtotal + safeShipping + safePickupFee - safeDiscount));

  return {
    items: cleanItems,
    subtotal,
    shippingCost: safeShipping,
    pickupFee: safePickupFee,
    discount: safeDiscount,
    total,
    leadTime,
    isWholesale,
  };
}

/**
 * Produces strictly sanitized public view of an order for the customer review page.
 * NEVER exposes internal costs, profit margins, supplier data, or admin-only notes.
 */
export function buildSanitizedReviewPayload(
  orderId: string,
  orderData: Record<string, any>,
  store: Awaited<ReturnType<typeof fetchStoreBrandingAndConfig>>,
  catalogContext: { catalogProducts: Record<string, any>; availableAddons: any[] },
  pendingInfo?: {
    pendingBalanceAmount: number;
    pendingBalanceOrders: any[];
    ownershipConfirmed: boolean;
  }
) {
  const code = String(orderData.code || orderId).trim().toUpperCase();
  const paidAmount = resolveOrderPaidAmount(orderData);
  const total = Number(orderData.total || 0);
  const remainingValue = resolveOrderRemainingAmount(orderData);
  const locked = isOrderFinanciallyLocked(orderData);
  const pendingAmount = locked ? 0 : Number(pendingInfo?.pendingBalanceAmount ?? orderData.pendingBalanceAmount ?? 0);
  const pendingOrders = locked
    ? []
    : Array.isArray(pendingInfo?.pendingBalanceOrders)
      ? pendingInfo!.pendingBalanceOrders
      : Array.isArray(orderData.pendingBalanceOrders)
        ? orderData.pendingBalanceOrders
        : [];
  const consolidatedTotal = locked ? total : roundCurrency2(total + pendingAmount);

  const trackingToken = typeof orderData.trackingToken === "string" ? orderData.trackingToken.trim() : "";

  return {
    order: {
      id: orderId,
      code,
      status: orderData.status || "novo pedido",
      approvalStatus: orderData.approvalStatus || "pending",
      currentVersion: Number(orderData.currentVersion || 1),
      customerConfirmedAt: orderData.customerConfirmedAt || "",
      customerName: orderData.customerName || "",
      customerCpfCnpj: orderData.customerCpfCnpj || "",
      contact: orderData.contact || "",
      customerEmail: orderData.customerEmail || "",
      deliveryType: orderData.deliveryType || "delivery",
      address: orderData.address || "",
      customerCep: orderData.customerCep || "",
      customerStreet: orderData.customerStreet || "",
      customerNumber: orderData.customerNumber || "",
      customerComplement: orderData.customerComplement || "",
      customerNeighborhood: orderData.customerNeighborhood || "",
      customerCity: orderData.customerCity || "",
      customerState: orderData.customerState || "",
      retiradaDate: orderData.retiradaDate || "",
      retiradaTime: orderData.retiradaTime || "",
      deliveryDate: orderData.deliveryDate || "",
      estimatedProductionDays: orderData.estimatedProductionDays ?? null,
      productionLeadTimeLabel: orderData.productionLeadTimeLabel || "Prazo de produção a confirmar",
      productionLeadTimePending: Boolean(orderData.productionLeadTimePending),
      observations: resolvePublicOrderObservations(orderData),
      customizationName: orderData.customizationName || "",
      customizationTheme: orderData.customizationTheme || "",
      customizationColors: orderData.customizationColors || "",
      customizationArtText: orderData.customizationArtText || "",
      customizationEventDate: orderData.customizationEventDate || "",
      customizationNotes: orderData.customizationNotes || "",
      items: Array.isArray(orderData.items)
        ? orderData.items
            .filter((it: any) => it && typeof it === "object")
            .map((it: any) => {
            const catProd = catalogContext.catalogProducts?.[it.productId || it.id];
            const isSvc = isServiceProduct(it, catProd);
            return {
              id: it.id || it.productId,
              productId: it.productId || it.id,
              product_name: it.product_name || "Produto",
              type: isSvc ? "servico" : it.type || catProd?.type,
              isCustomerSuppliedService: isSvc,
              ...(isSvc
                ? {
                    customerSuppliedProductName: it.customerSuppliedProductName || "",
                    customerSuppliedProductDescription: it.customerSuppliedProductDescription || "",
                    servicePersonalizationGroups: normalizeServicePersonalizationGroups(
                      it.servicePersonalizationGroups
                    ),
                  }
                : {}),
              image: it.image || "",
              quantity: Number(it.quantity || 1),
              baseUnitPrice: Number(it.baseUnitPrice ?? it.current_price ?? it.retail_price ?? 0),
              current_price: Number(it.current_price ?? it.retail_price ?? 0),
              addonsTotal: Number(it.addonsTotal || 0),
              totalItem: Number(
                it.totalItem ??
                  Number(it.current_price ?? it.retail_price ?? 0) * Number(it.quantity || 1) +
                    Number(it.addonsTotal || 0)
              ),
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
              personalizationList: Array.isArray(it.personalizationList) ? it.personalizationList : [],
              personalizationValues:
                it.personalizationValues && typeof it.personalizationValues === "object"
                  ? it.personalizationValues
                  : {},
              observations: it.observations || "",
              appliedWholesaleTierLabel: it.appliedWholesaleTierLabel || "",
            };
          })
        : [],
      subtotal: Number(orderData.subtotal ?? orderData.productsTotal ?? 0),
      shippingCost: Number(orderData.shippingCost || 0),
      pickupFee: Number(orderData.pickupFee || 0),
      pickupHolidayName: orderData.pickupHolidayName || "",
      discount: Number(orderData.discount || 0),
      total,
      paidAmount,
      remainingValue,
      paymentStatus: orderData.paymentStatus || "pending",
      isFinanciallyLocked: locked,
      requiresPayment: !locked && roundCurrency2(remainingValue + pendingAmount) > 0.01,
      pendingBalanceAmount: pendingAmount,
      pendingBalanceOrders: pendingOrders,
      consolidatedTotal,
      trackingPath: trackingToken ? buildTrackingPath(code, trackingToken) : "",
    },
    catalogProducts: catalogContext.catalogProducts,
    availableAddons: catalogContext.availableAddons,
    store,
  };
}

/**
 * Updates the existing customer record WITHOUT ever creating a duplicate customer.
 */
async function syncExistingCustomerFromReview(
  orderData: Record<string, any>,
  updatedFields: {
    name: string;
    cpfCnpj: string;
    contact: string;
    email: string;
    zipCode: string;
    address: string;
    number: string;
    complement: string;
    neighborhood: string;
    city: string;
    state: string;
    isPickup: boolean;
  }
): Promise<string | null> {
  try {
    let customerDoc: FirebaseFirestore.DocumentSnapshot | null = null;
    const linkedId = String(orderData.customerId || "").trim();
    if (linkedId) {
      const snap = await dbAdmin.collection(COLLECTION_CUSTOMERS).doc(linkedId).get();
      if (snap.exists) customerDoc = snap;
    }

    const cpfDigits = onlyDigits(updatedFields.cpfCnpj);
    const phoneDigits = onlyDigits(updatedFields.contact);

    if (!customerDoc && cpfDigits) {
      const byFormatted = await dbAdmin
        .collection(COLLECTION_CUSTOMERS)
        .where("cpfCnpj", "==", updatedFields.cpfCnpj)
        .limit(2)
        .get();
      // Only link automatically if unambiguous (single customer for this CPF/CNPJ)
      if (byFormatted.size === 1) {
        customerDoc = byFormatted.docs[0];
      } else if (byFormatted.size > 1) {
        return linkedId || null;
      }
    }

    if (!customerDoc && (cpfDigits || phoneDigits)) {
      const scanSnap = await dbAdmin.collection(COLLECTION_CUSTOMERS).limit(300).get();
      const cpfMatches: FirebaseFirestore.DocumentSnapshot[] = [];
      const phoneMatches: FirebaseFirestore.DocumentSnapshot[] = [];
      for (const docSnap of scanSnap.docs) {
        const d = docSnap.data() as Record<string, any>;
        const dCpf = onlyDigits(String(d.cpfCnpj || d.cpf || ""));
        const dPhone = onlyDigits(String(d.contact || d.phone || ""));
        if (cpfDigits && dCpf && dCpf === cpfDigits) {
          cpfMatches.push(docSnap);
        }
        if (!cpfDigits && phoneDigits && dPhone && dPhone === phoneDigits) {
          phoneMatches.push(docSnap);
        }
      }
      if (cpfDigits) {
        if (cpfMatches.length === 1) customerDoc = cpfMatches[0];
      } else if (phoneMatches.length === 1) {
        customerDoc = phoneMatches[0];
      }
    }

    if (!customerDoc || !customerDoc.exists) {
      return linkedId || null;
    }

    const patch: Record<string, any> = {
      name: updatedFields.name,
      contact: updatedFields.contact,
      phone: updatedFields.contact,
      updatedAt: new Date().toISOString(),
    };
    if (updatedFields.cpfCnpj) patch.cpfCnpj = updatedFields.cpfCnpj;
    if (updatedFields.email) patch.email = updatedFields.email;

    if (!updatedFields.isPickup && updatedFields.address) {
      patch.zipCode = updatedFields.zipCode;
      patch.address = updatedFields.address;
      patch.number = updatedFields.number;
      patch.neighborhood = updatedFields.neighborhood;
      patch.city = updatedFields.city;
      patch.state = updatedFields.state;
    }

    await customerDoc.ref.update(patch);
    return customerDoc.id;
  } catch (err) {
    console.warn("[orderReviewController] Non-blocking customer sync warning:", err);
    return String(orderData.customerId || "").trim() || null;
  }
}

async function ensureOrderInitialVersionAndToken(
  orderDoc: FirebaseFirestore.DocumentSnapshot
): Promise<{ reviewToken: string; orderData: Record<string, any> }> {
  const orderData = { ...(orderDoc.data() as Record<string, any>) };
  let reviewToken =
    typeof orderData.reviewToken === "string"
      ? normalizeReviewToken(orderData.reviewToken)
      : "";
  const updates: Record<string, any> = {};
  const nowIso = new Date().toISOString();

  if (!isValidReviewToken(reviewToken)) {
    reviewToken = crypto.randomBytes(24).toString("hex");
    updates.reviewToken = reviewToken;
    updates.reviewLinkCreatedAt = nowIso;
    orderData.reviewToken = reviewToken;
    orderData.reviewLinkCreatedAt = nowIso;
  }

  if (!orderData.approvalStatus) {
    updates.approvalStatus = "pending";
    orderData.approvalStatus = "pending";
  }

  if (!orderData.currentVersion) {
    updates.currentVersion = 1;
    orderData.currentVersion = 1;
  }

  if (!Array.isArray(orderData.changeHistory) || orderData.changeHistory.length === 0) {
    const initialEntry = createInitialOrderChangeEntry(orderData, "admin", "Admin");
    updates.changeHistory = [initialEntry];
    orderData.changeHistory = [initialEntry];
  }

  if (Object.keys(updates).length > 0) {
    await orderDoc.ref.update(updates);
  }

  // Ensure Version 1 immutable snapshot exists in subcollection
  try {
    const existingVersions = await orderDoc.ref.collection("versions").limit(1).get();
    if (existingVersions.empty) {
      await orderDoc.ref.collection("versions").add({
        orderId: orderDoc.id,
        version: 1,
        author: "admin",
        actorName: "Admin",
        comment: "Cadastro inicial do pedido (versão original preservada)",
        total: Number(orderData.total || 0),
        itemsCount: Array.isArray(orderData.items) ? orderData.items.length : 0,
        snapshot: {
          customerName: orderData.customerName || "",
          customerCpfCnpj: orderData.customerCpfCnpj || "",
          contact: orderData.contact || "",
          deliveryType: orderData.deliveryType || "delivery",
          address: orderData.address || "",
          retiradaDate: orderData.retiradaDate || "",
          retiradaTime: orderData.retiradaTime || "",
          subtotal: Number(orderData.subtotal ?? orderData.productsTotal ?? 0),
          shippingCost: Number(orderData.shippingCost || 0),
          pickupFee: Number(orderData.pickupFee || 0),
          discount: Number(orderData.discount || 0),
          total: Number(orderData.total || 0),
          items: Array.isArray(orderData.items) ? orderData.items : [],
          observations: orderData.observations || "",
        },
        createdAt: new Date(),
      });
    }
  } catch (verErr) {
    console.warn("[orderReviewController] Non-blocking version 1 snapshot warning:", verErr);
  }

  return { reviewToken, orderData };
}

async function handleCustomerMutation(
  req: Request,
  res: Response,
  mode: "save" | "confirm"
): Promise<void> {
  res.setHeader("Cache-Control", "no-store, private, max-age=0");

  if (isRateLimited(req, "mutate", RATE_MAX_MUTATE)) {
    res.status(429).json({
      success: false,
      error: "Muitas tentativas em sequência. Aguarde um instante e tente novamente.",
    });
    return;
  }

  try {
    const rawCode = String(req.params.code || "").trim().toUpperCase();
    const rawToken = String(req.query.t || req.body?.token || "").trim();

    if (!isValidReviewCode(rawCode) || !isValidReviewToken(rawToken)) {
      res.status(404).json({
        success: false,
        error: "Link de conferência do pedido inválido ou incompleto.",
      });
      return;
    }

    const orderDoc = await findOrderDocByCodeOrId(rawCode);
    if (!orderDoc || !orderDoc.exists) {
      res.status(404).json({
        success: false,
        error: "Link de conferência do pedido inválido ou expirado.",
      });
      return;
    }

    const existingOrder: Record<string, any> = {
      id: orderDoc.id,
      ...(orderDoc.data() || {}),
    };
    if (!isOfficialOperationRecord(existingOrder)) {
      res.status(404).json({
        success: false,
        error: "Link de conferência do pedido inválido ou expirado.",
      });
      return;
    }

    const storedToken = typeof existingOrder.reviewToken === "string" ? existingOrder.reviewToken : "";
    if (!storedToken || !reviewTokensMatchSafely(storedToken, rawToken)) {
      res.status(404).json({
        success: false,
        error: "Link de conferência do pedido inválido ou expirado.",
      });
      return;
    }

    const orderStatusLower = String(existingOrder.status || "").toLowerCase();
    if (orderStatusLower === "cancelled" || orderStatusLower === "cancelado") {
      res.status(409).json({
        success: false,
        error: "Este pedido foi cancelado e não pode mais ser alterado ou confirmado.",
      });
      return;
    }

    const body = req.body && typeof req.body === "object" ? (req.body as Record<string, any>) : {};
    const fieldErrors: Record<string, string> = {};

    // Strict allowlist of customer-editable fields (NEVER trust manual prices, costs, discounts, paymentStatus, paidAmount)
    const nextCustomerName =
      body.customerName !== undefined
        ? cleanStr(body.customerName, 160)
        : String(existingOrder.customerName || "").trim();

    const rawContactInput =
      body.contact !== undefined ? cleanStr(body.contact, 32) : String(existingOrder.contact || "").trim();
    const contactDigits = onlyDigits(rawContactInput);
    const nextContact = contactDigits
      ? formatPhone(contactDigits.length > 11 && contactDigits.startsWith("55") ? contactDigits.slice(2) : contactDigits)
      : "";

    const rawCpfInput =
      body.customerCpfCnpj !== undefined
        ? cleanStr(body.customerCpfCnpj, 32)
        : String(existingOrder.customerCpfCnpj || "").trim();
    const cpfCheck = validateCpfOrCnpj(rawCpfInput);
    const nextCpfCnpj = cpfCheck.valid ? formatCPFOrCNPJ(cpfCheck.digits) : rawCpfInput;

    const nextEmail =
      body.customerEmail !== undefined
        ? cleanStr(body.customerEmail, 180).toLowerCase()
        : String(existingOrder.customerEmail || "").trim().toLowerCase();

    // Validate identity fields (CPF/CNPJ mandatory on confirm)
    if (nextCustomerName.length < 2) {
      fieldErrors.customerName = "Informe seu nome completo.";
    }
    if (contactDigits.length < 10 || contactDigits.length > 13) {
      fieldErrors.contact = "Informe um WhatsApp válido com DDD.";
    }
    if (mode === "confirm") {
      if (!cpfCheck.valid) {
        fieldErrors.customerCpfCnpj =
          cpfCheck.error || "CPF ou CNPJ válido é obrigatório para confirmar o pedido.";
      }
    } else if (rawCpfInput && !cpfCheck.valid) {
      fieldErrors.customerCpfCnpj = cpfCheck.error || "Informe um CPF ou CNPJ válido.";
    }

    const rawDeliveryType =
      body.deliveryType !== undefined
        ? cleanStr(body.deliveryType, 24).toLowerCase()
        : String(existingOrder.deliveryType || "delivery").toLowerCase();
    const nextDeliveryType: "delivery" | "retirada" | "shipping" =
      rawDeliveryType === "retirada" || rawDeliveryType === "pickup"
        ? "retirada"
        : rawDeliveryType === "shipping"
          ? "shipping"
          : "delivery";
    const isPickup = nextDeliveryType === "retirada";

    const nextCep =
      body.customerCep !== undefined
        ? formatCep(cleanStr(body.customerCep, 16))
        : String(existingOrder.customerCep || "").trim();
    const nextStreet =
      body.address !== undefined
        ? cleanStr(body.address, 260)
        : String(existingOrder.address || "").trim();
    const nextNumber =
      body.customerNumber !== undefined
        ? cleanStr(body.customerNumber, 30)
        : String(existingOrder.customerNumber || "").trim();
    const nextComplement =
      body.customerComplement !== undefined
        ? cleanStr(body.customerComplement, 120)
        : String(existingOrder.customerComplement || "").trim();
    const nextNeighborhood =
      body.customerNeighborhood !== undefined
        ? cleanStr(body.customerNeighborhood, 120)
        : String(existingOrder.customerNeighborhood || "").trim();
    const nextCity =
      body.customerCity !== undefined
        ? cleanStr(body.customerCity, 120)
        : String(existingOrder.customerCity || "").trim();
    const nextState =
      body.customerState !== undefined
        ? cleanStr(body.customerState, 4).toUpperCase()
        : String(existingOrder.customerState || "").trim().toUpperCase();

    const nextRetiradaDate =
      body.retiradaDate !== undefined
        ? cleanStr(body.retiradaDate, 20)
        : String(existingOrder.retiradaDate || "").trim();
    const nextRetiradaTime =
      body.retiradaTime !== undefined
        ? cleanStr(body.retiradaTime, 20)
        : String(existingOrder.retiradaTime || "").trim();

    const nextObservations =
      body.observations !== undefined
        ? cleanStr(body.observations, 1500)
        : String(existingOrder.observations || "");
    const nextCustomizationName =
      body.customizationName !== undefined
        ? cleanStr(body.customizationName, 160)
        : String(existingOrder.customizationName || "");
    const nextCustomizationTheme =
      body.customizationTheme !== undefined
        ? cleanStr(body.customizationTheme, 160)
        : String(existingOrder.customizationTheme || "");
    const nextCustomizationColors =
      body.customizationColors !== undefined
        ? cleanStr(body.customizationColors, 160)
        : String(existingOrder.customizationColors || "");
    const nextCustomizationArtText =
      body.customizationArtText !== undefined
        ? cleanStr(body.customizationArtText, 600)
        : String(existingOrder.customizationArtText || "");
    const nextCustomizationEventDate =
      body.customizationEventDate !== undefined
        ? cleanStr(body.customizationEventDate, 30)
        : String(existingOrder.customizationEventDate || "");
    const nextCustomizationNotes =
      body.customizationNotes !== undefined
        ? cleanStr(body.customizationNotes, 1000)
        : String(existingOrder.customizationNotes || "");

    const existingItems = Array.isArray(existingOrder.items) ? existingOrder.items : [];
    const proposedItems = Array.isArray(body.items) && body.items.length > 0 ? body.items : existingItems;

    if (proposedItems.length === 0) {
      res.status(400).json({
        success: false,
        error: "O pedido precisa manter ao menos um produto.",
      });
      return;
    }

    const financiallyLocked = isOrderFinanciallyLocked(existingOrder);

    // Block ANY financial change attempt on paid orders without Admin approval
    if (financiallyLocked) {
      const attemptedFinancialChange = detectFinancialChangeAttempt(
        existingOrder,
        Array.isArray(body.items) ? body.items : undefined,
        body.deliveryType !== undefined ? nextDeliveryType : undefined
      );
      if (attemptedFinancialChange) {
        res.status(409).json({
          success: false,
          code: "ORDER_PAID_FINANCIAL_LOCK",
          error:
            "Este pedido já está pago e não pode sofrer alterações de produtos, quantidades, adicionais ou modalidade com impacto financeiro sem aprovação administrativa.",
        });
        return;
      }
    }

    const store = await fetchStoreBrandingAndConfig(existingOrder.companyId);

    // Compute shipping / pickup fee authoritatively
    let nextShippingCost = Number(existingOrder.shippingCost || 0);
    let nextPickupFee = Number(existingOrder.pickupFee || 0);
    let nextPickupHolidayName = String(existingOrder.pickupHolidayName || "");
    let formattedAddress = nextStreet;

    if (isPickup) {
      const sameHistoricalPickup = Boolean(
        existingOrder.deliveryType === "retirada" &&
          nextRetiradaDate &&
          nextRetiradaDate === existingOrder.retiradaDate &&
          nextRetiradaTime === existingOrder.retiradaTime
      );
      if (nextRetiradaDate || nextRetiradaTime || mode === "confirm") {
        const pickupCheck = validatePickupSelection(nextRetiradaDate, nextRetiradaTime);
        if (!pickupCheck.valid && !sameHistoricalPickup) {
          fieldErrors.pickup =
            pickupCheck.error || "Selecione uma data válida e um horário entre 18:00 e 21:00 para retirada.";
        } else {
          if (!sameHistoricalPickup && nextRetiradaDate && nextRetiradaTime) {
            const taken = await isPickupSlotTaken(nextRetiradaDate, nextRetiradaTime, orderDoc.id);
            if (taken) {
              fieldErrors.pickup =
                "Este horário de retirada já está reservado. Escolha outro horário disponível.";
            }
          }
          nextShippingCost = 0;
          nextPickupFee = financiallyLocked
            ? Number(existingOrder.pickupFee || 0)
            : pickupCheck.pickupFee;
          nextPickupHolidayName = pickupCheck.holidayName || "";
          if (nextRetiradaDate && nextRetiradaTime) {
            formattedAddress = `Retirada no ateliê - ${nextRetiradaDate} às ${nextRetiradaTime}`;
          }
        }
      }
    } else {
      // Delivery or shipping
      if (mode === "confirm") {
        if (!nextStreet || nextStreet.length < 4) {
          fieldErrors.address = "Informe o endereço completo para entrega.";
        }
        if (!nextCity || nextCity.length < 2) {
          fieldErrors.customerCity = "Informe a cidade para entrega.";
        }
        if (nextState && !VALID_UFS.has(nextState)) {
          fieldErrors.customerState = "UF inválida.";
        }
      }

      if (nextDeliveryType === "delivery") {
        const deliveryTypeChanged = String(existingOrder.deliveryType || "delivery") !== "delivery";
        if (
          deliveryTypeChanged &&
          nextCity &&
          !isCityAllowedForDelivery(nextCity, store.storeCity)
        ) {
          fieldErrors.customerCity = `Entrega local disponível apenas para ${store.storeCity}/${store.storeState}. Para outras localidades, selecione Retirada no ateliê.`;
        }
        if (deliveryTypeChanged) {
          nextShippingCost = store.deliveryFee;
        }
      }
      nextPickupFee = 0;
      nextPickupHolidayName = "";
    }

    if (Object.keys(fieldErrors).length > 0) {
      res.status(400).json({
        success: false,
        code: "VALIDATION_ERROR",
        error: Object.values(fieldErrors)[0] || "Revise os campos destacados antes de continuar.",
        errors: fieldErrors,
      });
      return;
    }

    // Recalculate items/totals/lead-time server-side (preserving admin discount untouched)
    const preservedDiscount = Number(existingOrder.discount || 0);
    let recalculated: Awaited<ReturnType<typeof recalculateOrderItemsServerSide>>;

    if (financiallyLocked) {
      // Keep original financial fields completely intact; only merge safe personalization/observations on items
      const safeItems = existingItems.map((orig: any, idx: number) => {
        const inc = proposedItems[idx] || {};
        const nextPersVals: Record<string, string> = {};
        if (inc.personalizationValues && typeof inc.personalizationValues === "object") {
          for (const [k, v] of Object.entries(inc.personalizationValues)) {
            const sk = cleanStr(k, 80);
            if (sk) nextPersVals[sk] = cleanStr(String(v ?? ""), 500);
          }
        }
        const isSvc = isServiceProduct(orig);
        let safeServiceGroups = orig.servicePersonalizationGroups;
        if (isSvc && Array.isArray(orig.servicePersonalizationGroups) && Array.isArray(inc.servicePersonalizationGroups)) {
          const origGroups = normalizeServicePersonalizationGroups(orig.servicePersonalizationGroups);
          const incGroups = normalizeServicePersonalizationGroups(inc.servicePersonalizationGroups);
          safeServiceGroups = origGroups.map((og, gIdx) => {
            const ig = incGroups[gIdx];
            if (!ig) return og;
            return {
              ...og,
              title: ig.title || og.title,
              mode: ig.mode,
              ...(ig.collectiveText !== undefined ? { collectiveText: ig.collectiveText } : {}),
              ...(ig.notes !== undefined ? { notes: ig.notes } : {}),
              ...(Array.isArray(ig.names) ? { names: ig.names } : {}),
              allocations: (og.allocations || []).map((oa, aIdx) => {
                const ia = (ig.allocations || [])[aIdx];
                if (!ia) return oa;
                return {
                  ...oa,
                  ...(Array.isArray(ia.names) ? { names: ia.names } : {}),
                };
              }),
            };
          });
        }
        return {
          ...orig,
          personalizationList: Array.isArray(inc.personalizationList)
            ? normalizePersonalizationList(inc.personalizationList)
            : orig.personalizationList || [],
          personalizationValues:
            Object.keys(nextPersVals).length > 0 ? nextPersVals : orig.personalizationValues || {},
          observations:
            inc.observations !== undefined
              ? cleanStr(inc.observations, 500)
              : orig.observations || "",
          ...(isSvc
            ? {
                customerSuppliedProductName:
                  inc.customerSuppliedProductName !== undefined
                    ? cleanStr(inc.customerSuppliedProductName, 160)
                    : orig.customerSuppliedProductName || "",
                customerSuppliedProductDescription:
                  inc.customerSuppliedProductDescription !== undefined
                    ? cleanStr(inc.customerSuppliedProductDescription, 600)
                    : orig.customerSuppliedProductDescription || "",
                servicePersonalizationGroups: safeServiceGroups,
              }
            : {}),
        };
      });
      const leadTime = calculateOrderProductionLeadTime(safeItems);
      recalculated = {
        items: safeItems,
        subtotal: Number(existingOrder.subtotal ?? existingOrder.productsTotal ?? 0),
        shippingCost: Number(existingOrder.shippingCost || 0),
        pickupFee: Number(existingOrder.pickupFee || 0),
        discount: preservedDiscount,
        total: Number(existingOrder.total || 0),
        leadTime,
        isWholesale: Boolean(existingOrder.isWholesale),
      };
    } else {
      recalculated = await recalculateOrderItemsServerSide(
        existingItems,
        proposedItems,
        nextShippingCost,
        preservedDiscount,
        nextPickupFee,
        {
          enforceStock: existingOrder?.insumosDeducted !== true,
          ownReservedVariations:
            existingOrder?.stockControl?.state === "reserved"
              ? existingOrder.stockControl.reservedVariations || []
              : [],
        }
      );

      // Re-validate pickup date against updated production lead time when changed
      if (isPickup && nextRetiradaDate && nextRetiradaTime) {
        const sameHistoricalDate = Boolean(
          existingOrder.deliveryType === "retirada" && nextRetiradaDate === existingOrder.retiradaDate
        );
        if (!sameHistoricalDate) {
          const minPickupDate = getMinPickupDateFromLeadTime(
            getTodayBrazilISODate(),
            recalculated.leadTime.minSchedulingDays
          );
          const leadCheck = validatePickupSelection(nextRetiradaDate, nextRetiradaTime, {
            minPickupDate,
          });
          if (!leadCheck.valid) {
            res.status(400).json({
              success: false,
              code: "VALIDATION_ERROR",
              error: leadCheck.error || "A data de retirada deve respeitar o prazo mínimo de produção.",
              errors: {
                pickup: leadCheck.error || "A data de retirada deve respeitar o prazo mínimo de produção.",
              },
            });
            return;
          }
        }
      }
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const nextVersion = Math.max(1, Number(existingOrder.currentVersion || 1)) + 1;

    // Resolve live pending balances for unpaid orders when CPF/CNPJ is valid
    let pendingBalanceAmount = 0;
    let pendingBalanceOrders: any[] = [];
    let pendingOwnershipConfirmed = false;
    let consolidatedTotal = recalculated.total;
    let pendingBalanceCustomerId: string | undefined;
    let pendingBalanceCustomerName: string | undefined;

    if (!financiallyLocked && cpfCheck.valid) {
      const pendingLookup = await resolveCustomerPendingBalancesFromDb({
        cpfCnpj: nextCpfCnpj,
        name: nextCustomerName,
        contact: nextContact,
        currentOrderId: orderDoc.id,
        currentOrderCode: existingOrder.code || orderDoc.id,
        // Individual cryptographically signed review link issued directly to this customer
        strongOwnershipVerified: true,
        trustedCustomerId: typeof existingOrder.customerId === "string" ? existingOrder.customerId.trim() : null,
      });

      if (pendingLookup.status === "confirmed_with_pending" && pendingLookup.ownershipConfirmed) {
        pendingBalanceAmount = pendingLookup.pendingTotalAmount;
        pendingBalanceOrders = pendingLookup.pendingOrders;
        pendingOwnershipConfirmed = true;
        consolidatedTotal = roundCurrency2(recalculated.total + pendingBalanceAmount);
      } else {
        pendingOwnershipConfirmed = pendingLookup.ownershipConfirmed;
      }
      pendingBalanceCustomerId = pendingLookup.matchedCustomerId;
      pendingBalanceCustomerName = pendingLookup.matchedCustomerName;

      if (pendingLookup.possibleLegacyMatches.length > 0) {
        try {
          await persistLegacyMatchReviewAlert({
            companyId: existingOrder.companyId || OFFICIAL_COMPANY_ID,
            checkoutOrderId: orderDoc.id,
            checkoutOrderCode: existingOrder.code || orderDoc.id,
            checkoutCustomerName: nextCustomerName,
            checkoutCustomerCpfCnpj: nextCpfCnpj,
            checkoutCustomerPhone: nextContact,
            legacyMatches: pendingLookup.possibleLegacyMatches,
          });
        } catch {
          // non-blocking
        }
      }
    }

    // Build next order state (updating ONLY the original order document)
    const nextPatch: Record<string, any> = {
      customerName: nextCustomerName,
      customerCpfCnpj: nextCpfCnpj,
      contact: nextContact,
      customerEmail: nextEmail,
      deliveryType: nextDeliveryType,
      address: formattedAddress,
      customerAddress: formattedAddress,
      customerCep: isPickup ? "" : nextCep,
      customerNumber: isPickup ? "" : nextNumber,
      customerComplement: isPickup ? "" : nextComplement,
      customerNeighborhood: isPickup ? "" : nextNeighborhood,
      customerCity: isPickup ? "" : nextCity,
      customerState: isPickup ? "" : nextState,
      retiradaDate: isPickup ? nextRetiradaDate : "",
      retiradaTime: isPickup ? nextRetiradaTime : "",
      deliveryDate: isPickup
        ? nextRetiradaDate
        : existingOrder.deliveryDate ||
          (recalculated.leadTime.days
            ? addProductionBusinessDaysISO(getTodayBrazilISODate(), recalculated.leadTime.days)
            : ""),
      observations: nextObservations,
      customizationName: nextCustomizationName,
      customizationTheme: nextCustomizationTheme,
      customizationColors: nextCustomizationColors,
      customizationArtText: nextCustomizationArtText,
      customizationEventDate: nextCustomizationEventDate,
      customizationNotes: nextCustomizationNotes,
      items: recalculated.items,
      productsTotal: recalculated.subtotal,
      subtotal: recalculated.subtotal,
      shippingCost: recalculated.shippingCost,
      pickupFee: recalculated.pickupFee,
      pickupHolidayName: nextPickupHolidayName,
      discount: recalculated.discount,
      total: recalculated.total,
      isWholesale: recalculated.isWholesale,
      estimatedProductionDays: recalculated.leadTime.days,
      productionLeadTimeLabel: recalculated.leadTime.label,
      productionLeadTimePending: recalculated.leadTime.isPending,
      updatedAt: now,
    };

    if (!financiallyLocked) {
      const paidAlready = resolveOrderPaidAmount(existingOrder);
      const nextRemaining = Math.max(0, roundCurrency2(recalculated.total - paidAlready));
      nextPatch.remainingValue = nextRemaining;
      nextPatch.remainingAmount = nextRemaining;
      nextPatch.pendingBalanceAmount = pendingBalanceAmount;
      nextPatch.pendingBalanceOrders = pendingBalanceOrders;
      nextPatch.consolidatedTotal = consolidatedTotal;
      nextPatch.pendingBalanceOwnershipConfirmed = pendingOwnershipConfirmed;
      nextPatch.pendingBalanceSettlementStatus = pendingBalanceAmount > 0 ? "pending" : "none";
      if (pendingBalanceCustomerId) nextPatch.pendingBalanceCustomerId = pendingBalanceCustomerId;
      if (pendingBalanceCustomerName) nextPatch.pendingBalanceCustomerName = pendingBalanceCustomerName;
      // Clear cached Mercado Pago initPoint if total changed so next payment creates fresh preference
      if (Math.abs(recalculated.total - Number(existingOrder.total || 0)) >= 0.01) {
        nextPatch.mpInitPoint = "";
        nextPatch.mpPreferenceId = "";
        nextPatch.mpPreferenceAmount = 0;
      }
    }

    // Ensure trackingToken exists on confirmation
    if (!existingOrder.trackingToken || typeof existingOrder.trackingToken !== "string") {
      nextPatch.trackingToken = crypto.randomBytes(16).toString("hex");
      nextPatch.trackingLinkCreatedAt = nowIso;
    }

    if (mode === "confirm") {
      nextPatch.approvalStatus = "approved";
      nextPatch.customerConfirmedAt = nowIso;
      nextPatch.customerConfirmedBy = nextCustomerName;

      const preProductionStatuses = ["novo pedido", "quote", "approval", "pending", "waiting_payment"];
      if (financiallyLocked) {
        if (preProductionStatuses.includes(orderStatusLower)) {
          nextPatch.status = "waiting_production";
        }
      } else {
        if (["novo pedido", "quote", "approval", "pending"].includes(orderStatusLower)) {
          nextPatch.status = "waiting_payment";
        }
      }
    }

    // Compute structured field-level change history (never overwrites previous history)
    const diffEntries: OrderChangeLogEntry[] = computeOrderChangeEntries(existingOrder, nextPatch, {
      actor: "customer",
      actorName: nextCustomerName || "Cliente",
      version: nextVersion,
      timestamp: nowIso,
    });

    if (mode === "confirm" && !diffEntries.some((e) => e.field === "approvalStatus")) {
      diffEntries.push({
        id: `chg_${Date.now()}_confirm`,
        timestamp: nowIso,
        actor: "customer",
        actorName: nextCustomerName || "Cliente",
        field: "customerConfirmation",
        fieldLabel: "Confirmação do pedido",
        previousValue: "Aguardando conferência",
        newValue: financiallyLocked
          ? "Pedido confirmado pelo cliente (liberado para produção)"
          : "Pedido confirmado pelo cliente (aguardando pagamento)",
        version: nextVersion,
      });
    }

    const baseHistory =
      Array.isArray(existingOrder.changeHistory) && existingOrder.changeHistory.length > 0
        ? existingOrder.changeHistory
        : [createInitialOrderChangeEntry(existingOrder, "admin", "Admin")];

    if (diffEntries.length > 0) {
      nextPatch.changeHistory = appendOrderChangeHistory(baseHistory, diffEntries);
      nextPatch.currentVersion = nextVersion;

      const existingTimeline = Array.isArray(existingOrder.timeline) ? [...existingOrder.timeline] : [];
      existingTimeline.push({
        id: `customer_review_${Date.now()}`,
        date: nowIso.split("T")[0],
        time: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
        description:
          mode === "confirm"
            ? `Cliente (${nextCustomerName}) conferiu e confirmou o pedido${diffEntries.length > 1 ? ` (${diffEntries.length} atualização(ões))` : ""}`
            : `Cliente (${nextCustomerName}) atualizou dados na conferência do pedido (${diffEntries.length} alteração(ões))`,
        user: `Cliente: ${nextCustomerName}`,
        timestamp: Date.now(),
      });
      nextPatch.timeline = existingTimeline;
    }

    // Sync existing customer profile (never creating duplicates)
    const syncedCustomerId = await syncExistingCustomerFromReview(existingOrder, {
      name: nextCustomerName,
      cpfCnpj: nextCpfCnpj,
      contact: nextContact,
      email: nextEmail,
      zipCode: nextCep,
      address: nextStreet,
      number: nextNumber,
      complement: nextComplement,
      neighborhood: nextNeighborhood,
      city: nextCity,
      state: nextState,
      isPickup,
    });
    if (syncedCustomerId && !existingOrder.customerId) {
      nextPatch.customerId = syncedCustomerId;
    }

    // Persist directly onto original order document
    await orderDoc.ref.update(nextPatch);

    // Record immutable version snapshot in subcollection whenever changes or confirmation occurred
    if (diffEntries.length > 0) {
      try {
        await orderDoc.ref.collection("versions").add({
          orderId: orderDoc.id,
          version: nextVersion,
          author: "customer",
          actorName: nextCustomerName || "Cliente",
          comment:
            mode === "confirm"
              ? `Confirmação do pedido pelo cliente (${diffEntries.length} registro(s))`
              : `Alterações salvas pelo cliente (${diffEntries.length} campo(s))`,
          total: recalculated.total,
          itemsCount: recalculated.items.length,
          changesCount: diffEntries.length,
          changes: diffEntries,
          snapshot: {
            customerName: nextCustomerName,
            customerCpfCnpj: nextCpfCnpj,
            contact: nextContact,
            deliveryType: nextDeliveryType,
            address: formattedAddress,
            retiradaDate: nextPatch.retiradaDate,
            retiradaTime: nextPatch.retiradaTime,
            subtotal: recalculated.subtotal,
            shippingCost: recalculated.shippingCost,
            pickupFee: recalculated.pickupFee,
            discount: recalculated.discount,
            total: recalculated.total,
            items: recalculated.items,
            observations: nextObservations,
          },
          createdAt: now,
        });
      } catch (verErr) {
        console.warn("[orderReviewController] Non-blocking version write warning:", verErr);
      }
    }

    const mergedOrder = { ...existingOrder, ...nextPatch };
    const catalogContext = await loadSanitizedOrderCatalogContext(mergedOrder.items || []);
    const sanitized = buildSanitizedReviewPayload(orderDoc.id, mergedOrder, store, catalogContext, {
      pendingBalanceAmount,
      pendingBalanceOrders,
      ownershipConfirmed: pendingOwnershipConfirmed,
    });

    res.status(200).json({
      success: true,
      mode,
      changesRecorded: diffEntries.length,
      message:
        mode === "confirm"
          ? sanitized.order.requiresPayment
            ? "Pedido confirmado! Agora realize o pagamento integral para iniciar a produção."
            : "Pedido confirmado com sucesso! Seu pedido está liberado para produção."
          : "Alterações salvas com sucesso!",
      ...sanitized,
    });
  } catch (error: any) {
    if (error?.statusCode === 400 || error?.statusCode === 409) {
      res.status(error.statusCode).json({ success: false, error: error.message });
      return;
    }
    const classified = classifyFirebaseAdminError(
      error,
      "Não foi possível processar sua solicitação agora. Tente novamente."
    );
    console.error(`[orderReviewController.${mode}] Error:`, {
      diagnosticCode: classified.code,
      httpStatus: classified.httpStatus,
      errorName: error?.name,
      errorCode: error?.code,
      ...getFirebaseAdminDiagnosticSummary(),
    });
    res.status(classified.httpStatus).json({
      success: false,
      code: classified.code,
      retryable: classified.retryable,
      error: classified.publicMessage,
    });
  }
}

export const orderReviewController = {
  /**
   * POST /api/admin/orders/:id/review-link
   * Protected by requireAdminAuth.
   * Ensures a cryptographically secure reviewToken + initial version snapshot and returns shareable links.
   */
  getOrCreateAdminReviewLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawId = String(req.params.id || "").trim();
      if (!rawId || rawId.length > 120) {
        res.status(400).json({ success: false, error: "Identificador de pedido inválido." });
        return;
      }

      const orderDoc = await findOrderDocByCodeOrId(rawId);
      if (!orderDoc || !orderDoc.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const rawData = orderDoc.data() as Record<string, any>;
      if (!isOfficialOperationRecord(rawData)) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const { reviewToken, orderData } = await ensureOrderInitialVersionAndToken(orderDoc);
      const orderCode = String(orderData.code || orderDoc.id).trim().toUpperCase();
      const reviewPath = buildOrderReviewPath(orderCode, reviewToken);
      const baseUrl = resolveServerPublicOrigin(req);
      const reviewUrl = `${baseUrl}${reviewPath}`;
      const customerName = String(orderData.customerName || "").trim();
      const whatsappMessage = buildOrderReviewWhatsappMessage(orderCode, customerName, reviewUrl);
      const whatsappUrl = buildOrderReviewWhatsappUrl(
        orderCode,
        customerName,
        reviewUrl,
        orderData.contact
      );

      res.status(200).json({
        success: true,
        orderId: orderDoc.id,
        code: orderCode,
        reviewToken,
        reviewPath,
        reviewUrl,
        whatsappMessage,
        whatsappUrl,
      });
    } catch (error) {
      const classified = classifyFirebaseAdminError(
        error,
        "Não foi possível gerar o link de conferência do pedido."
      );
      console.error("[orderReviewController.getOrCreateAdminReviewLink] Error:", {
        diagnosticCode: classified.code,
        httpStatus: classified.httpStatus,
        errorName: (error as any)?.name,
        errorCode: (error as any)?.code,
        ...getFirebaseAdminDiagnosticSummary(),
      });
      res.status(classified.httpStatus).json({
        success: false,
        code: classified.code,
        retryable: classified.retryable,
        error: classified.publicMessage,
      });
    }
  },

  /**
   * GET /api/public/order-review/:code?t=<reviewToken>
   * Token-protected public endpoint returning sanitized order summary & editable options.
   */
  getPublicOrderReview: async (req: Request, res: Response): Promise<void> => {
    res.setHeader("Cache-Control", "no-store, private, max-age=0");

    if (isRateLimited(req, "get", RATE_MAX_GET)) {
      res.status(429).json({
        success: false,
        error: "Muitas consultas em pouco tempo. Aguarde um instante e tente novamente.",
      });
      return;
    }

    try {
      const rawCode = String(req.params.code || "").trim().toUpperCase();
      const rawToken = String(req.query.t || "").trim();

      if (!isValidReviewCode(rawCode) || !isValidReviewToken(rawToken)) {
        res.status(404).json({
          success: false,
          error: "Link de conferência inválido ou incompleto.",
        });
        return;
      }

      const orderDoc = await findOrderDocByCodeOrId(rawCode);
      if (!orderDoc || !orderDoc.exists) {
        res.status(404).json({
          success: false,
          error: "Link de conferência inválido ou expirado.",
        });
        return;
      }

      const orderData: Record<string, any> = {
        id: orderDoc.id,
        ...(orderDoc.data() || {}),
      };
      if (!isOfficialOperationRecord(orderData)) {
        res.status(404).json({
          success: false,
          error: "Link de conferência inválido ou expirado.",
        });
        return;
      }

      const storedToken = typeof orderData.reviewToken === "string" ? orderData.reviewToken : "";
      if (!storedToken || !reviewTokensMatchSafely(storedToken, rawToken)) {
        res.status(404).json({
          success: false,
          error: "Link de conferência inválido ou expirado.",
        });
        return;
      }

      const [store, catalogContext] = await Promise.all([
        fetchStoreBrandingAndConfig(orderData.companyId),
        loadSanitizedOrderCatalogContext(orderData.items || []),
      ]);

      // Live pending balances check for unpaid orders when customer has valid CPF/CNPJ
      let pendingInfo:
        | { pendingBalanceAmount: number; pendingBalanceOrders: any[]; ownershipConfirmed: boolean }
        | undefined;
      if (!isOrderFinanciallyLocked(orderData) && validateCpfOrCnpj(String(orderData.customerCpfCnpj || "")).valid) {
        try {
          const lookup = await resolveCustomerPendingBalancesFromDb({
            cpfCnpj: String(orderData.customerCpfCnpj || ""),
            name: String(orderData.customerName || ""),
            contact: String(orderData.contact || ""),
            currentOrderId: orderDoc.id,
            currentOrderCode: orderData.code || orderDoc.id,
            // Individual cryptographically signed review link issued directly to this customer
            strongOwnershipVerified: true,
            trustedCustomerId: typeof orderData.customerId === "string" ? orderData.customerId.trim() : null,
          });
          if (lookup.status === "confirmed_with_pending" && lookup.ownershipConfirmed) {
            pendingInfo = {
              pendingBalanceAmount: lookup.pendingTotalAmount,
              pendingBalanceOrders: lookup.pendingOrders,
              ownershipConfirmed: true,
            };
          }
        } catch {
          // non-fatal
        }
      }

      const sanitized = buildSanitizedReviewPayload(
        orderDoc.id,
        orderData,
        store,
        catalogContext,
        pendingInfo
      );

      res.status(200).json({
        success: true,
        ...sanitized,
      });
    } catch (error) {
      const classified = classifyFirebaseAdminError(
        error,
        "Não foi possível carregar o resumo do pedido no momento. Tente novamente em instantes."
      );
      console.error("[orderReviewController.getPublicOrderReview] Error:", {
        diagnosticCode: classified.code,
        httpStatus: classified.httpStatus,
        errorName: (error as any)?.name,
        errorCode: (error as any)?.code,
        ...getFirebaseAdminDiagnosticSummary(),
      });
      res.status(classified.httpStatus).json({
        success: false,
        code: classified.code,
        retryable: classified.retryable,
        error: classified.publicMessage,
      });
    }
  },

  /**
   * POST /api/public/order-review/:code/update?t=<reviewToken>
   * Saves permitted customer edits onto the original order, recalculates totals/lead time, and logs changeHistory.
   */
  updatePublicOrderReview: async (req: Request, res: Response): Promise<void> => {
    await handleCustomerMutation(req, res, "save");
  },

  /**
   * POST /api/public/order-review/:code/confirm?t=<reviewToken>
   * Validates mandatory CPF/CNPJ & order completeness, saves changes, confirms order, and prepares full payment when pending.
   */
  confirmPublicOrderReview: async (req: Request, res: Response): Promise<void> => {
    await handleCustomerMutation(req, res, "confirm");
  },
};
