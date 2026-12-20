import type { Request, Response } from "express";
import { dbAdmin } from "../config/firebaseAdmin.js";
import { FieldValue } from "firebase-admin/firestore";
import { getStoreCheckoutConfig, resolveReadyStatusTransition } from "../utils/orderPaymentRules.js";
import { resolveOrderPaidAmount, resolveOrderRemainingAmount } from "../../utils/orderRules.js";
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
                selectedAddons: Array.isArray(it.selectedAddons) ? it.selectedAddons : [],
                baseUnitPrice: it.baseUnitPrice,
                addonsTotal: it.addonsTotal,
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
   * Gets a specific order.
   */
  getOrder: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;
      const orderDoc = await dbAdmin.collection("orders").doc(id).get();

      if (!orderDoc.exists) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      res.status(200).json({ success: true, order: { id: orderDoc.id, ...orderDoc.data() } });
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
            user: updateData.updatedBy || "Sistema",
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
            updateData.updatedBy || "Sistema",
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
      const actor = updateData.updatedBy || "Sistema";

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
   * Adds a version to order history.
   */
  addVersion: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;
      const { versionData } = req.body;
      
      await dbAdmin.collection("orders").doc(id).collection("versions").add({
        ...versionData,
        createdAt: new Date()
      });
      
      res.status(200).json({ success: true, message: "Versão adicionada." });
    } catch (error: any) {
      console.error("[orderController.addVersion] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao adicionar versão." });
    }
  },
};
