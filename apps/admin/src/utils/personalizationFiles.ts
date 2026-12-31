import { buildApiUrl } from "@lapallyra/api-client";
import { getAdminAuthHeaders } from "./adminAuthHeader";

export const MAX_PERSONALIZATION_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const ALLOWED_PERSONALIZATION_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
] as const;

const SESSION_STORAGE_KEY = "md_personalization_session_id";
const PERSONALIZATION_REF_PREFIX = "/api/personalization/files/";
const FILE_ID_PATTERN = /^pf_[a-f0-9]{32}$/;

interface CachedPreviewEntry {
  url: string;
  expiresAtMs: number;
}

let memorySessionId: string | null = null;
const previewUrlCache = new Map<string, CachedPreviewEntry>();
const inflightRefresh = new Map<string, Promise<string | null>>();

function generateSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
}

/**
 * Returns a persistent purchase-session ID stored in sessionStorage (survives reloads during checkout).
 * Zero login required.
 */
export function getOrCreatePersonalizationSessionId(): string {
  if (typeof window !== "undefined") {
    try {
      const existing = window.sessionStorage.getItem(SESSION_STORAGE_KEY)?.trim();
      if (existing && /^[a-zA-Z0-9_-]{16,128}$/.test(existing)) {
        memorySessionId = existing;
        return existing;
      }
      const next = generateSessionId();
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, next);
      memorySessionId = next;
      return next;
    } catch {
      // sessionStorage blocked (private browsing / iframe restrictions)
    }
  }

  if (!memorySessionId) {
    memorySessionId = generateSessionId();
  }
  return memorySessionId;
}

export function extractPersonalizationFileId(rawValue: string): string | null {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("pers:")) {
    const candidate = trimmed.slice(5).trim();
    return FILE_ID_PATTERN.test(candidate) ? candidate : null;
  }

  const match = trimmed.match(/\/api\/personalization\/files\/(pf_[a-f0-9]{32})(?:[?#]|$)/);
  if (match?.[1] && FILE_ID_PATTERN.test(match[1])) {
    return match[1];
  }

  return null;
}

export function isPrivatePersonalizationRef(rawValue: string): boolean {
  return extractPersonalizationFileId(rawValue) !== null;
}

export function isPersonalizationImageRef(rawValue: string): boolean {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return false;
  if (isPrivatePersonalizationRef(trimmed)) return true;
  if (
    /^https?:\/\//i.test(trimmed) &&
    (trimmed.includes("sales_personalization") ||
      trimmed.includes("firebasestorage.googleapis.com") ||
      /\.(png|jpe?g|webp)(\?|$)/i.test(trimmed))
  ) {
    return true;
  }
  return false;
}

export function formatPersonalizationSummaryValue(
  rawValue: string,
  fieldType?: string
): string {
  const trimmed = String(rawValue || "").trim();
  if (!trimmed) return "";

  const parts = trimmed.split(",").map((p) => p.trim()).filter(Boolean);
  const containsImage =
    fieldType === "image" || parts.some((p) => isPrivatePersonalizationRef(p));

  if (containsImage) {
    const count = parts.length;
    return count === 1
      ? "1 imagem de referência anexada"
      : `${count} imagens de referência anexadas`;
  }

  return trimmed;
}

export function cachePersonalizationPreviewUrl(
  fileId: string,
  previewUrl: string,
  expiresAtIso?: string
): void {
  const parsedExpiry = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
  const fallbackExpiry = Date.now() + 20 * 60 * 1000;
  // Refresh 60s before actual expiration
  const expiresAtMs = Number.isFinite(parsedExpiry)
    ? parsedExpiry - 60_000
    : fallbackExpiry;
  previewUrlCache.set(fileId, { url: previewUrl, expiresAtMs });
}

export function getCachedPersonalizationPreviewUrl(fileId: string): string | null {
  const entry = previewUrlCache.get(fileId);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAtMs) {
    previewUrlCache.delete(fileId);
    return null;
  }
  return entry.url;
}

export interface UploadedPersonalizationImage {
  fileId: string;
  ref: string;
  previewUrl: string;
  previewExpiresAt: string;
  contentType: string;
  sizeBytes: number;
}

/**
 * Uploads a PNG/JPEG/WEBP image (<= 5 MB) through the backend proxy without requiring customer login.
 * Returns a canonical non-expiring ref for order persistence and a short-lived signed previewUrl.
 */
export async function uploadPersonalizationImage(
  file: File,
  onProgress?: (progress: number) => void
): Promise<UploadedPersonalizationImage> {
  if (!ALLOWED_PERSONALIZATION_IMAGE_TYPES.includes(file.type as any)) {
    throw new Error("Formato não suportado. Use PNG, JPG ou WEBP.");
  }
  if (file.size <= 0) {
    throw new Error("O arquivo selecionado está vazio.");
  }
  if (file.size > MAX_PERSONALIZATION_IMAGE_BYTES) {
    throw new Error("A imagem excede o limite máximo de 5 MB.");
  }

  const sessionId = getOrCreatePersonalizationSessionId();

  const result = await new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", buildApiUrl("/api/personalization/upload"), true);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.setRequestHeader("X-Personalization-Session", sessionId);

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && evt.total > 0) {
          onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
        }
      };
    }

    xhr.onload = () => {
      let parsed: any = null;
      try {
        parsed = JSON.parse(xhr.responseText || "{}");
      } catch {
        parsed = null;
      }
      if (xhr.status >= 200 && xhr.status < 300 && parsed?.success && parsed?.fileId) {
        onProgress?.(100);
        resolve(parsed);
      } else {
        reject(
          new Error(
            parsed?.error ||
              "Não foi possível enviar a imagem de referência. Tente novamente."
          )
        );
      }
    };

    xhr.onerror = () => {
      reject(new Error("Erro de conexão ao enviar a imagem de referência."));
    };

    xhr.send(file);
  });

  const canonicalRef = String(result.ref || `${PERSONALIZATION_REF_PREFIX}${result.fileId}`);
  cachePersonalizationPreviewUrl(result.fileId, result.previewUrl, result.previewExpiresAt);

  return {
    fileId: result.fileId,
    ref: canonicalRef,
    previewUrl: result.previewUrl,
    previewExpiresAt: result.previewExpiresAt,
    contentType: result.contentType,
    sizeBytes: result.sizeBytes,
  };
}

