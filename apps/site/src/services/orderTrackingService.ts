import { buildApiUrl } from "@lapallyra/api-client";
import { buildPublicUrlFromPath, type PublicOrderTrackingView } from "@lapallyra/domain-rules";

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
};
