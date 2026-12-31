import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import {
  getEffectivePermissions,
  hasPermission,
  isSuperAdminEmail,
  normalizeStaffRole,
  PERMISSION_MATRIX,
  type AdminModule,
  type PermissionAction,
  type StaffRole,
} from "@lapallyra/contracts";
import { isProductionLikeRuntime } from "../config/securityConfig.js";
import { logSafeWarn } from "../utils/safeLogger.js";
import {
  getAuthRepository,
  isAdminPinConfigured,
  isTokenRevoked,
  isTokenRevokedAsync,
  linkExternalIdentitiesWithOwnershipCheck,
  resolveAuthorizedAdminIdentity,
  revokeTokenJtiAsync,
  verifyAdminPinWithProtection,
  verifyExternalAuthToken,
  type AuthProviderKind,
} from "../services/authService.js";

export interface AdminSessionPayload {
  iss?: string;
  aud?: string;
  role: StaffRole;
  sub: string;
  email?: string;
  uid?: string;
  firebaseUid?: string | null;
  supabaseUid?: string | null;
  identityMapId?: string | null;
  provider?: AuthProviderKind | "session";
  pinVerified?: boolean;
  permissions?: Partial<Record<AdminModule, PermissionAction[]>>;
  iat: number;
  exp: number;
  jti: string;
}

export const AUTHORIZED_ADMIN_EMAILS = new Set([
  "juualleixo@gmail.com",
  "lapallyra@gmail.com",
]);

export const ADMIN_TOKEN_ISSUER = "lapallyra-admin-api";
export const ADMIN_TOKEN_AUDIENCE = "lapallyra-admin";

const DEFAULT_TTL_SECONDS = 2 * 60 * 60; // 2 hours
let devEphemeralSessionSecret: string | null = null;
let warnedMissingSessionSecret = false;

function isProductionRuntime(): boolean {
  return isProductionLikeRuntime();
}

export function requiresVerifiedAdminPin(): boolean {
  return isAdminPinConfigured() || isProductionRuntime();
}

function getSessionSecret(): string | null {
  const envSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (envSecret) return envSecret;

  if (isProductionRuntime()) {
    if (!warnedMissingSessionSecret) {
      warnedMissingSessionSecret = true;
      console.warn(
        "[adminSession] ADMIN_SESSION_SECRET não definido em produção; emissão/validação de token HMAC desativada até configuração."
      );
    }
    return null;
  }

  if (!devEphemeralSessionSecret) {
    devEphemeralSessionSecret = crypto.randomBytes(32).toString("hex");
    if (!warnedMissingSessionSecret) {
      warnedMissingSessionSecret = true;
      console.warn(
        "[adminSession] ADMIN_SESSION_SECRET não definido em desenvolvimento; usando segredo efêmero local em memória."
      );
    }
  }
  return devEphemeralSessionSecret;
}

function getSessionTtlSeconds(): number {
  const parsed = Number(process.env.ADMIN_SESSION_TTL_SECONDS);
  if (Number.isFinite(parsed) && parsed >= 60 && parsed <= 86400) {
    return Math.floor(parsed);
  }
  return DEFAULT_TTL_SECONDS;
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
    input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function isAuthorizedAdminEmail(email?: string | null): boolean {
  return isSuperAdminEmail(email);
}

export interface SignAdminTokenOptions {
  role?: StaffRole;
  email?: string;
  uid?: string;
  firebaseUid?: string | null;
  supabaseUid?: string | null;
  identityMapId?: string | null;
  provider?: AuthProviderKind | "session";
  pinVerified?: boolean;
}

export function signAdminToken(
  ttlSeconds: number = getSessionTtlSeconds(),
  sub: string = "google-admin",
  options?: SignAdminTokenOptions
): {
  token: string;
  expiresAt: number;
  payload: AdminSessionPayload;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const role: StaffRole = normalizeStaffRole(options?.role) || "ADMINISTRADOR";
  const normalizedSub = sub.trim().toLowerCase();
  const payload: AdminSessionPayload = {
    iss: ADMIN_TOKEN_ISSUER,
    aud: ADMIN_TOKEN_AUDIENCE,
    role,
    sub: normalizedSub,
    email: options?.email?.trim().toLowerCase() || (normalizedSub.includes("@") ? normalizedSub : undefined),
    uid: options?.uid,
    firebaseUid: options?.firebaseUid ?? null,
    supabaseUid: options?.supabaseUid ?? null,
    identityMapId: options?.identityMapId ?? null,
    provider: options?.provider || "session",
    pinVerified: Boolean(options?.pinVerified),
    iat: nowSec,
    exp: nowSec + ttlSeconds,
    jti: crypto.randomUUID(),
  };

  const secret = getSessionSecret();
  if (!secret) {
    const err = new Error(
      "Sessão administrativa indisponível: configure ADMIN_SESSION_SECRET no servidor."
    ) as Error & { code?: string };
    err.code = "ADMIN_SESSION_NOT_CONFIGURED";
    throw err;
  }

  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload)
    .digest();
  const encodedSignature = toBase64Url(signature);

  return {
    token: `${encodedPayload}.${encodedSignature}`,
    expiresAt: payload.exp * 1000,
    payload,
  };
}

