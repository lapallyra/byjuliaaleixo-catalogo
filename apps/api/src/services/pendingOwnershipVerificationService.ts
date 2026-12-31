import crypto from "node:crypto";
import type { Request } from "express";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";
import { dispatchTelegramMessage } from "./telegramService.js";
import { resolveVerifiedCustomerFromRequest } from "./authService.js";
import {
  maskEmailAddress,
  maskPhoneNumber,
  normalizeCpfCnpjDigits,
  normalizeEmailAddress,
  normalizePhoneDigits,
} from "@lapallyra/domain-rules";
import { resolveServerPublicOrigin } from "@lapallyra/domain-rules";

const COLLECTION_CHALLENGES = "pending_ownership_challenges";
const CHALLENGE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const OWNERSHIP_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CODE_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 45 * 1000;

export type OwnershipVerificationMethod =
  | "firebase_session"
  | "verification_code"
  | "verification_link"
  | "review_token";

export type OwnershipChallengeChannel = "email" | "whatsapp";

export type OwnershipDeliveryMode =
  | "direct_email"
  | "direct_whatsapp"
  | "atelier_dispatch";

// Ephemeral fallback secret per process boot if no env secret is configured (never hardcoded)
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString("hex");

function getSigningSecret(): string {
  return (
    process.env.OWNERSHIP_TOKEN_SECRET?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.LINK_HASH_SECRET?.trim() ||
    EPHEMERAL_FALLBACK_SECRET
  );
}

export function hashSecretValue(raw: string): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update(String(raw || ""))
    .digest("hex");
}

export function hashLookupValue(raw: string): string {
  return crypto.createHash("sha256").update(String(raw || "")).digest("hex");
}

export function timingSafeHexEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}

// ============================================================================
// IN-MEMORY RATE LIMITING (REQUEST CHALLENGE & CODE VERIFICATION)
// ============================================================================
interface RateBucket {
  timestamps: number[];
  lastActionAt: number;
}

const challengeRequestBuckets = new Map<string, RateBucket>();
const verifyAttemptBuckets = new Map<string, RateBucket>();

function extractClientIp(req?: Request): string {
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

function checkRateBucket(
  store: Map<string, RateBucket>,
  key: string,
  maxEvents: number,
  windowMs: number,
  minCooldownMs = 0
): { allowed: true } | { allowed: false; retryAfterSec: number; reason: "cooldown" | "limit" } {
  const now = Date.now();
  const existing = store.get(key) || { timestamps: [], lastActionAt: 0 };
  existing.timestamps = existing.timestamps.filter((ts) => now - ts < windowMs);

  if (minCooldownMs > 0 && existing.lastActionAt > 0 && now - existing.lastActionAt < minCooldownMs) {
    return {
      allowed: false,
      retryAfterSec: Math.ceil((minCooldownMs - (now - existing.lastActionAt)) / 1000),
      reason: "cooldown",
    };
  }

  if (existing.timestamps.length >= maxEvents) {
    const oldest = existing.timestamps[0] || now;
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000)),
      reason: "limit",
    };
  }

  existing.timestamps.push(now);
  existing.lastActionAt = now;
  store.set(key, existing);

  // Periodic cleanup to avoid unbounded map growth
  if (store.size > 2000) {
    for (const [k, b] of store.entries()) {
      if (b.timestamps.length === 0 || now - b.lastActionAt > windowMs) {
        store.delete(k);
      }
    }
  }

  return { allowed: true };
}

// ============================================================================
// SIGNED OWNERSHIP PROOF TOKENS (HMAC-SHA256, BOUND TO CPF/CNPJ)
// ============================================================================
interface OwnershipTokenPayload {
  v: 1;
  cpfHash: string;
  customerId?: string;
  method: OwnershipVerificationMethod;
  challengeId?: string;
  iat: number;
  exp: number;
}

