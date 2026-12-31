import crypto from "node:crypto";
import type { Request } from "express";
import { authAdmin, hasAdminCredentials } from "../config/firebaseAdmin.js";
import { getActiveRepositoryRegistry } from "../repositories/index.js";
import type {
  AdminUserIdentityRecord,
  CustomerIdentityResolution,
  IAuthRepository,
  LegacyIdentityLinkRecord,
} from "../repositories/types.js";
import { isProductionLikeRuntime } from "../config/securityConfig.js";
import {
  clearAllPinRateLimitsDistributed,
  clearDistributedRateLimitBucket,
  consumeDistributedRateLimit,
  isTokenJtiRevokedDistributed,
  revokeTokenJtiDistributed,
} from "./distributedSecurityStore.js";
import { logSafeWarn } from "../utils/safeLogger.js";
import {
  getEffectivePermissions,
  isSuperAdminEmail,
  type AdminModule,
  type PermissionAction,
  type StaffRole,
} from "@lapallyra/contracts";

export type AuthProviderKind = "firebase" | "supabase";

export interface VerifiedExternalIdentity {
  provider: AuthProviderKind;
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface VerifiedCustomerCaller {
  provider: AuthProviderKind;
  uid: string;
  email: string;
  emailVerified: true;
  displayName?: string;
  linkedAuthUids: string[];
  customerIds: string[];
  primaryCustomerId: string | null;
  identityMapId: string | null;
  legacyVaultScopeHash: string | null;
}

export interface AuthServiceOverrides {
  authRepository?: IAuthRepository | null;
  verifyFirebaseToken?: ((token: string) => Promise<{
    uid: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    iat?: number;
    exp?: number;
  }>) | null;
  supabaseJwtSecret?: string | null;
  supabaseUrl?: string | null;
  adminPin?: string | null;
}

let testOverrides: AuthServiceOverrides | null = null;

export function configureAuthServiceForTests(overrides: AuthServiceOverrides | null): void {
  testOverrides = overrides;
}

export function getAuthRepository(): IAuthRepository {
  if (testOverrides?.authRepository) {
    return testOverrides.authRepository;
  }
  return getActiveRepositoryRegistry().auth;
}

// ============================================================================
// TOKEN REVOCATION STORE (L1 MEMORY + DISTRIBUTED PERSISTENCE)
// ============================================================================
const revokedTokenExpirations = new Map<string, number>();

function pruneExpiredRevocations(nowMs = Date.now()): void {
  if (revokedTokenExpirations.size < 200) return;
  for (const [jti, expMs] of revokedTokenExpirations.entries()) {
    if (expMs <= nowMs) {
      revokedTokenExpirations.delete(jti);
    }
  }
}

export function revokeTokenJti(jti: string, expSeconds?: number): void {
  const clean = String(jti || "").trim();
  if (!clean) return;
  const expMs =
    typeof expSeconds === "number" && Number.isFinite(expSeconds)
      ? expSeconds * 1000
      : Date.now() + 24 * 60 * 60 * 1000;
  revokedTokenExpirations.set(clean, expMs);
  pruneExpiredRevocations();
  void revokeTokenJtiDistributed({ jti: clean, expiresAtMs: expMs }).catch((err) => {
    logSafeWarn("AuthService", "Falha assíncrona ao persistir revogação de token.", err);
  });
}

export async function revokeTokenJtiAsync(
  jti: string,
  expSeconds?: number,
  options?: { revokedBy?: string; reason?: string }
): Promise<void> {
  const clean = String(jti || "").trim();
  if (!clean) return;
  const expMs =
    typeof expSeconds === "number" && Number.isFinite(expSeconds)
      ? expSeconds * 1000
      : Date.now() + 24 * 60 * 60 * 1000;
  revokedTokenExpirations.set(clean, expMs);
  pruneExpiredRevocations();
  await revokeTokenJtiDistributed({
    jti: clean,
    expiresAtMs: expMs,
    revokedBy: options?.revokedBy,
    reason: options?.reason,
  });
}

export function isTokenRevoked(jti?: string | null): boolean {
  if (!jti) return false;
  const expMs = revokedTokenExpirations.get(jti);
  if (expMs === undefined) return false;
  if (expMs <= Date.now()) {
    revokedTokenExpirations.delete(jti);
    return false;
  }
  return true;
}

export async function isTokenRevokedAsync(jti?: string | null): Promise<boolean> {
  if (!jti) return false;
  if (isTokenRevoked(jti)) return true;
  const remoteRevoked = await isTokenJtiRevokedDistributed(jti);
  if (remoteRevoked) {
    revokedTokenExpirations.set(jti, Date.now() + 60 * 60 * 1000);
  }
  return remoteRevoked;
}

export function clearRevokedTokensForTests(): void {
  revokedTokenExpirations.clear();
}

// ============================================================================
// PIN RATE LIMITING & CONSTANT-TIME VERIFICATION (DISTRIBUTED)
// ============================================================================
const PIN_MAX_ATTEMPTS = 5;
const PIN_WINDOW_MS = 15 * 60 * 1000;
const PIN_LOCKOUT_MS = 15 * 60 * 1000;

export async function resetPinRateLimitForTests(): Promise<void> {
  await clearAllPinRateLimitsDistributed();
}

function getConfiguredAdminPin(): string | null {
  if (testOverrides && testOverrides.adminPin !== undefined) {
    return testOverrides.adminPin?.trim() || null;
  }
  return process.env.ADMIN_PIN?.trim() || null;
}

export function isAdminPinConfigured(): boolean {
  return Boolean(getConfiguredAdminPin());
}

function verifyPinAgainstConfiguredValue(providedPin: string, configuredValue: string): boolean {
  const cleanProvided = providedPin.trim();
  if (!cleanProvided || !configuredValue) return false;

  // Format supported: scrypt$<saltHex>$<derivedHex>
  if (configuredValue.startsWith("scrypt$")) {
    const parts = configuredValue.split("$");
    if (parts.length !== 3) return false;
    const [, saltHex, expectedHex] = parts;
    try {
      const derived = crypto.scryptSync(cleanProvided, saltHex, 32);
      const expected = Buffer.from(expectedHex, "hex");
      return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  // Normalize plain env PIN via scrypt with deterministic per-process salt before timingSafeEqual
  const runtimeSalt = crypto
    .createHash("sha256")
    .update(`lapallyra-pin-salt:${configuredValue.length}`)
    .digest("hex");
  const expectedDerived = crypto.scryptSync(configuredValue, runtimeSalt, 32);
  const providedDerived = crypto.scryptSync(cleanProvided, runtimeSalt, 32);
  return crypto.timingSafeEqual(providedDerived, expectedDerived);
}

export function hashPinForStorage(pin: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pin.trim(), salt, 32).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function extractRequestClientIp(req?: Request): string {
  if (!req) return "unknown";
  const forwarded = req.headers?.["x-forwarded-for"];
  const raw =
    typeof forwarded === "string"
      ? forwarded.split(",")[0].trim()
      : Array.isArray(forwarded)
        ? String(forwarded[0] || "").trim()
        : req.ip || req.socket?.remoteAddress || "unknown";
  return raw || "unknown";
}

export async function verifyAdminPinWithProtection(params: {
  subject: string;
  pin: string;
  req?: Request;
}): Promise<
  | { ok: true }
  | {
      ok: false;
      statusCode: 400 | 401 | 429 | 503;
      code: string;
      error: string;
      remainingAttempts?: number;
      retryAfterSeconds?: number;
    }
> {
  const configured = getConfiguredAdminPin();
  if (!configured) {
    return {
      ok: false,
      statusCode: 503,
      code: "ADMIN_PIN_NOT_CONFIGURED",
      error: "PIN administrativo não configurado no servidor.",
    };
  }

  const provided = typeof params.pin === "string" ? params.pin.trim() : "";
  if (!provided) {
    return {
      ok: false,
      statusCode: 400,
      code: "PIN_REQUIRED",
      error: "Informe o PIN administrativo.",
    };
  }

  const ipHash = crypto
    .createHash("sha256")
    .update(extractRequestClientIp(params.req))
    .digest("hex")
    .slice(0, 16);
  const bucketKey = `pin:${crypto
    .createHash("sha256")
    .update(`${params.subject.trim().toLowerCase()}:${ipHash}`)
    .digest("hex")
    .slice(0, 32)}`;

  const preCheck = await consumeDistributedRateLimit({
    bucketKey,
    scope: "admin_pin",
    maxAttempts: PIN_MAX_ATTEMPTS,
    windowMs: PIN_WINDOW_MS,
    lockDurationMs: PIN_LOCKOUT_MS,
    increment: false,
  });

  if (!preCheck.allowed) {
    return {
      ok: false,
      statusCode: 429,
      code: "PIN_LOCKED",
      error: "Muitas tentativas de PIN incorretas. Aguarde antes de tentar novamente.",
      remainingAttempts: 0,
      retryAfterSeconds: preCheck.retryAfterSeconds,
    };
  }

  const isMatch = verifyPinAgainstConfiguredValue(provided, configured);
  if (isMatch) {
    await clearDistributedRateLimitBucket(bucketKey);
    return { ok: true };
  }

  const failOutcome = await consumeDistributedRateLimit({
    bucketKey,
    scope: "admin_pin",
    maxAttempts: PIN_MAX_ATTEMPTS,
    windowMs: PIN_WINDOW_MS,
    lockDurationMs: PIN_LOCKOUT_MS,
    increment: true,
  });

  if (!failOutcome.allowed || failOutcome.lockedUntilMs) {
    return {
      ok: false,
      statusCode: 429,
      code: "PIN_LOCKED",
      error: "Limite de tentativas excedido. Verificação de PIN bloqueada temporariamente.",
      remainingAttempts: 0,
      retryAfterSeconds: failOutcome.retryAfterSeconds || Math.ceil(PIN_LOCKOUT_MS / 1000),
    };
  }

  return {
    ok: false,
    statusCode: 401,
    code: "INVALID_PIN",
    error: "PIN administrativo incorreto.",
    remainingAttempts: failOutcome.remaining,
  };
}

// ============================================================================
// JWT HELPERS (SUPABASE HS256 & JWKS RS256/ES256 + FIREBASE ID TOKENS)
// ============================================================================
function base64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(padLen), "base64");
}

function decodeJwtParts(token: string): {
  header: Record<string, any>;
  payload: Record<string, any>;
  signingInput: string;
  signature: Buffer;
} | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [rawHeader, rawPayload, rawSig] = parts;
  if (!rawHeader || !rawPayload || !rawSig) return null;
  try {
    const header = JSON.parse(base64UrlToBuffer(rawHeader).toString("utf-8"));
    const payload = JSON.parse(base64UrlToBuffer(rawPayload).toString("utf-8"));
    const signature = base64UrlToBuffer(rawSig);
    return {
      header,
      payload,
      signingInput: `${rawHeader}.${rawPayload}`,
      signature,
    };
  } catch {
    return null;
  }
}

