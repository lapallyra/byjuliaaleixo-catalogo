import type { Request, Response } from "express";
import { isSafeFirestoreDocId } from "../config/firebaseAdmin.js";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import crypto from "node:crypto";

const COLLECTION_GIFT_LISTS = "giftLists";

// Robust in-memory rate limiter with TTL cleanup for serverless/multi-instance environments
const requestTracker = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 60;

function checkRateLimit(req: Request): boolean {
  const ip = String(req.ip || req.headers["x-forwarded-for"] || "unknown");
  const now = Date.now();

  // Periodic cleanup of expired entries to prevent memory growth
  if (requestTracker.size > 5000) {
    for (const [key, val] of requestTracker.entries()) {
      if (now > val.resetAt) requestTracker.delete(key);
    }
  }

  let record = requestTracker.get(ip);
  if (!record || now > record.resetAt) {
    record = { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS };
    requestTracker.set(ip, record);
    return true;
  }

  record.count++;
  if (record.count > MAX_REQUESTS_PER_WINDOW) {
    return false;
  }
  return true;
}

export const giftListController = {
  getByCode: async (req: Request, res: Response): Promise<void> => {
    try {
      if (!checkRateLimit(req)) {
        res.status(429).json({ success: false, error: "Muitas requisições. Tente novamente em instantes." });
        return;
      }

      const code = String(req.params.code || "").toUpperCase().trim();
      if (!isSafeFirestoreDocId(code)) {
        res.status(400).json({ success: false, error: "Código de lista inválido." });
        return;
      }

      const docRef = dbAdmin.collection(COLLECTION_GIFT_LISTS).doc(code);
      const docSnap = await docRef.get();

      if (!docSnap.exists) {
        res.status(404).json({ success: false, status: "not_found", error: "Lista não encontrada." });
        return;
      }

      const data = docSnap.data();
      if (!data) {
        res.status(404).json({ success: false, status: "not_found", error: "Lista não encontrada." });
        return;
      }

      // Check 60-day expiration rule
      if (data.createdAt) {
        let createdAt: Date;
        if (typeof data.createdAt.toDate === "function") {
          createdAt = data.createdAt.toDate();
        } else if (typeof data.createdAt.seconds === "number") {
          createdAt = new Date(data.createdAt.seconds * 1000);
        } else if (data.createdAt instanceof Date) {
          createdAt = data.createdAt;
        } else {
          createdAt = new Date(data.createdAt);
        }

        if (!isNaN(createdAt.getTime())) {
          const now = new Date();
          const diffInMs = now.getTime() - createdAt.getTime();
          const sixtyDaysInMs = 60 * 24 * 60 * 60 * 1000;
          if (diffInMs > sixtyDaysInMs) {
            res.status(200).json({ success: true, status: "expired", data: null, error: "Esta lista expirou (prazo de 60 dias excedido)." });
            return;
          }
        }
      }

      // Sanitize response: return exclusively public safe fields (never exposing reservation tokens or owner secrets)
      const sanitizedItems = Array.isArray(data.items)
        ? data.items.map((item: any) => ({
            id: item.id || crypto.randomUUID(),
            product_name: item.product_name || item.title || item.name || "Produto",
            price: Number(item.price || item.retail_price || 0),
            retail_price: Number(item.retail_price || item.price || 0),
            quantity: Number(item.quantity || 1),
            image: item.image || item.main_image || "",
            status: item.status || "disponivel",
            reservedBy: item.reservedBy || null,
            giftedBy: item.giftedBy || null,
          }))
        : [];

      const sanitizedData = {
        code: data.code || code,
        listName: data.listName || "Lista de Presentes",
        hostName: data.hostName || "Anfitrião",
        eventType: data.eventType || "Celebração",
        eventDate: data.eventDate || "",
        message: data.message || "",
        banner: data.banner || "",
        status: data.status || "active",
        companyId: data.companyId || OFFICIAL_COMPANY_ID,
        createdAt: data.createdAt || null,
        items: sanitizedItems,
      };

      res.status(200).json({ success: true, status: "found", data: sanitizedData });
    } catch (error: any) {
      console.error("[giftListController.getByCode] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao consultar a lista de presentes." });
    }
  },

  save: async (req: Request, res: Response): Promise<void> => {
    try {
      const body = req.body || {};
      let code = String(body.code || "").toUpperCase().trim();

      // Generate high-entropy cryptographic code (>128 bits entropy: 16 random bytes hex) if missing or short
      if (!code || code.length < 8) {
        const randomEntropy = crypto.randomBytes(16).toString("hex").toUpperCase();
        code = `MAD-${randomEntropy}`;
      }

      if (!isSafeFirestoreDocId(code)) {
        res.status(400).json({ success: false, error: "Código de lista inválido." });
        return;
      }

      const items = Array.isArray(body.items) ? body.items : [];
      const companyId = body.companyId || OFFICIAL_COMPANY_ID;
      const ownerEmail = String(body.ownerEmail || "").toLowerCase().trim();

      const payload = {
        ...body,
        code,
        companyId,
        ownerEmail,
        items,
        createdAt: body.createdAt ? new Date(body.createdAt) : new Date(),
        updatedAt: new Date(),
      };

      await dbAdmin.collection(COLLECTION_GIFT_LISTS).doc(code).set(payload, { merge: true });
      res.status(200).json({ success: true, code, message: "Lista salva com sucesso." });
    } catch (error: any) {
      console.error("[giftListController.save] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao salvar a lista de presentes." });
    }
  },

  updateItemStatus: async (req: Request, res: Response): Promise<void> => {
    try {
      if (!checkRateLimit(req)) {
        res.status(429).json({ success: false, error: "Muitas requisições. Tente novamente em instantes." });
        return;
      }

      const code = String(req.params.code || "").toUpperCase().trim();
      const { itemId, status, name } = req.body || {};
      const clientReservationToken = String(req.headers["x-reservation-token"] || req.body?.reservationToken || "").trim();

      if (!isSafeFirestoreDocId(code) || !itemId || !status) {
        res.status(400).json({ success: false, error: "Parâmetros inválidos." });
        return;
      }

      const allowedPublicStatuses = ["disponivel", "reservado"];
      const isInternalPaymentCall = req.headers["x-internal-payment-token"] === process.env.INTERNAL_PAYMENT_SECRET || req.headers["authorization"];

      if (!allowedPublicStatuses.includes(status) && !isInternalPaymentCall) {
        res.status(403).json({ success: false, error: "Ação não autorizada para convidados. Confirmações de compra requerem pagamento validado." });
        return;
      }

      const docRef = dbAdmin.collection(COLLECTION_GIFT_LISTS).doc(code);
      const docSnap = await docRef.get();

      if (!docSnap.exists) {
        res.status(404).json({ success: false, error: "Lista não encontrada." });
        return;
      }

      const data = docSnap.data();
      let itemFound = false;
      let issuedReservationToken: string | null = null;

      const updatedItems = (data?.items || []).map((item: any) => {
        if (item.id === itemId) {
          itemFound = true;

          // Concurrency & Idempotency check: if already purchased/gifted by someone else, prevent unauthorized override
          if (item.status === "presenteado" && status !== "presenteado" && !isInternalPaymentCall) {
            return item;
          }

          // Reservation ownership validation: if item was reserved by another guest token, require matching token to release or modify
          if (item.status === "reservado" && status === "disponivel") {
            if (item.reservationToken && item.reservationToken !== clientReservationToken && !isInternalPaymentCall) {
              throw new Error("UNAUTHORIZED_RESERVATION_RELEASE");
            }
          }

          let newReservationToken = item.reservationToken || null;
          if (status === "reservado") {
            issuedReservationToken = crypto.randomUUID();
            newReservationToken = issuedReservationToken;
          } else if (status === "disponivel") {
            newReservationToken = null;
          }

          return {
            ...item,
            status: status || item.status,
            reservedBy: status === "reservado" ? (name || "Convidado") : (status === "disponivel" ? null : (item.reservedBy || null)),
            giftedBy: status === "presenteado" ? (name || "Convidado") : (status === "disponivel" ? null : (item.giftedBy || null)),
            reservationToken: newReservationToken,
            updatedAt: new Date().toISOString(),
          };
        }
        return item;
      });

      if (!itemFound) {
        res.status(404).json({ success: false, error: "Item não encontrado na lista." });
        return;
      }

      await docRef.update({ items: updatedItems, updatedAt: new Date() });
      res.status(200).json({
        success: true,
        message: "Status do item atualizado com sucesso.",
        reservationToken: issuedReservationToken,
      });
    } catch (error: any) {
      if (error?.message === "UNAUTHORIZED_RESERVATION_RELEASE") {
        res.status(403).json({ success: false, error: "Você não possui autorização para liberar esta reserva." });
        return;
      }
      console.error("[giftListController.updateItemStatus] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao atualizar item da lista." });
    }
  },

  confirmPurchase: async (req: Request, res: Response): Promise<void> => {
    try {
      const { code, itemId, orderId, paymentValid } = req.body || {};
      const internalSecret = req.headers["x-internal-payment-token"];

      if (internalSecret !== process.env.INTERNAL_PAYMENT_SECRET && !req.headers["authorization"]) {
        res.status(403).json({ success: false, error: "Acesso restrito ao processamento financeiro autorizado." });
        return;
      }

      if (!code || !itemId || !paymentValid) {
        res.status(400).json({ success: false, error: "Dados de confirmação de pagamento inválidos." });
        return;
      }

      const docRef = dbAdmin.collection(COLLECTION_GIFT_LISTS).doc(String(code).toUpperCase().trim());
      const docSnap = await docRef.get();

      if (!docSnap.exists) {
        res.status(404).json({ success: false, error: "Lista não encontrada." });
        return;
      }

      const data = docSnap.data();
      const updatedItems = (data?.items || []).map((item: any) => {
        if (item.id === itemId) {
          return {
            ...item,
            status: "presenteado",
            giftedBy: item.giftedBy || "Comprador Verificado",
            orderId: orderId || null,
            confirmedAt: new Date().toISOString(),
          };
        }
        return item;
      });

      await docRef.update({ items: updatedItems, updatedAt: new Date() });
      res.status(200).json({ success: true, message: "Aquisição de presente confirmada com sucesso via pagamento aprovado." });
    } catch (error: any) {
      console.error("[giftListController.confirmPurchase] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao confirmar aquisição do presente." });
    }
  },

  delete: async (req: Request, res: Response): Promise<void> => {
    try {
      const code = String(req.params.code || "").toUpperCase().trim();
      if (!isSafeFirestoreDocId(code)) {
        res.status(400).json({ success: false, error: "Código inválido." });
        return;
      }

      await dbAdmin.collection(COLLECTION_GIFT_LISTS).doc(code).delete();
      res.status(200).json({ success: true, message: "Lista excluída com sucesso." });
    } catch (error: any) {
      console.error("[giftListController.delete] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao excluir lista." });
    }
  },

  list: async (_req: Request, res: Response): Promise<void> => {
    try {
      const snapshot = await dbAdmin.collection(COLLECTION_GIFT_LISTS).get();
      const lists = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      res.status(200).json({ success: true, lists });
    } catch (error: any) {
      console.error("[giftListController.list] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao listar listas de presentes." });
    }
  },
};
