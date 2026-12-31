import crypto from "node:crypto";
import path from "node:path";
import { hasPermission, type StaffRole } from "@lapallyra/contracts";
import {
  PURPOSE_SIZE_LIMITS_BYTES,
  SUPABASE_STORAGE_BUCKETS,
  type StorageBucketSpec,
} from "../db/rlsCatalog.js";
import { logSafeWarn } from "../utils/safeLogger.js";

export type SupabaseBucketId = keyof typeof SUPABASE_STORAGE_BUCKETS;

export interface StorageCallerContext {
  kind: "anonymous" | "customer" | "staff" | "backend";
  uid?: string | null;
  linkedUids?: string[];
  email?: string | null;
  staffRole?: StaffRole | null;
  sessionHash?: string | null;
}

export interface InspectedFileBinary {
  mime: "image/png" | "image/jpeg" | "image/webp" | "application/pdf";
  ext: "png" | "jpg" | "webp" | "pdf";
  sizeBytes: number;
  sha256: string;
  width: number | null;
  height: number | null;
  dimensions: string | null;
  hasAlpha: boolean;
  preservesAlpha: boolean;
}

export interface SignedUploadIntentResult {
  uploadId: string;
  bucketId: SupabaseBucketId;
  objectPath: string;
  stagingBucketId: SupabaseBucketId;
  stagingObjectPath: string;
  quarantined: boolean;
  signedUploadUrl: string;
  confirmToken: string;
  expiresAt: string;
  maxBytes: number;
  mode: "supabase-remote" | "isolated-local";
}

export interface ConfirmedUploadResult {
  bucketId: SupabaseBucketId;
  objectPath: string;
  promotedFromStaging: boolean;
  publicUrl: string | null;
  requiresSignedUrl: boolean;
  metadata: InspectedFileBinary;
}

export interface SignedDownloadResult {
  bucketId: SupabaseBucketId;
  objectPath: string;
  signedUrl: string;
  expiresAt: string;
  isPublicBucket: boolean;
  mode: "supabase-remote" | "isolated-local";
}

export class StorageSecurityError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = "STORAGE_SECURITY_ERROR") {
    super(message);
    this.name = "StorageSecurityError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/;
const DEFAULT_SIGNED_URL_TTL_SECONDS = 900; // 15 minutos
const MAX_SIGNED_URL_TTL_SECONDS = 3600; // 1 hora
const SIGNED_UPLOAD_INTENT_TTL_SECONDS = 600; // 10 minutos

let devEphemeralStorageSecret: string | null = null;
const consumedUploadIds = new Map<string, number>();

function cleanupConsumedUploadIds(now = Date.now()): void {
  for (const [id, exp] of consumedUploadIds.entries()) {
    if (exp <= now) {
      consumedUploadIds.delete(id);
    }
  }
}

function getStorageSigningSecret(): string {
  const configured =
    process.env.SUPABASE_STORAGE_SIGNING_SECRET?.trim() ||
    process.env.PERSONALIZATION_FILE_SECRET?.trim() ||
    process.env.LINK_HASH_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim();
  if (configured) return configured;

  if (process.env.NODE_ENV === "production" || process.env.VERCEL) {
    throw new StorageSecurityError(
      "Segredo de assinatura de Storage não configurado em produção.",
      500,
      "MISSING_STORAGE_SECRET"
    );
  }

  if (!devEphemeralStorageSecret) {
    devEphemeralStorageSecret = crypto.randomBytes(32).toString("hex");
  }
  return devEphemeralStorageSecret;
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

function signTokenPayload(payload: Record<string, unknown>): string {
  const secret = getStorageSigningSecret();
  const encoded = toBase64Url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest();
  return `${encoded}.${toBase64Url(sig)}`;
}

function verifyTokenPayload<T extends Record<string, unknown>>(token: string): T {
  const parts = String(token || "").split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new StorageSecurityError("Token de upload/acesso inválido.", 401, "INVALID_TOKEN");
  }
  const secret = getStorageSigningSecret();
  const expectedSig = crypto.createHmac("sha256", secret).update(parts[0]).digest();
  const actualSig = fromBase64Url(parts[1]);
  if (
    expectedSig.length !== actualSig.length ||
    !crypto.timingSafeEqual(expectedSig, actualSig)
  ) {
    throw new StorageSecurityError("Assinatura de token Storage inválida.", 401, "INVALID_SIGNATURE");
  }

  let parsed: T;
  try {
    parsed = JSON.parse(fromBase64Url(parts[0]).toString("utf8")) as T;
  } catch {
    throw new StorageSecurityError("Payload de token Storage corrompido.", 401, "MALFORMED_TOKEN");
  }

  const exp = Number((parsed as { exp?: unknown }).exp || 0);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) {
    throw new StorageSecurityError("Token temporário de Storage expirado.", 401, "EXPIRED_TOKEN");
  }

