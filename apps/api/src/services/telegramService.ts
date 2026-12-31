import { FieldValue } from "firebase-admin/firestore";
import { activeDb as dbAdmin } from "../repositories/dataSourceContext.js";

const TELEGRAM_API_BASE = "https://api.telegram.org";
const TELEGRAM_REQUEST_TIMEOUT_MS = 10_000;
const SETTINGS_COLLECTION = "system_notifications";
const SETTINGS_DOC_ID = "settings";
const LOGS_COLLECTION = "telegram_logs";
const DEDUP_COLLECTION = "telegram_dedup";
const DEDUP_STALE_SENDING_MS = 2 * 60 * 1000;
const inFlightDedupKeys = new Set<string>();

export const TELEGRAM_EVENT_PREF_MAP: Record<string, string> = {
  new_order: "notify_new_order",
  payment_confirmed: "notify_payment_confirmed",
  order_canceled: "notify_order_canceled",
  order_completed: "notify_order_completed",
  low_stock: "notify_low_stock",
  new_client: "notify_new_client",
};

export interface TelegramPreferences {
  telegram_enabled: boolean;
  notify_new_order: boolean;
  notify_payment_confirmed: boolean;
  notify_order_canceled: boolean;
  notify_order_completed: boolean;
  notify_low_stock: boolean;
  notify_new_client: boolean;
}

const DEFAULT_PREFERENCES: TelegramPreferences = {
  telegram_enabled: false,
  notify_new_order: true,
  notify_payment_confirmed: true,
  notify_order_canceled: true,
  notify_order_completed: true,
  notify_low_stock: true,
  notify_new_client: true,
};

export interface TelegramCredentialCheck {
  configured: boolean;
  tokenPresent: boolean;
  tokenValidFormat: boolean;
  chatIdPresent: boolean;
  chatIdValidFormat: boolean;
  missingEnvVars: string[];
  configIssue: string | null;
}

export interface TelegramDispatchResult {
  ok: boolean;
  status: "sent" | "skipped" | "error";
  statusCode: number;
  code?: string;
  error?: string;
  messageId?: number | null;
  logId?: string | null;
}

export interface TelegramLogEntry {
  id: string;
  type: string;
  message: string;
  status: "success" | "error" | "skipped";
  httpStatus?: number | null;
  errorCode?: string | null;
  errorDetails?: string;
  source?: string;
  telegramMessageId?: number | null;
  attemptCount?: number;
  createdAtIso: string | null;
  resentAtIso?: string | null;
  lastResendStatus?: "success" | "error" | null;
}

const BOT_TOKEN_FORMAT_REGEX = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
const CHAT_ID_FORMAT_REGEX = /^(-?\d{5,}|@[A-Za-z0-9_]{5,})$/;

function getRawEnvToken(): string {
  return typeof process.env.TELEGRAM_BOT_TOKEN === "string"
    ? process.env.TELEGRAM_BOT_TOKEN.trim()
    : "";
}

function getRawEnvChatId(): string {
  return typeof process.env.TELEGRAM_CHAT_ID === "string"
    ? process.env.TELEGRAM_CHAT_ID.trim()
    : "";
}

export function isValidTelegramBotToken(token: string): boolean {
  if (!token) return false;
  const lower = token.toLowerCase();
  if (lower === "admin" || lower === "changeme" || lower === "your_token" || lower === "placeholder") {
    return false;
  }
  return BOT_TOKEN_FORMAT_REGEX.test(token);
}

export function isValidTelegramChatId(chatId: string): boolean {
  if (!chatId) return false;
  const lower = chatId.toLowerCase();
  if (lower === "admin" || lower === "changeme" || lower === "your_chat_id") {
    return false;
  }
  return CHAT_ID_FORMAT_REGEX.test(chatId);
}

/**
 * Scrubs any occurrence of the bot token or `/bot<secret>` path fragments from text.
 */
