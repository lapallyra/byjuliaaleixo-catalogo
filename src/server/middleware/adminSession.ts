import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { authAdmin } from "../config/firebaseAdmin.js";

export interface AdminSessionPayload {
  role: "ADMINISTRADOR";
  sub: string;
  iat: number;
  exp: number;
  jti: string;
}

export const AUTHORIZED_ADMIN_EMAILS = new Set([
  "juualleixo@gmail.com",
  "lapallyra@gmail.com",
]);

const DEFAULT_TTL_SECONDS = 2 * 60 * 60; // 2 hours
let devEphemeralSessionSecret: string | null = null;
let warnedMissingSessionSecret = false;

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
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
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

export function isAuthorizedAdminEmail(email?: string | null): boolean {
  if (!email || typeof email !== "string") return false;
  return AUTHORIZED_ADMIN_EMAILS.has(email.trim().toLowerCase());
}

export function signAdminToken(
  ttlSeconds: number = getSessionTtlSeconds(),
  sub: string = "google-admin"
): {
  token: string;
  expiresAt: number;
  payload: AdminSessionPayload;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: AdminSessionPayload = {
    role: "ADMINISTRADOR",
    sub,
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

    if (
      decoded.role !== "ADMINISTRADOR" ||
      typeof decoded.exp !== "number" ||
      decoded.exp <= nowSec
    ) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}

async function verifyFirebaseAdminIdToken(idToken: string): Promise<AdminSessionPayload | null> {
  if (!idToken || typeof idToken !== "string") return null;
  try {
    const decoded = await authAdmin.verifyIdToken(idToken);
    const email = decoded.email?.trim().toLowerCase() || "";
    if (!email || !isAuthorizedAdminEmail(email) || decoded.email_verified === false) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    return {
      role: "ADMINISTRADOR",
      sub: email,
      iat: typeof decoded.iat === "number" ? decoded.iat : nowSec,
      exp: typeof decoded.exp === "number" ? decoded.exp : nowSec + DEFAULT_TTL_SECONDS,
      jti: decoded.uid,
    };
  } catch {
    return null;
  }
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match && match[1] ? match[1].trim() : null;
}

/**
 * POST /api/admin/session
 * Validates a Google Firebase ID token on the server and returns session metadata.
 */
export async function createAdminSessionHandler(req: Request, res: Response): Promise<void> {
  const bearer = extractBearerToken(req);
  const bodyToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
  const idToken = bearer || bodyToken;

  if (!idToken) {
    res.status(401).json({
      success: false,
      error: "Autenticação Google administrativa obrigatória.",
    });
    return;
  }

  const verified = await verifyFirebaseAdminIdToken(idToken);
  if (!verified) {
    res.status(403).json({
      success: false,
      error: "Conta Google não autorizada para acessar o painel administrativo.",
    });
    return;
  }

  try {
    const { token, expiresAt, payload } = signAdminToken(getSessionTtlSeconds(), verified.sub);
    res.status(200).json({
      success: true,
      token,
      expiresAt,
      role: payload.role,
      email: verified.sub,
    });
  } catch (error: any) {
    if (error?.code === "ADMIN_SESSION_NOT_CONFIGURED") {
      res.status(503).json({
        success: false,
        code: "ADMIN_SESSION_NOT_CONFIGURED",
        error: "Sessão administrativa temporariamente indisponível: configure ADMIN_SESSION_SECRET no servidor.",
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
 * GET /api/admin/session
 * Protected check endpoint to verify active admin token.
 */
export function getAdminSessionHandler(req: Request, res: Response): void {
  const session = (req as Request & { adminSession?: AdminSessionPayload }).adminSession;
  res.status(200).json({
    success: true,
    authenticated: true,
    role: session?.role || "ADMINISTRADOR",
    email: session?.sub || null,
    expiresAt: session ? session.exp * 1000 : null,
  });
}

/**
 * Middleware: requireAdminAuth
 * Enforces Authorization: Bearer <firebaseIdToken | signedAdminToken> on protected Admin API routes.
 */
export async function requireAdminAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") {
    res.status(401).json({
      success: false,
      error: "Não autorizado: token administrativo ausente.",
    });
    return;
  }

  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      success: false,
      error: "Não autorizado: formato de autenticação inválido.",
    });
    return;
  }

  const verifiedHmac = verifyAdminToken(token);
  const verified = verifiedHmac ?? (await verifyFirebaseAdminIdToken(token));

  if (!verified) {
    res.status(401).json({
      success: false,
      error: "Não autorizado: sessão administrativa inválida ou expirada.",
    });
    return;
  }

  (req as Request & { adminSession?: AdminSessionPayload }).adminSession = verified;
  next();
}
