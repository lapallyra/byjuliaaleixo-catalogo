import type { Request, Response } from "express";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { FieldValue } from "firebase-admin/firestore";
import type { ProductionBatch } from "@lapallyra/contracts";
import {
  cancelAndRecoverOrderStockTx,
  deductOrderStockTx,
  recordOrderEquipmentUsageTx,
  updateOrderProductionStageTx,
} from "../services/orderStockService.js";
import {
  listProductionLosses,
  registerProductionLossesBatch,
  reverseProductionLoss,
} from "../services/productionLossService.js";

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
    await dbAdmin.collection("audit_logs").add({
      correlationId: Math.random().toString(36).substring(2, 15),
      timestamp: FieldValue.serverTimestamp(),
      date: now.toISOString().split("T")[0],
      time: now.toLocaleTimeString("pt-BR"),
      user: {
        uid: "backend-system",
        email: "backend@erp.com",
        name: "Sistema Backend",
        role: "Administrador",
      },
      module,
      action,
      resourceId,
      resourceName,
      oldData: data?.oldData || null,
      newData: data?.newData || null,
      origin: "Backend API",
      details: data?.details || null,
      companyId: companyId || null,
    });
  } catch (error) {
    console.error("[createAuditLog] Error in production audit:", error);
  }
};

