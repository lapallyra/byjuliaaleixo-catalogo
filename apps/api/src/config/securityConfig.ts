import fs from "node:fs";
import { logSafeWarn } from "../utils/safeLogger.js";

export interface ResolvedPostgresSslResult {
  ssl: false | { rejectUnauthorized: boolean; ca?: string };
  connectionString?: string;
  isRemote: boolean;
  validatesCertificate: boolean;
  caConfigured: boolean;
}

export function isProductionLikeRuntime(): boolean {
  return (
    process.env.NODE_ENV === "production" ||
    Boolean(process.env.VERCEL) ||
    Boolean(process.env.K_SERVICE) ||
    process.env.APP_SECURITY_STRICT === "true"
  );
}

function normalizePemCertificate(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";

  if (trimmed.includes("BEGIN CERTIFICATE")) {
    return trimmed.replace(/\\n/g, "\n");
  }

  // Optional base64-encoded PEM support
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(trimmed) && trimmed.length >= 64) {
    try {
      const decoded = Buffer.from(trimmed.replace(/\s+/g, ""), "base64").toString("utf8");
      if (decoded.includes("BEGIN CERTIFICATE")) {
        return decoded.trim();
      }
    } catch {
      // fall through
    }
  }

  return trimmed.replace(/\\n/g, "\n");
}

function resolvePostgresCaPem(sslCaOverride?: string): string | undefined {
  const directCa = String(sslCaOverride ?? process.env.DATABASE_SSL_CA ?? "").trim();
  if (directCa) {
    const normalized = normalizePemCertificate(directCa);
    if (normalized) return normalized;
  }

  const rootCertPath = String(process.env.PGSSLROOTCERT || "").trim();
  if (rootCertPath) {
    try {
      if (fs.existsSync(rootCertPath)) {
        const fileContent = fs.readFileSync(rootCertPath, "utf8").trim();
        if (fileContent) return fileContent;
      }
    } catch (err) {
      logSafeWarn("SecurityConfig", "Não foi possível ler PGSSLROOTCERT configurado.", err);
    }
  }

  return undefined;
}

export function isLocalPostgresHost(hostOrUrl: string): boolean {
  const raw = String(hostOrUrl || "").trim();
  if (!raw) return true;

  try {
    if (raw.includes("://")) {
      const parsed = new URL(raw);
      const hostname = parsed.hostname.toLowerCase();
      return (
        hostname === "localhost" ||
        hostname === "127.0.0.1" ||
        hostname === "::1" ||
        hostname.endsWith(".local")
      );
    }
  } catch {
    // Fallback string check when connection string is partial
  }

  const lower = raw.toLowerCase();
  return (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "::1" ||
    lower.includes("@localhost:") ||
    lower.includes("@localhost/") ||
    lower.includes("@127.0.0.1:") ||
    lower.includes("@127.0.0.1/") ||
    lower.includes("@[::1]:")
  );
}

function stripUnsafeSslQueryParams(rawUrl: string): {
  cleanedUrl: string;
  requestedSslMode: string;
} {
  let requestedSslMode = "";
  try {
    const parsed = new URL(rawUrl);
    requestedSslMode = (parsed.searchParams.get("sslmode") || "").trim().toLowerCase();
    // Remove sslmode from URL query string so explicit `ssl: { rejectUnauthorized: true, ca }` on pg Pool takes full precedence
    if (parsed.searchParams.has("sslmode")) {
      parsed.searchParams.delete("sslmode");
    }
    return {
      cleanedUrl: parsed.toString(),
      requestedSslMode,
    };
  } catch {
    return {
      cleanedUrl: rawUrl,
      requestedSslMode: "",
    };
  }
}

/**
 * Resolves TLS/SSL configuration for PostgreSQL connections.
 * Remote connections (including Supabase) enforce `rejectUnauthorized: true` by default
 * and reject insecure downgrades (`sslmode=disable`, `sslmode=no-verify`, `DATABASE_SSL=false`).
 */