export function issueOwnershipVerificationToken(params: {
  cpfCnpj: string;
  customerId?: string;
  method: OwnershipVerificationMethod;
  challengeId?: string;
  ttlMs?: number;
}): { token: string; expiresAt: string } {
  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
  const now = Date.now();
  const exp = now + (params.ttlMs || OWNERSHIP_TOKEN_TTL_MS);
  const payload: OwnershipTokenPayload = {
    v: 1,
    cpfHash: hashLookupValue(cpfDigits),
    ...(params.customerId ? { customerId: params.customerId } : {}),
    method: params.method,
    ...(params.challengeId ? { challengeId: params.challengeId } : {}),
    iat: now,
    exp,
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(exp).toISOString(),
  };
}

export function verifyOwnershipVerificationToken(
  token: string | null | undefined,
  expectedCpfCnpj: string | null | undefined,
  expectedCustomerId?: string | null
):
  | { valid: true; method: OwnershipVerificationMethod; customerId?: string; challengeId?: string }
  | { valid: false; reason: string } {
  const raw = String(token || "").trim();
  const expectedCpf = normalizeCpfCnpjDigits(expectedCpfCnpj);
  if (!raw || (expectedCpf.length !== 11 && expectedCpf.length !== 14)) {
    return { valid: false, reason: "missing_token_or_cpf" };
  }

  const parts = raw.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: "malformed_token" };
  }

  const [encoded, providedSig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(encoded)
    .digest("base64url");

  if (!timingSafeHexEquals(providedSig, expectedSig)) {
    return { valid: false, reason: "invalid_signature" };
  }

  let parsed: OwnershipTokenPayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    return { valid: false, reason: "invalid_payload" };
  }

  if (!parsed || parsed.v !== 1 || typeof parsed.exp !== "number" || typeof parsed.cpfHash !== "string") {
    return { valid: false, reason: "invalid_schema" };
  }

  if (Date.now() > parsed.exp) {
    return { valid: false, reason: "token_expired" };
  }

  const expectedHash = hashLookupValue(expectedCpf);
  if (!timingSafeHexEquals(parsed.cpfHash, expectedHash)) {
    return { valid: false, reason: "cpf_mismatch" };
  }

  const safeExpectedCustomerId = String(expectedCustomerId || "").trim();
  if (safeExpectedCustomerId) {
    if (!parsed.customerId || parsed.customerId !== safeExpectedCustomerId) {
      return { valid: false, reason: "customer_mismatch" };
    }
  }

  return {
    valid: true,
    method: parsed.method,
    customerId: parsed.customerId,
    challengeId: parsed.challengeId,
  };
}

// ============================================================================
// AUTHENTICATED FIREBASE SESSION LINKED TO CUSTOMER
// ============================================================================
export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
  linkedAuthUids?: string[];
}

export async function extractVerifiedFirebaseCaller(
  req?: Request
): Promise<VerifiedFirebaseCaller | null> {
  const caller = await resolveVerifiedCustomerFromRequest(req);
  if (!caller) return null;
  return {
    uid: caller.uid,
    email: caller.email,
    emailVerified: caller.emailVerified,
    linkedAuthUids: caller.linkedAuthUids,
  };
}

export function doesFirebaseCallerMatchCustomer(
  caller: VerifiedFirebaseCaller | null,
  registeredEmails: string[],
  registeredAuthUids: string[]
): boolean {
  if (!caller || !caller.emailVerified) return false;

  const callerUids =
    Array.isArray(caller.linkedAuthUids) && caller.linkedAuthUids.length > 0
      ? caller.linkedAuthUids
      : caller.uid
        ? [caller.uid]
        : [];
  if (callerUids.some((u) => registeredAuthUids.includes(u))) {
    return true;
  }

  const normalizedCallerEmail = normalizeEmailAddress(caller.email);
  if (
    normalizedCallerEmail &&
    registeredEmails.some((e) => normalizeEmailAddress(e) === normalizedCallerEmail)
  ) {
    return true;
  }

  return false;
}

/**
 * Resolves whether the current HTTP request carries strong ownership proof
 * for the given CPF/CNPJ and customer record:
 *   1. Valid signed `ownershipVerificationToken` (minted after code/link/session verification)
 *   2. OR active Firebase Auth session (`Authorization: Bearer <idToken>`) linked to the customer's registered email or UID.
 */