  return parsed;
}

export function getBucketSpec(bucketId: string): StorageBucketSpec {
  const spec = (SUPABASE_STORAGE_BUCKETS as Record<string, StorageBucketSpec>)[bucketId];
  if (!spec) {
    throw new StorageSecurityError(
      `Bucket inválido ou não autorizado: ${bucketId}`,
      400,
      "INVALID_BUCKET"
    );
  }
  return spec;
}

/**
 * Sanitiza e valida o caminho relativo dentro do bucket bloqueando traversal (..),
 * barras invertidas, null-bytes, caracteres perigosos e prefixos não permitidos.
 */
export function sanitizeStorageRelativePath(
  bucketId: SupabaseBucketId,
  rawPath: string,
  options?: { enforceBucketPrefix?: boolean }
): string {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new StorageSecurityError("Caminho de arquivo obrigatório.", 400, "EMPTY_PATH");
  }

  const raw = rawPath.trim();
  if (
    raw.includes("\0") ||
    raw.includes("\\") ||
    raw.includes("://") ||
    raw.toLowerCase().startsWith("data:") ||
    raw.includes("%2e") ||
    raw.includes("%2E") ||
    raw.includes("%5c") ||
    raw.includes("%5C")
  ) {
    throw new StorageSecurityError(
      "Caminho de arquivo contém sequência não permitida.",
      400,
      "UNSAFE_PATH"
    );
  }

  const trimmed = raw.replace(/^\/+|\/+$/g, "");
  if (!trimmed) {
    throw new StorageSecurityError("Caminho de arquivo vazio após normalização.", 400, "EMPTY_PATH");
  }

  const rawSegments = trimmed.split("/");
  for (const seg of rawSegments) {
    if (!seg || seg === "." || seg === ".." || !SAFE_SEGMENT_PATTERN.test(seg)) {
      throw new StorageSecurityError(
        `Segmento de caminho inválido ou tentativa de path traversal detectada: "${seg}"`,
        400,
        "PATH_TRAVERSAL_BLOCKED"
      );
    }
  }

  const normalized = path.posix.normalize(trimmed);
  if (
    normalized.startsWith("..") ||
    normalized.startsWith("/") ||
    normalized.includes("/../") ||
    normalized !== rawSegments.join("/")
  ) {
    throw new StorageSecurityError(
      "Tentativa de path traversal bloqueada na normalização POSIX.",
      400,
      "PATH_TRAVERSAL_BLOCKED"
    );
  }

  const spec = getBucketSpec(bucketId);
  if (normalized === "pending" || normalized.startsWith("pending/")) {
    throw new StorageSecurityError(
      "Prefixo 'pending/' é reservado exclusivamente para quarentena interna antes da validação.",
      400,
      "RESERVED_QUARANTINE_PREFIX"
    );
  }

  const enforcePrefix = options?.enforceBucketPrefix ?? true;
  if (
    enforcePrefix &&
    !spec.allowedPathPrefixes.some((prefix) => normalized.startsWith(prefix))
  ) {
    throw new StorageSecurityError(
      `Prefixo de caminho não permitido para o bucket ${bucketId}. Prefixos válidos: ${spec.allowedPathPrefixes.join(", ")}`,
      400,
      "INVALID_BUCKET_PREFIX"
    );
  }

  return normalized;
}

