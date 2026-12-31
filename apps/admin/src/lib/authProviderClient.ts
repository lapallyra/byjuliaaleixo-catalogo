import { buildApiUrl } from "@lapallyra/api-client";
import {
  auth,
  checkRedirectLoginResult,
  login as firebaseGoogleLogin,
  loginWithRedirect as firebaseGoogleRedirectLogin,
  logout as firebaseGoogleLogout,
} from "./firebase";
import type { AdminModule, PermissionAction, StaffRole } from "@lapallyra/contracts";

export type ClientAuthProviderKind = "firebase" | "supabase";

export interface AdminSessionExchangeResult {
  status: number;
  ok: boolean;
  code?: string;
  error?: string;
  token?: string;
  expiresAt?: number;
  role?: StaffRole;
  email?: string;
  name?: string;
  provider?: ClientAuthProviderKind;
  identityMapId?: string | null;
  pinConfigured?: boolean;
  pinVerified?: boolean;
  permissions?: Partial<Record<AdminModule, PermissionAction[]>>;
}

export function getActiveAuthProviderKind(): ClientAuthProviderKind {
  const raw = String(import.meta.env.VITE_AUTH_PROVIDER || "firebase")
    .trim()
    .toLowerCase();
  if (raw === "supabase" && isSupabaseClientConfigured()) {
    return "supabase";
  }
  return "firebase";
}

export function isSupabaseClientConfigured(): boolean {
  return Boolean(
    String(import.meta.env.VITE_SUPABASE_URL || "").trim() &&
      String(import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim()
  );
}

export async function signInWithGoogleProvider(): Promise<unknown> {
  return firebaseGoogleLogin();
}

export async function signInWithGoogleRedirectProvider(): Promise<void> {
  return firebaseGoogleRedirectLogin();
}

export async function checkGoogleRedirectProviderResult(): Promise<unknown> {
  return checkRedirectLoginResult();
}

export async function signOutAuthProvider(): Promise<void> {
  await firebaseGoogleLogout();
}

export async function getCurrentProviderIdToken(forceRefresh = false): Promise<string | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function exchangeAdminSessionWithServer(
  externalToken: string,
  provider: ClientAuthProviderKind = getActiveAuthProviderKind()
): Promise<AdminSessionExchangeResult> {
  try {
    const response = await fetch(buildApiUrl("/api/admin/session"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${externalToken}`,
      },
      body: JSON.stringify({ provider }),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    return {
      status: response.status,
      ok: response.ok && Boolean(data.success),
      code: typeof data.code === "string" ? data.code : undefined,
      error: typeof data.error === "string" ? data.error : undefined,
      token: typeof data.token === "string" ? data.token : undefined,
      expiresAt: typeof data.expiresAt === "number" ? data.expiresAt : undefined,
      role: data.role as StaffRole | undefined,
      email: typeof data.email === "string" ? data.email : undefined,
      name: typeof data.name === "string" ? data.name : undefined,
      provider: (data.provider as ClientAuthProviderKind | undefined) || provider,
      identityMapId: typeof data.identityMapId === "string" ? data.identityMapId : null,
      pinConfigured: Boolean(data.pinConfigured),
      pinVerified: Boolean(data.pinVerified),
      permissions: data.permissions as Partial<Record<AdminModule, PermissionAction[]>> | undefined,
    };
  } catch {
    return {
      status: 0,
      ok: false,
      code: "NETWORK_UNAVAILABLE",
      error: "Não foi possível contatar o servidor de sessão.",
    };
  }
}

export async function refreshAdminSessionWithServer(
  currentToken: string
): Promise<AdminSessionExchangeResult> {
  try {
    const response = await fetch(buildApiUrl("/api/admin/session/refresh"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${currentToken}`,
      },
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    return {
      status: response.status,
      ok: response.ok && Boolean(data.success),
      code: typeof data.code === "string" ? data.code : undefined,
      error: typeof data.error === "string" ? data.error : undefined,
      token: typeof data.token === "string" ? data.token : undefined,
      expiresAt: typeof data.expiresAt === "number" ? data.expiresAt : undefined,
      role: data.role as StaffRole | undefined,
      email: typeof data.email === "string" ? data.email : undefined,
      pinVerified: Boolean(data.pinVerified),
      permissions: data.permissions as Partial<Record<AdminModule, PermissionAction[]>> | undefined,
    };
  } catch {
    return { status: 0, ok: false, code: "NETWORK_UNAVAILABLE" };
  }
}

export async function verifyAdminPinOnServer(
  currentToken: string,
  pin: string
): Promise<{
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  token?: string;
  pinVerified?: boolean;
  remainingAttempts?: number;
  retryAfterSeconds?: number;
}> {
  try {
    const response = await fetch(buildApiUrl("/api/admin/verify-pin"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${currentToken}`,
      },
      body: JSON.stringify({ pin }),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, any>;
    return {
      ok: response.ok && Boolean(data.success),
      status: response.status,
      code: typeof data.code === "string" ? data.code : undefined,
      error: typeof data.error === "string" ? data.error : undefined,
      token: typeof data.token === "string" ? data.token : undefined,
      pinVerified: Boolean(data.pinVerified),
      remainingAttempts:
        typeof data.remainingAttempts === "number" ? data.remainingAttempts : undefined,
      retryAfterSeconds:
        typeof data.retryAfterSeconds === "number" ? data.retryAfterSeconds : undefined,
    };
  } catch {
    return {
      ok: false,
      status: 0,
      code: "NETWORK_UNAVAILABLE",
      error: "Erro de rede ao validar PIN no servidor.",
    };
  }
}

export async function revokeAdminSessionOnServer(currentToken: string | null): Promise<void> {
  if (!currentToken) return;
  try {
    await fetch(buildApiUrl("/api/admin/logout"), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${currentToken}`,
      },
    });
  } catch {
    // Non-blocking on logout
  }
}
