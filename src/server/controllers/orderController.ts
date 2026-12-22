import type { Request, Response } from "express";
import { dbAdmin, authAdmin } from "../config/firebaseAdmin.js";
import { FieldValue } from "firebase-admin/firestore";
import { isAuthorizedAdminEmail, verifyAdminToken } from "../middleware/adminSession.js";
import { getStoreCheckoutConfig, resolveReadyStatusTransition } from "../utils/orderPaymentRules.js";
import {
  CLEARED_MP_PREFERENCE_FIELDS,
  computeOrderFinancials,
  resolveOrderPaidAmount,
  resolveOrderRemainingAmount,
  shouldInvalidatePendingMpPreference,
} from "../../utils/orderRules.js";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "../../config/company.js";
import {
  adjustOrderStockForEditTx,
  cancelAndRecoverOrderStockTx,
  deductOrderStockTx,
  reserveOrderStockTx,
} from "../services/orderStockService.js";
import {
  createProductionStatusEvent,
  deriveDeliveryStatusForStage,
  normalizeProductionStage,
} from "../../utils/orderMaterials.js";
import {
  appendOrderChangeHistory,
  computeOrderChangeEntries,
  createInitialOrderChangeEntry,
} from "../../utils/orderChangeHistory.js";
import { resolveActorDisplayName } from "../../utils/actorDisplay.js";

