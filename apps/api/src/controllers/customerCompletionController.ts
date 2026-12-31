import crypto from "node:crypto";
import type { Request, Response } from "express";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import type { AdminSessionPayload } from "../middleware/adminSession.js";
import type { Customer, Order } from "@lapallyra/contracts";
import { isOfficialOperationRecord, preserveOrDefaultCompanyId } from "@lapallyra/brand-tokens";
import {
  COMPLETION_TOKEN_TTL_MS,
  type CompletionTokenRecord,
  buildCustomerUpdatePayload,
  buildSanitizedPublicCustomerView,
  buildWhatsappCompletionMessage,
  evaluateTokenRecord,
  generateRawCompletionToken,
  hashCompletionToken,
  isValidCompletionTokenFormat,
  isValidCustomerId,
  validateAndSanitizeCompletionPayload,
} from "../utils/customerCompletionCore.js";

import { resolveServerPublicOrigin } from "@lapallyra/domain-rules";
import { validateCpfOrCnpj } from "@lapallyra/domain-rules";

const COLLECTION_CUSTOMERS = "customers";
const COLLECTION_ORDERS = "orders";
const COLLECTION_TOKENS = "customer_completion_tokens";

// Lightweight in-memory IP rate limit for public token endpoints
const PUBLIC_RATE_WINDOW_MS = 60 * 1000;
const PUBLIC_GET_MAX_REQ = 45;
const PUBLIC_POST_MAX_REQ = 15;
const publicRateCounter = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(req: Request, bucket: "get" | "post", maxReq: number): boolean {
  const ipHash = crypto
    .createHash("sha256")
    .update(`${bucket}:${req.ip || "unknown"}`)
    .digest("hex")
    .slice(0, 16);
  const now = Date.now();
  if (publicRateCounter.size > 4000) {
    for (const [key, entry] of publicRateCounter.entries()) {
      if (now > entry.resetAt) publicRateCounter.delete(key);
    }
  }
  const current = publicRateCounter.get(ipHash);
  if (!current || now > current.resetAt) {
    publicRateCounter.set(ipHash, { count: 1, resetAt: now + PUBLIC_RATE_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > maxReq;
}

function normalizeRawTokenParam(raw: unknown): string {
  const str = String(raw || "").trim();
  try {
    return decodeURIComponent(str).replace(/\/+$/, "").trim();
  } catch {
    return str.replace(/\/+$/, "").trim();
  }
}

export const customerCompletionController = {
  /**
   * POST /api/admin/customers/:customerId/completion-link
   * Protected by requireAdminAuth.
   * Generates a unique 7-day completion token for an existing customer and revokes previous active tokens.
   */
  createCompletionLink: async (req: Request, res: Response): Promise<void> => {
    try {
      const customerId = String(req.params.customerId || "").trim();
      if (!isValidCustomerId(customerId)) {
        res.status(400).json({ success: false, error: "Identificador de cliente inválido." });
        return;
      }

      const customerRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(customerId);
      const customerSnap = await customerRef.get();
      if (!customerSnap.exists) {
        res.status(404).json({ success: false, error: "Cliente não encontrado." });
        return;
      }

      const customerData = { id: customerSnap.id, ...(customerSnap.data() as Record<string, any>) } as Customer;
      if (!isOfficialOperationRecord(customerData)) {
        res.status(404).json({ success: false, error: "Cliente não encontrado." });
        return;
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAtMs = nowMs + COMPLETION_TOKEN_TTL_MS;
      const expiresAt = new Date(expiresAtMs).toISOString();

      const adminSession = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
      const createdBy = adminSession?.sub || "admin";

      // Single-field query avoids requiring a composite index on (customerId, status)
      const existingTokensSnap = await dbAdmin
        .collection(COLLECTION_TOKENS)
        .where("customerId", "==", customerId)
        .limit(50)
        .get();

      const activeTokenDocs = existingTokensSnap.docs.filter(
        (docSnap) => (docSnap.data() as CompletionTokenRecord | undefined)?.status === "active"
      );

      const rawToken = generateRawCompletionToken();
      const tokenHash = hashCompletionToken(rawToken);
      const newTokenRef = dbAdmin.collection(COLLECTION_TOKENS).doc(tokenHash);

      const tokenRecord: CompletionTokenRecord = {
        customerId,
        companyId: preserveOrDefaultCompanyId(customerData.companyId),
        createdAt: nowIso,
        createdAtMs: nowMs,
        expiresAt,
        expiresAtMs,
        createdBy,
        status: "active",
        usedAt: null,
        revokedAt: null,
        revokedReason: null,
      };

      const batch = dbAdmin.batch();
      activeTokenDocs.forEach((docSnap) => {
        batch.update(docSnap.ref, {
          status: "revoked",
          revokedAt: nowIso,
          revokedReason: "replaced",
        });
      });
      batch.set(newTokenRef, tokenRecord);
      await batch.commit();

      const path = `/completar-cadastro/${rawToken}`;
      const url = `${resolveServerPublicOrigin(req)}${path}`;
      const whatsappMessage = buildWhatsappCompletionMessage(customerData.name || "", url);

      res.status(201).json({
        success: true,
        path,
        url,
        expiresAt,
        revokedPreviousCount: activeTokenDocs.length,
        whatsappMessage,
        customerName: customerData.name || "",
        customerContact: customerData.contact || customerData.phone || "",
      });
    } catch (error: any) {
      console.error("[customerCompletionController.createCompletionLink] Error:", error);
      res.status(500).json({
        success: false,
        error: "Não foi possível gerar o link de cadastro no momento.",
      });
    }
  },

  /**
   * GET /api/public/customer-completion/:token
   * Public endpoint (no login required).
   * Validates token and returns strictly minimized non-sensitive customer fields.
   */
  getPublicCompletionData: async (req: Request, res: Response): Promise<void> => {
    if (isRateLimited(req, "get", PUBLIC_GET_MAX_REQ)) {
      res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        error: "Muitas tentativas em sequência. Aguarde um instante e tente novamente.",
      });
      return;
    }

    try {
      const rawToken = normalizeRawTokenParam(req.params.token);
      if (!isValidCompletionTokenFormat(rawToken)) {
        res.status(404).json({
          success: false,
          code: "INVALID_TOKEN",
          error: "Link de cadastro inválido ou não encontrado.",
        });
        return;
      }

      const tokenHash = hashCompletionToken(rawToken);
      const tokenSnap = await dbAdmin.collection(COLLECTION_TOKENS).doc(tokenHash).get();
      const tokenData = tokenSnap.exists ? (tokenSnap.data() as CompletionTokenRecord) : null;

      const evaluation = evaluateTokenRecord(tokenData, Date.now());
      if (evaluation.valid === false) {
        const failed = evaluation as Extract<typeof evaluation, { valid: false }>;
        res.status(failed.statusCode).json({
          success: false,
          code: failed.code,
          error: failed.error,
        });
        return;
      }

      const customerSnap = await dbAdmin
        .collection(COLLECTION_CUSTOMERS)
        .doc(tokenData!.customerId)
        .get();

      if (!customerSnap.exists) {
        res.status(404).json({
          success: false,
          code: "CUSTOMER_NOT_FOUND",
          error: "Cadastro não encontrado. Solicite um novo link à nossa equipe.",
        });
        return;
      }

      const customerData = { id: customerSnap.id, ...(customerSnap.data() as Record<string, any>) } as Customer;
      const sanitizedView = buildSanitizedPublicCustomerView(customerData);

      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
      res.status(200).json({
        success: true,
        ...sanitizedView,
        expiresAt: tokenData!.expiresAt,
      });
    } catch (error: any) {
      console.error("[customerCompletionController.getPublicCompletionData] Error:", error);
      res.status(500).json({
        success: false,
        code: "SERVER_ERROR",
        error: "Não foi possível carregar os dados do link neste momento.",
      });
    }
  },

  /**
   * POST /api/public/customer-completion/:token
   * Public endpoint (no login required).
   * Atomically validates token, updates ONLY the original existing customer document with whitelisted fields,
   * recalculates Stage 91 automatic status, and invalidates the token.
   */
  submitPublicCompletionData: async (req: Request, res: Response): Promise<void> => {
    if (isRateLimited(req, "post", PUBLIC_POST_MAX_REQ)) {
      res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        error: "Muitas tentativas em sequência. Aguarde um instante e tente novamente.",
      });
      return;
    }

    try {
      const rawToken = normalizeRawTokenParam(req.params.token);
      if (!isValidCompletionTokenFormat(rawToken)) {
        res.status(404).json({
          success: false,
          code: "INVALID_TOKEN",
          error: "Link de cadastro inválido ou não encontrado.",
        });
        return;
      }

      const tokenHash = hashCompletionToken(rawToken);
      const tokenRef = dbAdmin.collection(COLLECTION_TOKENS).doc(tokenHash);

      // Pre-check token outside transaction to resolve customerId and existing valid CPF/CNPJ
      const preTokenSnap = await tokenRef.get();
      const preTokenData = preTokenSnap.exists ? (preTokenSnap.data() as CompletionTokenRecord) : null;
      const preEval = evaluateTokenRecord(preTokenData, Date.now());
      if (preEval.valid === false) {
        const failed = preEval as Extract<typeof preEval, { valid: false }>;
        res.status(failed.statusCode).json({
          success: false,
          code: failed.code,
          error: failed.error,
        });
        return;
      }

      const customerId = preTokenData!.customerId;
      const customerRef = dbAdmin.collection(COLLECTION_CUSTOMERS).doc(customerId);
      const preCustomerSnap = await customerRef.get();
      if (!preCustomerSnap.exists) {
        res.status(404).json({
          success: false,
          code: "CUSTOMER_NOT_FOUND",
          error: "Cadastro original não encontrado.",
        });
        return;
      }

      const preCustomerData = preCustomerSnap.data() as Record<string, any>;
      const storedRawDoc = String(preCustomerData?.cpfCnpj || preCustomerData?.cpf || "").trim();
      const existingValidCpfCnpj = validateCpfOrCnpj(storedRawDoc).valid ? storedRawDoc : undefined;

      const validation = validateAndSanitizeCompletionPayload(req.body, { existingValidCpfCnpj });
      if (validation.valid === false) {
        const failed = validation as Extract<typeof validation, { valid: false }>;
        res.status(400).json({
          success: false,
          code: "VALIDATION_ERROR",
          error: failed.error,
          errors: failed.errors,
        });
        return;
      }
      const validatedData = (validation as Extract<typeof validation, { valid: true }>).data;

      // Fetch customer's existing orders (bounded) to accurately recalculate Stage 91 automatic status
      const ordersSnap = await dbAdmin
        .collection(COLLECTION_ORDERS)
        .where("customerId", "==", customerId)
        .limit(200)
        .get();

      const customerOrders: Order[] = ordersSnap.docs.map((docSnap) => ({
        id: docSnap.id,
        ...(docSnap.data() as Record<string, any>),
      })) as Order[];

      const txResult = await dbAdmin.runTransaction(async (tx) => {
        const txNow = new Date();
        const txNowMs = txNow.getTime();
        const txNowIso = txNow.toISOString();

        const freshTokenSnap = await tx.get(tokenRef);
        const freshTokenData = freshTokenSnap.exists
          ? (freshTokenSnap.data() as CompletionTokenRecord)
          : null;

        const evalResult = evaluateTokenRecord(freshTokenData, txNowMs);
        if (evalResult.valid === false) {
          const failed = evalResult as Extract<typeof evalResult, { valid: false }>;
          return {
            ok: false as const,
            statusCode: failed.statusCode,
            code: failed.code,
            error: failed.error,
          };
        }

        const freshCustomerSnap = await tx.get(customerRef);
        if (!freshCustomerSnap.exists) {
          return {
            ok: false as const,
            statusCode: 404 as const,
            code: "CUSTOMER_NOT_FOUND",
            error: "Cadastro original não encontrado.",
          };
        }

        const existingCustomer = {
          id: freshCustomerSnap.id,
          ...(freshCustomerSnap.data() as Record<string, any>),
        } as Customer;

        const { updateData, recalculatedStatus } = buildCustomerUpdatePayload(
          existingCustomer,
          validatedData,
          customerOrders,
          txNow
        );

        // Update ONLY the existing customer document (never creates a duplicate)
        tx.update(customerRef, updateData);

        // Immediately invalidate token so link cannot be reused
        tx.update(tokenRef, {
          status: "used",
          usedAt: txNowIso,
        });

        return {
          ok: true as const,
          status: recalculatedStatus,
        };
      });

      if (!txResult.ok) {
        res.status(txResult.statusCode).json({
          success: false,
          code: txResult.code,
          error: txResult.error,
        });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Seu cadastro foi atualizado com sucesso!",
        status: txResult.status,
      });
    } catch (error: any) {
      console.error("[customerCompletionController.submitPublicCompletionData] Error:", error);
      res.status(500).json({
        success: false,
        code: "SERVER_ERROR",
        error: "Não foi possível salvar as informações no momento. Tente novamente.",
      });
    }
  },
};