export function sanitizeTelegramText(raw: unknown, token?: string, maxLength = 4000): string {
  let text = String(raw ?? "").trim();
  if (token) {
    text = text.split(token).join("[REDACTED]");
  }
  text = text.replace(/\/bot[^/\s"']+/gi, "/bot[REDACTED]");
  text = text.replace(/bot\d+:[A-Za-z0-9_-]+/gi, "bot[REDACTED]");
  return text.slice(0, maxLength);
}

/**
 * Scrubs any occurrence of the bot token or `/bot<secret>` path fragments from error text.
 */
export function sanitizeTelegramErrorText(raw: unknown, token?: string): string {
  return sanitizeTelegramText(raw, token, 400);
}

function translateTelegramApiError(statusCode: number, rawDescription: string): {
  code: string;
  message: string;
} {
  const desc = rawDescription.toLowerCase();
  if (statusCode === 401 || desc.includes("unauthorized")) {
    return {
      code: "TELEGRAM_UNAUTHORIZED",
      message:
        "TELEGRAM_BOT_TOKEN inválido, expirado ou revogado no @BotFather (HTTP 401 Unauthorized).",
    };
  }
  if (statusCode === 404 && desc.includes("not found")) {
    return {
      code: "TELEGRAM_METHOD_OR_TOKEN_INVALID",
      message:
        "Não foi possível autenticar o bot no Telegram (HTTP 404). Verifique a variável TELEGRAM_BOT_TOKEN na Vercel.",
    };
  }
  if (desc.includes("chat not found")) {
    return {
      code: "TELEGRAM_CHAT_NOT_FOUND",
      message:
        "TELEGRAM_CHAT_ID não encontrado. Envie /start ao bot ou adicione-o ao grupo/canal configurado.",
    };
  }
  if (statusCode === 403 || desc.includes("blocked by the user") || desc.includes("not enough rights")) {
    return {
      code: "TELEGRAM_FORBIDDEN",
      message:
        "O bot foi bloqueado pelo destinatário ou não tem permissão para enviar mensagens no chat informado (HTTP 403).",
    };
  }
  if (desc.includes("chat_id is empty") || desc.includes("bad request: chat")) {
    return {
      code: "TELEGRAM_INVALID_CHAT_ID",
      message: "TELEGRAM_CHAT_ID inválido. Confira o identificador numérico ou @canal na Vercel.",
    };
  }
  if (statusCode === 429 || desc.includes("too many requests")) {
    return {
      code: "TELEGRAM_RATE_LIMIT",
      message: "Limite temporário de mensagens do Telegram atingido (HTTP 429). Tente novamente em alguns segundos.",
    };
  }
  if (rawDescription) {
    return {
      code: "TELEGRAM_API_ERROR",
      message: `Erro retornado pela API do Telegram (HTTP ${statusCode}): ${rawDescription}`,
    };
  }
  return {
    code: "TELEGRAM_API_ERROR",
    message: `Falha ao comunicar com a API do Telegram (HTTP ${statusCode}).`,
  };
}

export function checkTelegramEnvCredentials(): TelegramCredentialCheck {
  const token = getRawEnvToken();
  const chatId = getRawEnvChatId();
  const tokenPresent = Boolean(token);
  const chatIdPresent = Boolean(chatId);
  const tokenValidFormat = isValidTelegramBotToken(token);
  const chatIdValidFormat = isValidTelegramChatId(chatId);

  const missingEnvVars: string[] = [];
  if (!tokenPresent) missingEnvVars.push("TELEGRAM_BOT_TOKEN");
  if (!chatIdPresent) missingEnvVars.push("TELEGRAM_CHAT_ID");

  let configIssue: string | null = null;
  if (missingEnvVars.length > 0) {
    configIssue = `Variáveis pendentes no servidor (Vercel): ${missingEnvVars.join(", ")}.`;
  } else if (!tokenValidFormat) {
    configIssue =
      "A variável TELEGRAM_BOT_TOKEN está em formato inválido. Utilize o token oficial gerado pelo @BotFather (ex.: 123456789:ABC...).";
  } else if (!chatIdValidFormat) {
    configIssue =
      "A variável TELEGRAM_CHAT_ID está em formato inválido. Utilize o ID numérico (ex.: -1001234567890) ou @canal.";
  }

  return {
    configured: tokenValidFormat && chatIdValidFormat,
    tokenPresent,
    tokenValidFormat,
    chatIdPresent,
    chatIdValidFormat,
    missingEnvVars,
    configIssue,
  };
}

export type TelegramTestTransport = (
  method: "getMe" | "getChat" | "sendMessage",
  payload?: Record<string, unknown>
) => Promise<{
  ok: boolean;
  statusCode: number;
  data?: any;
  code?: string;
  error?: string;
}>;

let telegramTestTransport: TelegramTestTransport | null = null;

/**
 * Test-only hook to simulate Telegram Bot API responses without sending real notifications.
 * Always null in normal runtime.
 */
export function configureTelegramTransportForTests(
  transport: TelegramTestTransport | null
): void {
  telegramTestTransport = transport;
  inFlightDedupKeys.clear();
}

async function callTelegramApi<T = any>(
  method: "getMe" | "getChat" | "sendMessage",
  payload?: Record<string, unknown>
): Promise<{
  ok: boolean;
  statusCode: number;
  data?: T;
  code?: string;
  error?: string;
}> {
  const token = getRawEnvToken();
  if (!token || !isValidTelegramBotToken(token)) {
    return {
      ok: false,
      statusCode: 503,
      code: "TELEGRAM_TOKEN_INVALID_OR_MISSING",
      error: !token
        ? "TELEGRAM_BOT_TOKEN não está configurado nas variáveis de ambiente do servidor."
        : "TELEGRAM_BOT_TOKEN está em formato inválido nas variáveis de ambiente do servidor.",
    };
  }

  if (telegramTestTransport) {
    const simulated = await telegramTestTransport(method, payload);
    return simulated as {
      ok: boolean;
      statusCode: number;
      data?: T;
      code?: string;
      error?: string;
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_REQUEST_TIMEOUT_MS);

  try {
    const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
    const response = await fetch(url, {
      method: payload ? "POST" : "GET",
      headers: payload ? { "Content-Type": "application/json" } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });

    const rawBody = await response.text().catch(() => "");
    let parsed: any = null;
    try {
      parsed = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      parsed = null;
    }

    if (response.ok && parsed?.ok === true) {
      return {
        ok: true,
        statusCode: response.status,
        data: parsed.result as T,
      };
    }

    const description = sanitizeTelegramErrorText(parsed?.description || rawBody, token);
    const translated = translateTelegramApiError(response.status || 502, description);
    return {
      ok: false,
      statusCode: response.status || 502,
      code: translated.code,
      error: translated.message,
    };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return {
        ok: false,
        statusCode: 504,
        code: "TELEGRAM_TIMEOUT",
        error: "Tempo limite excedido ao conectar com a API do Telegram (10s).",
      };
    }
    const safeMsg = sanitizeTelegramErrorText(err?.message || "Falha de rede", token);
    return {
      ok: false,
      statusCode: 502,
      code: "TELEGRAM_NETWORK_ERROR",
      error: `Erro de conexão com a API do Telegram: ${safeMsg}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function normalizePreferences(raw: Record<string, any> | null | undefined): TelegramPreferences {
  const src = raw || {};
  return {
    telegram_enabled: Boolean(src.telegram_enabled),
    notify_new_order: src.notify_new_order !== false,
    notify_payment_confirmed: src.notify_payment_confirmed !== false,
    notify_order_canceled: src.notify_order_canceled !== false,
    notify_order_completed: src.notify_order_completed !== false,
    notify_low_stock: src.notify_low_stock !== false,
    notify_new_client: src.notify_new_client !== false,
  };
}

async function readSettingsDoc(): Promise<Record<string, any> | null> {
  try {
    const snap = await dbAdmin.collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC_ID).get();
    return snap.exists ? (snap.data() as Record<string, any>) : null;
  } catch (err) {
    console.warn("[telegramService] Erro ao ler configurações de notificação:", sanitizeTelegramErrorText((err as any)?.message));
    return null;
  }
}

async function writeTelegramLog(entry: {
  type: string;
  message: string;
  status: "success" | "error" | "skipped";
  httpStatus?: number | null;
  errorCode?: string | null;
  errorDetails?: string;
  source?: string;
  telegramMessageId?: number | null;
  originalLogId?: string | null;
}): Promise<string | null> {
  try {
    const nowIso = new Date().toISOString();
    const docRef = await dbAdmin.collection(LOGS_COLLECTION).add({
      type: String(entry.type || "notification").slice(0, 64),
      message: sanitizeTelegramText(entry.message, undefined, 4000),
      status: entry.status,
      httpStatus: typeof entry.httpStatus === "number" ? entry.httpStatus : null,
      errorCode: entry.errorCode || null,
      errorDetails: entry.errorDetails ? sanitizeTelegramErrorText(entry.errorDetails) : "",
      source: entry.source || "server",
      telegramMessageId: typeof entry.telegramMessageId === "number" ? entry.telegramMessageId : null,
      originalLogId: entry.originalLogId || null,
      attemptCount: 1,
      createdAt: FieldValue.serverTimestamp(),
      createdAtIso: nowIso,
    });
    return docRef.id;
  } catch (err) {
    console.warn("[telegramService] Falha ao registrar log no Firestore:", sanitizeTelegramErrorText((err as any)?.message));
    return null;
  }
}

function serializeTimestampToIso(value: any): string | null {
  if (!value) return null;
  if (typeof value === "string") {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value?.toDate === "function") {
    const d = value.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
  }
  if (typeof value?.seconds === "number") {
    const d = new Date(value.seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return null;
}

/**
 * Persists only non-secret Telegram notification preferences and removes any legacy
 * token/chatId fields that may have been written to Firestore by older client builds.
 */
export async function saveTelegramPreferences(
  patch: Record<string, unknown>
): Promise<{ preferences: TelegramPreferences }> {
  const allowedKeys: Array<keyof TelegramPreferences> = [
    "telegram_enabled",
    "notify_new_order",
    "notify_payment_confirmed",
    "notify_order_canceled",
    "notify_order_completed",
    "notify_low_stock",
    "notify_new_client",
  ];

  const updatePayload: Record<string, any> = {
    updated_at: new Date().toISOString(),
    // Always purge any legacy secret fields from Firestore
    telegram_bot_token: FieldValue.delete(),
    telegram_chat_id: FieldValue.delete(),
  };

  for (const key of allowedKeys) {
    if (typeof patch?.[key] === "boolean") {
      updatePayload[key] = patch[key];
    }
  }

  const ref = dbAdmin.collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC_ID);
  await ref.set(updatePayload, { merge: true });
  const updated = await readSettingsDoc();
  return { preferences: normalizePreferences(updated) };
}

/**
 * Returns safe admin-facing Telegram status — NEVER exposes bot token or raw chat ID.
 */
export async function getTelegramPublicStatus() {
  const creds = checkTelegramEnvCredentials();
  const docData = await readSettingsDoc();
  const preferences = normalizePreferences(docData);

  // Connected is true ONLY when env vars are valid AND a real getMe + getChat + sendMessage succeeded
  const lastTestOk = Boolean(docData?.last_test_ok === true);
  const connected = creds.configured && lastTestOk;

  return {
    configured: creds.configured,
    tokenConfigured: creds.tokenValidFormat,
    tokenPresent: creds.tokenPresent,
    chatIdConfigured: creds.chatIdValidFormat,
    chatIdPresent: creds.chatIdPresent,
    missingEnvVars: creds.missingEnvVars,
    configIssue: creds.configIssue,
    connected,
    lastTestAt: serializeTimestampToIso(docData?.last_test_at),
    lastTestError: creds.configured ? (docData?.last_test_error || null) : creds.configIssue,
    lastTestStep: docData?.last_test_step || null,
    botUsername: connected || docData?.bot_username ? String(docData?.bot_username || "") || null : null,
    chatTitle: connected || docData?.chat_title ? String(docData?.chat_title || "") || null : null,
    preferences,
  };
}

function normalizeDedupKey(raw?: string | null): string | null {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 120);
  return cleaned || null;
}

async function acquireTelegramDedupLock(
  dedupKey: string,
  type: string
): Promise<"acquired" | "duplicate"> {
  if (inFlightDedupKeys.has(dedupKey)) {
    return "duplicate";
  }
  inFlightDedupKeys.add(dedupKey);

  const lockRef = dbAdmin.collection(DEDUP_COLLECTION).doc(dedupKey);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  try {
    await lockRef.create({
      key: dedupKey,
      type,
      status: "sending",
      startedAtMs: nowMs,
      createdAt: FieldValue.serverTimestamp(),
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
    });
    return "acquired";
  } catch (createErr: any) {
    const code = createErr?.code;
    const isAlreadyExists =
      code === 6 || code === "already-exists" || /already exists/i.test(String(createErr?.message || ""));
    if (!isAlreadyExists) {
      inFlightDedupKeys.delete(dedupKey);
      throw createErr;
    }

    try {
      const retryResult = await dbAdmin.runTransaction(async (tx) => {
        const snap = await tx.get(lockRef);
        if (!snap.exists) {
          tx.set(lockRef, {
            key: dedupKey,
            type,
            status: "sending",
            startedAtMs: nowMs,
            createdAt: FieldValue.serverTimestamp(),
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          });
          return "acquired" as const;
        }
        const data = snap.data() || {};
        if (data.status === "sent") {
          return "duplicate" as const;
        }
        const startedAtMs = typeof data.startedAtMs === "number" ? data.startedAtMs : 0;
        const isFreshSending =
          data.status === "sending" && startedAtMs > 0 && nowMs - startedAtMs < DEDUP_STALE_SENDING_MS;
        if (isFreshSending) {
          return "duplicate" as const;
        }
        tx.set(
          lockRef,
          {
            status: "sending",
            startedAtMs: nowMs,
            updatedAtIso: nowIso,
            retryCount: FieldValue.increment(1),
          },
          { merge: true }
        );
        return "acquired" as const;
      });

      if (retryResult === "duplicate") {
        inFlightDedupKeys.delete(dedupKey);
      }
      return retryResult;
    } catch (txErr) {
      inFlightDedupKeys.delete(dedupKey);
      throw txErr;
    }
  }
}

async function finalizeTelegramDedupLock(
  dedupKey: string,
  outcome: {
    status: "sent" | "error";
    telegramMessageId?: number | null;
    logId?: string | null;
    errorCode?: string | null;
  }
): Promise<void> {
  try {
    await dbAdmin.collection(DEDUP_COLLECTION).doc(dedupKey).set(
      {
        status: outcome.status,
        ...(outcome.status === "sent"
          ? {
              sentAtIso: new Date().toISOString(),
              telegramMessageId: outcome.telegramMessageId ?? null,
              logId: outcome.logId ?? null,
            }
          : {
              failedAtIso: new Date().toISOString(),
              lastErrorCode: outcome.errorCode || "TELEGRAM_SEND_FAILED",
            }),
        updatedAtIso: new Date().toISOString(),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn(
      "[telegramService] Falha ao atualizar lock de deduplicação:",
      sanitizeTelegramErrorText((err as any)?.message)
    );
  } finally {
    inFlightDedupKeys.delete(dedupKey);
  }
}

/**
 * Dispatches a Telegram message using Vercel environment credentials only.
 */
export async function dispatchTelegramMessage(params: {
  type: string;
  message: string;
  bypassPreference?: boolean;
  source?: string;
  logToFirestore?: boolean;
  originalLogId?: string | null;
  dedupKey?: string | null;
}): Promise<TelegramDispatchResult> {
  const type = String(params.type || "notification").trim();
  const message = String(params.message || "").trim();
  const shouldLog = params.logToFirestore !== false;
  const dedupKey = normalizeDedupKey(params.dedupKey);

  if (!message || message.length > 4000) {
    return {
      ok: false,
      status: "error",
      statusCode: 400,
      code: "TELEGRAM_INVALID_MESSAGE",
      error: "Mensagem inválida ou excede o limite de 4.000 caracteres.",
    };
  }

  const creds = checkTelegramEnvCredentials();
  if (!creds.configured) {
    const errorMsg =
      creds.configIssue ||
      "Notificações do Telegram não configuradas no servidor (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID).";
    const logId = shouldLog
      ? await writeTelegramLog({
          type,
          message,
          status: "error",
          httpStatus: 503,
          errorCode: "TELEGRAM_NOT_CONFIGURED",
          errorDetails: errorMsg,
          source: params.source,
          originalLogId: params.originalLogId,
        })
      : null;

    return {
      ok: false,
      status: "error",
      statusCode: 503,
      code: "TELEGRAM_NOT_CONFIGURED",
      error: errorMsg,
      logId,
    };
  }

  if (!params.bypassPreference) {
    const docData = await readSettingsDoc();
    const prefs = normalizePreferences(docData);
    if (!prefs.telegram_enabled) {
      return {
        ok: true,
        status: "skipped",
        statusCode: 200,
        code: "TELEGRAM_DISABLED",
      };
    }

    const prefKey = TELEGRAM_EVENT_PREF_MAP[type] as keyof TelegramPreferences | undefined;
    if (prefKey && prefs[prefKey] === false) {
      return {
        ok: true,
        status: "skipped",
        statusCode: 200,
        code: "TELEGRAM_EVENT_MUTED",
      };
    }
  }

  let lockAcquired = false;
  if (dedupKey) {
    try {
      const lockState = await acquireTelegramDedupLock(dedupKey, type);
      if (lockState === "duplicate") {
        return {
          ok: true,
          status: "skipped",
          statusCode: 200,
          code: "TELEGRAM_DUPLICATE_SUPPRESSED",
        };
      }
      lockAcquired = true;
    } catch (lockErr) {
      console.warn(
        "[telegramService] Aviso no lock de deduplicação (evitando envio duplicado):",
        sanitizeTelegramErrorText((lockErr as any)?.message)
      );
      return {
        ok: false,
        status: "error",
        statusCode: 503,
        code: "TELEGRAM_DEDUP_UNAVAILABLE",
        error: "Não foi possível validar deduplicação no servidor antes do envio.",
      };
    }
  }

  const chatId = getRawEnvChatId();
  // Send plain text (no HTML parse_mode) so special chars like <, >, & in customer names never fail with HTTP 400
  const apiRes = await callTelegramApi<{ message_id?: number }>("sendMessage", {
    chat_id: chatId,
    text: message,
    disable_web_page_preview: true,
  });

  if (apiRes.ok) {
    const messageId = typeof apiRes.data?.message_id === "number" ? apiRes.data.message_id : null;
    const logId = shouldLog
      ? await writeTelegramLog({
          type,
          message,
          status: "success",
          httpStatus: apiRes.statusCode,
          telegramMessageId: messageId,
          source: params.source,
          originalLogId: params.originalLogId,
        })
      : null;

    if (dedupKey && lockAcquired) {
      await finalizeTelegramDedupLock(dedupKey, {
        status: "sent",
        telegramMessageId: messageId,
        logId,
      });
    }

    return {
      ok: true,
      status: "sent",
      statusCode: 200,
      messageId,
      logId,
    };
  }

  const logId = shouldLog
    ? await writeTelegramLog({
        type,
        message,
        status: "error",
        httpStatus: apiRes.statusCode,
        errorCode: apiRes.code || "TELEGRAM_SEND_FAILED",
        errorDetails: apiRes.error || "Falha ao enviar mensagem ao Telegram.",
        source: params.source,
        originalLogId: params.originalLogId,
      })
    : null;

  if (dedupKey && lockAcquired) {
    await finalizeTelegramDedupLock(dedupKey, {
      status: "error",
      errorCode: apiRes.code || "TELEGRAM_SEND_FAILED",
    });
  }

  return {
    ok: false,
    status: "error",
    statusCode: apiRes.statusCode || 502,
    code: apiRes.code || "TELEGRAM_SEND_FAILED",
    error: apiRes.error || "Falha ao enviar mensagem ao Telegram.",
    logId,
  };
}

/**
 * Full real connection verification:
 * 1) Validates TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID env vars
 * 2) Calls Telegram getMe to verify bot token
 * 3) Calls Telegram getChat to verify recipient
 * 4) Calls Telegram sendMessage to deliver a real test message
 * Marks connected=true ONLY when all steps succeed.
 */
export async function testTelegramConnection() {
  const testedAt = new Date().toISOString();
  const settingsRef = dbAdmin.collection(SETTINGS_COLLECTION).doc(SETTINGS_DOC_ID);
  const creds = checkTelegramEnvCredentials();

  const persistResult = async (data: Record<string, any>) => {
    try {
      await settingsRef.set(
        {
          ...data,
          last_test_at: testedAt,
          updated_at: testedAt,
          // Always ensure legacy client-saved credentials are stripped
          telegram_bot_token: FieldValue.delete(),
          telegram_chat_id: FieldValue.delete(),
        },
        { merge: true }
      );
    } catch (err) {
      console.warn("[telegramService] Erro ao persistir status do teste:", sanitizeTelegramErrorText((err as any)?.message));
    }
  };

  if (!creds.configured) {
    const errorMsg =
      creds.configIssue ||
      "Credenciais do Telegram pendentes no servidor (TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID).";
    await persistResult({
      last_test_ok: false,
      last_test_error: errorMsg,
      last_test_step: "env",
    });
    return {
      ok: false,
      connected: false,
      statusCode: 503,
      step: "env",
      code: "TELEGRAM_NOT_CONFIGURED",
      error: errorMsg,
      missingEnvVars: creds.missingEnvVars,
      testedAt,
    };
  }

  // Step 1: getMe
  const meRes = await callTelegramApi<{ id?: number; username?: string; first_name?: string }>("getMe");
  if (!meRes.ok) {
    const errMsg = meRes.error || "Falha ao validar o bot via getMe.";
    await persistResult({
      last_test_ok: false,
      last_test_error: errMsg,
      last_test_step: "getMe",
      bot_username: null,
    });
    await writeTelegramLog({
      type: "test",
      message: "Teste de conexão (validação getMe)",
      status: "error",
      httpStatus: meRes.statusCode,
      errorCode: meRes.code || "TELEGRAM_GET_ME_FAILED",
      errorDetails: errMsg,
      source: "connection_test",
    });
    return {
      ok: false,
      connected: false,
      statusCode: meRes.statusCode || 401,
      step: "getMe",
      code: meRes.code || "TELEGRAM_GET_ME_FAILED",
      error: errMsg,
      testedAt,
    };
  }

  const botUsername = meRes.data?.username ? `@${meRes.data.username}` : meRes.data?.first_name || "Bot Telegram";

  // Step 2: getChat
  const chatId = getRawEnvChatId();
  const chatRes = await callTelegramApi<{
    id?: number | string;
    title?: string;
    first_name?: string;
    username?: string;
    type?: string;
  }>("getChat", { chat_id: chatId });

  if (!chatRes.ok) {
    const errMsg = chatRes.error || "Falha ao validar o destinatário (TELEGRAM_CHAT_ID).";
    await persistResult({
      last_test_ok: false,
      last_test_error: errMsg,
      last_test_step: "getChat",
      bot_username: botUsername,
      chat_title: null,
    });
    await writeTelegramLog({
      type: "test",
      message: `Teste de conexão (validação destinatário via ${botUsername})`,
      status: "error",
      httpStatus: chatRes.statusCode,
      errorCode: chatRes.code || "TELEGRAM_GET_CHAT_FAILED",
      errorDetails: errMsg,
      source: "connection_test",
    });
    return {
      ok: false,
      connected: false,
      statusCode: chatRes.statusCode || 400,
      step: "getChat",
      code: chatRes.code || "TELEGRAM_GET_CHAT_FAILED",
      error: errMsg,
      botUsername,
      testedAt,
    };
  }

  const chatTitle =
    chatRes.data?.title ||
    (chatRes.data?.username ? `@${chatRes.data.username}` : null) ||
    chatRes.data?.first_name ||
    "Destinatário validado";

  // Step 3: Real sendMessage
  const formattedNow = new Date().toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const testMessage = [
    "Teste de conexão — Madrinha dos Personalizados",
    "",
    `Bot validado: ${botUsername}`,
    `Destino validado: ${chatTitle}`,
    `Data/Hora: ${formattedNow}`,
    "",
    "Se você recebeu esta mensagem, a integração com o Telegram está operando corretamente pelo servidor.",
  ].join("\n");

  const sendRes = await dispatchTelegramMessage({
    type: "test",
    message: testMessage,
    bypassPreference: true,
    source: "connection_test",
    logToFirestore: true,
  });

  if (!sendRes.ok) {
    const errMsg = sendRes.error || "Falha ao enviar a mensagem real de teste.";
    await persistResult({
      last_test_ok: false,
      last_test_error: errMsg,
      last_test_step: "sendMessage",
      bot_username: botUsername,
      chat_title: chatTitle,
    });
    return {
      ok: false,
      connected: false,
      statusCode: sendRes.statusCode || 502,
      step: "sendMessage",
      code: sendRes.code || "TELEGRAM_SEND_TEST_FAILED",
      error: errMsg,
      botUsername,
      chatTitle,
      testedAt,
    };
  }

  await persistResult({
    last_test_ok: true,
    last_test_error: null,
    last_test_step: "sendMessage",
    bot_username: botUsername,
    chat_title: chatTitle,
  });

  return {
    ok: true,
    connected: true,
    statusCode: 200,
    step: "sendMessage",
    botUsername,
    chatTitle,
    messageId: sendRes.messageId ?? null,
    logId: sendRes.logId ?? null,
    testedAt,
  };
}

/**
 * Resends a previously logged notification via the server and updates the original log metadata.
 */
export async function resendTelegramLog(logId: string): Promise<TelegramDispatchResult> {
  const cleanId = String(logId || "").trim();
  if (!cleanId || cleanId.length > 128) {
    return {
      ok: false,
      status: "error",
      statusCode: 400,
      code: "INVALID_LOG_ID",
      error: "Identificador de notificação inválido.",
    };
  }

  const logRef = dbAdmin.collection(LOGS_COLLECTION).doc(cleanId);
  const snap = await logRef.get();
  if (!snap.exists) {
    return {
      ok: false,
      status: "error",
      statusCode: 404,
      code: "LOG_NOT_FOUND",
      error: "Registro de notificação não encontrado no histórico.",
    };
  }

  const data = snap.data() || {};
  const type = String(data.type || "notification");
  const message = String(data.message || "").trim();
  if (!message) {
    return {
      ok: false,
      status: "error",
      statusCode: 400,
      code: "LOG_EMPTY_MESSAGE",
      error: "O registro selecionado não possui mensagem válida para reenvio.",
    };
  }

  const result = await dispatchTelegramMessage({
    type,
    message,
    bypassPreference: true,
    source: "resend",
    logToFirestore: true,
    originalLogId: cleanId,
  });

  try {
    await logRef.set(
      {
        resentAtIso: new Date().toISOString(),
        lastResendStatus: result.ok ? "success" : "error",
        attemptCount: FieldValue.increment(1),
        ...(result.ok ? {} : { errorDetails: result.error || "Falha ao reenviar notificação." }),
      },
      { merge: true }
    );
  } catch (err) {
    console.warn("[telegramService] Erro ao atualizar log após reenvio:", sanitizeTelegramErrorText((err as any)?.message));
  }

  return result;
}

/**
 * Returns serialized notification history (never includes tokens or raw secrets).
 */
export async function listTelegramLogs(limitCount = 25): Promise<TelegramLogEntry[]> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limitCount)));
  const snap = await dbAdmin
    .collection(LOGS_COLLECTION)
    .orderBy("createdAt", "desc")
    .limit(safeLimit)
    .get();

  return snap.docs.map((doc) => {
    const data = doc.data() || {};
    return {
      id: doc.id,
      type: String(data.type || "notification"),
      message: sanitizeTelegramText(data.message || "", undefined, 4000),
      status: data.status === "success" ? "success" : data.status === "skipped" ? "skipped" : "error",
      httpStatus: typeof data.httpStatus === "number" ? data.httpStatus : null,
      errorCode: data.errorCode ? String(data.errorCode) : null,
      errorDetails: data.errorDetails ? sanitizeTelegramErrorText(data.errorDetails) : "",
      source: data.source ? String(data.source) : "server",
      telegramMessageId: typeof data.telegramMessageId === "number" ? data.telegramMessageId : null,
      attemptCount: typeof data.attemptCount === "number" ? data.attemptCount : 1,
      createdAtIso: serializeTimestampToIso(data.createdAt) || serializeTimestampToIso(data.createdAtIso),
      resentAtIso: serializeTimestampToIso(data.resentAtIso),
      lastResendStatus:
        data.lastResendStatus === "success" || data.lastResendStatus === "error"
          ? data.lastResendStatus
          : null,
    };
  });
}