function inspectPngMetadata(buffer: Buffer): {
  width: number | null;
  height: number | null;
  hasAlpha: boolean;
} {
  // Assinatura PNG (8 bytes) + chunk length (4) + 'IHDR' (4) + IHDR data (13) = 29 bytes mínimo
  if (buffer.length < 29) {
    return { width: null, height: null, hasAlpha: false };
  }
  const ihdrType = buffer.subarray(12, 16).toString("ascii");
  if (ihdrType !== "IHDR") {
    return { width: null, height: null, hasAlpha: false };
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const colorType = buffer.readUInt8(25);

  // colorType 4 = Grayscale + Alpha, colorType 6 = RGBA Truecolor + Alpha
  let hasAlpha = colorType === 4 || colorType === 6;

  // Para PNG indexado (colorType 3) ou RGB/Grayscale com transparência tRNS
  if (!hasAlpha) {
    let offset = 8;
    while (offset + 12 <= buffer.length) {
      const chunkLen = buffer.readUInt32BE(offset);
      const chunkType = buffer.subarray(offset + 4, offset + 8).toString("ascii");
      if (chunkType === "tRNS") {
        hasAlpha = true;
        break;
      }
      if (chunkType === "IDAT" || chunkType === "IEND") {
        break;
      }
      if (chunkLen > buffer.length) break;
      offset += 12 + chunkLen;
    }
  }

  return { width, height, hasAlpha };
}

function inspectWebpMetadata(buffer: Buffer): {
  width: number | null;
  height: number | null;
  hasAlpha: boolean;
} {
  if (buffer.length < 30) {
    return { width: null, height: null, hasAlpha: false };
  }
  const chunkHeader = buffer.subarray(12, 16).toString("ascii");
  if (chunkHeader === "VP8X" && buffer.length >= 30) {
    const flags = buffer.readUInt8(20);
    const hasAlpha = (flags & 0x10) !== 0;
    const width = 1 + buffer.readUIntLE(24, 3);
    const height = 1 + buffer.readUIntLE(27, 3);
    return { width, height, hasAlpha };
  }
  if (chunkHeader === "VP8L" && buffer.length >= 25) {
    const b0 = buffer.readUInt8(21);
    const b1 = buffer.readUInt8(22);
    const b2 = buffer.readUInt8(23);
    const b3 = buffer.readUInt8(24);
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    const hasAlpha = (b3 & 0x10) !== 0;
    return { width, height, hasAlpha };
  }
  return { width: null, height: null, hasAlpha: false };
}

function inspectJpegDimensions(buffer: Buffer): {
  width: number | null;
  height: number | null;
} {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) break;
    const marker = buffer[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS
    const segLen = buffer.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (offset + 9 <= buffer.length) {
        const height = buffer.readUInt16BE(offset + 5);
        const width = buffer.readUInt16BE(offset + 7);
        return { width, height };
      }
    }
    offset += 2 + segLen;
  }
  return { width: null, height: null };
}

/**
 * Inspeciona bytes reais (magic bytes) bloqueando SVG, HTML, scripts disfarçados
 * e preservando detecção de canal alfa / transparência PNG e WebP.
 */
export function inspectBinaryMagicBytes(buffer: Buffer): InspectedFileBinary | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) {
    return null;
  }

  // Bloqueio explícito contra payloads SVG / HTML / XML / Script mesmo em arquivos mistos
  const headText = buffer.subarray(0, Math.min(512, buffer.length)).toString("utf8").trimStart().toLowerCase();
  if (
    headText.startsWith("<svg") ||
    headText.startsWith("<?xml") ||
    headText.startsWith("<!doctype") ||
    headText.startsWith("<html") ||
    headText.startsWith("<script")
  ) {
    return null;
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    const meta = inspectPngMetadata(buffer);
    return {
      mime: "image/png",
      ext: "png",
      sizeBytes: buffer.length,
      sha256,
      width: meta.width,
      height: meta.height,
      dimensions: meta.width && meta.height ? `${meta.width}x${meta.height}` : null,
      hasAlpha: meta.hasAlpha,
      preservesAlpha: true, // PNG original preservado sem achatamento ou perda
    };
  }

  // JPEG: FF D8 FF
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const dims = inspectJpegDimensions(buffer);
    return {
      mime: "image/jpeg",
      ext: "jpg",
      sizeBytes: buffer.length,
      sha256,
      width: dims.width,
      height: dims.height,
      dimensions: dims.width && dims.height ? `${dims.width}x${dims.height}` : null,
      hasAlpha: false,
      preservesAlpha: false,
    };
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    const meta = inspectWebpMetadata(buffer);
    return {
      mime: "image/webp",
      ext: "webp",
      sizeBytes: buffer.length,
      sha256,
      width: meta.width,
      height: meta.height,
      dimensions: meta.width && meta.height ? `${meta.width}x${meta.height}` : null,
      hasAlpha: meta.hasAlpha,
      preservesAlpha: meta.hasAlpha,
    };
  }

  // PDF: %PDF-
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    return {
      mime: "application/pdf",
      ext: "pdf",
      sizeBytes: buffer.length,
      sha256,
      width: null,
      height: null,
      dimensions: null,
      hasAlpha: false,
      preservesAlpha: false,
    };
  }

  return null;
}

