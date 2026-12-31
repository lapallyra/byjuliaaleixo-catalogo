import { buildApiUrl } from "@lapallyra/api-client";
import { getAdminAuthHeaders } from "../utils/adminAuthHeader";

export type OrderPixStatusCode =
  | "pending"
  | "approved"
  | "expired"
  | "rejected"
  | "cancelled"
  | "in_process"
  | "validation_rejected"
  | "unavailable"
  | "none";

export interface OrderPixChargeResult {
  success: boolean;
  available: boolean;
  reused?: boolean;
  alreadyPaid?: boolean;
  qrCode?: string;
  amount?: number;
  pendingBalanceAmount?: number;
  expiresAt?: string;
  paymentId?: string;
  pixStatus?: OrderPixStatusCode | string;
  paymentPhase?: "full" | "remaining" | string;
  externalReference?: string;
  reason?: string;
  error?: string;
  code?: string;
}

export interface OrderPixAuthContext {
  orderId: string;
  isAdmin?: boolean;
  checkoutToken?: string | null;
  reviewToken?: string | null;
  remainingSlug?: string | null;
  forceRenew?: boolean;
  authHeaders?: Record<string, string>;
}

async function buildRequestHeaders(ctx: OrderPixAuthContext): Promise<Record<string, string>> {
  const baseHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (ctx.authHeaders) {
    Object.assign(baseHeaders, ctx.authHeaders);
  } else if (ctx.isAdmin) {
    const adminHeaders = await getAdminAuthHeaders(false);
    Object.assign(baseHeaders, adminHeaders);
  }
  if (ctx.checkoutToken) {
    baseHeaders["X-Checkout-Token"] = ctx.checkoutToken;
  }
  if (ctx.reviewToken) {
    baseHeaders["X-Review-Token"] = ctx.reviewToken;
  }
  return baseHeaders;
}

export async function requestOrderPixCharge(
  ctx: OrderPixAuthContext
): Promise<OrderPixChargeResult> {
  const headers = await buildRequestHeaders(ctx);
  const response = await fetch(buildApiUrl("/api/payment/order-pix"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      orderId: ctx.orderId,
      ...(ctx.checkoutToken ? { checkoutToken: ctx.checkoutToken } : {}),
      ...(ctx.reviewToken ? { reviewToken: ctx.reviewToken } : {}),
      ...(ctx.remainingSlug ? { remainingSlug: ctx.remainingSlug } : {}),
      ...(ctx.forceRenew ? { forceRenew: true } : {}),
    }),
  });

  const data = (await response.json().catch(() => null)) as OrderPixChargeResult | null;
  if (!response.ok) {
    return {
      success: false,
      available: false,
      error: data?.error || "Não foi possível gerar a cobrança PIX.",
      reason: data?.reason || "http_error",
    };
  }

  return (
    data || {
      success: false,
      available: false,
      reason: "invalid_response",
      error: "Resposta inválida do servidor.",
    }
  );
}

export async function checkOrderPixPaymentStatus(
  ctx: Omit<OrderPixAuthContext, "forceRenew">
): Promise<OrderPixChargeResult> {
  const headers = await buildRequestHeaders(ctx);
  const response = await fetch(buildApiUrl("/api/payment/order-pix/status"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      orderId: ctx.orderId,
      ...(ctx.checkoutToken ? { checkoutToken: ctx.checkoutToken } : {}),
      ...(ctx.reviewToken ? { reviewToken: ctx.reviewToken } : {}),
      ...(ctx.remainingSlug ? { remainingSlug: ctx.remainingSlug } : {}),
    }),
  });

  const data = (await response.json().catch(() => null)) as OrderPixChargeResult | null;
  if (!response.ok) {
    return {
      success: false,
      available: false,
      error: data?.error || "Não foi possível verificar o status do pagamento PIX.",
    };
  }

  return {
    success: Boolean(data?.success),
    available: Boolean(data?.available ?? data?.qrCode),
    alreadyPaid: Boolean(data?.alreadyPaid),
    qrCode: data?.qrCode,
    amount: data?.amount,
    expiresAt: data?.expiresAt,
    paymentId: data?.paymentId,
    pixStatus: data?.pixStatus || "none",
    code: data?.code,
    error: data?.error,
  };
}

export function resolvePixStatusLabelPT(rawStatus?: string | null): {
  label: string;
  tone: "pending" | "approved" | "expired" | "error";
} {
  const norm = String(rawStatus || "").toLowerCase().trim();
  if (norm === "approved" || norm === "paid") {
    return { label: "Pagamento confirmado", tone: "approved" };
  }
  if (norm === "expired") {
    return { label: "PIX expirado", tone: "expired" };
  }
  if (norm === "cancelled") {
    return { label: "Cobrança cancelada", tone: "expired" };
  }
  if (norm === "rejected") {
    return { label: "Pagamento recusado", tone: "error" };
  }
  if (norm === "validation_rejected") {
    return { label: "Divergência na validação", tone: "error" };
  }
  if (norm === "in_process") {
    return { label: "Em análise", tone: "pending" };
  }
  return { label: "Aguardando pagamento", tone: "pending" };
}

export function formatPixExpirationBR(rawIso?: string | null): string {
  if (!rawIso) return "—";
  const ms = Date.parse(String(rawIso));
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms)
    .toLocaleString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
    .replace(",", "");
}