export async function verifyStrongOwnershipForRequest(params: {
  req?: Request;
  cpfCnpj?: string | null;
  ownershipVerificationToken?: string | null;
  registeredEmails?: string[];
  registeredAuthUids?: string[];
  matchedCustomerId?: string;
}): Promise<{
  verified: boolean;
  method?: OwnershipVerificationMethod;
  issuedToken?: string;
  callerEmail?: string;
}> {
  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return { verified: false };
  }

  // 1. Check signed ownership token first (bound strictly to CPF/CNPJ and, when known, customerId)
  if (params.ownershipVerificationToken) {
    const tokenCheck = verifyOwnershipVerificationToken(
      params.ownershipVerificationToken,
      cpfDigits,
      params.matchedCustomerId || null
    );
    if (tokenCheck.valid) {
      return {
        verified: true,
        method: tokenCheck.method,
        issuedToken: params.ownershipVerificationToken,
      };
    }
  }

  // 2. Check authenticated Firebase session linked to the customer
  const caller = await extractVerifiedFirebaseCaller(params.req);
  if (
    doesFirebaseCallerMatchCustomer(
      caller,
      params.registeredEmails || [],
      params.registeredAuthUids || []
    )
  ) {
    // Non-blocking: persist authUid on matched customer record for seamless future recognition
    if (params.matchedCustomerId && caller?.uid) {
      dbAdmin
        .collection("customers")
        .doc(params.matchedCustomerId)
        .update({ authUid: caller.uid, updatedAt: new Date() })
        .catch((err) => {
          console.warn("[pendingOwnershipVerification] Falha ao vincular authUid no cliente:", err?.message || "erro");
        });
    }

    const minted = issueOwnershipVerificationToken({
      cpfCnpj: cpfDigits,
      customerId: params.matchedCustomerId,
      method: "firebase_session",
    });

    return {
      verified: true,
      method: "firebase_session",
      issuedToken: minted.token,
      callerEmail: caller?.email,
    };
  }

  return { verified: false };
}

// ============================================================================
// REAL DELIVERY DISPATCHERS (REGISTERED EMAIL / WHATSAPP / ATELIER TELEGRAM)
// ============================================================================
export interface OwnershipDeliveryTestAdapter {
  sendEmail?: (params: {
    fromEmail: string;
    toEmail: string;
    customerName: string;
    code: string;
    verificationUrl: string;
    subject: string;
    text: string;
  }) => Promise<boolean>;
  sendWhatsapp?: (params: {
    apiUrl: string;
    e164Phone: string;
    customerName: string;
    code: string;
    verificationUrl: string;
    message: string;
  }) => Promise<boolean>;
}

let ownershipDeliveryTestAdapter: OwnershipDeliveryTestAdapter | null = null;

/**
 * Test-only hook to simulate Resend Email / WhatsApp API delivery without real outbound calls.
 * Always null in normal runtime.
 */
export function configureOwnershipDeliveryForTests(
  adapter: OwnershipDeliveryTestAdapter | null
): void {
  ownershipDeliveryTestAdapter = adapter;
}

async function dispatchEmailVerification(params: {
  toEmail: string;
  customerName: string;
  code: string;
  verificationUrl: string;
}): Promise<boolean> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromEmail =
    process.env.EMAIL_FROM?.trim() || "Madrinha dos Personalizados <nao-responder@byjuliaaleixo.online>";
  if (!resendKey) return false;

  try {
    const safeName = params.customerName || "Cliente";
    const subject = `Código de confirmação: ${params.code} — Madrinha dos Personalizados`;
    const text =
      `Olá, ${safeName}!\n\n` +
      `Recebemos uma solicitação para confirmar sua titularidade no Checkout da Madrinha dos Personalizados.\n\n` +
      `Seu código de verificação (válido por 15 minutos): ${params.code}\n\n` +
      `Ou clique no link abaixo para confirmar imediatamente:\n${params.verificationUrl}\n\n` +
      `Se você não reconhece esta solicitação, ignore este e-mail.`;

    if (ownershipDeliveryTestAdapter?.sendEmail) {
      return await ownershipDeliveryTestAdapter.sendEmail({
        fromEmail,
        toEmail: params.toEmail,
        customerName: safeName,
        code: params.code,
        verificationUrl: params.verificationUrl,
        subject,
        text,
      });
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.toEmail],
        subject,
        text,
      }),
    });
    return res.ok;
  } catch (err) {
    console.warn("[pendingOwnershipVerification] Email dispatch error:", err);
    return false;
  }
}

