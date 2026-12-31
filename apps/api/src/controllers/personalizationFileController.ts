import crypto from "node:crypto";
import type { Request, Response } from "express";
import {
  hasAdminCredentials,
  STORAGE_BUCKET_NAME,
  storageAdmin,
} from "../config/firebaseAdmin.js";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { resolveVerifiedAdminSessionFromRequest } from "../middleware/adminSession.js";
import { consumeDistributedRateLimit } from "../services/distributedSecurityStore.js";
import { inspectBinaryMagicBytes } from "../services/supabaseStorageService.js";
import { PURPOSE_SIZE_LIMITS_BYTES } from "../db/rlsCatalog.js";

export const PERSONALIZATION_FILES_COLLECTION = "personalization_files";
export const PERSONALIZATION_API_PREFIX = "/api/personalization/files/";
export const MAX_PERSONALIZATION_IMAGE_BYTES = PURPOSE_SIZE_LIMITS_BYTES.personalizationProxyMaxBytes; // 5 MB
export const MAX_FILES_PER_SESSION = 12;
export const UPLOAD_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 min
export const UPLOAD_RATE_LIMIT_MAX = 15;
export const PENDING_FILE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const SESSION_PREVIEW_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const ADMIN_PREVIEW_TTL_SECONDS = 30 * 60; // 30 minutes

const FILE_ID_PATTERN = /^pf_[a-f0-9]{32}$/;
const SESSION_ID_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

export interface DetectedImageFormat {
  mime: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
}

export interface FileAccessTokenPayload {
  fid: string;
  scp: "session" | "admin";
  exp: number;
}

export interface PersonalizationFileRecord {
  fileId: string;
  storagePath: string;
  contentType: "image/png" | "image/jpeg" | "image/webp";
  ext: "png" | "jpg" | "webp";
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  dimensions?: string | null;
  hasAlpha?: boolean;
  preservesAlpha?: boolean;
  sha256?: string;
  sessionIdHash: string;
  orderId: string | null;
  status: "pending" | "attached";
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export class PersonalizationFileError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "PersonalizationFileError";
    this.statusCode = statusCode;
  }
}

let devEphemeralFileSecret: string | null = null;
let warnedMissingFileSecret = false;

// Sliding-window upload limiter keyed by hashed client IP
const ipUploadTimestamps = new Map<string, number[]>();

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

function getFileSigningSecret(): string | null {
  const configured =
    process.env.PERSONALIZATION_FILE_SECRET?.trim() ||
    process.env.LINK_HASH_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured) return configured;

  if (isProductionRuntime()) {
    if (!warnedMissingFileSecret) {
      warnedMissingFileSecret = true;
      console.warn(
        "[personalizationFileController] Segredo de assinatura ausente em produção (PERSONALIZATION_FILE_SECRET / LINK_HASH_SECRET / ADMIN_SESSION_SECRET)."
      );
    }
    return null;
  }

  if (!devEphemeralFileSecret) {
    devEphemeralFileSecret = crypto.randomBytes(32).toString("hex");
    if (!warnedMissingFileSecret) {
      warnedMissingFileSecret = true;
      console.warn(
        "[personalizationFileController] Usando segredo efêmero em memória apenas para desenvolvimento."
      );
    }
  }
  return devEphemeralFileSecret;
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function fromBase64Url(input: string): Buffer {
  const padded =
    input.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function hashOpaqueId(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length || a.length === 0) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

export function isValidPersonalizationFileId(fileId: unknown): fileId is string {
  return typeof fileId === "string" && FILE_ID_PATTERN.test(fileId.trim());
}

export function isValidPersonalizationSessionId(sessionId: unknown): sessionId is string {
  return typeof sessionId === "string" && SESSION_ID_PATTERN.test(sessionId.trim());
}

/**
 * Validates actual image binary signature (magic bytes) to block spoofed MIME types, SVG, HTML, PDF, etc.
 */
export function detectImageTypeFromMagicBytes(buf: Buffer): DetectedImageFormat | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return null;
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  return null;
}