export function resolvePostgresSslConfig(params?: {
  databaseUrl?: string;
  sqlHost?: string;
  databaseSslEnv?: string;
  rejectUnauthorizedEnv?: string;
  sslCaPem?: string;
  allowSelfSignedEnv?: string;
  isProd?: boolean;
}): ResolvedPostgresSslResult {
  const isProd = params?.isProd ?? isProductionLikeRuntime();
  const databaseUrl = String(params?.databaseUrl ?? process.env.DATABASE_URL ?? "").trim();
  const sqlHost = String(params?.sqlHost ?? process.env.SQL_HOST ?? "").trim();
  const databaseSslEnv = String(params?.databaseSslEnv ?? process.env.DATABASE_SSL ?? "")
    .trim()
    .toLowerCase();
  const rejectUnauthorizedEnv = String(
    params?.rejectUnauthorizedEnv ?? process.env.DATABASE_SSL_REJECT_UNAUTHORIZED ?? ""
  )
    .trim()
    .toLowerCase();
  const allowSelfSignedEnv = String(
    params?.allowSelfSignedEnv ?? process.env.DATABASE_SSL_ALLOW_SELF_SIGNED ?? ""
  )
    .trim()
    .toLowerCase();

  const targetRef = databaseUrl || sqlHost;
  const isLocal = isLocalPostgresHost(targetRef);
  const isRemote = Boolean(targetRef) && !isLocal;

  const { cleanedUrl, requestedSslMode } = databaseUrl
    ? stripUnsafeSslQueryParams(databaseUrl)
    : { cleanedUrl: undefined, requestedSslMode: "" };

  const ca = resolvePostgresCaPem(params?.sslCaPem);

  if (!isRemote) {
    // Local development host: SSL off unless explicitly turned on
    if (databaseSslEnv === "true") {
      const validateLocal = rejectUnauthorizedEnv !== "false" && allowSelfSignedEnv !== "true";
      return {
        ssl: { rejectUnauthorized: validateLocal, ...(ca ? { ca } : {}) },
        connectionString: cleanedUrl,
        isRemote: false,
        validatesCertificate: validateLocal,
        caConfigured: Boolean(ca),
      };
    }
    return {
      ssl: false,
      connectionString: databaseUrl || undefined,
      isRemote: false,
      validatesCertificate: false,
      caConfigured: Boolean(ca),
    };
  }

  // Remote PostgreSQL (Supabase / Cloud): strictly prohibit disabling TLS
  if (
    databaseSslEnv === "false" ||
    requestedSslMode === "disable" ||
    requestedSslMode === "allow" ||
    requestedSslMode === "prefer" ||
    requestedSslMode === "no-verify"
  ) {
    throw new Error(
      `[DATABASE_TLS_REQUIRED] Conexões PostgreSQL remotas exigem TLS validado. Configuração insegura rejeitada (${requestedSslMode || "DATABASE_SSL=false"}).`
    );
  }

  const wantsInsecureSelfSigned =
    rejectUnauthorizedEnv === "false" || allowSelfSignedEnv === "true";

  if (wantsInsecureSelfSigned) {
    throw new Error(
      "[DATABASE_TLS_CERT_VALIDATION_REQUIRED] Conexões PostgreSQL remotas exigem rejectUnauthorized=true (validação de certificado TLS obrigatória; forneça DATABASE_SSL_CA se usar CA customizada)."
    );
  }

  if (isProd && requestedSslMode && !["require", "verify-ca", "verify-full"].includes(requestedSslMode)) {
    throw new Error(
      `[DATABASE_TLS_REQUIRED] sslmode=${requestedSslMode} não é permitido em produção.`
    );
  }

  return {
    ssl: {
      rejectUnauthorized: true,
      ...(ca ? { ca } : {}),
    },
    connectionString: cleanedUrl,
    isRemote: true,
    validatesCertificate: true,
    caConfigured: Boolean(ca),
  };
}

