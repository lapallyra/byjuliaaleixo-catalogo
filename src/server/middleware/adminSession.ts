import crypto from "node:crypto";
import { Request, Response, NextFunction } from "express";

export interface AdminSessionPayload {
  role: "ADMINISTRADOR";
  sub: string;
  iat: number;
  exp: number;
  jti: string;
}

const OFFICIAL_ADMIN_PIN = "2810";
const DEFAULT_TTL_SECONDS = 2 * 60 * 60; // 2 hours
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 15;

interface AttemptRecord {
  count: number;
  resetAt: number;
}

const failedPinAttempts = new Map<string, AttemptRecord>();

function getConfiguredPin(): string {
  return OFFICIAL_ADMIN_PIN;
}

function getSessionSecret(): string {
  const envSecret = process.env.ADMIN_SESSION_SECRET?.trim();
  if (envSecret) return envSecret;

  // Fallback derived secret so dev/serverless restarts remain consistent when env var is not yet provisioned
  const seed = `${getConfiguredPin()}:madrinha-admin-session-v1:${process.env.MERCADOPAGO_ACCESS_TOKEN || "gen-lang-client-0841512066"}`;
  return crypto.createHash("sha256").update(seed).digest("hex");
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

function timingSafePinEquals(providedPin: string, expectedPin: string): boolean {
  const hashA = crypto.createHash("sha256").update(providedPin).digest();
  const hashB = crypto.createHash("sha256").update(expectedPin).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function signAdminToken(
  ttlSeconds: number = getSessionTtlSeconds(),
  sub: string = "admin-pin"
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

  const encodedPayload = toBase64Url(JSON.stringify(payload));
  const signature = crypto
    .createHmac("sha256", getSessionSecret())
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

  try {
    const expectedSig = crypto
      .createHmac("sha256", getSessionSecret())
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

function getRateLimitKey(req: Request): string {
  const ip = req.ip || "unknown";
  return crypto.createHash("sha256").update(ip).digest("hex").slice(0, 16);
}

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const record = failedPinAttempts.get(key);
  if (!record) return false;
  if (now > record.resetAt) {
    failedPinAttempts.delete(key);
    return false;
  }
  return record.count >= RATE_LIMIT_MAX_ATTEMPTS;
}

function recordFailedAttempt(key: string): void {
  const now = Date.now();
  const existing = failedPinAttempts.get(key);
  if (!existing || now > existing.resetAt) {
    failedPinAttempts.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

/**
 * POST /api/admin/session
 * Validates the Admin PIN on the server and returns a short-lived signed session token.
 */
export function createAdminSessionHandler(req: Request, res: Response): void {
  const rateKey = getRateLimitKey(req);
  if (isRateLimited(rateKey)) {
    res.status(429).json({
      success: false,
      error: "Muitas tentativas inválidas. Aguarde alguns minutos e tente novamente.",
    });
    return;
  }

  const rawPinValue = req.body?.pin;
  const rawPin =
    typeof rawPinValue === "string"
      ? rawPinValue
      : typeof rawPinValue === "number"
      ? String(rawPinValue)
      : "";
  const sanitizedPin = rawPin.replace(/\D+/g, "");

  if (!sanitizedPin) {
    res.status(400).json({
      success: false,
      error: "Informe o código único de acesso.",
    });
    return;
  }

  const configuredPin = getConfiguredPin();
  if (!timingSafePinEquals(sanitizedPin, configuredPin)) {
    recordFailedAttempt(rateKey);
    res.status(401).json({
      success: false,
      error: "Código único inválido. Digite o código secreto correto de liberação.",
    });
    return;
  }

  failedPinAttempts.delete(rateKey);
  const { token, expiresAt, payload } = signAdminToken();

  res.status(200).json({
    success: true,
    token,
    expiresAt,
    role: payload.role,
  });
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
    expiresAt: session ? session.exp * 1000 : null,
  });
}

/**
 * Middleware: requireAdminAuth
 * Enforces Authorization: Bearer <token> on protected Admin API routes.
 */
export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== "string") {
    res.status(401).json({
      success: false,
      error: "Não autorizado: token administrativo ausente.",
    });
    return;
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    res.status(401).json({
      success: false,
      error: "Não autorizado: formato de autenticação inválido.",
    });
    return;
  }

  const verified = verifyAdminToken(match[1].trim());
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
