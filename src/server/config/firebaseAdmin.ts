import { initializeApp, getApps, cert, ServiceAccount } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function loadServiceAccountFromEnv(): ServiceAccount | undefined {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim();
  if (!raw) return undefined;

  try {
    const jsonString = raw.startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf-8");
    return JSON.parse(jsonString) as ServiceAccount;
  } catch (error) {
    console.error("[FirebaseAdmin] Falha ao interpretar FIREBASE_SERVICE_ACCOUNT_KEY:", error);
    return undefined;
  }
}

// Initialize Firebase Admin once (uses explicit service account JSON/base64 when provided, or ADC)
if (getApps().length === 0) {
  const serviceAccount = loadServiceAccountFromEnv();
  if (serviceAccount) {
    initializeApp({
      credential: cert(serviceAccount),
      projectId: "gen-lang-client-0841512066",
    });
  } else {
    initializeApp({
      projectId: "gen-lang-client-0841512066",
    });
  }
}

export const authAdmin = getAuth();
export const dbAdmin = getFirestore("ai-studio-c4cc2b71-da7b-4f2b-a88e-7badffe10d83");
