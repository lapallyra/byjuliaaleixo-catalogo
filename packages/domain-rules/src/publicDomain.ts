export const OFFICIAL_SITE_ORIGIN = "https://www.byjuliaaleixo.online";
export const OFFICIAL_APEX_ORIGIN = "https://byjuliaaleixo.online";
export const OFFICIAL_ADMIN_ORIGIN = "https://admin.byjuliaaleixo.online";
export const OFFICIAL_API_ORIGIN = "https://api.byjuliaaleixo.online";

/**
 * Canonical public storefront origin.
 * Preserves apex (byjuliaaleixo.online) compatibility while emitting www.byjuliaaleixo.online.
 */
export const OFFICIAL_PUBLIC_ORIGIN = OFFICIAL_SITE_ORIGIN;

export const OFFICIAL_ALLOWED_ORIGINS = [
  OFFICIAL_SITE_ORIGIN,
  OFFICIAL_APEX_ORIGIN,
  OFFICIAL_ADMIN_ORIGIN,
  OFFICIAL_API_ORIGIN,
] as const;

export function isOfficialBrandHost(hostname: string): boolean {
  const lower = String(hostname || "").trim().toLowerCase();
  return (
    lower === "byjuliaaleixo.online" ||
    lower === "www.byjuliaaleixo.online" ||
    lower === "admin.byjuliaaleixo.online" ||
    lower === "api.byjuliaaleixo.online" ||
    lower.endsWith(".byjuliaaleixo.online")
  );
}

function normalizeOriginCandidate(candidate: string | undefined | null): string | null {
  const raw = String(candidate || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const lowerHost = parsed.hostname.toLowerCase();
    if (isOfficialBrandHost(lowerHost)) {
      return OFFICIAL_PUBLIC_ORIGIN;
    }
    const cleanHost = lowerHost.startsWith("admin.")
      ? parsed.hostname.replace(/^admin\./i, "")
      : lowerHost.startsWith("api.")
        ? parsed.hostname.replace(/^api\./i, "")
        : parsed.hostname;
    const portPart = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//${cleanHost}${portPart}`;
  } catch {
    return null;
  }
}

function normalizeExactOrigin(candidate: string | undefined | null): string | null {
  const raw = String(candidate || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function isLocalOrPreviewHost(hostname: string): boolean {
  const lower = String(hostname || "").trim().toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower.endsWith(".run.app") ||
    lower.endsWith(".local")
  );
}

function extractRequestHostAndProto(req?: {
  headers?: Record<string, string | string[] | undefined>;
  protocol?: string;
}): { proto: "http" | "https"; rawHost: string; hostnameOnly: string } {
  const rawProtoHeader = req?.headers?.["x-forwarded-proto"];
  const rawProto =
    typeof rawProtoHeader === "string"
      ? rawProtoHeader.split(",")[0].trim()
      : req?.protocol || "https";
  const proto: "http" | "https" = rawProto === "http" ? "http" : "https";

  const rawHostHeader = req?.headers?.["x-forwarded-host"] ?? req?.headers?.host;
  const rawHost =
    typeof rawHostHeader === "string"
      ? rawHostHeader.split(",")[0].trim()
      : Array.isArray(rawHostHeader)
        ? String(rawHostHeader[0] || "").trim()
        : "";

  const validHost = rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : "";
  const hostnameOnly = validHost ? validHost.split(":")[0].toLowerCase() : "";
  return { proto, rawHost: validHost, hostnameOnly };
}

/**
 * Resolves the canonical public storefront origin on the backend.
 * Guarantees https://www.byjuliaaleixo.online in production,
 * while preserving localhost / AI Studio preview origins during development/testing.
 */
export function resolveServerPublicOrigin(req?: {
  headers?: Record<string, string | string[] | undefined>;
  protocol?: string;
}): string {
  const configuredPublic = normalizeOriginCandidate(process.env.PUBLIC_APP_URL);
  if (configuredPublic) {
    return configuredPublic;
  }

  const { proto, rawHost, hostnameOnly } = extractRequestHostAndProto(req);

  if (rawHost) {
    if (isOfficialBrandHost(hostnameOnly)) {
      return OFFICIAL_PUBLIC_ORIGIN;
    }
    if (isLocalOrPreviewHost(hostnameOnly)) {
      const hostWithoutPrefix = rawHost.replace(/^(?:admin|api)\./i, "");
      return `${proto}://${hostWithoutPrefix}`;
    }
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
      return OFFICIAL_PUBLIC_ORIGIN;
    }
    const hostWithoutPrefix = rawHost.replace(/^(?:admin|api)\./i, "");
    return `${proto}://${hostWithoutPrefix}`;
  }

  const configuredApp = normalizeOriginCandidate(process.env.APP_URL);
  if (configuredApp) {
    return configuredApp;
  }

  return OFFICIAL_PUBLIC_ORIGIN;
}

