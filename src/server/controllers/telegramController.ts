import type { Request, Response } from "express";
import {
  dispatchTelegramMessage,
  getTelegramPublicStatus,
  listTelegramLogs,
  resendTelegramLog,
  saveTelegramPreferences,
  testTelegramConnection,
} from "../services/telegramService.js";

export const telegramController = {
  getStatus: async (_req: Request, res: Response): Promise<void> => {
    try {
      const status = await getTelegramPublicStatus();
      res.status(200).json({ success: true, ...status });
    } catch (error: any) {
      console.error("[telegramController.getStatus] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao consultar status da integração com o Telegram.",
      });
    }
  },

  updatePreferences: async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      // Explicitly ignore any secret fields sent by older clients
      const { preferences } = await saveTelegramPreferences(body);
      const status = await getTelegramPublicStatus();
      res.status(200).json({ success: true, preferences, ...status });
    } catch (error: any) {
      console.error("[telegramController.updatePreferences] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao salvar preferências de notificação do Telegram.",
      });
    }
  },

  testConnection: async (_req: Request, res: Response): Promise<void> => {
    try {
      const result = await testTelegramConnection();
      const status = await getTelegramPublicStatus();
      res.status(result.ok ? 200 : result.statusCode || 400).json({
        success: result.ok,
        ...result,
        status,
      });
    } catch (error: any) {
      console.error("[telegramController.testConnection] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        connected: false,
        error: "Erro interno ao testar conexão com o Telegram.",
      });
    }
  },

  send: async (req: Request, res: Response): Promise<void> => {
    try {
      const { type, message } = req.body || {};
      if (typeof message !== "string" || !message.trim() || message.length > 4000) {
        res.status(400).json({
          success: false,
          code: "TELEGRAM_INVALID_MESSAGE",
          error: "Mensagem inválida ou excede o limite de 4.000 caracteres.",
        });
        return;
      }

      const result = await dispatchTelegramMessage({
        type: typeof type === "string" && type.trim() ? type.trim() : "notification",
        message: message.trim(),
        source: "admin_api",
        logToFirestore: true,
      });

      if (result.ok) {
        res.status(200).json({
          success: true,
          status: result.status,
          code: result.code || null,
          messageId: result.messageId ?? null,
          logId: result.logId ?? null,
        });
        return;
      }

      res.status(result.statusCode || 502).json({
        success: false,
        code: result.code || "TELEGRAM_SEND_FAILED",
        error: result.error || "Não foi possível enviar a notificação ao Telegram.",
        logId: result.logId ?? null,
      });
    } catch (error: any) {
      console.error("[telegramController.send] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro interno ao enviar notificação ao Telegram.",
      });
    }
  },

  resend: async (req: Request, res: Response): Promise<void> => {
    try {
      const logId = String(req.params?.logId || req.body?.logId || "").trim();
      if (!logId) {
        res.status(400).json({
          success: false,
          code: "INVALID_LOG_ID",
          error: "Identificador da notificação ausente.",
        });
        return;
      }

      const result = await resendTelegramLog(logId);
      if (result.ok) {
        res.status(200).json({
          success: true,
          status: result.status,
          messageId: result.messageId ?? null,
          logId: result.logId ?? null,
        });
        return;
      }

      res.status(result.statusCode || 502).json({
        success: false,
        code: result.code || "TELEGRAM_RESEND_FAILED",
        error: result.error || "Não foi possível reenviar a notificação.",
        logId: result.logId ?? null,
      });
    } catch (error: any) {
      console.error("[telegramController.resend] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro interno ao reenviar notificação do Telegram.",
      });
    }
  },

  getLogs: async (req: Request, res: Response): Promise<void> => {
    try {
      const requested = Number(req.query?.limit);
      const limitCount = Number.isFinite(requested) ? requested : 25;
      const logs = await listTelegramLogs(limitCount);
      res.status(200).json({ success: true, logs });
    } catch (error: any) {
      console.error("[telegramController.getLogs] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao carregar histórico de notificações do Telegram.",
      });
    }
  },
};