async function dispatchWhatsappApiVerification(params: {
  toPhoneDigits: string;
  customerName: string;
  code: string;
  verificationUrl: string;
}): Promise<boolean> {
  const apiUrl = process.env.WHATSAPP_API_URL?.trim();
  const apiToken = process.env.WHATSAPP_API_TOKEN?.trim();
  if (!apiUrl || !apiToken) return false;

  try {
    const parsedUrl = new URL(apiUrl);
    if (parsedUrl.protocol !== "https:") return false;

    const e164Phone = params.toPhoneDigits.startsWith("55")
      ? params.toPhoneDigits
      : `55${params.toPhoneDigits}`;

    const message =
      `Olá, ${params.customerName || "cliente"}! Seu código de confirmação na Madrinha dos Personalizados é: *${params.code}* (válido por 15 min).\n\n` +
      `Você também pode confirmar em 1 clique:\n${params.verificationUrl}`;

    if (ownershipDeliveryTestAdapter?.sendWhatsapp) {
      return await ownershipDeliveryTestAdapter.sendWhatsapp({
        apiUrl: parsedUrl.toString(),
        e164Phone,
        customerName: params.customerName || "cliente",
        code: params.code,
        verificationUrl: params.verificationUrl,
        message,
      });
    }

    const res = await fetch(parsedUrl.toString(), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        number: e164Phone,
        phone: e164Phone,
        text: message,
        message,
      }),
    });
    return res.ok;
  } catch (err) {
    console.warn("[pendingOwnershipVerification] WhatsApp API dispatch error:", err);
    return false;
  }
}

async function notifyAtelierTelegramFallback(params: {
  maskedCustomerName: string;
  registeredPhone?: string;
  registeredEmail?: string;
  code: string;
  verificationUrl: string;
  channel: OwnershipChallengeChannel;
}): Promise<boolean> {
  try {
    const clientMsg =
      `Olá! Para confirmar sua titularidade no Checkout da Madrinha dos Personalizados, informe o código ${params.code} ou clique no link: ${params.verificationUrl}`;
    const waLink = params.registeredPhone
      ? `https://wa.me/55${params.registeredPhone}?text=${encodeURIComponent(clientMsg)}`
      : "";

    const text =
      `🔐 Confirmação de Titularidade no Checkout\n` +
      `Cliente: ${params.maskedCustomerName}\n` +
      `Canal solicitado: ${params.channel === "email" ? "E-mail" : "WhatsApp"} cadastrado\n` +
      `Código (15 min): ${params.code}\n` +
      `Link de confirmação: ${params.verificationUrl}` +
      (waLink ? `\n\nEnviar para o WhatsApp cadastrado:\n${waLink}` : "");

    const result = await dispatchTelegramMessage({
      type: "ownership_verification",
      message: text,
      bypassPreference: true,
      source: "ownership_verification",
      logToFirestore: false,
    });
    return result.ok;
  } catch (err) {
    console.warn("[pendingOwnershipVerification] Telegram fallback dispatch error:", (err as any)?.message || err);
    return false;
  }
}

// ============================================================================
// CHALLENGE OPERATIONS (REQUEST, VERIFY CODE, VERIFY LINK, POLL STATUS)
// ============================================================================
export async function createOwnershipVerificationChallenge(params: {
  req?: Request;
  cpfCnpj: string;
  channel: OwnershipChallengeChannel;
  matchedCustomerId?: string;
  matchedCustomerName?: string;
  maskedCustomerName?: string;
  registeredEmails: string[];
  registeredPhones: string[];
}): Promise<
  | {
      ok: true;
      challengeId: string;
      pollSecret: string;
      channel: OwnershipChallengeChannel;
      maskedDestination: string;
      deliveryMode: OwnershipDeliveryMode;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
      message: string;
    }
  | { ok: false; statusCode: number; error: string; retryAfterSec?: number }
