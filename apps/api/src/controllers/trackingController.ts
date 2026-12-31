import crypto from "node:crypto";
import type { Request, Response } from "express";
import {
  classifyFirebaseAdminError,
  getFirebaseAdminDiagnosticSummary,
  isSafeFirestoreDocId,
} from "../config/firebaseAdmin.js";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { isOfficialOperationRecord } from "@lapallyra/brand-tokens";
import {
  buildTrackingPath,
  buildTrackingWhatsappUrl,
  isValidTrackingCodeFormat,
  isValidTrackingToken,
  normalizeTrackingToken,
  resolvePublicOrderTracking,
  type TrackingStoreInfo,
} from "@lapallyra/domain-rules";
import { resolveServerPublicOrigin } from "@lapallyra/domain-rules";
import {
  completeOrderLinkRecoveryWithCode,
  pollOrderLinkRecovery,
  recoverOrderLinkByFirebaseSession,
  requestOrderLinkRecovery,
} from "../services/orderAccessService.js";
import type { OwnershipChallengeChannel } from "../services/pendingOwnershipVerificationService.js";

const COLLECTION_ORDERS = "orders";
const PUBLIC_RATE_WINDOW_MS = 60 * 1000;
const PUBLIC_TRACKING_MAX_REQ = 60;
const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(req: Request): boolean {
  const ipHash = crypto
    .createHash("sha256")
    .update(`tracking:${req.ip || "unknown"}`)
    .digest("hex")
    .slice(0, 16);
  const now = Date.now();
  if (rateLimitBuckets.size > 4000) {
    for (const [key, entry] of rateLimitBuckets.entries()) {
      if (now > entry.resetAt) rateLimitBuckets.delete(key);
    }
  }
  const current = rateLimitBuckets.get(ipHash);
  if (!current || now > current.resetAt) {
    rateLimitBuckets.set(ipHash, { count: 1, resetAt: now + PUBLIC_RATE_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > PUBLIC_TRACKING_MAX_REQ;
}

function tokensMatchSafely(expected: string, provided: string): boolean {
  const normExpected = normalizeTrackingToken(expected);
  const normProvided = normalizeTrackingToken(provided);
  if (!isValidTrackingToken(normExpected) || !isValidTrackingToken(normProvided)) {
    return false;
  }
  const bufA = Buffer.from(normExpected, "utf8");
  const bufB = Buffer.from(normProvided, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}



async function fetchStoreBranding(): Promise<TrackingStoreInfo> {
  const defaults: TrackingStoreInfo = {
    storeName: "Madrinha dos Personalizados",
    storeLogo: "",
  };
  try {
    let snap = await dbAdmin.collection("settings").doc("madrinha").get();
    if (!snap.exists) {
      snap = await dbAdmin.collection("settings").doc("pallyra").get();
    }
    if (!snap.exists) return defaults;
    const data = snap.data() as Record<string, any>;
    const logoCandidate =
      data.logoUrl ||
      data.logo ||
      data.storeLogo ||
      data.branding?.logoUrl ||
      data.site?.logoUrl ||
      "";
    const nameCandidate =
      data.storeName || data.name || data.branding?.name || defaults.storeName;
    return {
      storeName: String(nameCandidate || defaults.storeName).trim(),
      storeLogo: typeof logoCandidate === "string" ? logoCandidate.trim() : "",
    };
  } catch {
    return defaults;
  }
}

async function findOrderDocByCodeOrId(
  identifier: string
): Promise<FirebaseFirestore.DocumentSnapshot | null> {
  const cleanId = String(identifier || "").trim();
  if (!cleanId) return null;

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

export const trackingController = {
  /**
   * GET /api/public/tracking/:code?t=<trackingToken>
   * Public token-protected endpoint returning strictly sanitized order tracking data (NO PII/costs/notes).
   */
  getPublicTracking: async (req: Request, res: Response): Promise<void> => {
    try {
      res.setHeader("Cache-Control", "no-store, private, max-age=0");

      if (isRateLimited(req)) {
        res.status(429).json({
          success: false,
          error: "Muitas consultas em pouco tempo. Aguarde um instante e tente novamente.",
        });
        return;
      }

      const rawCode = String(req.params.code || "").trim().toUpperCase();
      const rawToken = String(req.query.t || "").trim();

      // Generic error avoids leaking whether a code exists without a valid token
      if (!isValidTrackingCodeFormat(rawCode) || !isValidTrackingToken(rawToken)) {
        res.status(404).json({
          success: false,
          error: "Link de acompanhamento inválido ou incompleto.",
        });
        return;
      }

      const orderDoc = await findOrderDocByCodeOrId(rawCode);
      if (!orderDoc || !orderDoc.exists) {
        res.status(404).json({
          success: false,
          error: "Link de acompanhamento inválido ou expirado.",
        });
        return;
      }

      const orderData = { id: orderDoc.id, ...(orderDoc.data() as Record<string, any>) } as any;
      if (!isOfficialOperationRecord(orderData)) {
        res.status(404).json({
          success: false,
          error: "Link de acompanhamento inválido ou expirado.",
        });
        return;
      }

      const storedToken = typeof orderData.trackingToken === "string" ? orderData.trackingToken : "";
      if (!storedToken || !tokensMatchSafely(storedToken, rawToken)) {
        res.status(404).json({
          success: false,
          error: "Link de acompanhamento inválido ou expirado.",
        });
        return;
      }

      const storeInfo = await fetchStoreBranding();
      const tracking = resolvePublicOrderTracking(orderData, storeInfo);

      res.status(200).json({
        success: true,
        tracking,
      });
    } catch (error) {
      const classified = classifyFirebaseAdminError(
        error,
        "Não foi possível consultar o acompanhamento agora. Tente novamente em instantes."
      );
      console.error("[trackingController.getPublicTracking] Error:", {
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
   * POST /api/admin/orders/:id/tracking-link
   * Protected by requireAdminAuth.
   * Ensures the order has a unique trackingToken (supports legacy orders) and returns shareable URLs.
   */
  getOrCreateAdminTrackingLink: async (req: Request, res: Response): Promise<void> => {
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

      const orderData = orderDoc.data() as Record<string, any>;
      if (!isOfficialOperationRecord(orderData)) {
        res.status(404).json({ success: false, error: "Pedido não encontrado." });
        return;
      }

      const orderCode = String(orderData.code || orderDoc.id).trim().toUpperCase();
      let trackingToken =
        typeof orderData.trackingToken === "string"
          ? normalizeTrackingToken(orderData.trackingToken)
          : "";

      if (!isValidTrackingToken(trackingToken)) {
        trackingToken = crypto.randomBytes(16).toString("hex");
        await orderDoc.ref.update({
          trackingToken,
          trackingLinkCreatedAt: new Date().toISOString(),
        });
      }

      const trackingPath = buildTrackingPath(orderCode, trackingToken);
      const baseUrl = resolveServerPublicOrigin(req);
      const trackingUrl = `${baseUrl}${trackingPath}`;
      const whatsappUrl = buildTrackingWhatsappUrl(orderCode, trackingUrl, orderData.contact);

      res.status(200).json({
        success: true,
        orderId: orderDoc.id,
        code: orderCode,
        trackingToken,
        trackingPath,
        trackingUrl,
        whatsappUrl,
      });
    } catch (error) {
      const classified = classifyFirebaseAdminError(
        error,
        "Não foi possível gerar o link de acompanhamento."
      );
      console.error("[trackingController.getOrCreateAdminTrackingLink] Error:", {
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
   * POST /api/public/tracking/recovery/request-challenge
   */
  requestTrackingRecovery: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, cpfCnpj, channel } = req.body || {};
      const resolvedChannel: OwnershipChallengeChannel =
        channel === "email" ? "email" : "whatsapp";
      const result = await requestOrderLinkRecovery({
        req,
        orderCodeOrId: String(orderId || ""),
        cpfCnpj: String(cpfCnpj || ""),
        channel: resolvedChannel,
        scope: "tracking",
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
      console.error("[trackingController.requestTrackingRecovery] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao solicitar recuperação do acompanhamento." });
    }
  },

  /**
   * POST /api/public/tracking/recovery/verify-code
   */
  verifyTrackingRecoveryCode: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, challengeId, code, cpfCnpj } = req.body || {};
      const result = await completeOrderLinkRecoveryWithCode({
        req,
        orderCodeOrId: String(orderId || ""),
        challengeId: String(challengeId || ""),
        code: String(code || ""),
        cpfCnpj: String(cpfCnpj || ""),
        scope: "tracking",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[trackingController.verifyTrackingRecoveryCode] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao validar código de recuperação." });
    }
  },

  /**
   * POST /api/public/tracking/recovery/poll
   */
  pollTrackingRecovery: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId, challengeId, pollSecret, cpfCnpj } = req.body || {};
      const result = await pollOrderLinkRecovery({
        orderCodeOrId: String(orderId || ""),
        challengeId: String(challengeId || ""),
        pollSecret: String(pollSecret || ""),
        cpfCnpj: String(cpfCnpj || ""),
        scope: "tracking",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[trackingController.pollTrackingRecovery] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao consultar verificação do acompanhamento." });
    }
  },

  /**
   * POST /api/public/tracking/recovery/session
   */
  recoverTrackingWithSession: async (req: Request, res: Response): Promise<void> => {
    try {
      const { orderId } = req.body || {};
      const result = await recoverOrderLinkByFirebaseSession({
        req,
        orderCodeOrId: String(orderId || ""),
        scope: "tracking",
      });
      if (!result.ok) {
        res.status((result as any).statusCode || 400).json({ success: false, error: (result as any).error });
        return;
      }
      res.status(200).json({ success: true, ...result });
    } catch (error: any) {
      console.error("[trackingController.recoverTrackingWithSession] Error:", error);
      res.status(500).json({ success: false, error: "Erro ao recuperar acompanhamento pela conta autenticada." });
    }
  },
};
