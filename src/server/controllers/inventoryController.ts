import type { Request, Response } from "express";
import { dbAdmin } from "../config/firebaseAdmin.js";
import { FieldValue } from "firebase-admin/firestore";
import type { Insumo, ComponenteMovement } from "../../types.js";
import {
  expandStockRequirementsForItem,
  formatSkuCode,
  getInsumoSkuPrefix,
  parseMaxSkuSequence,
  wouldCreateCircularComposition,
} from "../../utils/insumoPricing.js";
import {
  buildStockAddonPayloadFromInsumo,
  expandAddonStockRequirements,
  getStockAddonDocId,
} from "../../utils/addons.js";
import {
  adjustOrderStockForEditTx,
  cancelAndRecoverOrderStockTx,
  deductOrderStockTx,
  reserveOrderStockTx,
} from "../services/orderStockService.js";

const syncStockAddonDoc = async (
  insumoId: string,
  insumoData: Record<string, any> | null,
  options?: { forceDeactivate?: boolean }
) => {
  try {
    const addonDocId = getStockAddonDocId(insumoId);
    const addonRef = dbAdmin.collection("addons").doc(addonDocId);
    const existingSnap = await addonRef.get();
    const existingData = existingSnap.exists ? (existingSnap.data() as Record<string, any>) : null;

    if (options?.forceDeactivate || !insumoData) {
      if (existingSnap.exists) {
        await addonRef.update({
          active: false,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      return;
    }

    const wantsAddon =
      insumoData.availableAsAddon === true &&
      Number(insumoData.addonSalePrice) > 0;

    if (!wantsAddon && !existingSnap.exists) {
      return;
    }

    const payload = buildStockAddonPayloadFromInsumo(
      { ...insumoData, id: insumoId } as any,
      existingData
    );

    if (existingSnap.exists) {
      await addonRef.set(
        {
          ...payload,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } else {
      await addonRef.set({
        ...payload,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
  } catch (error) {
    console.error("[syncStockAddonDoc] Error syncing addon doc:", error);
  }
};

// Helper to notify low stock via Telegram (replicates sendTelegramNotification)
const notifyLowStock = async (insumoName: string, quantity: number) => {
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;
    if (!token || !chatId) return;

    // Check system preference from Firestore
    const configDoc = await dbAdmin.collection('system_notifications').doc('settings').get();
    const tgConfig = configDoc.exists ? configDoc.data() : null;
    if (tgConfig && (!tgConfig.telegram_enabled || tgConfig.notify_low_stock === false)) {
      return;
    }

    const message = `⚠️ ESTOQUE BAIXO\n\nMaterial:\n${insumoName}\n\nQuantidade Atual:\n${quantity}`;
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "HTML"
      }),
    });
  } catch (error) {
    console.error("[notifyLowStock] Error sending low stock notification:", error);
  }
};

// Helper to create audit logs on the server side
const createAuditLog = async (
  module: string,
  action: string,
  resourceId: string,
  resourceName: string,
  data?: {
    oldData?: any;
    newData?: any;
    details?: any;
  },
  companyId?: string
) => {
  try {
    const now = new Date();
    const auditData = {
      correlationId: Math.random().toString(36).substring(2, 15),
      timestamp: FieldValue.serverTimestamp(),
      date: now.toISOString().split('T')[0],
      time: now.toLocaleTimeString('pt-BR'),
      user: {
        uid: 'backend-system',
        email: 'backend@erp.com',
        name: 'Sistema Backend',
        role: 'Administrador'
      },
      module,
      action,
      resourceId,
      resourceName,
      oldData: data?.oldData || null,
      newData: data?.newData || null,
      origin: 'Backend API',
      details: data?.details || null,
      companyId: companyId || null
    };

    await dbAdmin.collection('audit_logs').add(auditData);
  } catch (error) {
    console.error("[createAuditLog] Error:", error);
  }
};

export const inventoryController = {
  /**
   * GET /api/inventory/insumos
   * Lists all insumos from the primary 'insumos' collection.
   */
  listInsumos: async (req: Request, res: Response): Promise<void> => {
    try {
      const insumosSnap = await dbAdmin.collection("insumos").get();
      const insumos = insumosSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
      res.status(200).json({ success: true, insumos });
    } catch (error: any) {
      console.error("[inventoryController.listInsumos] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao listar insumos." });
    }
  },

  /**
   * POST /api/inventory/insumos
   * Creates a new insumo in both 'insumos' and 'componentes' collections.
   */
  createInsumo: async (req: Request, res: Response): Promise<void> => {
    try {
      const insumoData = req.body;
      if (!insumoData || !insumoData.name) {
        res.status(400).json({ success: false, error: "O nome do item é obrigatório." });
        return;
      }

      // Guard against circular composition references on creation (unlikely without ID, still safe)
      const prefix = getInsumoSkuPrefix(insumoData);
      const counterRef = dbAdmin.collection("sku_counters").doc(prefix);
      const newDocRef = dbAdmin.collection("insumos").doc();
      const id = newDocRef.id;
      const compRef = dbAdmin.collection("componentes").doc(id);

      let generatedCode = "";
      let payload: Record<string, any> = {};

      await dbAdmin.runTransaction(async (transaction) => {
        const counterSnap = await transaction.get(counterRef);
        let nextSeq = 1;

        if (counterSnap.exists) {
          const current = Number(counterSnap.data()?.lastSequence) || 0;
          nextSeq = Math.max(1, Math.floor(current) + 1);
        } else {
          // Initialize monotonically above any existing legacy codes with this prefix
          const existingSnap = await transaction.get(dbAdmin.collection("insumos"));
          const existingCodes = existingSnap.docs.map((d) => ({ code: d.data()?.code }));
          const maxExisting = parseMaxSkuSequence(existingCodes, prefix);
          nextSeq = maxExisting + 1;
        }

        generatedCode = formatSkuCode(prefix, nextSeq);

        transaction.set(
          counterRef,
          {
            prefix,
            lastSequence: nextSeq,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: false }
        );

        payload = {
          ...insumoData,
          id,
          code: generatedCode,
          isActive: insumoData.isActive !== undefined ? insumoData.isActive : true,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };

        // Set identical document in both collections atomically
        transaction.set(newDocRef, payload);
        transaction.set(compRef, payload);
      });

      await syncStockAddonDoc(id, { ...payload, code: generatedCode });

      await createAuditLog(
        'Estoque',
        'Criação',
        id,
        insumoData.name,
        { newData: { ...insumoData, code: generatedCode } },
        insumoData.companyId
      );

      res.status(201).json({ success: true, id, code: generatedCode, insumo: { ...payload, code: generatedCode } });
    } catch (error: any) {
      console.error("[inventoryController.createInsumo] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao criar item de estoque." });
    }
  },

  /**
   * POST /api/inventory/insumos/:id/update
   * Updates an insumo in both 'insumos' and 'componentes' collections.
   * Preserves existing SKUs and blocks circular composition references.
   */
  updateInsumo: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;
      const data = req.body;

      if (!id) {
        res.status(400).json({ success: false, error: "ID do item é obrigatório." });
        return;
      }

      const insumoRef = dbAdmin.collection("insumos").doc(id);
      const compRef = dbAdmin.collection("componentes").doc(id);

      const snap = await insumoRef.get();
      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Item não encontrado." });
        return;
      }

      const oldData = snap.data() || {};

      // Validate no direct/indirect circular reference if composition is being updated
      if (Array.isArray(data.composition) && data.composition.length > 0) {
        const allSnap = await dbAdmin.collection("insumos").get();
        const allItems = allSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as any[];
        for (const entry of data.composition) {
          if (entry?.insumoId && wouldCreateCircularComposition(id, entry.insumoId, allItems)) {
            res.status(400).json({
              success: false,
              error: "Referência circular detectada: um componente não pode conter a si próprio direta ou indiretamente.",
            });
            return;
          }
        }
      }

      // Preserve existing SKU code unconditionally if already assigned
      const preservedCode =
        typeof oldData.code === "string" && oldData.code.trim()
          ? oldData.code.trim()
          : typeof data.code === "string" && data.code.trim()
          ? data.code.trim()
          : "";

      const payload: Record<string, any> = {
        ...data,
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (preservedCode) {
        payload.code = preservedCode;
      }

      await insumoRef.update(payload);
      const compSnap = await compRef.get();
      if (compSnap.exists) {
        await compRef.update(payload);
      } else {
        await compRef.set({ ...oldData, ...payload });
      }

      await syncStockAddonDoc(id, { ...oldData, ...payload, id });

      const action = data.quantity !== undefined ? 'Entrada de Estoque' : 'Alteração';

      await createAuditLog(
        'Estoque',
        action,
        id,
        (data.name || oldData.name || id),
        {
          oldData: oldData,
          newData: { ...oldData, ...payload },
          details: { observations: data.quantity !== undefined ? `Alteração de estoque: ${oldData.quantity || 0} -> ${data.quantity}` : undefined }
        },
        data.companyId || oldData.companyId
      );

      res.status(200).json({ success: true, id, code: preservedCode || oldData.code });
    } catch (error: any) {
      console.error("[inventoryController.updateInsumo] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao atualizar item de estoque." });
    }
  },

  /**
   * POST /api/inventory/insumos/:id/delete
   * Deletes an insumo from both 'insumos' and 'componentes' collections.
   */
  deleteInsumo: async (req: Request, res: Response): Promise<void> => {
    try {
      const id = req.params.id as string;

      if (!id) {
        res.status(400).json({ success: false, error: "ID do insumo é obrigatório." });
        return;
      }

      const insumoRef = dbAdmin.collection("insumos").doc(id);
      const compRef = dbAdmin.collection("componentes").doc(id);

      const snap = await insumoRef.get();
      const oldData = snap.exists ? snap.data() : null;

      await insumoRef.delete();
      await compRef.delete();
      await syncStockAddonDoc(id, null, { forceDeactivate: true });

      if (oldData) {
        await createAuditLog('Estoque', 'Exclusão', id, oldData.name || id, { oldData }, oldData.companyId);
      }

      res.status(200).json({ success: true, id });
    } catch (error: any) {
      console.error("[inventoryController.deleteInsumo] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao excluir insumo." });
    }
  },

  /**
   * POST /api/inventory/movement
   * Records a manual inventory movement and updates the current stock.
   */
  recordMovement: async (req: Request, res: Response): Promise<void> => {
    try {
      const { componenteId, type, quantity, reason, origin, cost, user, componenteName, companyId } = req.body;

      if (!componenteId || !type || typeof quantity !== "number" || quantity <= 0) {
        res.status(400).json({ success: false, error: "Parâmetros de movimentação inválidos ou incompletos." });
        return;
      }

      const insumoRef = dbAdmin.collection("insumos").doc(componenteId);
      const compRef = dbAdmin.collection("componentes").doc(componenteId);

      let newQty = 0;
      let minQtyAlert = 0;
      let finalName = componenteName || "Insumo";

      await dbAdmin.runTransaction(async (transaction) => {
        const [insumoSnap, compSnap] = await Promise.all([
          transaction.get(insumoRef),
          transaction.get(compRef),
        ]);
        if (!insumoSnap.exists) {
          throw new Error(`Insumo com ID ${componenteId} não encontrado.`);
        }

        const currentQty = Number(insumoSnap.data()?.quantity || 0);
        minQtyAlert = Math.max(0, Number(insumoSnap.data()?.minQuantity || 0));
        finalName = insumoSnap.data()?.name || finalName;

        if (type === "entrada") {
          newQty = currentQty + quantity;
        } else if (type === "saida" || type === "ajuste") {
          newQty = currentQty - quantity;
          if (newQty < 0) {
            throw new Error("O estoque não pode ficar negativo!");
          }
        }

        const updatePayload: any = {
          quantity: newQty,
          updatedAt: FieldValue.serverTimestamp(),
        };

        if (type === "entrada" && typeof cost === "number" && cost > 0) {
          updatePayload.unitCost = cost;
        }

        transaction.update(insumoRef, updatePayload);
        if (compSnap.exists) {
          transaction.update(compRef, updatePayload);
        }

        // Record movement in 'insumo_movements' collection inside transaction
        const movementRef = dbAdmin.collection("insumo_movements").doc();
        const movementPayload = {
          insumoId: componenteId,
          componenteId,
          insumoName: finalName,
          componenteName: finalName,
          companyId: companyId || insumoSnap.data()?.companyId || null,
          date: FieldValue.serverTimestamp(),
          type,
          movementCategory: type,
          previousQuantity: currentQty,
          newQuantity: newQty,
          quantity,
          reason: reason || (type === "entrada" ? "Entrada Manual" : "Saída Manual"),
          origin: origin || "Madrinha Principal",
          cost: cost || insumoSnap.data()?.unitCost || 0,
          user: user || "Madrinha Admin",
        };
        transaction.set(movementRef, movementPayload);
      });

      // Audit Log and Telegram alerts outside transaction
      await createAuditLog(
        'Estoque',
        type === 'entrada' ? 'Entrada de Estoque' : 'Saída de Estoque',
        componenteId,
        finalName,
        {
          details: {
            type,
            quantity,
            reason,
            origin,
            newQuantity: newQty
          }
        },
        companyId
      );

      if (minQtyAlert > 0 && newQty <= minQtyAlert) {
        notifyLowStock(finalName, newQty);
      }

      res.status(200).json({ success: true, newQuantity: newQty });
    } catch (error: any) {
      console.error("[inventoryController.recordMovement] Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao registrar movimentação." });
    }
  },

  /**
   * POST /api/inventory/reserve-order
   * Reserves required materials for a confirmed order without permanently deducting stock.
   */
  reserveOrderStock: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, orderData, userId } = req.body;
      if (!orderId) {
        res.status(400).json({ success: false, error: "ID do pedido é obrigatório." });
        return;
      }

      const outcome = await reserveOrderStockTx(orderId, {
        userId: userId || "Madrinha Admin",
        fallbackOrderData: orderData,
      });

      for (const alert of outcome.lowStockAlerts) {
        notifyLowStock(alert.name, alert.qty);
      }

      if (!outcome.alreadyProcessed) {
        await createAuditLog(
          "Estoque",
          "Reserva de Materiais por Pedido",
          orderId,
          orderData?.code || orderId,
          { details: { orderId, state: outcome.state, warnings: outcome.warnings } },
          orderData?.companyId
        );
      }

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[inventoryController.reserveOrderStock] Error:", error);
      const status = error.statusCode || 500;
      res.status(status).json({
        success: false,
        error: error.message || "Erro ao reservar materiais do pedido.",
      });
    }
  },

  /**
   * POST /api/inventory/deduct-order
   * Deducts products and insumos stock via centralized transactional engine.
   */
  deductOrderStock: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, orderData, userId, allowPartialStock } = req.body;

      if (!orderId) {
        res.status(400).json({ success: false, error: "ID do pedido é obrigatório." });
        return;
      }

      const outcome = await deductOrderStockTx(orderId, {
        userId: userId || "Madrinha Admin",
        fallbackOrderData: orderData,
        allowPartialStock: allowPartialStock === true,
      });

      for (const alert of outcome.lowStockAlerts) {
        notifyLowStock(alert.name, alert.qty);
      }

      if (!outcome.alreadyProcessed) {
        await createAuditLog(
          "Estoque",
          "Baixa por Pedido",
          orderId,
          orderData?.code || orderId,
          { details: { orderId, code: orderData?.code, state: outcome.state } },
          orderData?.companyId
        );
      }

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[inventoryController.deductOrderStock] Error:", error);
      if (error.isValidationError) {
        res.status(400).json({
          success: false,
          error: error.message,
          warnings: error.warnings,
        });
        return;
      }
      res.status(500).json({ success: false, error: error.message || "Erro ao deduzir estoque." });
    }
  },

  /**
   * POST /api/inventory/adjust-order
   * Applies ONLY the incremental stock delta when editing an order with reserved/deducted stock.
   */
  adjustOrderStock: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, newItems, userId } = req.body;
      if (!orderId || !Array.isArray(newItems)) {
        res.status(400).json({ success: false, error: "ID do pedido e itens atualizados são obrigatórios." });
        return;
      }

      const outcome = await adjustOrderStockForEditTx(orderId, newItems, {
        userId: userId || "Madrinha Admin",
      });

      for (const alert of outcome.lowStockAlerts) {
        notifyLowStock(alert.name, alert.qty);
      }

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[inventoryController.adjustOrderStock] Error:", error);
      res.status(500).json({ success: false, error: error.message || "Erro ao ajustar estoque do pedido." });
    }
  },

  /**
   * POST /api/inventory/restore-order
   * Releases pending reservations on cancellation. Never blindly restores consumed materials
   * unless explicitly passed via `recoveredItems`.
   */
  restoreOrderStock: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, orderData, recoveredItems, userId, notes, restoreProducts, restoreAddons } = req.body;

      if (!orderId) {
        res.status(400).json({ success: false, error: "ID do pedido é obrigatório." });
        return;
      }

      const outcome = await cancelAndRecoverOrderStockTx(orderId, {
        userId: userId || "Madrinha Admin",
        notes,
        recoveredItems: Array.isArray(recoveredItems) ? recoveredItems : [],
        restoreProducts: restoreProducts === true,
        restoreAddons: restoreAddons === true,
      });

      await createAuditLog(
        "Estoque",
        "Liberação / Recuperação de Estoque",
        orderId,
        orderData?.code || orderId,
        {
          details: {
            orderId,
            code: orderData?.code,
            state: outcome.state,
            releasedCount: outcome.releasedCount,
            recoveredCount: outcome.recoveredCount,
          },
        },
        orderData?.companyId
      );

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[inventoryController.restoreOrderStock] Error:", error);
      const status = error.statusCode || 500;
      res.status(status).json({ success: false, error: error.message || "Erro ao processar estoque do cancelamento." });
    }
  },

  /**
   * POST /api/inventory/cancel-recover-order
   * Explicit endpoint for canceling an order with selective material recovery selection.
   */
  cancelAndRecoverOrderStock: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, recoveredItems, userId, notes, restoreProducts, restoreAddons, markOrderCancelled } = req.body;

      if (!orderId) {
        res.status(400).json({ success: false, error: "ID do pedido é obrigatório." });
        return;
      }

      const outcome = await cancelAndRecoverOrderStockTx(orderId, {
        userId: userId || "Madrinha Admin",
        notes,
        recoveredItems: Array.isArray(recoveredItems) ? recoveredItems : [],
        restoreProducts: restoreProducts === true,
        restoreAddons: restoreAddons === true,
        markOrderCancelled: markOrderCancelled === true,
      });

      await createAuditLog(
        "Estoque",
        "Cancelamento com Recuperação Seletiva",
        orderId,
        orderId,
        {
          details: {
            orderId,
            state: outcome.state,
            releasedCount: outcome.releasedCount,
            recoveredCount: outcome.recoveredCount,
            notes,
          },
        }
      );

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[inventoryController.cancelAndRecoverOrderStock] Error:", error);
      const status = error.statusCode || 500;
      res.status(status).json({ success: false, error: error.message || "Erro ao cancelar pedido e recuperar materiais." });
    }
  },
};