> {
  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return { ok: false, statusCode: 400, error: "Informe um CPF/CNPJ válido." };
  }

  const ip = extractClientIp(params.req);
  const cpfHash = hashLookupValue(cpfDigits);

  const ipLimit = checkRateBucket(
    challengeRequestBuckets,
    `ip:${ip}`,
    6,
    15 * 60 * 1000,
    10 * 1000
  );
  if ("retryAfterSec" in ipLimit) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSec: ipLimit.retryAfterSec,
      error: `Aguarde ${ipLimit.retryAfterSec}s antes de solicitar um novo código de verificação.`,
    };
  }

  const rateScopeKey = params.matchedCustomerId
    ? `cust:${params.matchedCustomerId}`
    : `cpf:${cpfHash}`;
  const cpfLimit = checkRateBucket(
    challengeRequestBuckets,
    rateScopeKey,
    5,
    15 * 60 * 1000,
    RESEND_COOLDOWN_MS
  );
  if ("retryAfterSec" in cpfLimit) {
    return {
      ok: false,
      statusCode: 429,
      retryAfterSec: cpfLimit.retryAfterSec,
      error: `Um código recente já foi enviado. Aguarde ${cpfLimit.retryAfterSec}s para solicitar outro.`,
    };
  }

  const targetEmail =
    params.channel === "email" ? normalizeEmailAddress(params.registeredEmails[0]) : "";
  const targetPhone =
    params.channel === "whatsapp" ? normalizePhoneDigits(params.registeredPhones[0]) : "";

  if (params.channel === "email") {
    if (!targetEmail) {
      return {
        ok: false,
        statusCode: 400,
        error: "Não há e-mail previamente cadastrado para este CPF/CNPJ.",
      };
    }
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (!resendKey) {
      return {
        ok: false,
        statusCode: 400,
        error: "Canal de e-mail não configurado no servidor. Utilize a conta autenticada ou solicitação administrativa.",
      };
    }
  }

  if (params.channel === "whatsapp") {
    if (targetPhone.length < 10) {
      return {
        ok: false,
        statusCode: 400,
        error: "Não há WhatsApp previamente cadastrado para este CPF/CNPJ.",
      };
    }
    const waUrl = process.env.WHATSAPP_API_URL?.trim();
    const waToken = process.env.WHATSAPP_API_TOKEN?.trim();
    if (!waUrl || !waToken) {
      return {
        ok: false,
        statusCode: 400,
        error: "Canal de WhatsApp não configurado no servidor. Utilize a conta autenticada ou solicitação administrativa.",
      };
    }
  }

  const challengeId = `ow_${crypto.randomBytes(16).toString("hex")}`;
  const rawCode = String(crypto.randomInt(100000, 1000000));
  const rawLinkToken = crypto.randomBytes(32).toString("base64url");
  const rawPollSecret = crypto.randomBytes(24).toString("base64url");

  const nowMs = Date.now();
  const expiresAtMs = nowMs + CHALLENGE_TTL_MS;
  const maskedDestination =
    params.channel === "email" ? maskEmailAddress(targetEmail) : maskPhoneNumber(targetPhone);

  const origin = resolveServerPublicOrigin(params.req);
  const verificationUrl = `${origin}/confirmar-titularidade/${encodeURIComponent(rawLinkToken)}`;

  let deliveryMode: OwnershipDeliveryMode = params.channel === "email" ? "direct_email" : "direct_whatsapp";
  if (params.channel === "email") {
    const sent = await dispatchEmailVerification({
      toEmail: targetEmail,
      customerName: params.matchedCustomerName || "",
      code: rawCode,
      verificationUrl,
    });
    if (!sent) {
      return {
        ok: false,
        statusCode: 502,
        error: "Falha ao enviar e-mail de verificação pelo provedor configurado.",
      };
    }
  } else if (params.channel === "whatsapp") {
    const sent = await dispatchWhatsappApiVerification({
      toPhoneDigits: targetPhone,
      customerName: params.matchedCustomerName || "",
      code: rawCode,
      verificationUrl,
    });
    if (!sent) {
      return {
        ok: false,
        statusCode: 502,
        error: "Falha ao enviar mensagem de WhatsApp pelo provedor configurado.",
      };
    }
  }

  // Persist ONLY cryptographic hashes (never store plaintext code, link token, or poll secret)
  await dbAdmin.collection(COLLECTION_CHALLENGES).doc(challengeId).set({
    cpfHash,
    ...(params.matchedCustomerId ? { customerId: params.matchedCustomerId } : {}),
    maskedCustomerName: params.maskedCustomerName || "Cliente cadastrado",
    channel: params.channel,
    maskedDestination,
    deliveryMode,
    codeHash: hashSecretValue(`${challengeId}:${rawCode}`),
    linkTokenHash: hashLookupValue(rawLinkToken),
    pollSecretHash: hashSecretValue(`${challengeId}:${rawPollSecret}`),
    status: "pending",
    attempts: 0,
    maxAttempts: MAX_CODE_ATTEMPTS,
    createdAtMs: nowMs,
    expiresAtMs,
    createdAt: new Date(nowMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  });

  const message =
    deliveryMode === "direct_email"
      ? `Enviamos um código de 6 dígitos e um link de confirmação para o e-mail cadastrado (${maskedDestination}).`
      : deliveryMode === "direct_whatsapp"
        ? `Enviamos um código de 6 dígitos e um link de confirmação para o WhatsApp cadastrado (${maskedDestination}).`
        : `Solicitação registrada para o ${params.channel === "email" ? "e-mail" : "WhatsApp"} cadastrado (${maskedDestination}). Assim que receber o código de 6 dígitos ou clicar no link enviado ao seu contato cadastrado, confirme abaixo.`;

  return {
    ok: true,
    challengeId,
    pollSecret: rawPollSecret,
    channel: params.channel,
    maskedDestination,
    deliveryMode,
    expiresInSeconds: Math.floor(CHALLENGE_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
    message,
  };
}

export async function verifyOwnershipChallengeCode(params: {
  req?: Request;
  challengeId: string;
  code: string;
  cpfCnpj: string;
  expectedCustomerId?: string | null;
}): Promise<
  | { ok: true; ownershipVerificationToken: string; expiresAt: string }
  | { ok: false; statusCode: number; error: string }
> {
  const ip = extractClientIp(params.req);
  const rateCheck = checkRateBucket(verifyAttemptBuckets, `verify:${ip}`, 15, 15 * 60 * 1000);
  if (!rateCheck.allowed) {
    return {
      ok: false,
      statusCode: 429,
      error: "Muitas tentativas de verificação. Aguarde alguns minutos e tente novamente.",
    };
  }

  const challengeId = String(params.challengeId || "").trim();
  const cleanCode = String(params.code || "").replace(/\D/g, "").slice(0, 6);
  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);

  if (!challengeId || !/^ow_[a-f0-9]{32}$/.test(challengeId)) {
    return { ok: false, statusCode: 400, error: "Desafio de verificação inválido." };
  }
  if (cleanCode.length !== 6) {
    return { ok: false, statusCode: 400, error: "Informe o código de 6 dígitos recebido." };
  }
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return { ok: false, statusCode: 400, error: "CPF/CNPJ inválido." };
  }

  const docRef = dbAdmin.collection(COLLECTION_CHALLENGES).doc(challengeId);
  const snap = await docRef.get();
  if (!snap.exists) {
    return { ok: false, statusCode: 404, error: "Código inválido ou expirado. Solicite um novo código." };
  }

  const data = snap.data() as Record<string, any>;
  if (!timingSafeHexEquals(String(data.cpfHash || ""), hashLookupValue(cpfDigits))) {
    return { ok: false, statusCode: 403, error: "Este código não pertence ao CPF/CNPJ informado." };
  }
  const safeExpectedCustomerId = String(params.expectedCustomerId || "").trim();
  if (safeExpectedCustomerId && String(data.customerId || "").trim() !== safeExpectedCustomerId) {
    return { ok: false, statusCode: 403, error: "Este código não pertence à secretaria/unidade vinculada a este pedido." };
  }

  if (Date.now() > Number(data.expiresAtMs || 0)) {
    await docRef.update({ status: "expired", updatedAt: new Date().toISOString() }).catch((err) => {
      console.warn("[pendingOwnershipVerification] Falha ao marcar código expirado:", err?.message || "erro");
    });
    return { ok: false, statusCode: 410, error: "Este código expirou. Solicite um novo código de verificação." };
  }

  if (data.status === "locked" || Number(data.attempts || 0) >= Number(data.maxAttempts || MAX_CODE_ATTEMPTS)) {
    return {
      ok: false,
      statusCode: 423,
      error: "Limite de tentativas excedido para este código. Solicite um novo código.",
    };
  }

  if (data.status === "consumed") {
    return {
      ok: false,
      statusCode: 400,
      error: "Este código já foi utilizado. Solicite um novo código de verificação.",
    };
  }

  if (data.status === "verified") {
    // If already verified in memory/poll, consume it now on token issuance
    await docRef.update({ status: "consumed", updatedAt: new Date().toISOString() }).catch((err) => {
      console.warn("[pendingOwnershipVerification] Falha ao marcar código como consumido:", err?.message || "erro");
    });
    const minted = issueOwnershipVerificationToken({
      cpfCnpj: cpfDigits,
      customerId: data.customerId,
      method: "verification_code",
      challengeId,
    });
    return {
      ok: true,
      ownershipVerificationToken: minted.token,
      expiresAt: minted.expiresAt,
    };
  }

  const providedHash = hashSecretValue(`${challengeId}:${cleanCode}`);
  if (!timingSafeHexEquals(providedHash, String(data.codeHash || ""))) {
    const nextAttempts = Number(data.attempts || 0) + 1;
    const maxAttempts = Number(data.maxAttempts || MAX_CODE_ATTEMPTS);
    const locked = nextAttempts >= maxAttempts;
    await docRef.update({
      attempts: nextAttempts,
      status: locked ? "locked" : "pending",
      updatedAt: new Date().toISOString(),
    });
    const remaining = Math.max(0, maxAttempts - nextAttempts);
    return {
      ok: false,
      statusCode: 400,
      error: locked
        ? "Código incorreto e limite de tentativas atingido. Solicite um novo código."
        : `Código incorreto. Você ainda tem ${remaining} tentativa(s).`,
    };
  }

  const nowIso = new Date().toISOString();
  await docRef.update({
    status: "consumed",
    verifiedMethod: "verification_code",
    verifiedAt: nowIso,
    updatedAt: nowIso,
  });

  const minted = issueOwnershipVerificationToken({
    cpfCnpj: cpfDigits,
    customerId: data.customerId,
    method: "verification_code",
    challengeId,
  });

  return {
    ok: true,
    ownershipVerificationToken: minted.token,
    expiresAt: minted.expiresAt,
  };
}