export const orderController = {
  /**
   * GET /api/orders
   * Lists orders for a company.
   */
  listOrders: async (_req: Request, res: Response): Promise<void> => {
    try {
      const ordersSnap = await dbAdmin
        .collection("orders")
        .where("status", "not-in", ["delivered", "cancelled"])
        .get();

      const orders = ordersSnap.docs
        .map((doc) => ({ id: doc.id, ...doc.data() }))
        .filter((order) => isOfficialOperationRecord(order));
      res.status(200).json({ success: true, orders });
    } catch (error: any) {
      console.error("[orderController.listOrders] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao listar pedidos." });
    }
  },

  /**
   * GET /api/orders/public/:slug
   * Fetches public order info by remainingPaymentSlug, order code, or doc ID for remaining balance payment.
   */
  getPublicOrderBySlug: async (req: Request, res: Response): Promise<void> => {
    try {
      const rawSlug = String(req.params.slug || "").trim();
      if (!rawSlug) {
        res.status(400).json({ success: false, error: "Slug do pedido é obrigatório." });
        return;
      }

      let orderDoc: FirebaseFirestore.DocumentSnapshot | null = null;

      const bySlug = await dbAdmin
        .collection("orders")
        .where("remainingPaymentSlug", "==", rawSlug)
        .limit(1)
        .get();

      if (!bySlug.empty) {
        orderDoc = bySlug.docs[0];
      } else {
        const byCode = await dbAdmin
          .collection("orders")
          .where("code", "==", rawSlug.toUpperCase())
          .limit(1)
          .get();
        if (!byCode.empty) {
          orderDoc = byCode.docs[0];
        } else {
          const direct = await dbAdmin.collection("orders").doc(rawSlug).get();
          if (direct.exists) orderDoc = direct;
        }
      }

      if (!orderDoc || !orderDoc.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado para este link." });
        return;
      }

      const data = orderDoc.data() as any;
      const storeConfig = await getStoreCheckoutConfig(data.companyId);
      const paidAmount = resolveOrderPaidAmount(data);
      const remainingValue = resolveOrderRemainingAmount(data);

      res.status(200).json({
        success: true,
        order: {
          id: orderDoc.id,
          code: data.code || orderDoc.id,
          companyId: data.companyId || OFFICIAL_COMPANY_ID,
          customerName: data.customerName || "Cliente",
          items: Array.isArray(data.items)
            ? data.items.map((it: any) => ({
                id: it.id || it.productId,
                product_name: it.product_name,
                quantity: it.quantity || 1,
                current_price: it.current_price || it.retail_price || 0,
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
                baseUnitPrice: it.baseUnitPrice,
                addonsTotal: it.addonsTotal,
                type: it.type,
                isCustomerSuppliedService: Boolean(it.isCustomerSuppliedService || it.type === "servico"),
                customerSuppliedProductName: it.customerSuppliedProductName || "",
                customerSuppliedProductDescription: it.customerSuppliedProductDescription || "",
                servicePersonalizationGroups: Array.isArray(it.servicePersonalizationGroups)
                  ? it.servicePersonalizationGroups
                  : [],
                image: it.image || "",
              }))
            : [],
          productsTotal: Number(data.productsTotal ?? data.subtotal ?? 0),
          subtotal: Number(data.subtotal ?? 0),
          discount: Number(data.discount ?? 0),
          shippingCost: Number(data.shippingCost ?? 0),
          pickupFee: Number(data.pickupFee ?? 0),
          pickupHolidayName: data.pickupHolidayName || "",
          total: Number(data.total ?? 0),
          paidAmount,
          remainingValue,
          signalValue: Number(data.signalValue ?? 0),
          paymentStatus: data.paymentStatus || "pending",
          paymentModality: data.paymentModality || (data.hasSignal ? "signal" : "full"),
          status: data.status,
          deliveryType: data.deliveryType || "delivery",
          retiradaDate: data.retiradaDate || "",
          retiradaTime: data.retiradaTime || "",
          remainingPaymentSlug: data.remainingPaymentSlug || rawSlug,
          remainingPaymentUrl: data.remainingPaymentUrl || `/pagamento-restante/${rawSlug}`,
          roulettePrize: data.roulettePrize || data.giftInfo || "",
        },
        store: {
          city: storeConfig.storeCity,
          state: storeConfig.storeState,
          whatsapp: storeConfig.storeWhatsapp,
          address: storeConfig.storeAddress,
        },
      });
    } catch (error: any) {
      console.error("[orderController.getPublicOrderBySlug] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar pedido público." });
    }
  },

  /**
   * GET /api/orders/:id
   * Returns full order for verified admins and a strictly sanitized non-PII checkout view otherwise.
   */
  getOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id || "").trim();
      if (!id || id.length > 128) {
        res.status(400).json({ success: false, error: "ID do pedido inválido." });
        return;
      }

      const orderDoc = await dbAdmin.collection("orders").doc(id).get();
      if (!orderDoc.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      let isVerifiedAdmin = false;
      const authHeader = req.headers.authorization;
      if (typeof authHeader === "string") {
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        const token = match?.[1]?.trim();
        if (token) {
          if (verifyAdminToken(token)) {
            isVerifiedAdmin = true;
          } else {
            try {
              const decoded = await authAdmin.verifyIdToken(token);
              if (decoded.email && isAuthorizedAdminEmail(decoded.email) && decoded.email_verified !== false) {
                isVerifiedAdmin = true;
              }
            } catch {
              isVerifiedAdmin = false;
            }
          }
        }
      }

      const data = orderDoc.data() as Record<string, any>;
      if (isVerifiedAdmin) {
        res.status(200).json({ success: true, order: { id: orderDoc.id, ...data } });
        return;
      }

      // Unauthenticated checkout reopen: omit CPF, full address, phone, email, internal logs, and stock costs
      res.status(200).json({
        success: true,
        order: {
          id: orderDoc.id,
          code: data.code || orderDoc.id,
          companyId: data.companyId || OFFICIAL_COMPANY_ID,
          status: data.status,
          productionStage: data.productionStage || "aguardando_producao",
          deliveryStatus: data.deliveryStatus || "pendente",
          deliveryType: data.deliveryType || "delivery",
          deliveryDate: data.deliveryDate || "",
          retiradaDate: data.retiradaDate || "",
          retiradaTime: data.retiradaTime || "",
          pickupFee: Number(data.pickupFee || 0),
          pickupHolidayName: data.pickupHolidayName || "",
          shippingCost: Number(data.shippingCost || 0),
          discount: Number(data.discount || 0),
          productsTotal: Number(data.productsTotal ?? data.subtotal ?? 0),
          subtotal: Number(data.subtotal ?? 0),
          total: Number(data.total || 0),
          paymentStatus: data.paymentStatus || "pending",
          paymentModality: data.paymentModality || "full",
          hasSignal: Boolean(data.hasSignal),
          signalValue: Number(data.signalValue || 0),
          paidAmount: resolveOrderPaidAmount(data),
          remainingValue: resolveOrderRemainingAmount(data),
          approvalStatus: data.approvalStatus || "",
          currentVersion: Number(data.currentVersion || 1),
          roulettePrize: data.roulettePrize || "",
          roulettePlayed: Boolean(data.roulettePlayed),
          giftInfo: data.giftInfo || "",
          items: Array.isArray(data.items)
            ? data.items.map((it: any) => ({
                id: it.id || it.productId,
                productId: it.productId || it.id,
                product_name: it.product_name || "Produto",
                quantity: Number(it.quantity || 1),
                current_price: Number(it.current_price ?? it.retail_price ?? 0),
                retail_price: Number(it.retail_price ?? it.current_price ?? 0),
                baseUnitPrice: it.baseUnitPrice,
                addonsTotal: it.addonsTotal,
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
                type: it.type,
                isCustomerSuppliedService: Boolean(it.isCustomerSuppliedService || it.type === "servico"),
                customerSuppliedProductName: it.customerSuppliedProductName || "",
                customerSuppliedProductDescription: it.customerSuppliedProductDescription || "",
                servicePersonalizationGroups: Array.isArray(it.servicePersonalizationGroups)
                  ? it.servicePersonalizationGroups
                  : [],
                image: it.image || "",
              }))
            : [],
          createdAt: data.createdAt || null,
          updatedAt: data.updatedAt || null,
        },
      });
    } catch (error: any) {
      console.error("[orderController.getOrder] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao buscar pedido." });
    }
  },

  /**
   * POST /api/orders/:id/update
   * Updates an order, executing atomic stock & PRONTO transition rules.
   */
  updateOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;
      const { updateData } = req.body;

      if (!updateData || typeof updateData !== "object") {
        res.status(400).json({ success: false, error: "Dados de atualização inválidos." });
        return;
      }

      let adminDirectory: Array<{ id?: string; uid?: string; name?: string; email?: string }> = [];
      try {
        const usersSnap = await dbAdmin.collection("admin_users").limit(100).get();
        adminDirectory = usersSnap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as any),
        }));
      } catch {
        // Non-blocking: falls back safely to "Administrador"
      }

      const sessionSub = String((req as any).adminSession?.sub || "").trim();
      const sessionEmail = String((req as any).adminSession?.email || "").trim();
      const resolvedAdminDisplayName = resolveActorDisplayName(updateData.updatedBy || sessionSub, {
        actorType: "admin",
        uid: sessionSub,
        email: sessionEmail,
        adminDirectory,
        fallback: "Administrador",
      });

      const orderRef = dbAdmin.collection("orders").doc(id);
      let updatedSnapshotData: any = null;

      await dbAdmin.runTransaction(async (transaction) => {
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists) {
          throw new Error("Pedido não encontrado.");
        }

        const currentOrder = orderSnap.data() as any;
        const oldStatus = currentOrder.status;
        let newStatus = updateData.status || oldStatus;

        const payload: any = { ...updateData, updatedAt: new Date() };
        if (payload.history) {
          if (Array.isArray(payload.history)) {
            payload.history = payload.history;
          } else {
            payload.history = FieldValue.arrayUnion(payload.history);
          }
        }

        // Preserve existing historical payments; reject arbitrary replacement that erases recorded payments
        const existingPayments = Array.isArray(currentOrder.payments) ? currentOrder.payments : [];
        if (existingPayments.length > 0 && Array.isArray(payload.payments)) {
          const incomingIds = new Set(payload.payments.map((p: any) => p?.id).filter(Boolean));
          const missingOld = existingPayments.filter((p: any) => p?.id && !incomingIds.has(p.id));
          if (missingOld.length > 0) {
            payload.payments = existingPayments;
          }
        }

        // Recompute & persist unified financial summary when any financial field changes
        const financialKeys = [
          "items",
          "discount",
          "shippingCost",
          "pickupFee",
          "deliveryType",
          "total",
          "subtotal",
          "productsTotal",
          "operationType",
        ];
        const hasFinancialChange = financialKeys.some((k) => Object.prototype.hasOwnProperty.call(updateData, k));
        const currentIsPaid =
          String(currentOrder.paymentStatus || "").toLowerCase().trim() === "paid" ||
          String(currentOrder.status || "").toLowerCase().trim() === "fully_paid";

        if (hasFinancialChange) {
          const mergedForFinancials = {
            ...currentOrder,
            ...payload,
            payments: Array.isArray(payload.payments) ? payload.payments : existingPayments,
          };
          const financials = computeOrderFinancials(mergedForFinancials, {
            preserveStoredTotalIfPaid: currentIsPaid && !Object.prototype.hasOwnProperty.call(updateData, "discount") && !Object.prototype.hasOwnProperty.call(updateData, "items") && !Object.prototype.hasOwnProperty.call(updateData, "shippingCost"),
          });

          payload.subtotal = financials.subtotal;
          payload.productsTotal = financials.subtotal;
          payload.discount = financials.discount;
          payload.shippingCost = financials.shippingCost;
          payload.pickupFee = financials.pickupFee;
          payload.total = financials.total;
          payload.paidAmount = financials.paidAmount;
          payload.remainingValue = financials.remainingValue;
          payload.remainingAmount = financials.remainingAmount;
          payload.paymentStatus = financials.paymentStatus;

          // Keep full-payment policy for orders without legacy partial payments
          if (!currentOrder.hasSignal || currentOrder.paymentStatus !== "partial") {
            payload.hasSignal = false;
            payload.signalValue = 0;
            payload.paymentModality = "full";
            payload.paymentMode = "full";
          }

          // Safely invalidate stale pending Mercado Pago preferences when unpaid total changes
          if (shouldInvalidatePendingMpPreference(currentOrder, financials.total)) {
            Object.assign(payload, CLEARED_MP_PREFERENCE_FIELDS, {
              mpPreferenceInvalidatedAt: new Date().toISOString(),
            });
          }
        }

        // Apply automatic PRONTO rule when transitioning to "ready"
        if (updateData.status === "ready") {
          const readyResolution = resolveReadyStatusTransition(
            { ...currentOrder, ...updateData },
            id
          );
          newStatus = readyResolution.targetStatus;
          payload.status = readyResolution.targetStatus;
          payload.paidAmount = readyResolution.paidAmount;
          payload.remainingValue = readyResolution.remainingValue;
          payload.remainingAmount = readyResolution.remainingAmount;
          if (readyResolution.remainingPaymentSlug) {
            payload.remainingPaymentSlug = readyResolution.remainingPaymentSlug;
            payload.remainingPaymentUrl = readyResolution.remainingPaymentUrl;
          }

          const now = new Date();
          const existingTimeline = Array.isArray(currentOrder.timeline) ? [...currentOrder.timeline] : [];
          existingTimeline.push({
            id: `ready_${Date.now()}`,
            date: now.toISOString().split("T")[0],
            time: now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }),
            description: readyResolution.timelineDescription,
            user: resolvedAdminDisplayName,
            timestamp: Date.now(),
          });
          payload.timeline = existingTimeline;
        }

        // Synchronize productionStage + deliveryStatus with automatic timestamp without touching paymentStatus
        if (updateData.status && updateData.status !== oldStatus) {
          const derivedStage = normalizeProductionStage(updateData.productionStage, newStatus);
          const now = new Date();
          const event = createProductionStatusEvent(
            derivedStage,
            resolvedAdminDisplayName,
            undefined,
            now
          );
          const existingProdHistory = Array.isArray(currentOrder.productionStatusHistory)
            ? [...currentOrder.productionStatusHistory]
            : [];
          if (
            ["waiting_production", "production", "assembly", "conferencing", "packaging", "ready", "waiting_delivery_release", "delivery", "delivered"].includes(
              String(newStatus)
            )
          ) {
            payload.productionStage = derivedStage;
            payload.productionStatusUpdatedAt = event.isoTimestamp;
            existingProdHistory.push(event);
            payload.productionStatusHistory = existingProdHistory;
            payload.deliveryStatus =
              newStatus === "delivery"
                ? "em_transito"
                : deriveDeliveryStatusForStage(derivedStage, updateData.deliveryType || currentOrder.deliveryType);
          } else if (newStatus === "cancelled") {
            payload.deliveryStatus = "cancelado";
          }
        }

        // Prevent clients from accidentally overwriting server-authoritative stock flags
        delete payload.insumosDeducted;
        delete payload.stockControl;

        // Compute & append structured Admin field-level change history (never overwrite)
        const nextVersion = Math.max(1, Number(currentOrder.currentVersion || 1)) + 1;
        const adminActorName = resolvedAdminDisplayName;
        const adminDiffs = computeOrderChangeEntries(currentOrder, payload, {
          actor: "admin",
          actorName: adminActorName,
          version: nextVersion,
        });
        if (adminDiffs.length > 0) {
          const baseHistory =
            Array.isArray(currentOrder.changeHistory) && currentOrder.changeHistory.length > 0
              ? currentOrder.changeHistory
              : [createInitialOrderChangeEntry(currentOrder, "admin", "Administrador")];
          payload.changeHistory = appendOrderChangeHistory(baseHistory, adminDiffs);
          payload.currentVersion = nextVersion;
        }

        transaction.update(orderRef, payload);
        updatedSnapshotData = { id, ...currentOrder, ...payload, _prevStatus: oldStatus, _newStatus: newStatus, _hadItemsUpdate: Array.isArray(updateData.items) };
      });

      const oldStatus = updatedSnapshotData?._prevStatus;
      const newStatus = updatedSnapshotData?._newStatus;
      const hadItemsUpdate = updatedSnapshotData?._hadItemsUpdate === true;
      delete updatedSnapshotData._prevStatus;
      delete updatedSnapshotData._newStatus;
      delete updatedSnapshotData._hadItemsUpdate;

      // Delegate ALL stock movements to centralized orderStockService (prevents duplicate or divergent deductions)
      const reserveStatuses = ["approved", "paid", "fully_paid", "waiting_production"];
      const consumeStatuses = ["production", "assembly", "conferencing", "packaging", "ready", "waiting_delivery_release", "delivery", "delivered"];
      const actor = resolvedAdminDisplayName;

      try {
        if (newStatus === "cancelled" && oldStatus !== "cancelled") {
          const cancelRes = await cancelAndRecoverOrderStockTx(id, {
            userId: actor,
            recoveredItems: Array.isArray(updateData.recoveredItems) ? updateData.recoveredItems : [],
          });
          updatedSnapshotData.stockControl = cancelRes.stockControl;
          updatedSnapshotData.insumosDeducted = cancelRes.state === "deducted" || cancelRes.state === "partially_recovered";
        } else if (consumeStatuses.includes(newStatus)) {
          if (updatedSnapshotData.insumosDeducted !== true) {
            const deductRes = await deductOrderStockTx(id, {
              userId: actor,
              allowPartialStock: true,
            });
            updatedSnapshotData.stockControl = deductRes.stockControl;
            updatedSnapshotData.insumosDeducted = true;
          } else if (hadItemsUpdate) {
            const adjRes = await adjustOrderStockForEditTx(id, updateData.items, { userId: actor });
            updatedSnapshotData.stockControl = adjRes.stockControl;
          }
        } else if (reserveStatuses.includes(newStatus)) {
          if (updatedSnapshotData.stockControl?.state !== "reserved" && updatedSnapshotData.insumosDeducted !== true) {
            const resOutcome = await reserveOrderStockTx(id, { userId: actor });
            updatedSnapshotData.stockControl = resOutcome.stockControl;
          } else if (hadItemsUpdate) {
            const adjRes = await adjustOrderStockForEditTx(id, updateData.items, { userId: actor });
            updatedSnapshotData.stockControl = adjRes.stockControl;
          }
        }
      } catch (stockErr: any) {
        console.warn("[orderController.updateOrder] Non-fatal stock sync warning:", stockErr?.message || stockErr);
      }

      res.status(200).json({
        success: true,
        order: updatedSnapshotData,
        message: "Pedido atualizado e transação executada com sucesso.",
      });
    } catch (error: any) {
      console.error("[orderController.updateOrder] Transaction Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao atualizar pedido com transação atômica." });
    }
  },

  /**
   * POST /api/orders/:id/version
   * Adds a validated artwork/adjustment version entry to order history.
   */
  addVersion: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = String(req.params.id || "").trim();
      const { versionData } = req.body || {};

      if (!id || id.length > 128 || !versionData || typeof versionData !== "object") {
        res.status(400).json({ success: false, error: "Dados de versão inválidos." });
        return;
      }

      const comment = typeof versionData.comment === "string" ? versionData.comment.trim() : "";
      if (comment.length > 2000) {
        res.status(400).json({ success: false, error: "Comentário excede o limite de 2000 caracteres." });
        return;
      }

      const orderRef = dbAdmin.collection("orders").doc(id);
      const orderSnap = await orderRef.get();
      if (!orderSnap.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const versionNumber = Number.isFinite(Number(versionData.version))
        ? Math.max(1, Math.floor(Number(versionData.version)))
        : 1;

      await orderRef.collection("versions").add({
        orderId: id,
        version: versionNumber,
        comment,
        author: versionData.author === "admin" ? "admin" : "customer",
        createdAt: new Date(),
      });

      res.status(200).json({ success: true, message: "Versão adicionada." });
    } catch (error: any) {
      console.error("[orderController.addVersion] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao adicionar versão." });
    }
  },
};