/**
 * Resolves the canonical API origin on the backend (e.g. for Mercado Pago notification_url).
 * Emits https://api.byjuliaaleixo.online in production, while preserving local/preview origins in dev.
 */
export function resolveServerApiOrigin(req?: {
  headers?: Record<string, string | string[] | undefined>;
  protocol?: string;
}): string {
  const configuredApi = normalizeExactOrigin(process.env.API_APP_URL);
  if (configuredApi) {
    return configuredApi;
  }

  const { proto, rawHost, hostnameOnly } = extractRequestHostAndProto(req);
  if (rawHost) {
    if (isOfficialBrandHost(hostnameOnly)) {
      return OFFICIAL_API_ORIGIN;
    }
    if (isLocalOrPreviewHost(hostnameOnly)) {
      return `${proto}://${rawHost}`;
    }
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
      return OFFICIAL_API_ORIGIN;
    }
    return `${proto}://${rawHost}`;
  }

  const configuredApp = normalizeExactOrigin(process.env.APP_URL);
  if (configuredApp) {
    try {
      const parsed = new URL(configuredApp);
      if (isOfficialBrandHost(parsed.hostname)) {
        return OFFICIAL_API_ORIGIN;
      }
      return parsed.origin;
    } catch {
      // ignore
    }
  }

  return OFFICIAL_API_ORIGIN;
}

/**
 * Resolves the canonical Admin origin on the backend (e.g. for direct order links in Telegram).
 * Emits https://admin.byjuliaaleixo.online in production, while preserving local/preview origins in dev.
 */
export function resolveServerAdminOrigin(req?: {
  headers?: Record<string, string | string[] | undefined>;
  protocol?: string;
}): string {
  const configuredAdmin = normalizeExactOrigin(process.env.ADMIN_APP_URL);
  if (configuredAdmin) {
    return configuredAdmin;
  }

  const { proto, rawHost, hostnameOnly } = extractRequestHostAndProto(req);
  if (rawHost) {
    if (isOfficialBrandHost(hostnameOnly)) {
      return OFFICIAL_ADMIN_ORIGIN;
    }
    if (isLocalOrPreviewHost(hostnameOnly)) {
      return `${proto}://${rawHost}`;
    }
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
      return OFFICIAL_ADMIN_ORIGIN;
    }
    return `${proto}://${rawHost}`;
  }

  return OFFICIAL_ADMIN_ORIGIN;
}

/**
 * Resolves the canonical public storefront origin in the browser.
 * Guarantees https://www.byjuliaaleixo.online on official brand domains,
 * while preserving localhost / AI Studio preview origins for local testing.
 */
export function resolveClientPublicOrigin(serverFallbackUrl?: string): string {
  if (typeof window === "undefined") {
    return normalizeOriginCandidate(serverFallbackUrl) || OFFICIAL_PUBLIC_ORIGIN;
  }

  const { hostname, protocol, port } = window.location;
  const lowerHost = hostname.toLowerCase();

  if (isOfficialBrandHost(lowerHost)) {
    return OFFICIAL_PUBLIC_ORIGIN;
  }

  if (isLocalOrPreviewHost(lowerHost)) {
    const cleanHost = lowerHost.startsWith("admin.")
      ? hostname.replace(/^admin\./i, "")
      : lowerHost.startsWith("api.")
        ? hostname.replace(/^api\./i, "")
        : hostname;
    const portPart = port ? `:${port}` : "";
    return `${protocol}//${cleanHost}${portPart}`;
  }

  const fromServer = normalizeOriginCandidate(serverFallbackUrl);
  if (fromServer) {
    return fromServer;
  }

  return OFFICIAL_PUBLIC_ORIGIN;
}

export function buildPublicUrlFromPath(path: string, serverFallbackUrl?: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveClientPublicOrigin(serverFallbackUrl)}${normalizedPath}`;
}
