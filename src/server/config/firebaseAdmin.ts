import { initializeApp, getApps, getApp, cert, type ServiceAccount, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";

const FIREBASE_PROJECT_ID = "gen-lang-client-0841512066";
const FIRESTORE_DATABASE_ID = "ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83";
export const STORAGE_BUCKET_NAME =
  process.env.FIREBASE_STORAGE_BUCKET?.trim() || "gen-lang-client-0841512066.firebasestorage.app";

function stripWrappingQuotes(value: string): string {
  let result = value.trim();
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
  return key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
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

let loadedWithServiceAccount = false;

function initFirebaseAdminApp(): App {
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
      return app;
    } catch (error) {
      console.error("[FirebaseAdmin] Credencial de serviço inválida, usando inicialização padrão:", error);
      if (getApps().length > 0) {
        return getApp();
      }
    }
  } else {
    console.warn("[FirebaseAdmin] Nenhuma credencial de Service Account configurada (FIREBASE_SERVICE_ACCOUNT_KEY). Rotas que dependem de dbAdmin exigirão credenciais válidas.");
  }

  return initializeApp({
    projectId: FIREBASE_PROJECT_ID,
    storageBucket: STORAGE_BUCKET_NAME,
  });
}

const adminApp = initFirebaseAdminApp();

export const hasAdminCredentials = loadedWithServiceAccount;
export const authAdmin = getAuth(adminApp);
export const dbAdmin = getFirestore(adminApp, FIRESTORE_DATABASE_ID);
export const storageAdmin = getStorage(adminApp);
