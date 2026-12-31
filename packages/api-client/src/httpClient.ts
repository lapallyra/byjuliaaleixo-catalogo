export interface ApiRequestOptions extends Omit<RequestInit, "headers"> {
  headers?: Record<string, string>;
  bearerToken?: string | null;
  idempotencyKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

export const OFFICIAL_DOMAINS = {
  site: "https://www.byjuliaaleixo.online",
  apex: "https://byjuliaaleixo.online",
  admin: "https://admin.byjuliaaleixo.online",
  api: "https://api.byjuliaaleixo.online",
} as const;

export class ApiClientError extends Error {
  status: number;
  code?: string;
  payload?: unknown;

  constructor(message: string, status: number, code?: string, payload?: unknown) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function readViteEnv(key: string): string {
  try {
    const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    return String(viteEnv?.[key] || "").trim().replace(/\/+$/, "");
  } catch {
    return "";
  }
}

export function resolveApiBaseUrl(explicitBaseUrl?: string): string {
  const fromArg = String(explicitBaseUrl || "").trim().replace(/\/+$/, "");
  if (fromArg) return fromArg;

  const configured = readViteEnv("VITE_API_BASE_URL") || readViteEnv("VITE_API_URL");
  if (configured) return configured;

  // Automatic production domain fallback when hosted on official brand domains
  if (typeof window !== "undefined" && window.location?.hostname) {
    const host = window.location.hostname.toLowerCase();
    if (
      host === "www.byjuliaaleixo.online" ||
      host === "byjuliaaleixo.online" ||
      host === "admin.byjuliaaleixo.online"
    ) {
      return OFFICIAL_DOMAINS.api;
    }
  }

  return "";
}

export function resolveSiteBaseUrl(): string {
  const configured = readViteEnv("VITE_SITE_URL");
  if (configured) return configured;
  if (typeof window !== "undefined" && window.location?.hostname) {
    const host = window.location.hostname.toLowerCase();
    if (host === "byjuliaaleixo.online" || host.endsWith(".byjuliaaleixo.online")) {
      return OFFICIAL_DOMAINS.site;
    }
    return window.location.origin;
  }
  return OFFICIAL_DOMAINS.site;
}

export function resolveAdminBaseUrl(): string {
  const configured = readViteEnv("VITE_ADMIN_URL");
  if (configured) return configured;
  if (typeof window !== "undefined" && window.location?.hostname) {
    const host = window.location.hostname.toLowerCase();
    if (host === "byjuliaaleixo.online" || host.endsWith(".byjuliaaleixo.online")) {
      return OFFICIAL_DOMAINS.admin;
    }
    return `${window.location.origin}/admin`;
  }
  return OFFICIAL_DOMAINS.admin;
}

export function buildApiUrl(path: string, baseUrl?: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const resolvedBase = resolveApiBaseUrl(baseUrl);
  return resolvedBase ? `${resolvedBase}${normalizedPath}` : normalizedPath;
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<{ status: number; ok: boolean; data: T }> {
  const {
    headers = {},
    bearerToken,
    idempotencyKey,
    baseUrl,
    timeoutMs = 20_000,
    signal,
    ...fetchInit
  } = options;

  const finalHeaders: Record<string, string> = {
    ...headers,
  };
  if (bearerToken) {
    finalHeaders.Authorization = `Bearer ${bearerToken}`;
  }
  if (idempotencyKey) {
    finalHeaders["Idempotency-Key"] = idempotencyKey;
  }

  const controller = !signal ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(buildApiUrl(path, baseUrl), {
      ...fetchInit,
      headers: finalHeaders,
      signal: signal || controller?.signal,
    });
    const parsed = (await res.json().catch(() => ({}))) as T;
    return {
      status: res.status,
      ok: res.ok,
      data: parsed,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