interface CachedJwks {
  keys: Array<Record<string, any>>;
  fetchedAt: number;
}
let cachedSupabaseJwks: CachedJwks | null = null;
const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;

async function fetchSupabaseJwks(supabaseUrl: string): Promise<Array<Record<string, any>>> {
  const now = Date.now();
  if (cachedSupabaseJwks && now - cachedSupabaseJwks.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cachedSupabaseJwks.keys;
  }
  const base = supabaseUrl.replace(/\/+$/, "");
  const jwksUrl = `${base}/auth/v1/.well-known/jwks.json`;
  const resp = await fetch(jwksUrl, { method: "GET" });
  if (!resp.ok) {
    throw new Error(`Falha ao buscar JWKS do Supabase (${resp.status}).`);
  }
  const body = (await resp.json()) as { keys?: Array<Record<string, any>> };
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  cachedSupabaseJwks = { keys, fetchedAt: now };
  return keys;
}

function getSupabaseJwtSecret(): string | null {
  if (testOverrides && testOverrides.supabaseJwtSecret !== undefined) {
    return testOverrides.supabaseJwtSecret?.trim() || null;
  }
  return process.env.SUPABASE_JWT_SECRET?.trim() || null;
}

function getSupabaseUrl(): string | null {
  if (testOverrides && testOverrides.supabaseUrl !== undefined) {
    return testOverrides.supabaseUrl?.trim() || null;
  }
  return process.env.SUPABASE_URL?.trim() || process.env.VITE_SUPABASE_URL?.trim() || null;
}

