import { buildApiUrl } from "@lapallyra/api-client";
import { auth } from "../lib/firebase";
import { buildPublicUrlFromPath } from "@lapallyra/domain-rules";
import {
  buildOrderReviewPath,
  buildOrderReviewWhatsappMessage,
  buildOrderReviewWhatsappUrl,
} from "@lapallyra/domain-rules";
import type {
  CheckoutAddon,
  PendingOrderBalanceItem,
  Product,
  SelectedOrderAddon,
  SelectedVariationSnapshot,
  ServicePersonalizationGroup,
} from "@lapallyra/contracts";

export interface AdminOrderReviewLinkResponse {
  success: true;
  orderId: string;
  code: string;
  reviewToken: string;
  reviewPath: string;
  reviewUrl: string;
  whatsappMessage: string;
  whatsappUrl: string;
}

export interface PublicOrderReviewItem {
  id: string;
  productId: string;
  product_name: string;
  type?: Product["type"];
  image?: string;
  quantity: number;
  baseUnitPrice: number;
  current_price: number;
  addonsTotal: number;
  totalItem: number;
  selectedVariation?: string;
  selectedVariations?: Record<string, string>;
  selectedVariationDetails?: SelectedVariationSnapshot[];
  variationKey?: string;
  selectedAddons: SelectedOrderAddon[];
  personalizationList: string[];
  personalizationValues: Record<string, string>;
  observations?: string;
  appliedWholesaleTierLabel?: string;
  isCustomerSuppliedService?: boolean;
  customerSuppliedProductName?: string;
  customerSuppliedProductDescription?: string;
  servicePersonalizationGroups?: ServicePersonalizationGroup[];
}

export interface PublicOrderReviewData {
  order: {
    id: string;
    code: string;
    status: string;
    approvalStatus: string;
    currentVersion: number;
    customerConfirmedAt?: string;
    customerName: string;
    customerCpfCnpj: string;
    contact: string;
    customerEmail: string;
    deliveryType: "delivery" | "retirada" | "shipping";
    address: string;
    customerCep: string;
    customerNumber: string;
    customerComplement: string;
    customerNeighborhood: string;
    customerCity: string;
    customerState: string;
    retiradaDate: string;
    retiradaTime: string;
    deliveryDate: string;
    estimatedProductionDays: number | null;
    productionLeadTimeLabel: string;
    productionLeadTimePending: boolean;
    observations: string;
    customizationName: string;
    customizationTheme: string;
    customizationColors: string;
    customizationArtText: string;
    customizationEventDate: string;
    customizationNotes: string;
    items: PublicOrderReviewItem[];
    subtotal: number;
    shippingCost: number;
    pickupFee: number;
    pickupHolidayName: string;
    discount: number;
    total: number;
    paidAmount: number;
    remainingValue: number;
    paymentStatus: string;
    isFinanciallyLocked: boolean;
    requiresPayment: boolean;
    pendingBalanceAmount: number;
    pendingBalanceOrders: PendingOrderBalanceItem[];
    consolidatedTotal: number;
    trackingPath: string;
  };
  catalogProducts: Record<string, any>;
  availableAddons: Array<{
    id: string;
    name: string;
    description: string;
    price: number;
    chargeMode: CheckoutAddon["chargeMode"];
  }>;
  store: {
    storeName: string;
    storeLogo: string;
    storeCity: string;
    storeState: string;
    storeAddress: string;
    storeWhatsapp: string;
    deliveryFee: number;
  };
}

export class OrderReviewApiError extends Error {
  status: number;
  code?: string;
  fieldErrors?: Record<string, string>;
  retryable: boolean;

  constructor(
    message: string,
    status: number,
    code?: string,
    fieldErrors?: Record<string, string>,
    retryable = status >= 500 || status === 429 || status === 0 || status === 408
  ) {
    super(message);
    this.name = "OrderReviewApiError";
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.retryable = retryable;
  }
}

const PUBLIC_REVIEW_FETCH_TIMEOUT_MS = 15_000;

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

