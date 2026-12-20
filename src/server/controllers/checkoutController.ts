import type { Request, Response } from "express";
import { dbAdmin } from "../config/firebaseAdmin.js";
import type { Order, CompanyId } from "../../types.js";
import {
  calculateSignalBreakdown,
  isCityAllowedForDelivery,
  isOrderEligibleForSurpriseCards,
} from "../../utils/orderRules.js";
import { getStoreCheckoutConfig } from "../utils/orderPaymentRules.js";
import { OFFICIAL_COMPANY_ID, isAuthorizedCompanyId } from "../../config/company.js";
import { validatePickupSelection } from "../../utils/pickupScheduling.js";
import {
  buildSelectedAddonSnapshot,
  isStructuredSelectedAddon,
  roundCurrency,
} from "../../utils/addons.js";
import type { CheckoutAddon, SelectedOrderAddon } from "../../types.js";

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
 * Generates a unique order code based on company prefix.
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
  const random = Math.floor(10000 + Math.random() * 90000).toString();
  return `${prefix}${random}`;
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
  pickupFee: number = 0
) {
  let subtotal = 0;
  const validatedItems = [];

  for (const item of items) {
    const productId = item.productId || (typeof item.id === "string" ? item.id.split("_")[0] : item.id);
    const qty = Math.max(1, Number(item.quantity) || 1);
    let officialBasePrice = Number(
      item.baseUnitPrice ?? item.current_price ?? item.retail_price ?? item.unit_price ?? 0
    );
    let productName = item.product_name || item.title || "Produto";
    let officialInsumos = item.insumos || [];
    let linkedAddonIds = new Set<string>();
    let hasProdDoc = false;

    if (productId) {
      const prodSnap = await dbAdmin.collection("products").doc(productId).get();
      if (prodSnap.exists) {
        hasProdDoc = true;
        const prodData = prodSnap.data() as any;
        productName = prodData.product_name || productName;
        officialInsumos = prodData.insumos || officialInsumos;
        if (Array.isArray(prodData.availableAddonIds)) {
          linkedAddonIds = new Set(
            prodData.availableAddonIds
              .map((id: any) => String(id || "").trim())
              .filter(Boolean)
          );
        }

        const retail = Number(prodData.retail_price || prodData.current_price || officialBasePrice);
        const wholesale = Number(prodData.wholesale_price || retail);
        const minQty = Number(prodData.wholesale_min_qty || 5);

        let calculated = isWholesale && prodData.isWholesaleEnabled && qty >= minQty ? wholesale : retail;

        if (item.selectedVariation && Array.isArray(prodData.variations)) {
          const pairs = String(item.selectedVariation)
            .split(",")
            .map((s: string) => s.trim());
          for (const pair of pairs) {
            const colonIdx = pair.indexOf(":");
            if (colonIdx > -1) {
              const vName = pair.slice(0, colonIdx).trim();
              const optName = pair.slice(colonIdx + 1).trim();
              const vObj = prodData.variations.find((v: any) => v.name === vName);
              const optObj = vObj?.options?.find((o: any) => o.name === optName);
              if (optObj && typeof optObj.price === "number") {
                calculated += optObj.price;
              }
            }
          }
        }

        if (calculated > 0 && officialBasePrice < calculated) {
          officialBasePrice = calculated;
        } else if (officialBasePrice <= 0) {
          officialBasePrice = calculated;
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
          // Reject unlinked addons silently/explicitly by ignoring tampered selection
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
      insumos: officialInsumos,
      totalItem: itemTotal,
    });
  }

  const shipping = Math.max(0, Number(shippingCost) || 0);
  const pickupFeeVal = Math.max(0, Number(pickupFee) || 0);
  const discountVal = Math.max(0, Number(discount) || 0);
  const finalTotal = Math.max(
    0,
    Number((subtotal - discountVal + shipping + pickupFeeVal).toFixed(2))
  );

  return {
    items: validatedItems,
    subtotal,
    discount: discountVal,
    shippingCost: shipping,
    pickupFee: pickupFeeVal,
    total: finalTotal,
  };
}

export const checkoutController = {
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
        paymentModality,
        fullPaymentConditionAccepted = false,
      } = req.body;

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
        if (source !== "admin" && !isCityAllowedForDelivery(customerCity, storeConfig.storeCity)) {
          res.status(400).json({
            success: false,
            error: `Entrega local disponível apenas para ${storeConfig.storeCity}/${storeConfig.storeState}. Para outras localidades, selecione Retirada agendada.`,
          });
          return;
        }
      }

      const effectiveShipping = isPickup
        ? 0
        : source === "admin" && typeof shippingCost === "number" && shippingCost >= 0
          ? Number(shippingCost)
          : storeConfig.deliveryFee;

      const recalculated = await validateAndRecalculateOrder(
        items,
        Boolean(isWholesale),
        effectiveShipping,
        Number(discount),
        isPickup ? calculatedPickupFee : 0
      );

      const orderCode = generateOrderCode(resolvedCompanyId);

      const today = new Date();
      const defaultDeliveryDate = new Date(today);
      defaultDeliveryDate.setDate(today.getDate() + 7);
      const deliveryDateStr = isPickup && retiradaDate
        ? retiradaDate
        : requestedDeliveryDate || defaultDeliveryDate.toISOString().split("T")[0];

      const resolvedModality = paymentModality === "signal" || paymentModality === "full"
        ? paymentModality
        : undefined;
      const signalBreakdown = calculateSignalBreakdown(recalculated.subtotal, recalculated.total);

      const orderData: Omit<Order, "id"> & Record<string, any> = {
        code: orderCode,
        companyId: resolvedCompanyId,
        customerName: customerName.trim(),
        customerCpfCnpj: customerCpfCnpj.trim(),
        contact: contact.trim(),
        customerEmail: customerEmail || "",
        items: recalculated.items,
        productsTotal: recalculated.subtotal,
        subtotal: recalculated.subtotal,
        discount: recalculated.discount,
        total: recalculated.total,
        status: "waiting_payment",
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
        isWholesale: Boolean(isWholesale),
        deliveryDate: deliveryDateStr,
        paymentStatus: "pending",
        paidAmount: 0,
        remainingValue: recalculated.total,
        remainingAmount: recalculated.total,
        ...(resolvedModality
          ? {
              paymentModality: resolvedModality,
              paymentMode: resolvedModality === "signal" ? "planned" : "full",
              hasSignal: resolvedModality === "signal",
              signalValue: resolvedModality === "signal" ? signalBreakdown.signalValue : 0,
              fullPaymentConditionAccepted: Boolean(fullPaymentConditionAccepted),
            }
          : {}),
        source: source || "catalog",
        observations: observations || "",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const orderRef = dbAdmin.collection("orders").doc(orderCode);
      await orderRef.set({
        ...orderData,
        id: orderCode,
      });

      console.log(
        `[checkoutController.createOrder] Created validated order successfully. ID: ${orderCode}, ProductsTotal: R$ ${recalculated.subtotal}, Shipping: R$ ${recalculated.shippingCost}, PickupFee: R$ ${recalculated.pickupFee}, Total: R$ ${recalculated.total}`
      );

      res.status(201).json({
        success: true,
        orderId: orderCode,
        code: orderCode,
        productsTotal: recalculated.subtotal,
        shippingCost: recalculated.shippingCost,
        pickupFee: recalculated.pickupFee,
        pickupHolidayName: isPickup ? calculatedPickupHolidayName : "",
        total: recalculated.total,
        order: { id: orderCode, ...orderData },
        message: "Pedido criado e validado com sucesso.",
      });
    } catch (error: any) {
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
      const { orderId, updateData } = req.body;
      if (!orderId || !updateData || typeof updateData !== "object") {
        res.status(400).json({ success: false, error: "ID do pedido ou dados de atualização ausentes." });
        return;
      }

      const orderRef = dbAdmin.collection("orders").doc(orderId);
      const existingSnap = await orderRef.get();
      if (!existingSnap.exists) {
        res.status(404).json({ success: false, error: `Pedido '${orderId}' não encontrado.` });
        return;
      }

      const existingData = existingSnap.data() as any;
      const storeConfig = await getStoreCheckoutConfig(existingData.companyId);
      const sanitizedPatch: Record<string, any> = { ...updateData };

      // Guard against client-side payment status tampering through generic update endpoint
      delete sanitizedPatch.paymentStatus;
      delete sanitizedPatch.paidAmount;
      delete sanitizedPatch.mpPaymentId;
      delete sanitizedPatch.webhookLogs;

      // Enforce surprise card eligibility & anti-replay
      if (sanitizedPatch.roulettePrize || sanitizedPatch.roulettePlayed) {
        const currentTotal = Number(existingData.total || 0);
        const approved = existingData.paymentStatus === "partial" || existingData.paymentStatus === "paid";
        if (currentTotal <= 500 || !approved) {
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
          if (existingData.source !== "admin") {
            sanitizedPatch.shippingCost = storeConfig.deliveryFee;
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
          pickupFeeToCalc
        );
        sanitizedPatch.items = recalculated.items;
        sanitizedPatch.productsTotal = recalculated.subtotal;
        sanitizedPatch.subtotal = recalculated.subtotal;
        sanitizedPatch.discount = recalculated.discount;
        sanitizedPatch.shippingCost = recalculated.shippingCost;
        sanitizedPatch.pickupFee = recalculated.pickupFee;
        sanitizedPatch.total = recalculated.total;

        if (existingData.paymentStatus !== "paid" && existingData.paymentStatus !== "partial") {
          sanitizedPatch.remainingValue = recalculated.total;
          sanitizedPatch.remainingAmount = recalculated.total;
        }
      }

      await orderRef.update({ ...sanitizedPatch, updatedAt: new Date() });

      res.status(200).json({
        success: true,
        orderId,
        order: { id: orderId, ...existingData, ...sanitizedPatch },
        message: "Pedido atualizado.",
      });
    } catch (error: any) {
      console.error("[checkoutController.updateOrder] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao atualizar pedido." });
    }
  },
};