export async function verifyOwnershipChallengeLink(params: {
  rawToken: string;
}): Promise<
  | {
      ok: true;
      maskedCustomerName: string;
      maskedDestination: string;
      message: string;
    }
  | { ok: false; statusCode: number; error: string }
> {
  const cleanToken = String(params.rawToken || "").trim();
  if (!cleanToken || cleanToken.length < 24 || cleanToken.length > 128) {
    return { ok: false, statusCode: 404, error: "Link de confirmação inválido ou expirado." };
  }

  const linkHash = hashLookupValue(cleanToken);
  const snap = await dbAdmin
    .collection(COLLECTION_CHALLENGES)
    .where("linkTokenHash", "==", linkHash)
    .limit(1)
    .get();

  if (snap.empty) {
    return { ok: false, statusCode: 404, error: "Link de confirmação inválido ou não encontrado." };
  }

  const doc = snap.docs[0];
  const data = doc.data() as Record<string, any>;

  if (Date.now() > Number(data.expiresAtMs || 0)) {
    await doc.ref.update({ status: "expired", updatedAt: new Date().toISOString() }).catch((err) => {
      console.warn("[pendingOwnershipVerification] Falha ao marcar link expirado:", err?.message || "erro");
    });
    return {
      ok: false,
      statusCode: 410,
      error: "Este link de confirmação expirou. Volte ao Checkout e solicite um novo código ou link.",
    };
  }

  if (data.status === "locked") {
    return {
      ok: false,
      statusCode: 423,
      error: "Esta solicitação foi bloqueada por excesso de tentativas. Solicite um novo link no Checkout.",
    };
  }

  if (data.status === "consumed") {
    return {
      ok: false,
      statusCode: 400,
      error: "Este link já foi utilizado. Solicite um novo código ou link no Checkout.",
    };
  }

  const nowIso = new Date().toISOString();
  await doc.ref.update({
    status: "consumed",
    verifiedMethod: "verification_link",
    verifiedAt: data.verifiedAt || nowIso,
    updatedAt: nowIso,
  });

  return {
    ok: true,
    maskedCustomerName: String(data.maskedCustomerName || "Cliente cadastrado"),
    maskedDestination: String(data.maskedDestination || ""),
    message:
      "Titularidade confirmada com sucesso! Volte à aba do Checkout para continuar sua compra.",
  };
}