export function resolvePurposeMaxBytes(params: {
  bucketId: SupabaseBucketId;
  normalizedPath: string;
  isDirectSigned?: boolean;
}): number {
  const spec = getBucketSpec(params.bucketId);
  const baseMax = params.isDirectSigned
    ? spec.directSignedUploadMaxBytes
    : spec.maxSizeBytes;

  if (
    params.normalizedPath.startsWith("pix/thermal") ||
    params.normalizedPath.includes("/pix/thermal")
  ) {
    return Math.min(baseMax, PURPOSE_SIZE_LIMITS_BYTES.pixThermalPngMaxBytes);
  }

  return baseMax;
}

export function assertPurposeMimeAndPathCompatibility(params: {
  bucketId: SupabaseBucketId;
  normalizedPath: string;
  mime: string;
}): void {
  const spec = getBucketSpec(params.bucketId);
  const compatMime = params.mime === "image/jpg" ? "image/jpeg" : params.mime;

  if (!spec.allowedMimeTypes.includes(compatMime as StorageBucketSpec["allowedMimeTypes"][number])) {
    throw new StorageSecurityError(
      `Tipo MIME não permitido para ${params.bucketId}: ${params.mime}`,
      400,
      "DISALLOWED_MIME_TYPE"
    );
  }

  // Public institutional PDFs are permitted ONLY under public-media/institutional/
  if (params.bucketId === "public-media" && compatMime === "application/pdf") {
    if (!params.normalizedPath.startsWith("institutional/")) {
      throw new StorageSecurityError(
        "PDFs públicos em public-media são permitidos exclusivamente sob o prefixo 'institutional/'.",
        400,
        "DISALLOWED_MIME_TYPE"
      );
    }
  }

  // Thermal PIX QR Codes must strictly be PNG
  if (
    (params.normalizedPath.startsWith("pix/thermal") ||
      params.normalizedPath.includes("/pix/thermal")) &&
    compatMime !== "image/png"
  ) {
    throw new StorageSecurityError(
      "O QR Code PIX térmico deve ser estritamente uma imagem PNG (até 2 MB).",
      400,
      "DISALLOWED_MIME_TYPE"
    );
  }
}

export function validateUploadPayload(params: {
  bucketId: SupabaseBucketId;
  objectPath: string;
  declaredMime?: string | null;
  buffer: Buffer;
  isDirectSigned?: boolean;
  enforceBucketPrefix?: boolean;
}): { normalizedPath: string; inspected: InspectedFileBinary } {
  const normalizedPath = sanitizeStorageRelativePath(params.bucketId, params.objectPath, {
    enforceBucketPrefix: params.enforceBucketPrefix,
  });

  if (!Buffer.isBuffer(params.buffer) || params.buffer.length === 0) {
    throw new StorageSecurityError("Arquivo vazio ou buffer inválido.", 400, "EMPTY_BUFFER");
  }

  const maxAllowed = resolvePurposeMaxBytes({
    bucketId: params.bucketId,
    normalizedPath,
    isDirectSigned: params.isDirectSigned,
  });
  if (params.buffer.length > maxAllowed) {
    throw new StorageSecurityError(
      `O arquivo (${params.buffer.length} bytes) excede o limite de ${maxAllowed} bytes para ${params.bucketId}.`,
      413,
      "FILE_TOO_LARGE"
    );
  }

  const inspected = inspectBinaryMagicBytes(params.buffer);
  if (!inspected) {
    throw new StorageSecurityError(
      "Assinatura binária inválida ou formato bloqueado (apenas PNG, JPEG, WEBP ou PDF autorizado).",
      400,
      "INVALID_MAGIC_BYTES"
    );
  }

  assertPurposeMimeAndPathCompatibility({
    bucketId: params.bucketId,
    normalizedPath,
    mime: inspected.mime,
  });

  if (params.declaredMime) {
    const normalizedDeclared = params.declaredMime.split(";")[0].trim().toLowerCase();
    const compatDeclared = normalizedDeclared === "image/jpg" ? "image/jpeg" : normalizedDeclared;
    if (compatDeclared && compatDeclared !== inspected.mime) {
      throw new StorageSecurityError(
        `MIME declarado (${normalizedDeclared}) diverge do conteúdo binário real (${inspected.mime}).`,
        400,
        "MIME_SPOOF_DETECTED"
      );
    }
  }

  return { normalizedPath, inspected };
}