export async function verifySupabaseJwtToken(
  token: string
): Promise<VerifiedExternalIdentity | null> {
  const parsed = decodeJwtParts(token);
  if (!parsed) return null;

  const { header, payload, signingInput, signature } = parsed;
  const alg = typeof header.alg === "string" ? header.alg : "";
  if (!["HS256", "RS256", "ES256"].includes(alg)) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);

  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    return null;
  }
  if (typeof payload.nbf === "number" && payload.nbf > nowSec + 60) {
    return null;
  }
  if (typeof payload.iat === "number" && payload.iat > nowSec + 60) {
    return null;
  }

  // Strict audience check (default: "authenticated")
  const expectedAudience = String(process.env.SUPABASE_JWT_AUDIENCE || "authenticated").trim();
  const tokenAud = payload.aud;
  const audValid =
    typeof tokenAud === "string"
      ? tokenAud.trim() === expectedAudience
      : Array.isArray(tokenAud) &&
        tokenAud.some((item) => typeof item === "string" && item.trim() === expectedAudience);
  if (!audValid) {
    return null;
  }

  // Strict issuer check when Supabase URL or SUPABASE_JWT_ISSUER is configured (required in production)
  const configuredSupabaseUrl = getSupabaseUrl();
  const explicitIssuer = process.env.SUPABASE_JWT_ISSUER?.trim().replace(/\/+$/, "");
  const expectedIssuer =
    explicitIssuer ||
    (configuredSupabaseUrl ? `${configuredSupabaseUrl.replace(/\/+$/, "")}/auth/v1` : "");
  if (expectedIssuer) {
    if (typeof payload.iss !== "string") return null;
    const normalizedIss = payload.iss.trim().replace(/\/+$/, "");
    if (normalizedIss !== expectedIssuer) {
      return null;
    }
  } else if (isProductionLikeRuntime()) {
    return null;
  }

  let signatureValid = false;

  if (alg === "HS256") {
    const secret = getSupabaseJwtSecret();
    if (!secret) return null;
    const expectedSig = crypto.createHmac("sha256", secret).update(signingInput).digest();
    signatureValid =
      signature.length === expectedSig.length && crypto.timingSafeEqual(signature, expectedSig);
  } else if ((alg === "RS256" || alg === "ES256") && configuredSupabaseUrl) {
    try {
      const keys = await fetchSupabaseJwks(configuredSupabaseUrl);
      const kid = typeof header.kid === "string" ? header.kid : null;
      const candidateKeys = kid ? keys.filter((k) => k.kid === kid) : keys;
      for (const jwk of candidateKeys) {
        try {
          const publicKey = crypto.createPublicKey({ key: jwk as any, format: "jwk" });
          const verified = crypto.verify(
            "sha256",
            Buffer.from(signingInput),
            alg === "ES256"
              ? { key: publicKey, dsaEncoding: "ieee-p1363" }
              : publicKey,
            signature
          );
          if (verified) {
            signatureValid = true;
            break;
          }
        } catch {
          // Try next JWK
        }
      }
    } catch {
      return null;
    }
  }

  if (!signatureValid) return null;

  const uid = typeof payload.sub === "string" ? payload.sub.trim() : "";
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const emailVerified = Boolean(
    payload.email_verified === true ||
      payload.user_metadata?.email_verified === true ||
      payload.app_metadata?.email_verified === true
  );
  if (!uid || !email) return null;

  const displayName =
    typeof payload.user_metadata?.full_name === "string"
      ? payload.user_metadata.full_name.trim()
      : typeof payload.user_metadata?.name === "string"
        ? payload.user_metadata.name.trim()
        : undefined;

  return {
    provider: "supabase",
    uid,
    email,
    emailVerified,
    displayName,
    iat: typeof payload.iat === "number" ? payload.iat : nowSec,
    exp: payload.exp,
    jti: typeof payload.jti === "string" && payload.jti ? payload.jti : `supa:${uid}:${payload.exp}`,
  };
}

