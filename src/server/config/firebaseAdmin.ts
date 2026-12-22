import { initializeApp, getApps, getApp, cert, type ServiceAccount, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

const FIREBASE_PROJECT_ID = "gen-lang-client-0841512066";
const FIRESTORE_DATABASE_ID = "ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83";
export const STORAGE_BUCKET_NAME =
  process.env.FIREBASE_STORAGE_BUCKET?.trim() || "gen-lang-client-0841512066.firebasestorage.app";

function stripBom(value: string): string {
  return value.replace(/^\uFEFF/, "");
}

function stripWrappingQuotes(value: string): string {
  let result = stripBom(value).trim();
  while (
    (result.startsWith('"') && result.endsWith('"')) ||
    (result.startsWith("'") && result.endsWith("'"))
  ) {
    const unwrapped = result.slice(1, -1).trim();
    if (unwrapped === result) break;
    result = unwrapped;
  }
  return result;
}

function normalizePrivateKey(key: string): string {
  let normalized = stripBom(key).trim();
  // Support single- and double-escaped newline literals copied into Vercel env UI
  for (let i = 0; i < 2; i++) {
    if (normalized.includes("\\n") || normalized.includes("\\r")) {
      normalized = normalized.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\\r/g, "\n");
    }
  }
  return normalized.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

function escapeNewlinesInsideJsonStrings(input: string): string {
  let out = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        // skip CR inside strings
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out;
}

function tryParseServiceAccountJson(candidate: string): (ServiceAccount & { private_key?: string; client_email?: string; project_id?: string }) | undefined {
  const attempts: string[] = [
    candidate,
    escapeNewlinesInsideJsonStrings(candidate),
  ];

  for (const rawAttempt of attempts) {
    try {
      let parsed: any = JSON.parse(rawAttempt);
      // Handle double-stringified JSON (e.g. "\"{\\\"type\\\":...}\"")
      if (typeof parsed === "string") {
        parsed = JSON.parse(escapeNewlinesInsideJsonStrings(parsed));
      }
      if (parsed && typeof parsed === "object" && (parsed.private_key || parsed.privateKey) && (parsed.client_email || parsed.clientEmail)) {
        if (typeof parsed.private_key === "string") {
          parsed.private_key = normalizePrivateKey(parsed.private_key);
        }
        if (typeof parsed.privateKey === "string") {
          parsed.privateKey = normalizePrivateKey(parsed.privateKey);
        }
        return parsed;
      }
    } catch {
      // Try next parsing strategy
    }
  }
  return undefined;
}

export function loadServiceAccountFromEnv(env: NodeJS.ProcessEnv = process.env): ServiceAccount | undefined {
  const rawCandidate =
    env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ||
    env.FIREBASE_SERVICE_ACCOUNT?.trim() ||
    env.GOOGLE_APPLICATION_CREDENTIALS_JSON?.trim();

  if (rawCandidate) {
    // 1. Direct JSON first (preserves double-stringified JSON before stripping outer quotes)
    const directRawParsed = tryParseServiceAccountJson(rawCandidate);
    if (directRawParsed) {
      return directRawParsed;
    }

    const cleaned = stripWrappingQuotes(rawCandidate);
    const directCleanedParsed = tryParseServiceAccountJson(cleaned);
    if (directCleanedParsed) {
      return directCleanedParsed;
    }

    // 2. Base64-encoded JSON (strip whitespace/newlines inside base64 payload)
    try {
      const compactB64 = cleaned.replace(/\s+/g, "");
      const decoded = Buffer.from(compactB64, "base64").toString("utf-8").trim();
      const b64Parsed = tryParseServiceAccountJson(decoded) || tryParseServiceAccountJson(stripWrappingQuotes(decoded));
      if (b64Parsed) {
        return b64Parsed;
      }
    } catch {
      // Ignore base64 decode failure
    }

    console.error("[FirebaseAdmin] Variável de Service Account presente, mas não pôde ser interpretada como JSON/Base64 válido.");
  }

  // 3. Separate Vercel-friendly env vars fallback
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = env.FIREBASE_PRIVATE_KEY?.trim();
  if (clientEmail && privateKey) {
    return {
      projectId: env.FIREBASE_PROJECT_ID?.trim() || FIREBASE_PROJECT_ID,
      clientEmail: stripWrappingQuotes(clientEmail),
      privateKey: normalizePrivateKey(stripWrappingQuotes(privateKey)),
    };
  }

  return undefined;
}

export type FirebaseAdminInitStatus = "ok" | "missing_env" | "invalid_format" | "cert_error";

let loadedWithServiceAccount = false;
let adminInitStatus: FirebaseAdminInitStatus = "missing_env";
let adminCredentialSource: string = "none";

function detectCredentialSource(env: NodeJS.ProcessEnv = process.env): string {
  if (env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim()) return "FIREBASE_SERVICE_ACCOUNT_KEY";
  if (env.FIREBASE_SERVICE_ACCOUNT?.trim()) return "FIREBASE_SERVICE_ACCOUNT";
  if (env.GOOGLE_APPLICATION_CREDENTIALS_JSON?.trim()) return "GOOGLE_APPLICATION_CREDENTIALS_JSON";
  if (env.FIREBASE_CLIENT_EMAIL?.trim() && env.FIREBASE_PRIVATE_KEY?.trim()) {
    return "FIREBASE_CLIENT_EMAIL+FIREBASE_PRIVATE_KEY";
  }
  if (env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) return "GOOGLE_APPLICATION_CREDENTIALS";
  return "none";
}

function initFirebaseAdminApp(): App {
  adminCredentialSource = detectCredentialSource();

  if (getApps().length > 0) {
    return getApp();
  }

  const serviceAccount = loadServiceAccountFromEnv();
  if (serviceAccount) {
    try {
      const app = initializeApp({
        credential: cert(serviceAccount),
        projectId: (serviceAccount as any).project_id || serviceAccount.projectId || FIREBASE_PROJECT_ID,
        storageBucket: STORAGE_BUCKET_NAME,
      });
      loadedWithServiceAccount = true;
      adminInitStatus = "ok";
      return app;
    } catch (error) {
      adminInitStatus = "cert_error";
      console.error("[FirebaseAdmin] Credencial de serviço inválida, usando inicialização padrão:", error);
      if (getApps().length > 0) {
        return getApp();
      }
    }
  } else if (
    process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim() ||
    process.env.FIREBASE_SERVICE_ACCOUNT?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS_JSON?.trim() ||
    (process.env.FIREBASE_CLIENT_EMAIL?.trim() && process.env.FIREBASE_PRIVATE_KEY?.trim())
  ) {
    adminInitStatus = "invalid_format";
    console.error("[FirebaseAdmin] Credencial de Service Account detectada no ambiente, mas em formato inválido.");
  } else {
    adminInitStatus = "missing_env";
    console.warn("[FirebaseAdmin] Nenhuma credencial de Service Account configurada (FIREBASE_SERVICE_ACCOUNT_KEY). Rotas que dependem de dbAdmin exigirão credenciais válidas.");
  }

  return initializeApp({
    projectId: FIREBASE_PROJECT_ID,
    storageBucket: STORAGE_BUCKET_NAME,
  });
}

export function isSafeFirestoreDocId(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return false;
  if (trimmed === "." || trimmed === "..") return false;
  if (trimmed.includes("/")) return false;
  if (/^__.*__$/.test(trimmed)) return false;
  return true;
}

export function getFirebaseAdminDiagnosticSummary() {
  return {
    hasAdminCredentials: loadedWithServiceAccount,
    initStatus: adminInitStatus,
    credentialSource: adminCredentialSource,
    projectId: FIREBASE_PROJECT_ID,
    databaseId: FIRESTORE_DATABASE_ID,
    isVercel: Boolean(process.env.VERCEL),
  };
}

export interface ClassifiedFirebaseAdminError {
  code: string;
  httpStatus: 500 | 503;
  retryable: boolean;
  publicMessage: string;
}

/**
 * Classifies server-side Firestore/Admin errors safely without leaking secrets or internals.
 */
export function classifyFirebaseAdminError(
  error: unknown,
  fallbackPublicMessage = "Serviço temporariamente indisponível. Tente novamente em instantes."
): ClassifiedFirebaseAdminError {
  const errObj = (error || {}) as Record<string, any>;
  const rawCode = String(errObj.code ?? "").toUpperCase();
  const rawMsg = String(errObj.message ?? error ?? "");
  const lowerMsg = rawMsg.toLowerCase();

  if (
    lowerMsg.includes("could not load the default credentials") ||
    lowerMsg.includes("invalid_grant") ||
    lowerMsg.includes("private key") ||
    rawCode === "APP/INVALID-CREDENTIAL" ||
    rawCode === "UNAUTHENTICATED" ||
    rawCode === "16"
  ) {
    return {
      code:
        adminInitStatus === "invalid_format"
          ? "FIREBASE_ADMIN_INVALID_FORMAT"
          : adminInitStatus === "cert_error"
            ? "FIREBASE_ADMIN_CERT_ERROR"
            : "FIREBASE_ADMIN_CREDENTIALS_MISSING",
      httpStatus: 503,
      retryable: true,
      publicMessage: fallbackPublicMessage,
    };
  }

  if (rawCode === "PERMISSION_DENIED" || rawCode === "7" || lowerMsg.includes("permission_denied")) {
    return {
      code: "FIRESTORE_PERMISSION_DENIED",
      httpStatus: 503,
      retryable: true,
      publicMessage: fallbackPublicMessage,
    };
  }

  if (
    rawCode === "RESOURCE_EXHAUSTED" ||
    rawCode === "8" ||
    lowerMsg.includes("quota exceeded") ||
    lowerMsg.includes("resource_exhausted")
  ) {
    return {
      code: "FIRESTORE_QUOTA_EXCEEDED",
      httpStatus: 503,
      retryable: true,
      publicMessage: "O sistema atingiu temporariamente o limite de consultas. Tente novamente em instantes.",
    };
  }

  if (
    rawCode === "UNAVAILABLE" ||
    rawCode === "14" ||
    rawCode === "DEADLINE_EXCEEDED" ||
    rawCode === "4" ||
    lowerMsg.includes("deadline exceeded") ||
    lowerMsg.includes("unavailable")
  ) {
    return {
      code: "FIRESTORE_UNAVAILABLE",
      httpStatus: 503,
      retryable: true,
      publicMessage: fallbackPublicMessage,
    };
  }

  if (rawCode === "FAILED_PRECONDITION" || rawCode === "9" || lowerMsg.includes("requires an index")) {
    return {
      code: "FIRESTORE_INDEX_REQUIRED",
      httpStatus: 500,
      retryable: false,
      publicMessage: fallbackPublicMessage,
    };
  }

  return {
    code: "INTERNAL_ERROR",
    httpStatus: 500,
    retryable: true,
    publicMessage: fallbackPublicMessage,
  };
}

const adminApp = initFirebaseAdminApp();

export const hasAdminCredentials = loadedWithServiceAccount;
export const authAdmin = getAuth(adminApp);
export const dbAdmin = getFirestore(adminApp, FIRESTORE_DATABASE_ID);
export const storageAdmin = getStorage(adminApp);