function getCallerAllUids(caller: StorageCallerContext): Set<string> {
  const set = new Set<string>();
  if (caller.uid?.trim()) set.add(caller.uid.trim());
  for (const u of caller.linkedUids || []) {
    if (u?.trim()) set.add(u.trim());
  }
  return set;
}

export function authorizeBucketWrite(
  bucketId: SupabaseBucketId,
  objectPath: string,
  caller: StorageCallerContext
): void {
  if (caller.kind === "backend") return;

  if (caller.kind === "anonymous") {
    throw new StorageSecurityError(
      "Upload requer usuário ou sessão autenticada.",
      401,
      "UNAUTHORIZED_UPLOAD"
    );
  }

  if (bucketId === "public-catalog") {
    if (
      caller.kind === "staff" &&
      (hasPermission(caller.staffRole, "products", "create") ||
        hasPermission(caller.staffRole, "products", "update") ||
        hasPermission(caller.staffRole, "storage", "create"))
    ) {
      return;
    }
    throw new StorageSecurityError(
      "Sem permissão para publicar arquivos no catálogo.",
      403,
      "FORBIDDEN_CATALOG_UPLOAD"
    );
  }

  if (bucketId === "public-media") {
    if (
      caller.kind === "staff" &&
      (caller.staffRole === "ADMINISTRADOR" || hasPermission(caller.staffRole, "media", "create"))
    ) {
      return;
    }
    throw new StorageSecurityError(
      "Sem permissão para publicar mídia pública.",
      403,
      "FORBIDDEN_MEDIA_UPLOAD"
    );
  }

  if (bucketId === "private-personalization") {
    if (
      caller.kind === "staff" &&
      (hasPermission(caller.staffRole, "orders", "create") ||
        hasPermission(caller.staffRole, "orders", "update") ||
        hasPermission(caller.staffRole, "production", "update") ||
        hasPermission(caller.staffRole, "storage", "create"))
    ) {
      return;
    }
    const uids = getCallerAllUids(caller);
    const segments = objectPath.split("/");
    if (
      (segments[0] === "customers" && uids.has(segments[1])) ||
      (segments[0] === "sessions" && caller.sessionHash && segments[1] === caller.sessionHash)
    ) {
      return;
    }
    throw new StorageSecurityError(
      "Cliente só pode enviar artes de personalização dentro da própria pasta titular.",
      403,
      "FORBIDDEN_PERSONALIZATION_PATH"
    );
  }

  if (bucketId === "private-documents") {
    if (
      caller.kind === "staff" &&
      (caller.staffRole === "ADMINISTRADOR" ||
        hasPermission(caller.staffRole, "finance", "financial") ||
        hasPermission(caller.staffRole, "orders", "financial"))
    ) {
      return;
    }
    const uids = getCallerAllUids(caller);
    const segments = objectPath.split("/");
    if (segments[0] === "customers" && uids.has(segments[1])) {
      return;
    }
    throw new StorageSecurityError(
      "Acesso negado para envio de documentos privados neste caminho.",
      403,
      "FORBIDDEN_DOCUMENT_UPLOAD"
    );
  }
}

