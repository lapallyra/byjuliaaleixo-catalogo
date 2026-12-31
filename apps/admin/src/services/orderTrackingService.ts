import { buildApiUrl } from "@lapallyra/api-client";
import { auth } from "../lib/firebase";
import {
  buildTrackingPath,
  buildTrackingWhatsappUrl,
  type PublicOrderTrackingView,
} from "@lapallyra/domain-rules";
import { buildPublicUrlFromPath } from "@lapallyra/domain-rules";

export interface AdminTrackingLinkResponse {
  success: true;
  orderId: string;
  code: string;
  trackingToken: string;
  trackingPath: string;
  trackingUrl: string;
  whatsappUrl: string;
}

export class OrderTrackingApiError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status: number, retryable = status >= 500 || status === 429 || status === 0 || status === 408) {
    super(message);
    this.name = "OrderTrackingApiError";
    this.status = status;
    this.retryable = retryable;
  }
}

const PUBLIC_FETCH_TIMEOUT_MS = 15_000;

export function buildPublicTrackingUrlFromPath(path: string, fallbackUrl?: string): string {
  return buildPublicUrlFromPath(path, fallbackUrl);
}

async function resolveAdminBearerToken(
  adminToken?: string | null,
  forceRefresh = false
): Promise<string | null> {
  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      const fresh = await currentUser.getIdToken(forceRefresh);
      if (fresh && fresh.trim()) return fresh.trim();
    }
  } catch {
    // fallback below
  }
  if (adminToken && adminToken.trim()) {
    return adminToken.trim();
  }
  return null;
}

export const orderTrackingService = {
  async fetchPublicTracking(
    code: string,
    token: string,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<PublicOrderTrackingView> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const cleanToken = encodeURIComponent(String(token || "").trim().toLowerCase());
    const timeoutMs = options?.timeoutMs ?? PUBLIC_FETCH_TIMEOUT_MS;

    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => controller.abort();
    if (options?.signal) {
      if (options.signal.aborted) {
        controller.abort();
      } else {
        options.signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }
    const timeoutId = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const res = await fetch(buildApiUrl(`/api/public/tracking/${cleanCode}?t=${cleanToken}`), {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success || !payload?.tracking) {
        const isRetryable =
          typeof payload?.retryable === "boolean"
            ? payload.retryable
            : res.status >= 500 || res.status === 429 || res.status === 408;
        const fallbackMsg =
          res.status >= 500
            ? "Não foi possível consultar o acompanhamento agora. Tente novamente em instantes."
            : "Link de acompanhamento inválido ou indisponível.";
        throw new OrderTrackingApiError(
          payload?.error || fallbackMsg,
          res.status,
          isRetryable
        );
      }
      return payload.tracking as PublicOrderTrackingView;
    } catch (err: any) {
      if (err instanceof OrderTrackingApiError) throw err;
      if (timedOut) {
        throw new OrderTrackingApiError(
          "O carregamento demorou mais que o esperado. Verifique sua conexão e tente novamente.",
          408,
          true
        );
      }
      if (err?.name === "AbortError") {
        throw err;
      }
      throw new OrderTrackingApiError(
        "Não foi possível conectar ao servidor agora. Verifique sua internet e tente novamente.",
        0,
        true
      );
    } finally {
      globalThis.clearTimeout(timeoutId);
      if (options?.signal) {
        options.signal.removeEventListener("abort", onExternalAbort);
      }
    }
  },

  async ensureAdminTrackingLink(
    orderIdOrCode: string,
    contactPhone?: string,
    adminToken?: string | null
  ): Promise<AdminTrackingLinkResponse> {
    let token = await resolveAdminBearerToken(adminToken, false);
    if (!token) {
      throw new OrderTrackingApiError(
        "Sessão administrativa expirada. Faça login novamente para gerar o link.",
        401
      );
    }

    const doRequest = (bearer: string) =>
      fetch(buildApiUrl(`/api/admin/orders/${encodeURIComponent(orderIdOrCode)}/tracking-link`), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bearer}`,
        },
      });

    let res = await doRequest(token);
    if (res.status === 401 && auth.currentUser) {
      const refreshed = await resolveAdminBearerToken(null, true);
      if (refreshed && refreshed !== token) {
        token = refreshed;
        res = await doRequest(token);
      }
    }

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success || !payload?.trackingPath) {
      throw new OrderTrackingApiError(
        payload?.error || "Não foi possível gerar o link de acompanhamento.",
        res.status
      );
    }

    const resolvedUrl = buildPublicTrackingUrlFromPath(payload.trackingPath, payload.trackingUrl);
    return {
      ...payload,
      trackingUrl: resolvedUrl,
      whatsappUrl: buildTrackingWhatsappUrl(payload.code, resolvedUrl, contactPhone),
    };
  },

  buildLocalLinksFromOrder(
    code: string,
    trackingToken: string,
    contactPhone?: string
  ): { trackingPath: string; trackingUrl: string; whatsappUrl: string } {
    const trackingPath = buildTrackingPath(code, trackingToken);
    const trackingUrl = buildPublicTrackingUrlFromPath(trackingPath);
    const whatsappUrl = buildTrackingWhatsappUrl(code, trackingUrl, contactPhone);
    return { trackingPath, trackingUrl, whatsappUrl };
  },
};