export async function verifyFirebaseIdTokenSafe(
  token: string
): Promise<VerifiedExternalIdentity | null> {
  if (!token || typeof token !== "string") return null;

  if (testOverrides?.verifyFirebaseToken) {
    try {
      const decoded = await testOverrides.verifyFirebaseToken(token);
      const email = decoded.email?.trim().toLowerCase() || "";
      const uid = String(decoded.uid || "").trim();
      const nowSec = Math.floor(Date.now() / 1000);
      if (!uid || !email) return null;
      if (typeof decoded.exp === "number" && decoded.exp <= nowSec) return null;
      return {
        provider: "firebase",
        uid,
        email,
        emailVerified: decoded.email_verified === true,
        displayName: typeof decoded.name === "string" ? decoded.name.trim() : undefined,
        iat: typeof decoded.iat === "number" ? decoded.iat : nowSec,
        exp: typeof decoded.exp === "number" ? decoded.exp : nowSec + 3600,
        jti: `fb:${uid}:${decoded.iat ?? nowSec}`,
      };
    } catch {
      return null;
    }
  }

  if (!hasAdminCredentials) return null;

  try {
    const decoded = await authAdmin.verifyIdToken(token, true);
    if (decoded.firebase?.sign_in_provider === "anonymous") {
      return null;
    }
    const email = decoded.email?.trim().toLowerCase() || "";
    const uid = String(decoded.uid || "").trim();
    const nowSec = Math.floor(Date.now() / 1000);
    if (!uid || !email) return null;
    return {
      provider: "firebase",
      uid,
      email,
      emailVerified: decoded.email_verified === true,
      displayName: typeof decoded.name === "string" ? decoded.name.trim() : undefined,
      iat: typeof decoded.iat === "number" ? decoded.iat : nowSec,
      exp: typeof decoded.exp === "number" ? decoded.exp : nowSec + 3600,
      jti: `fb:${uid}:${decoded.iat ?? nowSec}`,
    };
  } catch {
    return null;
  }
}

