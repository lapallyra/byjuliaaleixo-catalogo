import type { Request, Response } from "express";
import { storageAdmin, STORAGE_BUCKET_NAME } from "../config/firebaseAdmin.js";
import crypto from "node:crypto";
import {
  inspectBinaryMagicBytes,
  sanitizeStorageRelativePath,
  StorageSecurityError,
} from "../services/supabaseStorageService.js";
import { PURPOSE_SIZE_LIMITS_BYTES } from "../db/rlsCatalog.js";
import { logSafeError, logSafeWarn } from "../utils/safeLogger.js";

const MAX_FILE_SIZE_BYTES = PURPOSE_SIZE_LIMITS_BYTES.adminMediaProxyMaxBytes; // 20MB
const MAX_PERSONALIZATION_SIZE_BYTES = PURPOSE_SIZE_LIMITS_BYTES.personalizationProxyMaxBytes; // 5MB
const MAX_PIX_SIZE_BYTES = PURPOSE_SIZE_LIMITS_BYTES.pixThermalPngMaxBytes; // 2MB

type UploadPurpose = "thermal_pix_qr" | "personalization" | "general_media";

function resolveUploadPurpose(req: Request, cleanPath: string): UploadPurpose {
  const raw = String(req.headers["x-upload-purpose"] || req.body?.purpose || "").trim().toLowerCase();
  if (raw === "thermal_pix_qr" || cleanPath.includes("pix/thermal")) {
    return "thermal_pix_qr";
  }
  if (
    raw === "personalization" ||
    cleanPath.includes("personalization") ||
    cleanPath.includes("art-approvals")
  ) {
    return "personalization";
  }
  return "general_media";
}

function getLimitForPurpose(purpose: UploadPurpose): { bytes: number; label: string } {
  if (purpose === "thermal_pix_qr") {
    return { bytes: MAX_PIX_SIZE_BYTES, label: "2MB" };
  }
  if (purpose === "personalization") {
    return { bytes: MAX_PERSONALIZATION_SIZE_BYTES, label: "5MB" };
  }
  return { bytes: MAX_FILE_SIZE_BYTES, label: "20MB" };
}

