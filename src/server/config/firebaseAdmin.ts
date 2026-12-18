import { initializeApp, getApps, getApp, cert, type ServiceAccount, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const FIREBASE_PROJECT_ID = "gen-lang-client-0841512066";
const FIRESTORE_DATABASE_ID = "ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83";

function stripWrappingQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
}

function loadServiceAccountFromEnv(): ServiceAccount | undefined {
  const rawEnv = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  if (!rawEnv) return undefined;

  try {
    const raw = stripWrappingQuotes(rawEnv);
    const jsonString = raw.startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf-8");
    const parsed = JSON.parse(jsonString) as ServiceAccount & { private_key?: string };

    if (parsed && typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }

    return parsed;
  } catch (error) {
    console.error("[FirebaseAdmin] Falha ao interpretar FIREBASE_SERVICE_ACCOUNT_KEY:", error);
    return undefined;
  }
}

function initFirebaseAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  const serviceAccount = loadServiceAccountFromEnv();
  if (serviceAccount) {
    try {
      return initializeApp({
        credential: cert(serviceAccount),
        projectId: (serviceAccount as any).project_id || FIREBASE_PROJECT_ID,
      });
    } catch (error) {
      console.error("[FirebaseAdmin] Credencial de serviço inválida, usando inicialização padrão:", error);
      if (getApps().length > 0) {
        return getApp();
      }
    }
  }

  return initializeApp({
    projectId: FIREBASE_PROJECT_ID,
  });
}

const adminApp = initFirebaseAdminApp();

export const authAdmin = getAuth(adminApp);
export const dbAdmin = getFirestore(adminApp, FIRESTORE_DATABASE_ID);