/**
 * Deletes an unattached personalization image owned by the current session.
 * Silently ignores legacy external URLs or already-deleted/attached references on UI removal.
 */
export async function deletePersonalizationImage(rawRef: string): Promise<void> {
  const fileId = extractPersonalizationFileId(rawRef);
  if (!fileId) return;

  previewUrlCache.delete(fileId);
  const sessionId = getOrCreatePersonalizationSessionId();

  try {
    await fetch(buildApiUrl(`/api/personalization/files/${fileId}`), {
      method: "DELETE",
      headers: {
        "X-Personalization-Session": sessionId,
      },
    });
  } catch {
    // Non-blocking cleanup on client removal
  }
}

/**
 * Resolves a temporary signed URL to display a private personalization image.
 * Supports both anonymous customer session mode and authenticated admin mode.
 */
export async function resolvePersonalizationPreviewUrl(
  rawRef: string,
  options?: { isAdmin?: boolean; forceRefresh?: boolean }
): Promise<string | null> {
  const trimmed = String(rawRef || "").trim();
  if (!trimmed) return null;

  const fileId = extractPersonalizationFileId(trimmed);
  if (!fileId) {
    // Legacy external URL (e.g. older orders)
    return trimmed;
  }

  const isAdmin = Boolean(options?.isAdmin);
  const cacheKey = isAdmin ? `admin:${fileId}` : `session:${fileId}`;

  if (!options?.forceRefresh) {
    const cached = getCachedPersonalizationPreviewUrl(fileId);
    if (cached) return cached;
  } else {
    previewUrlCache.delete(fileId);
  }

  const existingPromise = inflightRefresh.get(cacheKey);
  if (existingPromise) return existingPromise;

  const fetchPromise = (async (): Promise<string | null> => {
    try {
      let response: Response;
      if (isAdmin) {
        const authHeaders = await getAdminAuthHeaders();
        response = await fetch(buildApiUrl(`/api/admin/personalization/files/${fileId}/url`), {
          method: "GET",
          headers: authHeaders,
        });
      } else {
        response = await fetch(buildApiUrl(`/api/personalization/files/${fileId}/refresh`), {
          method: "POST",
          headers: {
            "X-Personalization-Session": getOrCreatePersonalizationSessionId(),
          },
        });
      }

      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      if (data?.success && typeof data.previewUrl === "string") {
        cachePersonalizationPreviewUrl(fileId, data.previewUrl, data.previewExpiresAt);
        return data.previewUrl;
      }
      return null;
    } catch {
      return null;
    } finally {
      inflightRefresh.delete(cacheKey);
    }
  })();

  inflightRefresh.set(cacheKey, fetchPromise);
  return fetchPromise;
}