export interface SecurityConfigValidationReport {
  valid: boolean;
  isProduction: boolean;
  dataSourceMode: "firebase" | "supabase";
  errors: string[];
  warnings: string[];
}

export function validateSecurityConfiguration(options?: {
  scope?: "startup" | "admin" | "storage" | "payment" | "postgres";
}): SecurityConfigValidationReport {
  const isProd = isProductionLikeRuntime();
  const scope = options?.scope || "startup";
  const dataSourceMode =
    String(process.env.DATA_SOURCE_MODE || "firebase").trim().toLowerCase() === "supabase"
      ? "supabase"
      : "firebase";

  const errors: string[] = [];
  const warnings: string[] = [];

  const sessionSecret = String(process.env.ADMIN_SESSION_SECRET || "").trim();
  if (sessionSecret && sessionSecret.length < 16) {
    errors.push("ADMIN_SESSION_SECRET deve possuir ao menos 16 caracteres.");
  }

  const adminPin = String(process.env.ADMIN_PIN || "").trim();
  const adminPinHash = String(process.env.ADMIN_PIN_HASH || "").trim();

  if (isProd && (scope === "startup" || scope === "admin")) {
    if (!sessionSecret && !adminPinHash) {
      errors.push("ADMIN_SESSION_SECRET é obrigatório em produção/Vercel.");
    }
    if (!adminPin && !adminPinHash) {
      errors.push("ADMIN_PIN ou ADMIN_PIN_HASH é obrigatório em produção/Vercel.");
    }
  }

  if (scope === "postgres" || dataSourceMode === "supabase" || Boolean(process.env.DATABASE_URL?.trim())) {
    try {
      const tlsCheck = resolvePostgresSslConfig({ isProd });
      if (isProd && !tlsCheck.isRemote) {
        warnings.push("DATABASE_URL em produção aponta para host local.");
      }
    } catch (err: any) {
      errors.push(err?.message || "Configuração TLS do PostgreSQL inválida.");
    }
  }

  if (scope === "storage" || dataSourceMode === "supabase") {
    const supaUrl = String(process.env.SUPABASE_URL || "").trim();
    const supaServiceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    if (dataSourceMode === "supabase" && (!supaUrl || !supaServiceKey)) {
      errors.push("SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY são obrigatórios quando DATA_SOURCE_MODE=supabase.");
    }
  }

  if (scope === "payment") {
    const mpToken = String(process.env.MERCADOPAGO_ACCESS_TOKEN || "").trim();
    const mpWebhookSecret = String(process.env.MERCADOPAGO_WEBHOOK_SECRET || "").trim();
    if (isProd && mpToken && !mpWebhookSecret) {
      errors.push("MERCADOPAGO_WEBHOOK_SECRET é obrigatório em produção/Vercel quando Mercado Pago está ativo.");
    }
  }

  return {
    valid: errors.length === 0,
    isProduction: isProd,
    dataSourceMode,
    errors,
    warnings,
  };
}

export function assertSecurityConfiguration(options?: {
  scope?: "startup" | "admin" | "storage" | "payment" | "postgres";
}): SecurityConfigValidationReport {
  const report = validateSecurityConfiguration(options);
  if (!report.valid) {
    throw new Error(`[SECURITY_CONFIG_INVALID] ${report.errors.join(" | ")}`);
  }
  return report;
}

export function getServerSupabaseConfig() {
  return {
    url: String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, ""),
    serviceRoleKey: String(process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim(),
    jwtSecret: String(process.env.SUPABASE_JWT_SECRET || "").trim(),
    jwtIssuer: String(process.env.SUPABASE_JWT_ISSUER || "").trim().replace(/\/+$/, ""),
    jwtAudience: String(process.env.SUPABASE_JWT_AUDIENCE || "authenticated").trim(),
  };
}