export const orderReviewService = {
  async ensureAdminReviewLink(
    orderIdOrCode: string,
    customerName?: string,
    contactPhone?: string,
    adminToken?: string | null
  ): Promise<AdminOrderReviewLinkResponse> {
    let token = await resolveAdminBearerToken(adminToken, false);
    if (!token) {
      throw new OrderReviewApiError(
        "Sessão administrativa expirada. Faça login novamente para gerar o link do pedido.",
        401,
        "UNAUTHORIZED"
      );
    }

    const doRequest = (bearer: string) =>
      fetch(buildApiUrl(`/api/admin/orders/${encodeURIComponent(orderIdOrCode)}/review-link`), {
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
    if (!res.ok || !payload?.success || !payload?.reviewPath) {
      throw new OrderReviewApiError(
        payload?.error || "Não foi possível gerar o link de conferência do pedido.",
        res.status,
        payload?.code
      );
    }

    const resolvedUrl = buildPublicUrlFromPath(payload.reviewPath, payload.reviewUrl);
    const resolvedName = customerName || "";
    const whatsappMessage = buildOrderReviewWhatsappMessage(payload.code, resolvedName, resolvedUrl);
    const whatsappUrl = buildOrderReviewWhatsappUrl(
      payload.code,
      resolvedName,
      resolvedUrl,
      contactPhone
    );

    return {
      ...payload,
      reviewUrl: resolvedUrl,
      whatsappMessage,
      whatsappUrl,
    };
  },

  buildLocalReviewLinksFromOrder(
    code: string,
    reviewToken: string,
    customerName?: string,
    contactPhone?: string
  ): { reviewPath: string; reviewUrl: string; whatsappMessage: string; whatsappUrl: string } {
    const reviewPath = buildOrderReviewPath(code, reviewToken);
    const reviewUrl = buildPublicUrlFromPath(reviewPath);
    const whatsappMessage = buildOrderReviewWhatsappMessage(code, customerName || "", reviewUrl);
    const whatsappUrl = buildOrderReviewWhatsappUrl(code, customerName || "", reviewUrl, contactPhone);
    return { reviewPath, reviewUrl, whatsappMessage, whatsappUrl };
  },

  async fetchPublicReview(
    code: string,
    token: string,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<PublicOrderReviewData> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const cleanToken = encodeURIComponent(String(token || "").trim().toLowerCase());
    const timeoutMs = options?.timeoutMs ?? PUBLIC_REVIEW_FETCH_TIMEOUT_MS;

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
      const res = await fetch(buildApiUrl(`/api/public/order-review/${cleanCode}?t=${cleanToken}`), {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success || !payload?.order) {
        const isRetryable =
          typeof payload?.retryable === "boolean"
            ? payload.retryable
            : res.status >= 500 || res.status === 429 || res.status === 408;
        const fallbackMsg =
          res.status >= 500
            ? "Não foi possível carregar o resumo do pedido agora. Tente novamente em instantes."
            : "Link de conferência inválido ou indisponível.";
        throw new OrderReviewApiError(
          payload?.error || fallbackMsg,
          res.status,
          payload?.code,
          undefined,
          isRetryable
        );
      }
      return payload as PublicOrderReviewData;
    } catch (err: any) {
      if (err instanceof OrderReviewApiError) throw err;
      if (timedOut) {
        throw new OrderReviewApiError(
          "O carregamento demorou mais que o esperado. Verifique sua conexão e tente novamente.",
          408,
          "TIMEOUT",
          undefined,
          true
        );
      }
      if (err?.name === "AbortError") {
        throw err;
      }
      throw new OrderReviewApiError(
        "Não foi possível conectar ao servidor agora. Verifique sua internet e tente novamente.",
        0,
        "NETWORK_ERROR",
        undefined,
        true
      );
    } finally {
      globalThis.clearTimeout(timeoutId);
      if (options?.signal) {
        options.signal.removeEventListener("abort", onExternalAbort);
      }
    }
  },

  async savePublicReviewChanges(
    code: string,
    token: string,
    body: Record<string, any>
  ): Promise<PublicOrderReviewData & { message: string; changesRecorded: number }> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const cleanToken = encodeURIComponent(String(token || "").trim().toLowerCase());
    const res = await fetch(buildApiUrl(`/api/public/order-review/${cleanCode}/update?t=${cleanToken}`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) {
      throw new OrderReviewApiError(
        payload?.error || "Não foi possível salvar as alterações.",
        res.status,
        payload?.code,
        payload?.errors
      );
    }
    return payload;
  },

  async confirmPublicReview(
    code: string,
    token: string,
    body: Record<string, any>
  ): Promise<PublicOrderReviewData & { message: string; changesRecorded: number }> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const cleanToken = encodeURIComponent(String(token || "").trim().toLowerCase());
    const res = await fetch(buildApiUrl(`/api/public/order-review/${cleanCode}/confirm?t=${cleanToken}`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) {
      throw new OrderReviewApiError(
        payload?.error || "Não foi possível confirmar o pedido.",
        res.status,
        payload?.code,
        payload?.errors
      );
    }
    return payload;
  },

  async createFullMercadoPagoPreference(
    orderId: string,
    reviewToken?: string
  ): Promise<{ initPoint: string; amount: number }> {
    const cleanReviewToken = String(reviewToken || "").trim().toLowerCase();
    const res = await fetch(buildApiUrl("/api/payment/create-preference"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(cleanReviewToken ? { "X-Review-Token": cleanReviewToken } : {}),
      },
      body: JSON.stringify({
        orderId,
        paymentPhase: "initial",
        paymentModality: "full",
        forceNewPreference: true,
        ...(cleanReviewToken ? { reviewToken: cleanReviewToken } : {}),
      }),
    });
    const payload = await res.json().catch(() => null);
    const resolvedInitPoint = payload?.initPoint || payload?.init_point;
    if (!res.ok || !payload?.success || !resolvedInitPoint) {
      throw new OrderReviewApiError(
        payload?.error || "Não foi possível gerar o link de pagamento no Mercado Pago.",
        res.status
      );
    }
    return {
      initPoint: String(resolvedInitPoint),
      amount: Number(payload.chargeAmount ?? payload.amount ?? 0),
    };
  },
};