export function verifyAdminToken(token: string): AdminSessionPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encodedPayload, encodedSignature] = parts;
  if (!encodedPayload || !encodedSignature) return null;

  const secret = getSessionSecret();
  if (!secret) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(encodedPayload)
      .digest();
    const providedSig = fromBase64Url(encodedSignature);

    if (providedSig.length !== expectedSig.length) return null;
    if (!crypto.timingSafeEqual(providedSig, expectedSig)) return null;

    const decoded = JSON.parse(fromBase64Url(encodedPayload).toString("utf-8")) as AdminSessionPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    const role = normalizeStaffRole(decoded.role);

    if (
      !role ||
      decoded.iss !== ADMIN_TOKEN_ISSUER ||
      decoded.aud !== ADMIN_TOKEN_AUDIENCE ||
      typeof decoded.jti !== "string" ||
      !decoded.jti.trim() ||
      typeof decoded.iat !== "number" ||
      decoded.iat > nowSec + 60 ||
      typeof decoded.exp !== "number" ||
      decoded.exp <= nowSec
    ) {
      return null;
    }

    if (isTokenRevoked(decoded.jti)) {
      return null;
    }

    return {
      ...decoded,
      role,
      permissions: getEffectivePermissions(role),
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match && match[1] ? match[1].trim() : null;
}

export async function resolveAdminSessionFromToken(
  token: string,
  options?: { touchLastLogin?: boolean }
): Promise<
  | { ok: true; session: AdminSessionPayload }
  | { ok: false; statusCode: 401 | 403; code: string; error: string }
> {
  if (!token) {
    return {
      ok: false,
      statusCode: 401,
      code: "TOKEN_MISSING",
      error: "Não autorizado: token administrativo ausente.",
    };
  }

  // 1. Check signed internal session token
  const hmacPayload = verifyAdminToken(token);
  if (hmacPayload) {
    if (await isTokenRevokedAsync(hmacPayload.jti)) {
      return {
        ok: false,
        statusCode: 401,
        code: "SESSION_REVOKED",
        error: "Sessão encerrada ou revogada. Faça login novamente.",
      };
    }

    const email = hmacPayload.email || (hmacPayload.sub.includes("@") ? hmacPayload.sub : null);
    if (!email && !hmacPayload.uid) {
      return {
        ok: false,
        statusCode: 403,
        code: "ADMIN_ACCESS_DENIED",
        error: "Identidade administrativa inválida.",
      };
    }

    try {
      const repo = getAuthRepository();
      const record = await repo.resolveAdminUserByIdentity({
        email,
        authUid: hmacPayload.uid || null,
        firebaseUid: hmacPayload.firebaseUid || null,
        supabaseUid: hmacPayload.supabaseUid || null,
      });

      if (!record) {
        return {
          ok: false,
          statusCode: 403,
          code: "ADMIN_ACCESS_DENIED",
          error: "Conta não autorizada para acessar o painel administrativo.",
        };
      }

      if (!record.active) {
        return {
          ok: false,
          statusCode: 403,
          code: "ADMIN_USER_INACTIVE",
          error: "Usuário administrativo desativado. Acesso bloqueado.",
        };
      }

      return {
        ok: true,
        session: {
          ...hmacPayload,
          role: record.role,
          email: record.email,
          permissions: getEffectivePermissions(record.role),
        },
      };
    } catch (err) {
      logSafeWarn("adminSession", "Falha ao revalidar sessão administrativa no repositório.", err);
      return {
        ok: false,
        statusCode: 401,
        code: "SESSION_VERIFICATION_FAILED",
        error: "Não foi possível validar as permissões da sessão.",
      };
    }
  }

  // 2. Check external Firebase ID Token or Supabase Auth JWT
  const external = await verifyExternalAuthToken(token);
  if (!external) {
    return {
      ok: false,
      statusCode: 401,
      code: "INVALID_OR_EXPIRED_TOKEN",
      error: "Não autorizado: sessão administrativa inválida ou expirada.",
    };
  }

  if (await isTokenRevokedAsync(external.jti)) {
    return {
      ok: false,
      statusCode: 401,
      code: "SESSION_REVOKED",
      error: "Sessão encerrada ou revogada. Faça login novamente.",
    };
  }

  const resolved = await resolveAuthorizedAdminIdentity(external, {
    touchLastLogin: options?.touchLastLogin,
  });
  if (resolved.authorized === false) {
    return {
      ok: false,
      statusCode: resolved.statusCode,
      code: resolved.code,
      error: resolved.error,
    };
  }

  return {
    ok: true,
    session: {
      role: resolved.role,
      sub: resolved.adminUser.email,
      email: resolved.adminUser.email,
      uid: external.uid,
      firebaseUid:
        external.provider === "firebase" ? external.uid : resolved.adminUser.legacyFirebaseId,
      supabaseUid:
        external.provider === "supabase" ? external.uid : resolved.adminUser.authUid,
      identityMapId: resolved.adminUser.identityMapId,
      provider: external.provider,
      pinVerified: false,
      permissions: resolved.permissions,
      iat: external.iat,
      exp: external.exp,
      jti: external.jti,
    },
  };
}

