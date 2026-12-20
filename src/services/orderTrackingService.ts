import { auth } from "../lib/firebase";
import {
  buildTrackingPath,
  buildTrackingWhatsappUrl,
  type PublicOrderTrackingView,
} from "../utils/orderTracking";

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
  constructor(message: string, status: number) {
    super(message);
    this.name = "OrderTrackingApiError";
    this.status = status;
  }
}

export function buildPublicTrackingUrlFromPath(path: string, fallbackUrl?: string): string {
  if (typeof window === "undefined") {
    return fallbackUrl || `https://byjuliaaleixo.online${path}`;
  }
  const { hostname, protocol, origin } = window.location;
  if (hostname === "admin.byjuliaaleixo.online") {
    return `https://byjuliaaleixo.online${path}`;
  }
  if (hostname.startsWith("admin.")) {
    return `${protocol}//${hostname.replace(/^admin\./, "")}${path}`;
  }
  return `${origin}${path}`;
}

async function resolveAdminBearerToken(adminToken?: string | null): Promise<string | null> {
  if (adminToken && adminToken.trim()) {
    return adminToken.trim();
  }
  try {
    const currentUser = auth.currentUser;
    if (currentUser) {
      return await currentUser.getIdToken();
    }
  } catch {
    // ignore
  }
  return null;
}

export const orderTrackingService = {
  async fetchPublicTracking(code: string, token: string): Promise<PublicOrderTrackingView> {
    const cleanCode = encodeURIComponent(String(code || "").trim().toUpperCase());
    const cleanToken = encodeURIComponent(String(token || "").trim().toLowerCase());
    const res = await fetch(`/api/public/tracking/${cleanCode}?t=${cleanToken}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success || !payload?.tracking) {
      throw new OrderTrackingApiError(
        payload?.error || "Link de acompanhamento inválido ou indisponível.",
        res.status
      );
    }
    return payload.tracking as PublicOrderTrackingView;
  },

  async ensureAdminTrackingLink(
    orderIdOrCode: string,
    contactPhone?: string,
    adminToken?: string | null
  ): Promise<AdminTrackingLinkResponse> {
    const token = await resolveAdminBearerToken(adminToken);
    if (!token) {
      throw new OrderTrackingApiError(
        "Sessão administrativa expirada. Faça login novamente para gerar o link.",
        401
      );
    }

    const res = await fetch(
      `/api/admin/orders/${encodeURIComponent(orderIdOrCode)}/tracking-link`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      }
    );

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