export async function pollOwnershipChallengeStatus(params: {
  challengeId: string;
  pollSecret: string;
  cpfCnpj: string;
  expectedCustomerId?: string | null;
}): Promise<
  | { ok: true; verified: true; ownershipVerificationToken: string; expiresAt: string }
  | { ok: true; verified: false; status: "pending" | "expired" | "locked" }
  | { ok: false; statusCode: number; error: string }
> {
  const challengeId = String(params.challengeId || "").trim();
  const pollSecret = String(params.pollSecret || "").trim();
  const cpfDigits = normalizeCpfCnpjDigits(params.cpfCnpj);

  if (!challengeId || !/^ow_[a-f0-9]{32}$/.test(challengeId) || !pollSecret) {
    return { ok: false, statusCode: 400, error: "Parâmetros de verificação inválidos." };
  }
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return { ok: false, statusCode: 400, error: "CPF/CNPJ inválido." };
  }

  const snap = await dbAdmin.collection(COLLECTION_CHALLENGES).doc(challengeId).get();
  if (!snap.exists) {
    return { ok: false, statusCode: 404, error: "Solicitação de verificação não encontrada." };
  }

  const data = snap.data() as Record<string, any>;
  const expectedPollHash = hashSecretValue(`${challengeId}:${pollSecret}`);
  if (
    !timingSafeHexEquals(expectedPollHash, String(data.pollSecretHash || "")) ||
    !timingSafeHexEquals(String(data.cpfHash || ""), hashLookupValue(cpfDigits))
  ) {
    return { ok: false, statusCode: 403, error: "Sessão de verificação inválida." };
  }
  const safeExpectedCustomerId = String(params.expectedCustomerId || "").trim();
  if (safeExpectedCustomerId && String(data.customerId || "").trim() !== safeExpectedCustomerId) {
    return { ok: false, statusCode: 403, error: "Sessão de verificação não corresponde à unidade vinculada." };
  }

  if (Date.now() > Number(data.expiresAtMs || 0)) {
    return { ok: true, verified: false, status: "expired" };
  }

  if (data.status === "locked") {
    return { ok: true, verified: false, status: "locked" };
  }

  if (data.status === "verified") {
    const minted = issueOwnershipVerificationToken({
      cpfCnpj: cpfDigits,
      customerId: data.customerId,
      method: (data.verifiedMethod as OwnershipVerificationMethod) || "verification_link",
      challengeId,
    });
    return {
      ok: true,
      verified: true,
      ownershipVerificationToken: minted.token,
      expiresAt: minted.expiresAt,
    };
  }

  return { ok: true, verified: false, status: "pending" };
}