export async function resolveVerifiedAdminSessionFromRequest(
  req: Request
): Promise<AdminSessionPayload | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const result = await resolveAdminSessionFromToken(token);
  return result.ok ? result.session : null;
}

/**
 * POST /api/admin/session
 * Validates Firebase ID token or Supabase JWT, checks active status & role in admin_users,
 * and issues a signed app session token with effective RBAC permissions.
 */
export async function createAdminSessionHandler(req: Request, res: Response): Promise<void> {
  const bearer = extractBearerToken(req);
  const bodyToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
  const accessToken = typeof req.body?.accessToken === "string" ? req.body.accessToken.trim() : "";
  const providerHint =
    req.body?.provider === "supabase" || req.body?.provider === "firebase"
      ? (req.body.provider as AuthProviderKind)
      : undefined;
  const rawToken = bearer || bodyToken || accessToken;

  if (!rawToken) {
    res.status(401).json({
      success: false,
      code: "TOKEN_MISSING",
      error: "Autenticação administrativa obrigatória.",
    });
    return;
  }

  const external = await verifyExternalAuthToken(rawToken, providerHint);
  if (!external) {
    res.status(401).json({
      success: false,
      code: "INVALID_OR_EXPIRED_TOKEN",
      error: "Token de autenticação inválido ou expirado.",
    });
    return;
  }

  if (await isTokenRevokedAsync(external.jti)) {
    res.status(401).json({
      success: false,
      code: "SESSION_REVOKED",
      error: "Token revogado. Faça login novamente.",
    });
    return;
  }

  const resolved = await resolveAuthorizedAdminIdentity(external, { touchLastLogin: true });
  if (resolved.authorized === false) {
    res.status(resolved.statusCode).json({
      success: false,
      code: resolved.code,
      error: resolved.error,
    });
    return;
  }

  let pinVerified = false;
  const suppliedPin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";
  if (suppliedPin && isAdminPinConfigured()) {
    const pinResult = await verifyAdminPinWithProtection({
      subject: resolved.adminUser.email,
      pin: suppliedPin,
      req,
    });
    if (pinResult.ok === false) {
      res.status(pinResult.statusCode).json({
        success: false,
        code: pinResult.code,
        error: pinResult.error,
        remainingAttempts: pinResult.remainingAttempts,
        retryAfterSeconds: pinResult.retryAfterSeconds,
      });
      return;
    }
    pinVerified = true;
  }

  try {
    const { token, expiresAt, payload } = signAdminToken(
      getSessionTtlSeconds(),
      resolved.adminUser.email,
      {
        role: resolved.role,
        email: resolved.adminUser.email,
        uid: external.uid,
        firebaseUid:
          external.provider === "firebase" ? external.uid : resolved.adminUser.legacyFirebaseId,
        supabaseUid:
          external.provider === "supabase" ? external.uid : resolved.adminUser.authUid,
        identityMapId: resolved.adminUser.identityMapId,
        provider: external.provider,
        pinVerified,
      }
    );

    res.status(200).json({
      success: true,
      token,
      expiresAt,
      role: payload.role,
      email: resolved.adminUser.email,
      name: resolved.adminUser.name,
      provider: external.provider,
      identityMapId: resolved.adminUser.identityMapId,
      pinConfigured: isAdminPinConfigured(),
      pinVerified,
      permissions: resolved.permissions,
    });
  } catch (error: any) {
    if (error?.code === "ADMIN_SESSION_NOT_CONFIGURED") {
      res.status(503).json({
        success: false,
        code: "ADMIN_SESSION_NOT_CONFIGURED",
        error:
          "Sessão administrativa temporariamente indisponível: configure ADMIN_SESSION_SECRET no servidor.",
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: "Erro ao emitir sessão administrativa.",
    });
  }
}

/**
 * POST /api/admin/session/refresh
 * Rotates an active unrevoked session token after re-validating active status & role in admin_users.
 */
export async function refreshAdminSessionHandler(req: Request, res: Response): Promise<void> {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  if (!session) {
    res.status(401).json({
      success: false,
      error: "Sessão administrativa ausente.",
    });
    return;
  }

  try {
    // Revoke previous JTI on rotation so old session tokens cannot be replayed
    if (session.provider === "session" || session.jti) {
      await revokeTokenJtiAsync(session.jti, session.exp, {
        revokedBy: session.email || session.sub,
        reason: "session_refresh",
      });
    }

    const { token, expiresAt, payload } = signAdminToken(
      getSessionTtlSeconds(),
      session.email || session.sub,
      {
        role: session.role,
        email: session.email || session.sub,
        uid: session.uid,
        firebaseUid: session.firebaseUid ?? null,
        supabaseUid: session.supabaseUid ?? null,
        identityMapId: session.identityMapId ?? null,
        provider: session.provider || "session",
        pinVerified: Boolean(session.pinVerified),
      }
    );

    res.status(200).json({
      success: true,
      token,
      expiresAt,
      role: payload.role,
      email: payload.email || payload.sub,
      pinVerified: Boolean(payload.pinVerified),
      permissions: getEffectivePermissions(payload.role),
    });
  } catch (error: any) {
    if (error?.code === "ADMIN_SESSION_NOT_CONFIGURED") {
      res.status(503).json({
        success: false,
        code: "ADMIN_SESSION_NOT_CONFIGURED",
        error: "Sessão administrativa indisponível: configure ADMIN_SESSION_SECRET.",
      });
      return;
    }
    res.status(500).json({
      success: false,
      error: "Erro ao renovar sessão administrativa.",
    });
  }
}

/**
 * POST /api/admin/logout
 * Revokes the current session token JTI immediately across distributed instances.
 */
export async function logoutAdminSessionHandler(req: Request, res: Response): Promise<void> {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  if (session?.jti) {
    await revokeTokenJtiAsync(session.jti, session.exp, {
      revokedBy: session.email || session.sub,
      reason: "logout",
    });
  }
  res.status(200).json({
    success: true,
    revoked: true,
  });
}

/**
 * POST /api/admin/verify-pin
 * Server-side PIN validation protected by constant-time comparison and distributed brute-force lockout.
 */
export async function verifyAdminPinHandler(req: Request, res: Response): Promise<void> {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  if (!session) {
    res.status(401).json({
      success: false,
      error: "Sessão administrativa obrigatória.",
    });
    return;
  }

  const pin = typeof req.body?.pin === "string" ? req.body.pin : "";
  const subject = session.email || session.sub;
  const result = await verifyAdminPinWithProtection({ subject, pin, req });

  if (result.ok === false) {
    res.status(result.statusCode).json({
      success: false,
      code: result.code,
      error: result.error,
      remainingAttempts: result.remainingAttempts,
      retryAfterSeconds: result.retryAfterSeconds,
    });
    return;
  }

  try {
    // Rotate token and revoke pre-PIN JTI upon privilege elevation
    if (session.jti) {
      await revokeTokenJtiAsync(session.jti, session.exp, {
        revokedBy: session.email || subject,
        reason: "pin_upgrade",
      });
    }

    const { token, expiresAt, payload } = signAdminToken(getSessionTtlSeconds(), subject, {
      role: session.role,
      email: session.email || subject,
      uid: session.uid,
      firebaseUid: session.firebaseUid ?? null,
      supabaseUid: session.supabaseUid ?? null,
      identityMapId: session.identityMapId ?? null,
      provider: session.provider || "session",
      pinVerified: true,
    });

    res.status(200).json({
      success: true,
      pinVerified: true,
      token,
      expiresAt,
      role: payload.role,
    });
  } catch {
    res.status(503).json({
      success: false,
      code: "ADMIN_SESSION_NOT_CONFIGURED",
      error: "Sessão administrativa indisponível para elevar privilégio com PIN.",
    });
  }
}

/**
 * GET /api/admin/session
 * Protected check endpoint to verify active admin token.
 */
export function getAdminSessionHandler(req: Request, res: Response): void {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  const role = session?.role || "ADMINISTRADOR";
  res.status(200).json({
    success: true,
    authenticated: true,
    role,
    email: session?.email || session?.sub || null,
    provider: session?.provider || "session",
    identityMapId: session?.identityMapId ?? null,
    pinConfigured: isAdminPinConfigured(),
    pinVerified: Boolean(session?.pinVerified),
    permissions: session?.permissions || getEffectivePermissions(role),
    expiresAt: session ? session.exp * 1000 : null,
  });
}

/**
 * GET /api/admin/permissions
 * Returns effective role permissions and full RBAC matrix overview.
 */
export function getAdminPermissionsHandler(req: Request, res: Response): void {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  const role = session?.role || "ATENDIMENTO";
  res.status(200).json({
    success: true,
    role,
    permissions: getEffectivePermissions(role),
    matrix: role === "ADMINISTRADOR" ? PERMISSION_MATRIX : undefined,
  });
}

/**
 * POST /api/auth/link-identity
 * Safely links a verified Firebase account to a verified Supabase account in legacy_identity_map.
 */
export async function linkIdentityHandler(req: Request, res: Response): Promise<void> {
  const firebaseToken =
    typeof req.body?.firebaseToken === "string" ? req.body.firebaseToken.trim() : "";
  const supabaseToken =
    typeof req.body?.supabaseToken === "string"
      ? req.body.supabaseToken.trim()
      : extractBearerToken(req) || "";

  if (!firebaseToken || !supabaseToken) {
    res.status(400).json({
      success: false,
      code: "TOKENS_REQUIRED",
      error: "Informe os tokens válidos do Firebase e do Supabase para vincular identidades.",
    });
    return;
  }

  try {
    const linked = await linkExternalIdentitiesWithOwnershipCheck({
      firebaseToken,
      supabaseToken,
    });
    res.status(200).json({
      success: true,
      link: linked,
    });
  } catch (err: any) {
    const code = err?.code || "IDENTITY_LINK_ERROR";
    const status =
      code === "IDENTITY_EMAIL_MISMATCH" || code === "INVALID_PROVIDER_TOKENS"
        ? 403
        : code === "IDENTITY_CONFLICT"
          ? 409
          : 400;
    res.status(status).json({
      success: false,
      code,
      error: err?.message || "Não foi possível vincular as identidades.",
    });
  }
}

/**
 * Middleware: requireAdminAuth
 * Enforces valid Firebase, Supabase or signed Admin session + active status in admin_users.
 */
export async function requireAdminAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") {
    res.status(401).json({
      success: false,
      code: "AUTH_HEADER_MISSING",
      error: "Não autorizado: token administrativo ausente.",
    });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      code: "INVALID_AUTH_HEADER",
      error: "Não autorizado: formato de autenticação inválido.",
    });
    return;
  }

  const resolved = await resolveAdminSessionFromToken(token);
  if (resolved.ok === false) {
    res.status(resolved.statusCode).json({
      success: false,
      code: resolved.code,
      error: resolved.error,
    });
    return;
  }

  (req as Request & { adminSession?: AdminSessionPayload }).adminSession = resolved.session;
  next();
}

/**
 * Middleware factory: requirePermission(module, action)
 * Enforces validated PIN (when PIN or production strictness applies) and RBAC module & operation permissions.
 */
export function requirePermission(module: AdminModule, action: PermissionAction) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
    if (!session) {
      res.status(401).json({
        success: false,
        code: "SESSION_REQUIRED",
        error: "Não autorizado: sessão administrativa ausente.",
      });
      return;
    }

    if (requiresVerifiedAdminPin() && session.pinVerified !== true) {
      res.status(403).json({
        success: false,
        code: "ADMIN_PIN_REQUIRED",
        pinRequired: true,
        error: "Verificação do PIN administrativo obrigatória para acessar esta operação.",
      });
      return;
    }

    if (!hasPermission(session.role, module, action)) {
      res.status(403).json({
        success: false,
        code: "INSUFFICIENT_ROLE_PERMISSION",
        error: `Acesso negado: o papel ${session.role} não possui permissão '${action}' em '${module}'.`,
        required: { module, action },
        role: session.role,
      });
      return;
    }

    next();
  };
}
