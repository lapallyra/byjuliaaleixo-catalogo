import type { Request, Response } from "express";
import { dbAdmin } from "../config/firebaseAdmin.js";
import { FieldValue } from "firebase-admin/firestore";
import { getStoreCheckoutConfig, resolveReadyStatusTransition } from "../utils/orderPaymentRules.js";
import { resolveOrderPaidAmount, resolveOrderRemainingAmount } from "../../utils/orderRules.js";
import { OFFICIAL_COMPANY_ID, isOfficialOperationRecord } from "../../config/company.js";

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

        // Check if we need to deduct stock atomically
        const activeDeducedStatuses = [
          "approved",
          "paid",
          "fully_paid",
          "waiting_production",
          "production",
          "ready",
          "waiting_delivery_release",
          "delivery",
          "delivered",
        ];
        const shouldDeduct = activeDeducedStatuses.includes(newStatus);
        const wasDeducted = currentOrder.insumosDeducted === true;

        if (shouldDeduct && !wasDeducted) {
          const items = currentOrder.items || updateData.items || [];
          for (const item of items) {
            if (item.productId && !item.isKit) {
              const pRef = dbAdmin.collection("products").doc(item.productId);
              const pSnap = await transaction.get(pRef);
              if (pSnap.exists) {
                const pData = pSnap.data() as any;
                const newStock = Math.max(0, (pData.stock || 0) - (item.quantity || 1));
                transaction.update(pRef, { stock: newStock, updatedAt: FieldValue.serverTimestamp() });
              }
            }
            if (item.insumos && item.insumos.length > 0) {
              for (const reqInsumo of item.insumos) {
                const iRef = dbAdmin.collection("insumos").doc(reqInsumo.insumoId);
                const iSnap = await transaction.get(iRef);
                if (iSnap.exists) {
                  const iData = iSnap.data() as any;
                  const reduction = reqInsumo.quantity * (item.quantity || 1);
                  const newQty = Math.max(0, (iData.quantity || 0) - reduction);
                  transaction.update(iRef, { quantity: newQty, updatedAt: FieldValue.serverTimestamp() });

                  const cRef = dbAdmin.collection("componentes").doc(reqInsumo.insumoId);
                  transaction.set(cRef, { quantity: newQty, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
                }
              }
            }
          }
          payload.insumosDeducted = true;
        } else if (!shouldDeduct && wasDeducted && (newStatus === "cancelled" || newStatus === "novo pedido")) {
          const items = currentOrder.items || [];
          for (const item of items) {
            if (item.productId && !item.isKit) {
              const pRef = dbAdmin.collection("products").doc(item.productId);
              const pSnap = await transaction.get(pRef);
              if (pSnap.exists) {
                const pData = pSnap.data() as any;
                const restoredStock = (pData.stock || 0) + (item.quantity || 1);
                transaction.update(pRef, { stock: restoredStock, updatedAt: FieldValue.serverTimestamp() });
              }
            }
            if (item.insumos && item.insumos.length > 0) {
              for (const reqInsumo of item.insumos) {
                const iRef = dbAdmin.collection("insumos").doc(reqInsumo.insumoId);
                const iSnap = await transaction.get(iRef);
                if (iSnap.exists) {
                  const iData = iSnap.data() as any;
                  const restoration = reqInsumo.quantity * (item.quantity || 1);
                  const restoredQty = (iData.quantity || 0) + restoration;
                  transaction.update(iRef, { quantity: restoredQty, updatedAt: FieldValue.serverTimestamp() });

                  const cRef = dbAdmin.collection("componentes").doc(reqInsumo.insumoId);
                  transaction.set(cRef, { quantity: restoredQty, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
                }
              }
            }
          }
          payload.insumosDeducted = false;
        }

        transaction.update(orderRef, payload);
        updatedSnapshotData = { id, ...currentOrder, ...payload };
      });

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