export async function verifyExternalAuthToken(
  token: string,
  providerHint?: AuthProviderKind
): Promise<VerifiedExternalIdentity | null> {
  if (!token || typeof token !== "string" || token.length > 8192) return null;

  if (providerHint === "supabase") {
    return verifySupabaseJwtToken(token);
  }
  if (providerHint === "firebase") {
    return verifyFirebaseIdTokenSafe(token);
  }

  const parsed = decodeJwtParts(token);
  const alg = typeof parsed?.header?.alg === "string" ? parsed.header.alg : "";
  const iss = typeof parsed?.payload?.iss === "string" ? parsed.payload.iss : "";

  if (alg === "HS256" || iss.includes("/auth/v1") || iss.includes("supabase")) {
    const supa = await verifySupabaseJwtToken(token);
    if (supa) return supa;
  }

  const fb = await verifyFirebaseIdTokenSafe(token);
  if (fb) return fb;

  return verifySupabaseJwtToken(token);
}

// ============================================================================
// ADMIN RBAC RESOLUTION & CUSTOMER ISOLATION
// ============================================================================
export async function resolveAuthorizedAdminIdentity(
  external: VerifiedExternalIdentity,
  options?: { touchLastLogin?: boolean }
): Promise<
  | {
      authorized: true;
      adminUser: AdminUserIdentityRecord;
      role: StaffRole;
      permissions: Partial<Record<AdminModule, PermissionAction[]>>;
    }
  | {
      authorized: false;
      statusCode: 401 | 403;
      code: string;
      error: string;
    }
