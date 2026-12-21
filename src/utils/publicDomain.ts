export const OFFICIAL_PUBLIC_ORIGIN = "https://byjuliaaleixo.online";

function normalizeOriginCandidate(candidate: string | undefined | null): string | null {
  const raw = String(candidate || "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const lowerHost = parsed.hostname.toLowerCase();
    if (
      lowerHost === "byjuliaaleixo.online" ||
      lowerHost === "www.byjuliaaleixo.online" ||
      lowerHost === "admin.byjuliaaleixo.online" ||
      lowerHost.endsWith(".byjuliaaleixo.online")
    ) {
      return OFFICIAL_PUBLIC_ORIGIN;
    }
    const cleanHost = lowerHost.startsWith("admin.")
      ? parsed.hostname.replace(/^admin\./i, "")
      : parsed.hostname;
    const portPart = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//${cleanHost}${portPart}`;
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

/**
 * Resolves the canonical public storefront origin on the backend.
 * Guarantees the official production domain (https://byjuliaaleixo.online) in production,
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

  const rawProtoHeader = req?.headers?.["x-forwarded-proto"];
  const rawProto =
    typeof rawProtoHeader === "string"
      ? rawProtoHeader.split(",")[0].trim()
      : req?.protocol || "https";
  const proto = rawProto === "http" ? "http" : "https";

  const rawHostHeader = req?.headers?.["x-forwarded-host"] ?? req?.headers?.host;
  const rawHost =
    typeof rawHostHeader === "string"
      ? rawHostHeader.split(",")[0].trim()
      : Array.isArray(rawHostHeader)
        ? String(rawHostHeader[0] || "").trim()
        : "";

  if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost)) {
    const hostnameOnly = rawHost.split(":")[0].toLowerCase();
    if (
      hostnameOnly === "byjuliaaleixo.online" ||
      hostnameOnly.endsWith(".byjuliaaleixo.online")
    ) {
      return OFFICIAL_PUBLIC_ORIGIN;
    }
    if (isLocalOrPreviewHost(hostnameOnly)) {
      const hostWithoutAdmin = rawHost.toLowerCase().startsWith("admin.")
        ? rawHost.replace(/^admin\./i, "")
        : rawHost;
      return `${proto}://${hostWithoutAdmin}`;
    }
    // Vercel / production deployments without custom host header must still emit the official domain
    if (process.env.VERCEL || process.env.NODE_ENV === "production") {
      return OFFICIAL_PUBLIC_ORIGIN;
    }
    const hostWithoutAdmin = rawHost.toLowerCase().startsWith("admin.")
      ? rawHost.replace(/^admin\./i, "")
      : rawHost;
    return `${proto}://${hostWithoutAdmin}`;
  }

  const configuredApp = normalizeOriginCandidate(process.env.APP_URL);
  if (configuredApp) {
    return configuredApp;
  }

  return OFFICIAL_PUBLIC_ORIGIN;
}

/**
 * Resolves the canonical public storefront origin in the browser.
 * Guarantees https://byjuliaaleixo.online in production and admin.byjuliaaleixo.online,
 * while preserving localhost / AI Studio preview origins for local testing.
 */
export function resolveClientPublicOrigin(serverFallbackUrl?: string): string {
  if (typeof window === "undefined") {
    return normalizeOriginCandidate(serverFallbackUrl) || OFFICIAL_PUBLIC_ORIGIN;
  }

  const { hostname, protocol, port } = window.location;
  const lowerHost = hostname.toLowerCase();

  if (
    lowerHost === "byjuliaaleixo.online" ||
    lowerHost.endsWith(".byjuliaaleixo.online")
  ) {
    return OFFICIAL_PUBLIC_ORIGIN;
  }

  if (isLocalOrPreviewHost(lowerHost)) {
    const cleanHost = lowerHost.startsWith("admin.")
      ? hostname.replace(/^admin\./i, "")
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
