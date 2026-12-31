import type { AdminSessionPayload, AuthProviderKind } from "@lapallyra/contracts";
import { apiRequest } from "./httpClient.js";

export interface AdminSessionResult extends AdminSessionPayload {
  status: number;
  ok: boolean;
}

export async function exchangeAdminSession(
  externalToken: string,
  provider: AuthProviderKind = "firebase",
  baseUrl?: string
): Promise<AdminSessionResult> {
  try {
    const { status, ok, data } = await apiRequest<AdminSessionPayload>("/api/admin/session", {
      method: "POST",
      baseUrl,
      bearerToken: externalToken,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider }),
    });
    return {
      ...data,
      status,
      ok: ok && Boolean(data?.success),
      provider: data?.provider || provider,
    };
  } catch {
    return {
      status: 0,
      ok: false,
      success: false,
      code: "NETWORK_UNAVAILABLE",
      error: "Não foi possível contatar o servidor de sessão.",
    };
  }
}

export async function refreshAdminSession(
  currentToken: string,
  baseUrl?: string
): Promise<AdminSessionResult> {
  try {
    const { status, ok, data } = await apiRequest<AdminSessionPayload>("/api/admin/session/refresh", {
      method: "POST",
      baseUrl,
      bearerToken: currentToken,
    });
    return {
      ...data,
      status,
      ok: ok && Boolean(data?.success),
    };
  } catch {
    return { status: 0, ok: false, success: false, code: "NETWORK_UNAVAILABLE" };
  }
}

export async function verifyAdminPin(
  currentToken: string,
  pin: string,
  baseUrl?: string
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
    const { status, ok, data } = await apiRequest<Record<string, any>>("/api/admin/verify-pin", {
      method: "POST",
      baseUrl,
      bearerToken: currentToken,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    return {
      ok: ok && Boolean(data?.success),
      status,
      code: typeof data?.code === "string" ? data.code : undefined,
      error: typeof data?.error === "string" ? data.error : undefined,
      token: typeof data?.token === "string" ? data.token : undefined,
      pinVerified: Boolean(data?.pinVerified),
      remainingAttempts:
        typeof data?.remainingAttempts === "number" ? data.remainingAttempts : undefined,
      retryAfterSeconds:
        typeof data?.retryAfterSeconds === "number" ? data.retryAfterSeconds : undefined,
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

export async function revokeAdminSession(
  currentToken: string | null,
  baseUrl?: string
): Promise<void> {
  if (!currentToken) return;
  try {
    await apiRequest("/api/admin/logout", {
      method: "POST",
      baseUrl,
      bearerToken: currentToken,
    });
  } catch {
    // Non-blocking on logout
  }
}