export const storageController = {
  uploadFile: async (req: Request, res: Response): Promise<void> => {
    try {
      const storagePathHeader = String(req.headers["x-storage-path"] || req.body?.path || "uploads").trim();
      const declaredContentType = String(req.headers["content-type"] || req.body?.contentType || "").trim();

      const fileBuffer =
        req.body instanceof Buffer
          ? req.body
          : req.body?.fileBuffer
            ? Buffer.from(req.body.fileBuffer, "base64")
            : null;

      if (!fileBuffer || fileBuffer.length === 0) {
        res.status(400).json({ success: false, error: "Nenhum arquivo enviado ou buffer vazio." });
        return;
      }

      // Validação centralizada de traversal no caminho informado
      const cleanPath = sanitizeStorageRelativePath("public-media", storagePathHeader, {
        enforceBucketPrefix: false,
      });

      // Check standardized per-purpose max size
      const purpose = resolveUploadPurpose(req, cleanPath);
      const isPixThermal = purpose === "thermal_pix_qr";
      const { bytes: maxSize, label: maxLabel } = getLimitForPurpose(purpose);
      if (fileBuffer.length > maxSize) {
        res.status(413).json({
          success: false,
          error: `O arquivo excede o limite máximo permitido para ${purpose} (${maxLabel}).`,
        });
        return;
      }

      // Validação por magic bytes reais (bloqueia HTML, SVG, scripts e MIME falsificado)
      const inspected = inspectBinaryMagicBytes(fileBuffer);
      if (!inspected) {
        res.status(400).json({
          success: false,
          error: "Conteúdo binário inválido ou não suportado. Apenas PNG, JPEG, WEBP ou PDF válidos são aceitos.",
        });
        return;
      }

      if (declaredContentType && !declaredContentType.includes("octet-stream")) {
        const cleanDeclared = declaredContentType.split(";")[0].trim().toLowerCase();
        const normalizedDeclared = cleanDeclared === "image/jpg" ? "image/jpeg" : cleanDeclared;
        if (normalizedDeclared && normalizedDeclared !== inspected.mime) {
          res.status(400).json({
            success: false,
            error: `Tipo declarado (${normalizedDeclared}) não corresponde aos bytes reais do arquivo (${inspected.mime}).`,
          });
          return;
        }
      }

      if (isPixThermal && inspected.mime !== "image/png") {
        res.status(400).json({ success: false, error: "O QR Code PIX térmico deve ser uma imagem PNG válida." });
        return;
      }

      if (purpose === "personalization" && inspected.mime === "application/pdf") {
        res.status(400).json({
          success: false,
          error: "Personalizações devem ser imagens PNG, JPEG ou WEBP válidas (PDF não permitido).",
        });
        return;
      }

      const uniqueSuffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const fullPath = isPixThermal ? cleanPath : `${cleanPath}/${Date.now()}_${uniqueSuffix}.${inspected.ext}`;

      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      const file = bucket.file(fullPath);

      // Preserva buffer original byte a byte (incluindo canal alfa PNG/WEBP sem conversão lossy)
      await file.save(fileBuffer, {
        metadata: {
          contentType: inspected.mime,
          cacheControl: purpose === "personalization" ? "private, max-age=300" : "public,max-age=31536000",
          metadata: {
            purpose,
            dimensions: inspected.dimensions || "",
            width: inspected.width != null ? String(inspected.width) : "",
            height: inspected.height != null ? String(inspected.height) : "",
            hasAlpha: String(inspected.hasAlpha),
            preservesAlpha: String(inspected.preservesAlpha),
            alphaVerified: "true",
            sha256: inspected.sha256,
          },
        },
      });

      const encodedPath = encodeURIComponent(fullPath);
      const downloadURL = `https://firebasestorage.googleapis.com/v0/b/${STORAGE_BUCKET_NAME}/o/${encodedPath}?alt=media`;

      res.status(200).json({
        success: true,
        url: downloadURL,
        storagePath: fullPath,
        purpose,
        alphaVerified: true,
        metadata: inspected,
      });
    } catch (error: any) {
      if (error instanceof StorageSecurityError) {
        res.status(error.statusCode).json({ success: false, code: error.code, error: error.message });
        return;
      }
      logSafeError("storageController.uploadFile", "Erro ao enviar arquivo para o Storage.", error);
      res.status(500).json({ success: false, error: "Erro ao enviar arquivo para o Storage." });
    }
  },

  deleteFile: async (req: Request, res: Response): Promise<void> => {
    try {
      const { storagePath } = req.body || {};
      if (!storagePath || typeof storagePath !== "string") {
        res.status(400).json({ success: false, error: "Caminho do arquivo inválido." });
        return;
      }

      const cleanPath = sanitizeStorageRelativePath("public-media", storagePath, {
        enforceBucketPrefix: false,
      });
      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      await bucket.file(cleanPath).delete({ ignoreNotFound: true });

      res.status(200).json({ success: true, message: "Arquivo excluído com sucesso." });
    } catch (error: any) {
      if (error instanceof StorageSecurityError) {
        res.status(error.statusCode).json({ success: false, code: error.code, error: error.message });
        return;
      }
      logSafeError("storageController.deleteFile", "Erro ao excluir arquivo do Storage.", error);
      res.status(500).json({ success: false, error: "Erro ao excluir arquivo." });
    }
  },

  sanitizeStorage: async (_req: Request, res: Response): Promise<void> => {
    try {
      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      const [files] = await bucket.getFiles();
      
      const legacyPrefixes = ["produtos/guennita/", "produtos/mimada/", "produtos/pallyra/", "pix/1779211108135"];
      const deletedFiles: string[] = [];
      const backedUpFiles: string[] = [];

      for (const file of files) {
        const name = file.name;
        const isLegacy = legacyPrefixes.some(prefix => name.startsWith(prefix));
        if (isLegacy) {
          const backupPath = `private/storage_backup_legacy/${Date.now()}_${name.replace(/\//g, '_')}`;
          try {
            await file.copy(bucket.file(backupPath));
            backedUpFiles.push(backupPath);
          } catch (e) {
            logSafeWarn("storageController.sanitizeStorage", `Falha no backup prévio de arquivo legado: ${name}`, e);
          }

          await file.delete({ ignoreNotFound: true });
          deletedFiles.push(name);
        }
      }

      res.status(200).json({
        success: true,
        message: "Saneamento definitivo do Storage executado com sucesso.",
        deletedCount: deletedFiles.length,
        deletedFiles,
        backedUpFiles,
      });
    } catch (error: any) {
      logSafeError("storageController.sanitizeStorage", "Erro ao executar saneamento do Storage.", error);
      res.status(500).json({ success: false, error: "Erro ao executar saneamento do Storage." });
    }
  },
};
