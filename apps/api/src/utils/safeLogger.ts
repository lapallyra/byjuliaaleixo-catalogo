const SENSITIVE_KEY_PATTERN =
  /^(password|pass|pwd|pin|adminpin|secret|token|accesstoken|refreshtoken|idtoken|confirmtoken|reviewtoken|trackingtoken|checkouttoken|sessionsecret|apikey|api_key|authorization|cookie|set-cookie|serviceaccount|privatekey|private_key|databaseurl|database_url|connectionstring|connection_string|cpf|cnpj|cpfcnpj|customercpfcnpj|document|email|customeremail|phone|contact|whatsapp|webhooksecret|mpwebhooksecret|mercadopagoaccesstoken|telegrambottoken|supabaseservicerolekey|supabasejwtsecret|signature|x-signature|x-checkout-token|x-review-token|x-admin-session)$/i;

const KEY_SUBSTRING_REDACT = [
  "password",
  "secret",
  "token",
  "apikey",
  "api_key",
  "private_key",
  "privatekey",
  "service_account",
  "serviceaccount",
  "connectionstring",
  "database_url",
  "databaseurl",
  "authorization",
  "cpfcnpj",
  "adminpin",
];

export function redactSensitiveString(raw: string): string {
  if (!raw) return "";
  let text = String(raw);

  // Connection strings (PostgreSQL, Redis, etc.)
  text = text.replace(
    /\b(postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^\s"'`<>]+/gi,
    "$1://[REDACTED]"
  );

  // PEM Private Keys
  text = text.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED_PRIVATE_KEY]"
  );

  // Bearer / Basic auth headers
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]");

  // JWT tokens (3 base64url segments starting with eyJ)
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g,
    "[REDACTED_JWT]"
  );

  // Mercado Pago / Google / Stripe / Webhook keys & tokens
  text = text.replace(/\b(?:APP_USR|TEST)-[A-Za-z0-9-]{8,}\b/g, "[REDACTED_MP_KEY]");
  text = text.replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_API_KEY]");
  text = text.replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_SUPABASE_KEY]");
  text = text.replace(/\b[0-9]{8,12}:[A-Za-z0-9_-]{25,}\b/g, "[REDACTED_BOT_TOKEN]");

  // Query param secrets (?token=..., ?t=..., ?code=..., ?key=...)
  text = text.replace(
    /([?&](?:token|access_token|secret|key|t|checkoutToken|reviewToken|pollSecret|sig|signature)=)[^&\s"'`]+/gi,
    "$1[REDACTED]"
  );

  // E-mails
  text = text.replace(
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    "[REDACTED_EMAIL]"
  );

  // CPF / CNPJ
  text = text.replace(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/g, "[REDACTED_CNPJ]");
  text = text.replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, "[REDACTED_CPF]");
  text = text.replace(/\b\d{14}\b/g, "[REDACTED_DOC14]");
  text = text.replace(/\b\d{11}\b/g, "[REDACTED_DOC11]");

  // Brazilian phones with DDD
  text = text.replace(
    /(?:\+?55[\s.-]?)?(?:\(\d{2}\)|\b\d{2}\b)[\s.-]?(?:9\d{4}|\d{4})[\s.-]?\d{4}\b/g,
    "[REDACTED_PHONE]"
  );

  return text;
}

function shouldRedactKey(key: string): boolean {
  const clean = key.replace(/[^a-zA-Z0-9_-]/g, "");
  if (SENSITIVE_KEY_PATTERN.test(clean)) return true;
  const lower = clean.toLowerCase();
  return KEY_SUBSTRING_REDACT.some((sub) => lower.includes(sub));
}

export function redactSensitiveData(
  input: unknown,
  seen = new WeakSet<object>(),
  depth = 0
): unknown {
  if (input == null) return input;
  if (typeof input === "string") return redactSensitiveString(input);
  if (typeof input === "number" || typeof input === "boolean") return input;
  if (typeof input === "bigint") return String(input);

  if (input instanceof Date) {
    return input.toISOString();
  }

  if (input instanceof Error) {
    const base: Record<string, unknown> = {
      name: input.name,
      message: redactSensitiveString(input.message || ""),
    };
    const anyErr = input as Error & { code?: unknown; statusCode?: unknown; status?: unknown };
    if (anyErr.code !== undefined) base.code = anyErr.code;
    if (anyErr.statusCode !== undefined) base.statusCode = anyErr.statusCode;
    if (anyErr.status !== undefined) base.status = anyErr.status;
    if (input.stack && process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
      base.stack = redactSensitiveString(input.stack.split("\n").slice(0, 4).join("\n"));
    }
    return base;
  }

  if (typeof input !== "object") {
    return String(input);
  }

  if (seen.has(input as object)) {
    return "[CIRCULAR]";
  }
  if (depth >= 6) {
    return "[MAX_DEPTH]";
  }
  seen.add(input as object);

  if (Array.isArray(input)) {
    return input.slice(0, 30).map((item) => redactSensitiveData(item, seen, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (shouldRedactKey(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactSensitiveData(v, seen, depth + 1);
    }
  }
  return out;
}

function formatMeta(meta: unknown): string {
  if (meta === undefined) return "";
  const sanitized = redactSensitiveData(meta);
  if (typeof sanitized === "string") return sanitized;
  try {
    return JSON.stringify(sanitized);
  } catch {
    return "[UNSERIALIZABLE_META]";
  }
}

export function logSafeInfo(scope: string, message: string, meta?: unknown): void {
  const cleanMsg = redactSensitiveString(message);
  if (meta !== undefined) {
    console.info(`[${scope}] ${cleanMsg}`, formatMeta(meta));
    return;
  }
  console.info(`[${scope}] ${cleanMsg}`);
}

export function logSafeWarn(scope: string, message: string, meta?: unknown): void {
  const cleanMsg = redactSensitiveString(message);
  if (meta !== undefined) {
    console.warn(`[${scope}] ${cleanMsg}`, formatMeta(meta));
    return;
  }
  console.warn(`[${scope}] ${cleanMsg}`);
}

export function logSafeError(scope: string, message: string, error?: unknown): void {
  const cleanMsg = redactSensitiveString(message);
  if (error !== undefined) {
    console.error(`[${scope}] ${cleanMsg}`, formatMeta(error));
    return;
  }
  console.error(`[${scope}] ${cleanMsg}`);
}