export function signFileAccessToken(
  fileId: string,
  scope: "session" | "admin",
  ttlSeconds: number = scope === "admin" ? ADMIN_PREVIEW_TTL_SECONDS : SESSION_PREVIEW_TTL_SECONDS
): { token: string; expiresAt: string } {
  const secret = getFileSigningSecret();
  if (!secret) {
    throw new PersonalizationFileError(
      "Serviço de imagens privadas indisponível: configure ADMIN_SESSION_SECRET ou LINK_HASH_SECRET no servidor.",
      503
    );
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + Math.max(60, Math.floor(ttlSeconds));
  const payload: FileAccessTokenPayload = { fid: fileId, scp: scope, exp };
  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signature = crypto
    .createHmac("sha256", secret)
    .update(`pf:${encodedPayload}`)
    .digest();
  return {
    token: `${encodedPayload}.${toBase64Url(signature)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyFileAccessToken(
  token: string,
  expectedFileId: string
): FileAccessTokenPayload | null {
  if (!token || typeof token !== "string" || !expectedFileId) return null;
  const secret = getFileSigningSecret();
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`pf:${encodedPayload}`)
      .digest();
    const providedSig = fromBase64Url(encodedSig);
    if (
      expectedSig.length !== providedSig.length ||
      !crypto.timingSafeEqual(expectedSig, providedSig)
    ) {
      return null;
    }

    const parsed = JSON.parse(fromBase64Url(encodedPayload).toString("utf8")) as Partial<FileAccessTokenPayload>;
    if (
      !parsed ||
      parsed.fid !== expectedFileId ||
      (parsed.scp !== "session" && parsed.scp !== "admin") ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }

    if (Math.floor(Date.now() / 1000) > parsed.exp) {
      return null;
    }

    return parsed as FileAccessTokenPayload;
  } catch {
    return null;
  }
}

export function buildSignedPreviewUrl(
  fileId: string,
  scope: "session" | "admin",
  ttlSeconds?: number
): { previewUrl: string; expiresAt: string } {
  const { token, expiresAt } = signFileAccessToken(fileId, scope, ttlSeconds);
  return {
    previewUrl: `${PERSONALIZATION_API_PREFIX}${fileId}?t=${encodeURIComponent(token)}`,
    expiresAt,
  };
}

export function extractPersonalizationFileIdFromRef(raw: string): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("pers:")) {
    const candidate = trimmed.slice(5).trim();
    return isValidPersonalizationFileId(candidate) ? candidate : null;
  }

  // Matches "/api/personalization/files/pf_..." or full URL ending with that path
  const match = trimmed.match(/\/api\/personalization\/files\/(pf_[a-f0-9]{32})(?:[?#]|$)/);
  if (match?.[1] && isValidPersonalizationFileId(match[1])) {
    return match[1];
  }

  return null;
}

export function checkUploadRateLimit(ipKey: string, nowMs: number = Date.now()): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const cutoff = nowMs - UPLOAD_RATE_LIMIT_WINDOW_MS;
  const existing = (ipUploadTimestamps.get(ipKey) || []).filter((ts) => ts > cutoff);

  // Light periodic cleanup to keep map bounded
  if (ipUploadTimestamps.size > 2000) {
    for (const [k, list] of ipUploadTimestamps.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        ipUploadTimestamps.delete(k);
      } else {
        ipUploadTimestamps.set(k, fresh);
      }
    }
  }

  if (existing.length >= UPLOAD_RATE_LIMIT_MAX) {
    const oldest = existing[0];
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((oldest + UPLOAD_RATE_LIMIT_WINDOW_MS - nowMs) / 1000)
    );
    ipUploadTimestamps.set(ipKey, existing);
    return { allowed: false, retryAfterSeconds };
  }

  existing.push(nowMs);
  ipUploadTimestamps.set(ipKey, existing);
  return { allowed: true, retryAfterSeconds: 0 };
}

function getClientIpKey(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  const rawIp =
    (typeof forwarded === "string" ? forwarded.split(",")[0] : req.socket?.remoteAddress) ||
    "unknown";
  return hashOpaqueId(rawIp.trim());
}

function readSessionIdFromRequest(req: Request): string {
  const headerVal = req.get("x-personalization-session")?.trim();
  if (headerVal) return headerVal;
  const bodyVal =
    req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)
      ? String(req.body.personalizationSessionId || "").trim()
      : "";
  return bodyVal;
}

export async function isRequestVerifiedAdmin(req: Request): Promise<boolean> {
  const session = await resolveVerifiedAdminSessionFromRequest(req);
  return Boolean(session);
}

export function extractPersonalizationRefsFromItems(items: any[]): {
  fileIds: string[];
  normalizedItems: any[];
} {
  const found = new Set<string>();
  const normalizedItems = (Array.isArray(items) ? items : []).map((item) => {
    if (!item || typeof item !== "object" || !item.personalizationValues || typeof item.personalizationValues !== "object") {
      return item;
    }

    const nextValues: Record<string, string> = {};
    for (const [key, rawVal] of Object.entries(item.personalizationValues)) {
      const strVal = String(rawVal || "");
      if (!strVal) {
        nextValues[key] = strVal;
        continue;
      }

      const parts = strVal.split(",");
      const normalizedParts = parts.map((part) => {
        const trimmed = part.trim();
        const fileId = extractPersonalizationFileIdFromRef(trimmed);
        if (fileId) {
          found.add(fileId);
          // Always persist canonical non-expiring ref without temporary ?t= token
          return `${PERSONALIZATION_API_PREFIX}${fileId}`;
        }
        return trimmed;
      });
      nextValues[key] = normalizedParts.filter(Boolean).join(",");
    }

    return {
      ...item,
      personalizationValues: nextValues,
    };
  });

  return {
    fileIds: Array.from(found),
    normalizedItems,
  };
}

/**
 * Validates that every private personalization image referenced by an order belongs to the caller's
 * purchase session (or is already bound to allowExistingOrderId, or caller is a verified admin).
 * Returns normalized items (without expiring query tokens) and Firestore refs ready to bind atomically.
 */
export async function validateAndPrepareOrderPersonalizationFiles(params: {
  items: any[];
  sessionId?: string | null;
  orderId: string;
  allowExistingOrderId?: string | null;
  isAdmin?: boolean;
}): Promise<{
  normalizedItems: any[];
  bindFileIds: string[];
}> {
  const { fileIds, normalizedItems } = extractPersonalizationRefsFromItems(params.items);
  if (fileIds.length === 0) {
    return { normalizedItems, bindFileIds: [] };
  }

  if (!hasAdminCredentials) {
    throw new PersonalizationFileError(
      "Serviço de arquivos privados indisponível no servidor.",
      503
    );
  }

  const sessionId = String(params.sessionId || "").trim();
  const sessionIdHash = isValidPersonalizationSessionId(sessionId)
    ? hashOpaqueId(sessionId)
    : null;

  const nowMs = Date.now();
  const bindFileIds: string[] = [];

  for (const fileId of fileIds) {
    const snap = await dbAdmin.collection(PERSONALIZATION_FILES_COLLECTION).doc(fileId).get();
    if (!snap.exists) {
      throw new PersonalizationFileError(
        "Uma das imagens de personalização não foi encontrada ou expirou. Envie a imagem novamente.",
        404
      );
    }

    const data = snap.data() as PersonalizationFileRecord;

    if (data.status === "pending" && data.expiresAt && Date.parse(data.expiresAt) < nowMs) {
      throw new PersonalizationFileError(
        "Uma das imagens de personalização expirou. Envie a imagem novamente.",
        410
      );
    }

    const alreadyBoundToThisOrder = Boolean(
      params.allowExistingOrderId &&
        data.orderId &&
        data.orderId === params.allowExistingOrderId
    );
    const matchesSession = Boolean(
      sessionIdHash && safeEqualHex(data.sessionIdHash, sessionIdHash)
    );

    if (!params.isAdmin && !alreadyBoundToThisOrder) {
      if (data.orderId && data.orderId !== params.orderId) {
        throw new PersonalizationFileError(
          "A imagem de personalização já está vinculada a outro pedido.",
          403
        );
      }
      if (!matchesSession) {
        throw new PersonalizationFileError(
          "Sem permissão para vincular uma imagem de personalização de outra sessão.",
          403
        );
      }
    }

    if (data.orderId !== params.orderId || data.status !== "attached") {
      bindFileIds.push(fileId);
    }
  }

  return { normalizedItems, bindFileIds };
}

export async function bindPersonalizationFilesToOrder(
  fileIds: string[],
  orderId: string
): Promise<void> {
  if (fileIds.length === 0 || !orderId) return;
  const nowIso = new Date().toISOString();
  const batch = dbAdmin.batch();
  for (const fileId of fileIds) {
    const ref = dbAdmin.collection(PERSONALIZATION_FILES_COLLECTION).doc(fileId);
    batch.update(ref, {
      orderId,
      status: "attached",
      updatedAt: nowIso,
    });
  }
  await batch.commit();
}

export const personalizationFileController = {
  /**
   * POST /api/personalization/upload
   * Raw binary upload (image/png, image/jpeg, image/webp up to 5 MB) for anonymous checkout customers.
   * Requires X-Personalization-Session header to isolate uploads per purchase session.
   */
  upload: async (req: Request, res: Response): Promise<void> => {
    try {
      const sessionId = readSessionIdFromRequest(req);
      if (!isValidPersonalizationSessionId(sessionId)) {
        res.status(400).json({
          success: false,
          error: "Sessão de personalização inválida ou ausente.",
        });
        return;
      }

      const ipKey = getClientIpKey(req);
      const distRate = await consumeDistributedRateLimit({
        bucketKey: `pers_upload:${ipKey}`,
        scope: "personalization_upload",
        maxAttempts: UPLOAD_RATE_LIMIT_MAX,
        windowMs: UPLOAD_RATE_LIMIT_WINDOW_MS,
      });
      if (!distRate.allowed) {
        res.setHeader("Retry-After", String(distRate.retryAfterSeconds));
        res.status(429).json({
          success: false,
          error: "Limite temporário de envios atingido. Aguarde alguns minutos e tente novamente.",
        });
        return;
      }

      const contentTypeHeader = String(req.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!["image/png", "image/jpeg", "image/webp"].includes(contentTypeHeader)) {
        res.status(415).json({
          success: false,
          error: "Formato não suportado. Envie apenas imagens PNG, JPEG ou WEBP.",
        });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (buffer.length === 0) {
        res.status(400).json({
          success: false,
          error: "Arquivo de imagem vazio.",
        });
        return;
      }

      if (buffer.length > MAX_PERSONALIZATION_IMAGE_BYTES) {
        res.status(413).json({
          success: false,
          error: "A imagem excede o limite máximo de 5 MB.",
        });
        return;
      }

      const inspected = inspectBinaryMagicBytes(buffer);
      if (
        !inspected ||
        inspected.mime === "application/pdf" ||
        inspected.ext === "pdf" ||
        inspected.mime !== contentTypeHeader
      ) {
        res.status(400).json({
          success: false,
          error: "O conteúdo do arquivo não corresponde a uma imagem PNG, JPEG ou WEBP válida.",
        });
        return;
      }
      const detected: DetectedImageFormat = { mime: inspected.mime, ext: inspected.ext };

      if (!hasAdminCredentials) {
        res.status(503).json({
          success: false,
          error: "Armazenamento privado indisponível: configure as credenciais de servidor do Firebase.",
        });
        return;
      }

      // Verify signing secret before storing file so we never create orphan blobs when misconfigured
      if (!getFileSigningSecret()) {
        res.status(503).json({
          success: false,
          error: "Serviço de imagens privadas indisponível: configure ADMIN_SESSION_SECRET ou LINK_HASH_SECRET.",
        });
        return;
      }

      const sessionIdHash = hashOpaqueId(sessionId);

      // Abuse protection: cap active files per purchase session
      const sessionFilesSnap = await dbAdmin
        .collection(PERSONALIZATION_FILES_COLLECTION)
        .where("sessionIdHash", "==", sessionIdHash)
        .where("status", "==", "pending")
        .limit(MAX_FILES_PER_SESSION + 1)
        .get();

      if (sessionFilesSnap.size >= MAX_FILES_PER_SESSION) {
        res.status(429).json({
          success: false,
          error: `Limite de ${MAX_FILES_PER_SESSION} imagens pendentes por sessão atingido. Remova alguma imagem antes de enviar outra.`,
        });
        return;
      }

      const fileId = `pf_${crypto.randomBytes(16).toString("hex")}`;
      const storagePath = `sales_personalization/private/${fileId}.${detected.ext}`;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresIso = new Date(nowMs + PENDING_FILE_TTL_MS).toISOString();

      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      const storageFile = bucket.file(storagePath);

      await storageFile.save(buffer, {
        resumable: false,
        contentType: detected.mime,
        metadata: {
          contentType: detected.mime,
          cacheControl: "private, max-age=300",
          metadata: {
            fileId,
            visibility: "private",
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

      const record: PersonalizationFileRecord = {
        fileId,
        storagePath,
        contentType: detected.mime,
        ext: detected.ext,
        sizeBytes: buffer.length,
        width: inspected.width,
        height: inspected.height,
        dimensions: inspected.dimensions,
        hasAlpha: inspected.hasAlpha,
        preservesAlpha: inspected.preservesAlpha,
        sha256: inspected.sha256,
        sessionIdHash,
        orderId: null,
        status: "pending",
        createdAt: nowIso,
        updatedAt: nowIso,
        expiresAt: expiresIso,
      };

      await dbAdmin
        .collection(PERSONALIZATION_FILES_COLLECTION)
        .doc(fileId)
        .set(record);

      const { previewUrl, expiresAt: previewExpiresAt } = buildSignedPreviewUrl(
        fileId,
        "session",
        SESSION_PREVIEW_TTL_SECONDS
      );

      res.status(201).json({
        success: true,
        fileId,
        ref: `${PERSONALIZATION_API_PREFIX}${fileId}`,
        previewUrl,
        previewExpiresAt,
        contentType: detected.mime,
        sizeBytes: buffer.length,
        width: inspected.width,
        height: inspected.height,
        dimensions: inspected.dimensions,
        hasAlpha: inspected.hasAlpha,
        preservesAlpha: inspected.preservesAlpha,
        sha256: inspected.sha256,
      });
    } catch (error: any) {
      if (error instanceof PersonalizationFileError) {
        res.status(error.statusCode).json({ success: false, error: error.message });
        return;
      }
      console.error("[personalizationFileController.upload] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro interno ao enviar a imagem de personalização.",
      });
    }
  },

  /**
   * GET /api/personalization/files/:fileId?t=<signedToken>
   * Streams a private personalization image after validating either a short-lived HMAC capability token
   * scoped to this exact fileId OR verified admin Bearer authentication.
   */
  serve: async (req: Request, res: Response): Promise<void> => {
    try {
      const fileId = String(req.params.fileId || "").trim();
      if (!isValidPersonalizationFileId(fileId)) {
        res.status(400).json({ success: false, error: "Identificador de imagem inválido." });
        return;
      }

      const token = typeof req.query.t === "string" ? req.query.t.trim() : "";
      let authorized = false;

      if (token) {
        const verified = verifyFileAccessToken(token, fileId);
        if (verified) {
          authorized = true;
        }
      }

      if (!authorized) {
        authorized = await isRequestVerifiedAdmin(req);
      }

      if (!authorized) {
        res.status(401).json({
          success: false,
          error: "Acesso não autorizado ou link temporário expirado.",
        });
        return;
      }

      if (!hasAdminCredentials) {
        res.status(503).json({
          success: false,
          error: "Armazenamento privado indisponível no servidor.",
        });
        return;
      }

      const snap = await dbAdmin
        .collection(PERSONALIZATION_FILES_COLLECTION)
        .doc(fileId)
        .get();

      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Imagem não encontrada." });
        return;
      }

      const record = snap.data() as PersonalizationFileRecord;
      if (record.status === "pending" && record.expiresAt && Date.parse(record.expiresAt) < Date.now()) {
        res.status(404).json({ success: false, error: "Imagem expirada." });
        return;
      }

      const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
      const storageFile = bucket.file(record.storagePath);
      const [exists] = await storageFile.exists();
      if (!exists) {
        res.status(404).json({ success: false, error: "Arquivo não localizado no armazenamento." });
        return;
      }

      const [contents] = await storageFile.download();

      res.setHeader("Content-Type", record.contentType || "application/octet-stream");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=300");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.setHeader("Content-Disposition", `inline; filename="${fileId}.${record.ext || "bin"}"`);
      res.status(200).send(contents);
    } catch (error: any) {
      console.error("[personalizationFileController.serve] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao carregar a imagem privada.",
      });
    }
  },

  /**
   * POST /api/personalization/files/:fileId/refresh
   * Issues a fresh short-lived signed preview URL for the owning purchase session (or verified admin).
   */
  refreshUrl: async (req: Request, res: Response): Promise<void> => {
    try {
      const fileId = String(req.params.fileId || "").trim();
      if (!isValidPersonalizationFileId(fileId)) {
        res.status(400).json({ success: false, error: "Identificador de imagem inválido." });
        return;
      }

      const isAdmin = await isRequestVerifiedAdmin(req);
      const sessionId = readSessionIdFromRequest(req);

      if (!isAdmin && !isValidPersonalizationSessionId(sessionId)) {
        res.status(401).json({
          success: false,
          error: "Sessão inválida para renovar acesso à imagem.",
        });
        return;
      }

      if (!hasAdminCredentials) {
        res.status(503).json({
          success: false,
          error: "Serviço de imagens privadas indisponível no servidor.",
        });
        return;
      }

      const snap = await dbAdmin
        .collection(PERSONALIZATION_FILES_COLLECTION)
        .doc(fileId)
        .get();

      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Imagem não encontrada." });
        return;
      }

      const record = snap.data() as PersonalizationFileRecord;
      if (!isAdmin) {
        const callerHash = hashOpaqueId(sessionId);
        if (!safeEqualHex(record.sessionIdHash, callerHash)) {
          res.status(403).json({
            success: false,
            error: "Sem permissão para acessar imagem de outra sessão.",
          });
          return;
        }
      }

      const scope = isAdmin ? "admin" : "session";
      const { previewUrl, expiresAt } = buildSignedPreviewUrl(fileId, scope);

      res.status(200).json({
        success: true,
        fileId,
        ref: `${PERSONALIZATION_API_PREFIX}${fileId}`,
        previewUrl,
        previewExpiresAt: expiresAt,
      });
    } catch (error: any) {
      if (error instanceof PersonalizationFileError) {
        res.status(error.statusCode).json({ success: false, error: error.message });
        return;
      }
      console.error("[personalizationFileController.refreshUrl] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao gerar acesso temporário para a imagem.",
      });
    }
  },

  /**
   * DELETE /api/personalization/files/:fileId
   * Deletes an unattached personalization image owned by the caller's session (or any file by verified admin).
   */
  remove: async (req: Request, res: Response): Promise<void> => {
    try {
      const fileId = String(req.params.fileId || "").trim();
      if (!isValidPersonalizationFileId(fileId)) {
        res.status(400).json({ success: false, error: "Identificador de imagem inválido." });
        return;
      }

      const isAdmin = await isRequestVerifiedAdmin(req);
      const sessionId = readSessionIdFromRequest(req);

      if (!isAdmin && !isValidPersonalizationSessionId(sessionId)) {
        res.status(401).json({
          success: false,
          error: "Sessão inválida para remover a imagem.",
        });
        return;
      }

      if (!hasAdminCredentials) {
        res.status(503).json({
          success: false,
          error: "Serviço de imagens privadas indisponível no servidor.",
        });
        return;
      }

      const docRef = dbAdmin.collection(PERSONALIZATION_FILES_COLLECTION).doc(fileId);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(200).json({ success: true, removed: false });
        return;
      }

      const record = snap.data() as PersonalizationFileRecord;

      if (!isAdmin) {
        const callerHash = hashOpaqueId(sessionId);
        if (!safeEqualHex(record.sessionIdHash, callerHash)) {
          res.status(403).json({
            success: false,
            error: "Sem permissão para remover imagem de outra sessão.",
          });
          return;
        }
        if (record.status === "attached" && record.orderId) {
          res.status(409).json({
            success: false,
            error: "Esta imagem já está vinculada a um pedido e não pode ser removida diretamente.",
          });
          return;
        }
      }

      try {
        const bucket = storageAdmin.bucket(STORAGE_BUCKET_NAME);
        await bucket.file(record.storagePath).delete({ ignoreNotFound: true });
      } catch (storageErr: any) {
        console.warn(
          "[personalizationFileController.remove] Storage delete warning:",
          storageErr?.message || storageErr
        );
      }

      await docRef.delete();

      res.status(200).json({ success: true, removed: true, fileId });
    } catch (error: any) {
      console.error("[personalizationFileController.remove] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao remover a imagem de personalização.",
      });
    }
  },

  /**
   * GET /api/admin/personalization/files/:fileId/url (protected by requireAdminAuth)
   * Issues a short-lived signed URL for authenticated administrators to view received personalization images.
   */
  getAdminUrl: async (req: Request, res: Response): Promise<void> => {
    try {
      const fileId = String(req.params.fileId || "").trim();
      if (!isValidPersonalizationFileId(fileId)) {
        res.status(400).json({ success: false, error: "Identificador de imagem inválido." });
        return;
      }

      if (!hasAdminCredentials) {
        res.status(503).json({
          success: false,
          error: "Serviço de imagens privadas indisponível no servidor.",
        });
        return;
      }

      const snap = await dbAdmin
        .collection(PERSONALIZATION_FILES_COLLECTION)
        .doc(fileId)
        .get();

      if (!snap.exists) {
        res.status(404).json({ success: false, error: "Imagem não encontrada." });
        return;
      }

      const { previewUrl, expiresAt } = buildSignedPreviewUrl(
        fileId,
        "admin",
        ADMIN_PREVIEW_TTL_SECONDS
      );

      res.status(200).json({
        success: true,
        fileId,
        previewUrl,
        previewExpiresAt: expiresAt,
      });
    } catch (error: any) {
      if (error instanceof PersonalizationFileError) {
        res.status(error.statusCode).json({ success: false, error: error.message });
        return;
      }
      console.error("[personalizationFileController.getAdminUrl] Error:", error?.message || error);
      res.status(500).json({
        success: false,
        error: "Erro ao gerar visualização administrativa da imagem.",
      });
    }
  },
};