export function authorizeBucketRead(
  bucketId: SupabaseBucketId,
  objectPath: string,
  caller: StorageCallerContext
): void {
  const spec = getBucketSpec(bucketId);
  if (spec.publicRead) return;
  if (caller.kind === "backend") return;

  if (caller.kind === "anonymous") {
    throw new StorageSecurityError(
      "Arquivos privados não possuem leitura pública.",
      401,
      "PRIVATE_OBJECT_AUTH_REQUIRED"
    );
  }

  const segments = objectPath.split("/");
  const uids = getCallerAllUids(caller);
  const isOwnerPath =
    (segments[0] === "customers" && uids.has(segments[1])) ||
    (segments[0] === "sessions" && Boolean(caller.sessionHash) && segments[1] === caller.sessionHash);

  if (bucketId === "private-personalization") {
    if (
      isOwnerPath ||
      (caller.kind === "staff" &&
        (hasPermission(caller.staffRole, "orders", "read") ||
          hasPermission(caller.staffRole, "production", "read")))
    ) {
      return;
    }
    throw new StorageSecurityError(
      "Sem autorização para acessar arquivo privado de personalização.",
      403,
      "FORBIDDEN_PERSONALIZATION_READ"
    );
  }

  if (bucketId === "private-documents") {
    if (
      isOwnerPath ||
      (caller.kind === "staff" &&
        (caller.staffRole === "ADMINISTRADOR" ||
          hasPermission(caller.staffRole, "finance", "read")))
    ) {
      return;
    }
    throw new StorageSecurityError(
      "Sem autorização para acessar documento privado.",
      403,
      "FORBIDDEN_DOCUMENT_READ"
    );
  }
}

function getSupabaseRemoteConfig(): { url: string; serviceRoleKey: string } | null {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceRoleKey) return null;
  return { url, serviceRoleKey };
}

interface SignedUploadPayload {
  uid: string;
  b: SupabaseBucketId;
  p: string;
  sb: SupabaseBucketId;
  sp: string;
  m: string;
  max: number;
  sub: string;
  exp: number;
}

export async function createSignedUploadIntent(
  params: {
    bucketId: SupabaseBucketId;
    objectPath: string;
    declaredMime: string;
    expectedSizeBytes: number;
  },
  caller: StorageCallerContext
): Promise<SignedUploadIntentResult> {
  const normalizedPath = sanitizeStorageRelativePath(params.bucketId, params.objectPath);

  authorizeBucketWrite(params.bucketId, normalizedPath, caller);

  const normalizedMime = params.declaredMime.split(";")[0].trim().toLowerCase();
  const compatMime = normalizedMime === "image/jpg" ? "image/jpeg" : normalizedMime;

  assertPurposeMimeAndPathCompatibility({
    bucketId: params.bucketId,
    normalizedPath,
    mime: compatMime,
  });

  const maxAllowedBytes = resolvePurposeMaxBytes({
    bucketId: params.bucketId,
    normalizedPath,
    isDirectSigned: true,
  });

  if (
    !Number.isFinite(params.expectedSizeBytes) ||
    params.expectedSizeBytes <= 0 ||
    params.expectedSizeBytes > maxAllowedBytes
  ) {
    throw new StorageSecurityError(
      `Tamanho esperado inválido ou superior ao limite de ${maxAllowedBytes} bytes.`,
      413,
      "FILE_TOO_LARGE"
    );
  }

  const uploadId = `up_${crypto.randomBytes(16).toString("hex")}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SIGNED_UPLOAD_INTENT_TTL_SECONDS;
  const callerSub = caller.uid || caller.email || caller.kind;

  // Quarantine ALL pending uploads inside private staging before binary magic-bytes + ownership confirmation
  const stagingBucketId: SupabaseBucketId =
    compatMime === "application/pdf" ? "private-documents" : "private-personalization";
  const baseFileName = path.posix.basename(normalizedPath) || `${uploadId}.bin`;
  const stagingObjectPath = `pending/${uploadId}/${baseFileName}`;

  const confirmToken = signTokenPayload({
    uid: uploadId,
    b: params.bucketId,
    p: normalizedPath,
    sb: stagingBucketId,
    sp: stagingObjectPath,
    m: compatMime,
    max: maxAllowedBytes,
    sub: callerSub,
    exp,
  } satisfies SignedUploadPayload & Record<string, unknown>);

  const remote = getSupabaseRemoteConfig();
  if (remote) {
    const endpoint = `${remote.url}/storage/v1/object/upload/sign/${stagingBucketId}/${stagingObjectPath}`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: remote.serviceRoleKey,
        Authorization: `Bearer ${remote.serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ upsert: false }),
    });

    if (!response.ok) {
      await response.text().catch((err) => {
        logSafeWarn("supabaseStorageService", "Falha ao ler corpo de erro do Supabase sign upload.", err);
        return "";
      });
      throw new StorageSecurityError(
        `Falha ao gerar Signed Upload URL em área privada de quarentena (${response.status}).`,
        502,
        "SUPABASE_SIGN_UPLOAD_FAILED"
      );
    }

    const data = (await response.json()) as { url?: string; signedUrl?: string };
    const relativeOrAbsolute = data.signedUrl || data.url || "";
    const signedUploadUrl = relativeOrAbsolute.startsWith("http")
      ? relativeOrAbsolute
      : `${remote.url}/storage/v1${relativeOrAbsolute.startsWith("/") ? "" : "/"}${relativeOrAbsolute}`;

    return {
      uploadId,
      bucketId: params.bucketId,
      objectPath: normalizedPath,
      stagingBucketId,
      stagingObjectPath,
      quarantined: true,
      signedUploadUrl,
      confirmToken,
      expiresAt: new Date(exp * 1000).toISOString(),
      maxBytes: maxAllowedBytes,
      mode: "supabase-remote",
    };
  }

  return {
    uploadId,
    bucketId: params.bucketId,
    objectPath: normalizedPath,
    stagingBucketId,
    stagingObjectPath,
    quarantined: true,
    signedUploadUrl: `/api/storage/isolated-direct-upload?token=${encodeURIComponent(confirmToken)}`,
    confirmToken,
    expiresAt: new Date(exp * 1000).toISOString(),
    maxBytes: maxAllowedBytes,
    mode: "isolated-local",
  };
}