export const productionController = {
  /**
   * POST /api/production/start
   * Delegates stock consumption & stage update to centralized orderStockService
   * so there are never duplicate or conflicting stock deductions.
   */
  startProduction: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, batchId, userId, allowPartialStock } = req.body;

      if (!orderId && !batchId) {
        res.status(400).json({
          success: false,
          error: "Identificador (orderId ou batchId) é obrigatório.",
        });
        return;
      }

      const actor = userId || "Madrinha Admin";
      const targetOrderIds: string[] = [];
      let batchDoc: ProductionBatch | null = null;
      let batchRef: FirebaseFirestore.DocumentReference | null = null;

      if (batchId) {
        batchRef = dbAdmin.collection("productionBatches").doc(batchId);
        const bSnap = await batchRef.get();
        if (!bSnap.exists) {
          res.status(404).json({ success: false, error: "Lote de produção não encontrado." });
          return;
        }
        batchDoc = bSnap.data() as ProductionBatch;
        for (const oid of batchDoc.orderIds || []) {
          targetOrderIds.push(oid);
        }
      } else if (orderId) {
        targetOrderIds.push(orderId);
      }

      const warnings: string[] = [];
      for (const oid of targetOrderIds) {
        try {
          await deductOrderStockTx(oid, {
            userId: actor,
            allowPartialStock: allowPartialStock === true,
          });
          await updateOrderProductionStageTx(oid, "em_producao", {
            userId: actor,
            notes: batchDoc ? `Iniciado via Lote ${batchDoc.code || batchId}` : "Produção iniciada",
          });
        } catch (err: any) {
          if (err.isValidationError && Array.isArray(err.warnings)) {
            warnings.push(...err.warnings);
          } else {
            throw err;
          }
        }
      }

      if (warnings.length > 0) {
        res.status(400).json({
          success: false,
          error: "Estoque insuficiente para iniciar a produção.",
          warnings,
        });
        return;
      }

      if (batchRef) {
        await batchRef.update({
          status: "em_producao",
          startedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
          history: FieldValue.arrayUnion({
            status: "em_producao",
            timestamp: new Date().toISOString(),
            notes: "Produção do lote iniciada via serviço central de estoque.",
          }),
        });
      }

      await createAuditLog(
        "Produção",
        batchDoc ? "Início de Produção por Lote" : "Início de Produção de Pedido",
        batchId || orderId,
        batchDoc ? `Lote ${batchDoc.code}` : orderId,
        { details: { orderId, batchId, orderIds: targetOrderIds } },
        batchDoc?.companyId
      );

      res.status(200).json({
        success: true,
        message: "Produção iniciada e materiais contabilizados com sucesso.",
      });
    } catch (error: any) {
      console.error("[startProduction] Error starting production:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro interno ao iniciar produção.",
      });
    }
  },

  /**
   * POST /api/production/cancel
   * Releases reservations and restores ONLY materials explicitly marked as recovered.
   */
  cancelProduction: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, batchId, userId, recoveredItems, notes } = req.body;

      if (!orderId && !batchId) {
        res.status(400).json({
          success: false,
          error: "Identificador (orderId ou batchId) é obrigatório.",
        });
        return;
      }

      const actor = userId || "Madrinha Admin";
      const targetOrderIds: string[] = [];
      let batchDoc: ProductionBatch | null = null;
      let batchRef: FirebaseFirestore.DocumentReference | null = null;

      if (batchId) {
        batchRef = dbAdmin.collection("productionBatches").doc(batchId);
        const bSnap = await batchRef.get();
        if (!bSnap.exists) {
          res.status(404).json({ success: false, error: "Lote não encontrado." });
          return;
        }
        batchDoc = bSnap.data() as ProductionBatch;
        for (const oid of batchDoc.orderIds || []) {
          targetOrderIds.push(oid);
        }
      } else if (orderId) {
        targetOrderIds.push(orderId);
      }

      for (const oid of targetOrderIds) {
        await cancelAndRecoverOrderStockTx(oid, {
          userId: actor,
          notes: notes || (batchDoc ? `Cancelamento Lote ${batchDoc.code || batchId}` : "Cancelamento de produção"),
          recoveredItems: Array.isArray(recoveredItems) ? recoveredItems : [],
        });
        await updateOrderProductionStageTx(oid, "aguardando_producao", {
          userId: actor,
          notes: "Produção cancelada / retornada para fila",
        });
      }

      if (batchRef) {
        await batchRef.update({
          status: "aberto",
          updatedAt: FieldValue.serverTimestamp(),
          history: FieldValue.arrayUnion({
            status: "aberto",
            timestamp: new Date().toISOString(),
            notes: "Produção cancelada com liberação de reservas e recuperação seletiva.",
          }),
        });
      }

      await createAuditLog(
        "Produção",
        batchDoc ? "Cancelamento de Lote" : "Cancelamento de Produção",
        batchId || orderId,
        batchDoc ? `Lote ${batchDoc.code}` : orderId,
        { details: { orderId, batchId, recoveredCount: Array.isArray(recoveredItems) ? recoveredItems.length : 0 } },
        batchDoc?.companyId
      );

      res.status(200).json({
        success: true,
        message: "Produção cancelada conforme materiais efetivamente recuperados.",
      });
    } catch (error: any) {
      console.error("[cancelProduction] Error cancelling production:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro interno ao cancelar produção.",
      });
    }
  },

  /**
   * POST /api/production/stage
   * Transitions an order's canonical production stage with automatic date/time logging,
   * preserving strict distinction between financial, production, and delivery statuses.
   */
  updateStage: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, stage, userId, notes } = req.body;
      if (!orderId || !stage) {
        res.status(400).json({
          success: false,
          error: "orderId e stage são obrigatórios.",
        });
        return;
      }

      const outcome = await updateOrderProductionStageTx(orderId, stage, {
        userId: userId || "Madrinha Admin",
        notes,
      });

      await createAuditLog(
        "Produção",
        "Alteração de Etapa de Produção",
        orderId,
        outcome.order?.code || orderId,
        { details: { stage: outcome.stage, label: outcome.label, notes } },
        outcome.order?.companyId
      );

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[productionController.updateStage] Error:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro ao atualizar etapa de produção.",
      });
    }
  },

  /**
   * POST /api/production/equipment-usage
   * Idempotently reconciles and records actual vs estimated equipment usage for an order,
   * updating each equipment's accumulatedUsage by net delta only (never deducting insumo stock).
   */
  recordEquipmentUsage: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, actualUsages, estimatedUsages, userId, notes } = req.body || {};
      if (!orderId || !Array.isArray(actualUsages)) {
        res.status(400).json({
          success: false,
          error: "orderId e actualUsages são obrigatórios.",
        });
        return;
      }

      const actor = userId || "Madrinha Admin";
      const outcome = await recordOrderEquipmentUsageTx(orderId, actualUsages, {
        userId: actor,
      });

      await createAuditLog(
        "Produção",
        "Registro de Uso de Equipamentos",
        orderId,
        orderId,
        {
          details: {
            usagesCount: actualUsages.length,
            alreadyProcessed: outcome.alreadyProcessed,
            appliedUsagesSnapshot: outcome.equipmentUsageControl?.appliedUsagesSnapshot,
            notes,
          },
        }
      );

      res.status(200).json(outcome);
    } catch (error: any) {
      console.error("[productionController.recordEquipmentUsage] Error:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro ao registrar uso de equipamentos.",
      });
    }
  },

  /**
   * GET /api/production/losses?orderId=...&limit=...
   * Lists registered losses/reworks for an order or globally.
   */
  listLosses: async (req: Request, res: Response): Promise<void> => {
    try {
      const orderId = typeof req.query.orderId === "string" ? req.query.orderId.trim() : undefined;
      const limitRaw = typeof req.query.limit === "string" ? Number(req.query.limit) : 200;
      const records = await listProductionLosses({
        orderId: orderId || undefined,
        limit: Number.isFinite(limitRaw) ? limitRaw : 200,
      });
      res.status(200).json({ success: true, records });
    } catch (error: any) {
      console.error("[productionController.listLosses] Error:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro ao listar perdas e retrabalhos.",
      });
    }
  },

  /**
   * POST /api/production/losses
   * Registers one or more production losses/reworks atomically with idempotency,
   * unit conversion, optional existing stock-movement linking, and equipment damage tracking.
   */
  registerLosses: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, companyId, entries, batchIdempotencyKey, userId } = req.body || {};
      if (!orderId || typeof orderId !== "string") {
        res.status(400).json({ success: false, error: "orderId é obrigatório." });
        return;
      }
      if (!Array.isArray(entries) || entries.length === 0) {
        res.status(400).json({
          success: false,
          error: "Inclua ao menos uma perda antes de registrar.",
        });
        return;
      }

      const session = (req as any).adminSession;
      const actorName =
        String(session?.name || session?.displayName || userId || session?.email || "Equipe").trim();
      const actorUserId = String(session?.sub || session?.email || "").trim() || undefined;

      const result = await registerProductionLossesBatch({
        orderId: orderId.trim(),
        companyId: typeof companyId === "string" ? companyId.trim() : undefined,
        entries,
        actorName,
        actorUserId,
        batchIdempotencyKey:
          typeof batchIdempotencyKey === "string" ? batchIdempotencyKey.trim() : undefined,
      });

      await createAuditLog(
        "Perdas e Retrabalhos",
        "Registro de Perdas Vinculadas ao Pedido",
        orderId.trim(),
        orderId.trim(),
        {
          details: {
            createdCount: result.createdCount,
            alreadyAccountedCount: result.alreadyAccountedCount,
            stockMovementsCreated: result.stockMovementsCreated,
            maintenanceRecordsCreated: result.maintenanceRecordsCreated,
            totalAddedCost: result.totalAddedCost,
            actorName,
          },
        },
        typeof companyId === "string" ? companyId.trim() : undefined
      );

      res.status(200).json(result);
    } catch (error: any) {
      console.error("[productionController.registerLosses] Error:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro ao registrar perdas e retrabalhos.",
      });
    }
  },

  /**
   * POST /api/production/losses/:id/reverse
   * Reverses a loss via traceable compensatory entry without deleting historical records.
   */
  reverseLoss: async (req: Request, res: Response): Promise<void> => {
    try {
      const lossId = String(req.params.id || "").trim();
      const { reason, restoreStock, idempotencyKey, userId } = req.body || {};
      if (!lossId) {
        res.status(400).json({ success: false, error: "ID do registro é obrigatório." });
        return;
      }
      if (!reason || typeof reason !== "string" || !reason.trim()) {
        res.status(400).json({ success: false, error: "Motivo do estorno é obrigatório." });
        return;
      }

      const session = (req as any).adminSession;
      const actorName =
        String(session?.name || session?.displayName || userId || session?.email || "Equipe").trim();
      const actorUserId = String(session?.sub || session?.email || "").trim() || undefined;

      const result = await reverseProductionLoss({
        lossId,
        reason: reason.trim(),
        actorName,
        actorUserId,
        restoreStock: restoreStock !== false,
        idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey.trim() : undefined,
      });

      await createAuditLog(
        "Perdas e Retrabalhos",
        "Estorno Compensatório de Perda",
        lossId,
        result.originalRecord.orderCode || lossId,
        {
          details: {
            reason: reason.trim(),
            stockRestored: result.stockRestored,
            alreadyReversed: result.alreadyReversed,
            actorName,
          },
        }
      );

      res.status(200).json(result);
    } catch (error: any) {
      console.error("[productionController.reverseLoss] Error:", error);
      res.status(error.statusCode || 500).json({
        success: false,
        error: error.message || "Erro ao estornar perda.",
      });
    }
  },
};