> {
  if (!external.emailVerified) {
    return {
      authorized: false,
      statusCode: 403,
      code: "EMAIL_NOT_VERIFIED",
      error: "O e-mail da conta conectada precisa estar verificado.",
    };
  }

  const repo = getAuthRepository();
  const record = await repo.resolveAdminUserByIdentity({
    email: external.email,
    authUid: external.uid,
    firebaseUid: external.provider === "firebase" ? external.uid : null,
    supabaseUid: external.provider === "supabase" ? external.uid : null,
    touchLastLogin: options?.touchLastLogin,
  });

  if (!record) {
    if (isSuperAdminEmail(external.email)) {
      const fallbackRole: StaffRole = "ADMINISTRADOR";
      return {
        authorized: true,
        adminUser: {
          id: `superadmin:${external.email}`,
          legacyFirebaseId: external.provider === "firebase" ? external.uid : null,
          authUid: external.uid,
          identityMapId: null,
          name: external.displayName || "Administrador",
          email: external.email,
          role: fallbackRole,
          active: true,
          lastLoginAt: new Date(),
          source: "superadmin_fallback",
        },
        role: fallbackRole,
        permissions: getEffectivePermissions(fallbackRole),
      };
    }

    return {
      authorized: false,
      statusCode: 403,
      code: "ADMIN_ACCESS_DENIED",
      error: "Conta não autorizada para acessar o painel administrativo.",
    };
  }

  if (!record.active) {
    return {
      authorized: false,
      statusCode: 403,
      code: "ADMIN_USER_INACTIVE",
      error: "Usuário administrativo desativado. Acesso bloqueado.",
    };
  }

  return {
    authorized: true,
    adminUser: record,
    role: record.role,
    permissions: getEffectivePermissions(record.role),
  };
}

export async function linkExternalIdentitiesWithOwnershipCheck(params: {
  firebaseToken: string;
  supabaseToken: string;
}): Promise<LegacyIdentityLinkRecord> {
  const [fb, supa] = await Promise.all([
    verifyExternalAuthToken(params.firebaseToken, "firebase"),
    verifyExternalAuthToken(params.supabaseToken, "supabase"),
  ]);

  if (!fb || !supa) {
    const err = new Error(
      "Tokens Firebase e Supabase válidos são obrigatórios para vincular identidades."
    ) as Error & { code?: string };
    err.code = "INVALID_PROVIDER_TOKENS";
    throw err;
  }

  const repo = getAuthRepository();
  const adminMatch = await repo.resolveAdminUserByIdentity({
    email: fb.email,
    firebaseUid: fb.uid,
  });

  return repo.linkFirebaseToSupabaseIdentity({
    firebaseUid: fb.uid,
    firebaseEmail: fb.email,
    supabaseUid: supa.uid,
    supabaseEmail: supa.email,
    emailVerifiedOnBoth: Boolean(fb.emailVerified && supa.emailVerified),
    role: adminMatch?.role || (isSuperAdminEmail(fb.email) ? "ADMINISTRADOR" : "CUSTOMER"),
  });
}

export function extractBearerFromRequest(req?: Request): string | null {
  const authHeader = req?.headers?.authorization;
  if (!authHeader || typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match && match[1] ? match[1].trim() : null;
}

export async function resolveVerifiedCustomerFromRequest(
  req?: Request
): Promise<VerifiedCustomerCaller | null> {
  const token = extractBearerFromRequest(req);
  if (!token) return null;

  const external = await verifyExternalAuthToken(token);
  if (!external || !external.emailVerified || !external.uid || !external.email) {
    return null;
  }
  if (await isTokenRevokedAsync(external.jti)) {
    return null;
  }

  const repo = getAuthRepository();
  let resolution: CustomerIdentityResolution;
  try {
    resolution = await repo.resolveCustomerIdentity({
      authUid: external.uid,
      email: external.email,
    });
  } catch {
    resolution = {
      customerIds: [],
      primaryCustomerId: null,
      linkedAuthUids: [external.uid],
      email: external.email,
      identityMapId: null,
      legacyVaultScopeHash: null,
    };
  }

  return {
    provider: external.provider,
    uid: external.uid,
    email: external.email,
    emailVerified: true,
    displayName: external.displayName,
    linkedAuthUids:
      resolution.linkedAuthUids.length > 0 ? resolution.linkedAuthUids : [external.uid],
    customerIds: resolution.customerIds,
    primaryCustomerId: resolution.primaryCustomerId,
    identityMapId: resolution.identityMapId,
    legacyVaultScopeHash: resolution.legacyVaultScopeHash,
  };
}