export async function confirmSignedUploadIntent(params: {
  confirmToken: string;
  buffer?: Buffer | null;
  caller: StorageCallerContext;
}): Promise<ConfirmedUploadResult> {
  cleanupConsumedUploadIds();
  const payload = verifyTokenPayload<SignedUploadPayload & Record<string, unknown>>(
    params.confirmToken
  );

  const callerSub = params.caller.uid || params.caller.email || params.caller.kind;
  if (params.caller.kind !== "backend" && payload.sub !== callerSub) {
    throw new StorageSecurityError(
      "Titular da confirmação difere do solicitante da Signed URL.",
      403,
      "UPLOAD_OWNER_MISMATCH"
    );
  }

  if (consumedUploadIds.has(payload.uid)) {
    throw new StorageSecurityError(
      "Token de upload assinado já foi consumido.",
      409,
      "UPLOAD_ALREADY_CONFIRMED"
    );
  }

  const stagingBucket = payload.sb || payload.b;
  const stagingPath = payload.sp || payload.p;
  const remote = getSupabaseRemoteConfig();
  let binaryBuffer = params.buffer ?? null;

  if (!binaryBuffer && remote) {
    const fetchUrl = `${remote.url}/storage/v1/object/authenticated/${stagingBucket}/${stagingPath}`;
    const res = await fetch(fetchUrl, {
      headers: {
        apikey: remote.serviceRoleKey,
        Authorization: `Bearer ${remote.serviceRoleKey}`,
      },
    });
    if (!res.ok) {
      throw new StorageSecurityError(
        "Objeto enviado não foi localizado na área privada de quarentena.",
        404,
        "UPLOADED_OBJECT_NOT_FOUND"
      );
    }
    binaryBuffer = Buffer.from(await res.arrayBuffer());
  }

  if (!binaryBuffer) {
    throw new StorageSecurityError(
      "Conteúdo binário do upload não informado para validação pós-envio.",
      400,
      "MISSING_UPLOAD_BYTES"
    );
  }

  let validated: { normalizedPath: string; inspected: InspectedFileBinary };
  try {
    validated = validateUploadPayload({
      bucketId: payload.b,
      objectPath: payload.p,
      declaredMime: payload.m,
      buffer: binaryBuffer,
      isDirectSigned: true,
    });
  } catch (err) {
    if (remote) {
      await fetch(`${remote.url}/storage/v1/object/${stagingBucket}/${stagingPath}`, {
        method: "DELETE",
        headers: {
          apikey: remote.serviceRoleKey,
          Authorization: `Bearer ${remote.serviceRoleKey}`,
        },
      }).catch((delErr) => {
        logSafeWarn("supabaseStorageService", "Falha ao descartar objeto inválido na quarentena.", delErr);
      });
    }
    throw err;
  }

  // Promote validated binary from private quarantine staging to target bucket/path
  if (remote) {
    const promoteUrl = `${remote.url}/storage/v1/object/${payload.b}/${validated.normalizedPath}`;
    const promoteRes = await fetch(promoteUrl, {
      method: "POST",
      headers: {
        apikey: remote.serviceRoleKey,
        Authorization: `Bearer ${remote.serviceRoleKey}`,
        "Content-Type": validated.inspected.mime,
        "x-upsert": "true",
      },
      body: binaryBuffer,
    });
    if (!promoteRes.ok) {
      throw new StorageSecurityError(
        `Falha ao promover arquivo validado da quarentena para o destino final (${promoteRes.status}).`,
        502,
        "QUARANTINE_PROMOTION_FAILED"
      );
    }

    await fetch(`${remote.url}/storage/v1/object/${stagingBucket}/${stagingPath}`, {
      method: "DELETE",
      headers: {
        apikey: remote.serviceRoleKey,
        Authorization: `Bearer ${remote.serviceRoleKey}`,
      },
    }).catch((cleanupErr) => {
      logSafeWarn("supabaseStorageService", "Aviso ao limpar objeto temporário de quarentena após promoção.", cleanupErr);
    });
  }

  consumedUploadIds.set(payload.uid, payload.exp * 1000);
  const spec = getBucketSpec(payload.b);
  const publicUrl =
    spec.publicRead && remote
      ? `${remote.url}/storage/v1/object/public/${payload.b}/${validated.normalizedPath}`
      : spec.publicRead
        ? `/storage/v1/object/public/${payload.b}/${validated.normalizedPath}`
        : null;

  return {
    bucketId: payload.b,
    objectPath: validated.normalizedPath,
    promotedFromStaging: true,
    publicUrl,
    requiresSignedUrl: !spec.publicRead,
    metadata: validated.inspected,
  };
}

