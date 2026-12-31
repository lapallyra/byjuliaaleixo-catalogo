import crypto from "node:crypto";
import type { Request, Response } from "express";
import { SUPABASE_STORAGE_BUCKETS } from "../db/rlsCatalog.js";
import { resolveVerifiedAdminSessionFromRequest } from "../middleware/adminSession.js";
import { resolveVerifiedCustomerFromRequest } from "../services/authService.js";
import { logSafeError } from "../utils/safeLogger.js";
import {
  confirmSignedUploadIntent,
  createSignedDownloadUrl,
  createSignedUploadIntent,
  StorageSecurityError,
  type StorageCallerContext,
  type SupabaseBucketId,
} from "../services/supabaseStorageService.js";

async function resolveStorageCaller(req: Request): Promise<StorageCallerContext> {
  const adminSession = await resolveVerifiedAdminSessionFromRequest(req);
  if (adminSession) {
    const linked = [adminSession.uid, adminSession.firebaseUid, adminSession.supabaseUid].filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0
    );
    return {
      kind: "staff",
      uid: adminSession.uid || adminSession.sub,
      linkedUids: Array.from(new Set(linked)),
      email: adminSession.email || null,
      staffRole: adminSession.role,
    };
  }

  const verifiedCustomer = await resolveVerifiedCustomerFromRequest(req);
  if (verifiedCustomer) {
    return {
      kind: "customer",
      uid: verifiedCustomer.uid,
      linkedUids: [verifiedCustomer.uid],
      email: verifiedCustomer.email || null,
    };
  }

  const rawSessionHeader = String(req.headers["x-personalization-session"] || "").trim();
  if (/^[a-zA-Z0-9_-]{16,128}$/.test(rawSessionHeader)) {
    const sessionHash = crypto.createHash("sha256").update(rawSessionHeader, "utf8").digest("hex");
    return {
      kind: "customer",
      uid: `session:${sessionHash}`,
      sessionHash,
    };
  }

  return { kind: "anonymous" };
}

function handleStorageError(res: Response, error: unknown): void {
  if (error instanceof StorageSecurityError) {
    res.status(error.statusCode).json({
      success: false,
      code: error.code,
      error: error.message,
    });
    return;
  }
  logSafeError("supabaseStorageController", "Erro inesperado ao processar operação de Storage.", error);
  res.status(500).json({
    success: false,
    error: "Erro interno ao processar operação de Storage.",
  });
}

export const supabaseStorageController = {
  getBucketsPolicy: (_req: Request, res: Response): void => {
    res.status(200).json({
      success: true,
      buckets: SUPABASE_STORAGE_BUCKETS,
    });
  },

  requestSignedUpload: async (req: Request, res: Response): Promise<void> => {
    try {
      const caller = await resolveStorageCaller(req);
      const { bucketId, objectPath, declaredMime, expectedSizeBytes } = req.body || {};
      const result = await createSignedUploadIntent(
        {
          bucketId: String(bucketId || "") as SupabaseBucketId,
          objectPath: String(objectPath || ""),
          declaredMime: String(declaredMime || ""),
          expectedSizeBytes: Number(expectedSizeBytes || 0),
        },
        caller
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      handleStorageError(res, error);
    }
  },

  confirmSignedUpload: async (req: Request, res: Response): Promise<void> => {
    try {
      const caller = await resolveStorageCaller(req);
      const { confirmToken, fileBase64 } = req.body || {};
      const buffer =
        typeof fileBase64 === "string" && fileBase64.length > 0
          ? Buffer.from(fileBase64, "base64")
          : null;

      const result = await confirmSignedUploadIntent({
        confirmToken: String(confirmToken || ""),
        buffer,
        caller,
      });
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      handleStorageError(res, error);
    }
  },

  getSignedReadUrl: async (req: Request, res: Response): Promise<void> => {
    try {
      const caller = await resolveStorageCaller(req);
      const bucketId = String(req.query.bucketId || req.body?.bucketId || "") as SupabaseBucketId;
      const objectPath = String(req.query.objectPath || req.body?.objectPath || "");
      const expiresInSeconds = req.query.expiresIn
        ? Number(req.query.expiresIn)
        : req.body?.expiresInSeconds
          ? Number(req.body.expiresInSeconds)
          : undefined;

      const result = await createSignedDownloadUrl({
        bucketId,
        objectPath,
        expiresInSeconds,
        caller,
      });
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      handleStorageError(res, error);
    }
  },
};
