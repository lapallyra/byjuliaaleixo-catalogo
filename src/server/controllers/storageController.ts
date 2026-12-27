import type { Request, Response } from "express";
import { storageAdmin, STORAGE_BUCKET_NAME } from "../config/firebaseAdmin.js";
import crypto from "node:crypto";

const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20MB
const MAX_PIX_SIZE_BYTES = 2 * 1024 * 1024; // 2MB

export const storageController = {
  uploadFile: async (req: Request, res: Response): Promise<void> => {
    try {
      const storagePathHeader = String(req.headers["x-storage-path"] || req.body?.path || "uploads").trim();
      const contentType = String(req.headers["content-type"] || req.body?.contentType || "image/webp").trim();
      
      const fileBuffer = req.body instanceof Buffer ? req.body : (req.body?.fileBuffer ? Buffer.from(req.body.fileBuffer, 'base64') : null);

      if (!fileBuffer || fileBuffer.length === 0) {
        res.status(400).json({ success: false, error: "Nenhum arquivo enviado ou buffer vazio." });
        return;
      }

      // Check max size
      const isPixThermal = storagePathHeader.includes("pix/thermal");
      const maxSize = isPixThermal ? MAX_PIX_SIZE_BYTES : MAX_FILE_SIZE_BYTES;
      if (fileBuffer.length > maxSize) {
        res.status(413).json({ 
          success: false, 
          error: `O arquivo excede o limite máximo permitido (${isPixThermal ? '2MB' : '20MB'}). Nota: O ambiente serverless da Vercel possui limite de 4.5MB por requisição de upload direto; arquivos maiores devem ser otimizados antes do envio.` 
        });
        return;
      }

      // Validate MIME type
      if (isPixThermal && !contentType.includes("png")) {
        res.status(400).json({ success: false, error: "O QR Code PIX térmico deve ser uma imagem PNG válida." });
        return;
      }

      const cleanPath = storagePathHeader.replace(/^\/+|\/+$/g, "");
      const ext = contentType.includes("png") ? "png" : contentType.includes("jpeg") || contentType.includes("jpg") ? "jpg" : contentType.includes("pdf") ? "pdf" : "webp";
      const uniqueSuffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const fullPath = isPixThermal ? cleanPath : `${cleanPath}/${Date.now()}_${uniqueSuffix}.${ext}`;

      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      const file = bucket.file(fullPath);

      await file.save(fileBuffer, {
        metadata: {
          contentType: contentType || "image/webp",
          cacheControl: "public,max-age=31536000",
        },
      });

      const encodedPath = encodeURIComponent(fullPath);
      const downloadURL = `https://firebasestorage.googleapis.com/v0/b/${STORAGE_BUCKET_NAME}/o/${encodedPath}?alt=media`;

      res.status(200).json({
        success: true,
        url: downloadURL,
        storagePath: fullPath,
      });
    } catch (error: any) {
      console.error("[storageController.uploadFile] Error:", error?.message || error);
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

      const cleanPath = storagePath.trim();
      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      await bucket.file(cleanPath).delete({ ignoreNotFound: true });

      res.status(200).json({ success: true, message: "Arquivo excluído com sucesso." });
    } catch (error: any) {
      console.error("[storageController.deleteFile] Error:", error?.message || error);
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
            console.warn(`Could not backup file ${name}:`, e);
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
      console.error("[storageController.sanitizeStorage] Error:", error?.message || error);
      res.status(500).json({ success: false, error: "Erro ao executar saneamento do Storage." });
    }
  },
};