export async function createSignedDownloadUrl(params: {
  bucketId: SupabaseBucketId;
  objectPath: string;
  expiresInSeconds?: number;
  caller: StorageCallerContext;
}): Promise<SignedDownloadResult> {
  const spec = getBucketSpec(params.bucketId);
  const normalizedPath = sanitizeStorageRelativePath(params.bucketId, params.objectPath);

  authorizeBucketRead(params.bucketId, normalizedPath, params.caller);

  const ttl = Math.max(
    60,
    Math.min(MAX_SIGNED_URL_TTL_SECONDS, Number(params.expiresInSeconds || DEFAULT_SIGNED_URL_TTL_SECONDS))
  );
  const exp = Math.floor(Date.now() / 1000) + ttl;
  const remote = getSupabaseRemoteConfig();

  if (spec.publicRead) {
    const publicUrl = remote
      ? `${remote.url}/storage/v1/object/public/${params.bucketId}/${normalizedPath}`
      : `/storage/v1/object/public/${params.bucketId}/${normalizedPath}`;
    return {
      bucketId: params.bucketId,
      objectPath: normalizedPath,
      signedUrl: publicUrl,
      expiresAt: new Date(exp * 1000).toISOString(),
      isPublicBucket: true,
      mode: remote ? "supabase-remote" : "isolated-local",
    };
  }

  if (remote) {
    const res = await fetch(
      `${remote.url}/storage/v1/object/sign/${params.bucketId}/${normalizedPath}`,
      {
        method: "POST",
        headers: {
          apikey: remote.serviceRoleKey,
          Authorization: `Bearer ${remote.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ expiresIn: ttl }),
      }
    );
    if (!res.ok) {
      throw new StorageSecurityError(
        `Falha ao emitir Signed Download URL (${res.status}).`,
        502,
        "SUPABASE_SIGN_DOWNLOAD_FAILED"
      );
    }
    const data = (await res.json()) as { signedURL?: string; signedUrl?: string };
    const signedPath = data.signedURL || data.signedUrl || "";
    const signedUrl = signedPath.startsWith("http")
      ? signedPath
      : `${remote.url}/storage/v1${signedPath.startsWith("/") ? "" : "/"}${signedPath}`;
    return {
      bucketId: params.bucketId,
      objectPath: normalizedPath,
      signedUrl,
      expiresAt: new Date(exp * 1000).toISOString(),
      isPublicBucket: false,
      mode: "supabase-remote",
    };
  }

  const downloadToken = signTokenPayload({
    b: params.bucketId,
    p: normalizedPath,
    sub: params.caller.uid || params.caller.email || params.caller.kind,
    exp,
  });

  return {
    bucketId: params.bucketId,
    objectPath: normalizedPath,
    signedUrl: `/api/storage/private-object?token=${encodeURIComponent(downloadToken)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    isPublicBucket: false,
    mode: "isolated-local",
  };
}
