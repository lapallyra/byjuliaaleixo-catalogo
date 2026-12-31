import React, { useEffect, useState, useCallback } from "react";
import QRCode from "qrcode";
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  QrCode,
  RefreshCw,
  AlertCircle,
} from "lucide-react";
import { formatCurrency } from "@lapallyra/domain-rules";
import {
  checkOrderPixPaymentStatus,
  formatPixExpirationBR,
  requestOrderPixCharge,
  resolvePixStatusLabelPT,
  type OrderPixChargeResult,
} from "../services/orderPixService";

export interface OrderPixPaymentPanelProps {
  orderId: string;
  orderCode?: string;
  isAdmin?: boolean;
  checkoutToken?: string | null;
  reviewToken?: string | null;
  remainingSlug?: string | null;
  initialCharge?: OrderPixChargeResult | null;
  autoPoll?: boolean;
  onPaymentApproved?: (charge: OrderPixChargeResult) => void;
  onChargeUpdated?: (charge: OrderPixChargeResult) => void;
  onUnavailable?: (reason: string) => void;
  compact?: boolean;
}

function formatRemainingCountdown(expiresAtIso: string | undefined, nowMs: number): {
  label: string;
  expired: boolean;
} {
  if (!expiresAtIso) return { label: "—", expired: false };
  const targetMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(targetMs)) return { label: "—", expired: false };
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return { label: "Expirado", expired: true };

  const totalSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return {
      label: `${hours}h ${String(mins).padStart(2, "0")}m`,
      expired: false,
    };
  }
  return {
    label: `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`,
    expired: false,
  };
}

export const OrderPixPaymentPanel: React.FC<OrderPixPaymentPanelProps> = ({
  orderId,
  orderCode,
  isAdmin = false,
  checkoutToken,
  reviewToken,
  remainingSlug,
  initialCharge = null,
  autoPoll = false,
  onPaymentApproved,
  onChargeUpdated,
  onUnavailable,
  compact = false,
}) => {
  const [charge, setCharge] = useState<OrderPixChargeResult | null>(initialCharge);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(!initialCharge);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const loadOrRenewCharge = useCallback(
    async (forceRenew = false) => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const res = await requestOrderPixCharge({
          orderId,
          isAdmin,
          checkoutToken,
          reviewToken,
          remainingSlug,
          forceRenew,
        });
        setCharge(res);
        onChargeUpdated?.(res);

        if (res.alreadyPaid || res.pixStatus === "approved") {
          onPaymentApproved?.(res);
          return;
        }

        if (!res.available) {
          onUnavailable?.(res.reason || "unavailable");
          if (res.reason === "mp_not_configured") {
            setErrorMsg(
              "A integração automática com o Mercado Pago ainda não está configurada neste servidor. Utilize o PIX estático manual, se disponível."
            );
          } else if (res.reason === "order_cancelled") {
            setErrorMsg("Este pedido está cancelado e não aceita cobrança PIX.");
          } else if (res.reason === "investment_order") {
            setErrorMsg("Pedidos de investimento não geram cobrança PIX.");
          } else if (res.reason === "quote_order") {
            setErrorMsg("Orçamentos não geram cobrança PIX até virarem pedido.");
          } else if (res.error) {
            setErrorMsg(res.error);
          } else {
            setErrorMsg("Não foi possível gerar o QR Code PIX no momento.");
          }
        }
      } catch (err: any) {
        setErrorMsg(err?.message || "Erro ao conectar com o servidor para gerar o PIX.");
      } finally {
        setIsLoading(false);
      }
    },
    [orderId, isAdmin, checkoutToken, reviewToken, remainingSlug, onChargeUpdated, onPaymentApproved, onUnavailable]
  );

  useEffect(() => {
    if (!initialCharge) {
      void loadOrRenewCharge(false);
    }
  }, [initialCharge, loadOrRenewCharge]);

  useEffect(() => {
    if (initialCharge) {
      setCharge(initialCharge);
    }
  }, [initialCharge]);

  // Generate crisp local PNG QR Code from EMV BR Code payload
  useEffect(() => {
    let active = true;
    const rawQr = String(charge?.qrCode || "").trim();
    if (!rawQr || charge?.pixStatus === "approved" || charge?.pixStatus === "expired") {
      setQrDataUrl("");
      return;
    }

    QRCode.toDataURL(rawQr, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0F2C59",
        light: "#FFFFFF",
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl("");
      });

    return () => {
      active = false;
    };
  }, [charge?.qrCode, charge?.pixStatus]);

  // Live 1s countdown clock while pending
  useEffect(() => {
    if (charge?.pixStatus !== "pending" || !charge?.expiresAt) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [charge?.pixStatus, charge?.expiresAt]);

  const handleCheckStatus = useCallback(
    async (silent = false) => {
      if (!orderId || isChecking) return;
      if (!silent) setIsChecking(true);
      setErrorMsg(null);
      try {
        const res = await checkOrderPixPaymentStatus({
          orderId,
          isAdmin,
          checkoutToken,
          reviewToken,
          remainingSlug,
        });
        setCharge((prev) => {
          const next: OrderPixChargeResult = {
            ...(prev || {}),
            ...res,
            qrCode: res.qrCode ?? prev?.qrCode,
            amount: res.amount ?? prev?.amount,
            expiresAt: res.expiresAt ?? prev?.expiresAt,
            paymentId: res.paymentId ?? prev?.paymentId,
          };
          onChargeUpdated?.(next);
          return next;
        });

        if (res.alreadyPaid || res.pixStatus === "approved") {
          onPaymentApproved?.(res);
        } else if (!res.success && res.error && !silent) {
          setErrorMsg(res.error);
        }
      } catch (err: any) {
        if (!silent) {
          setErrorMsg(err?.message || "Falha ao verificar status do pagamento.");
        }
      } finally {
        if (!silent) setIsChecking(false);
      }
    },
    [orderId, isAdmin, checkoutToken, reviewToken, remainingSlug, isChecking, onChargeUpdated, onPaymentApproved]
  );

  // Automatic polling on checkout while payment is pending
  useEffect(() => {
    if (!autoPoll || !charge?.available || charge?.pixStatus !== "pending") return;
    const interval = window.setInterval(() => {
      void handleCheckStatus(true);
    }, 8000);
    return () => window.clearInterval(interval);
  }, [autoPoll, charge?.available, charge?.pixStatus, handleCheckStatus]);

  const handleCopyCode = async () => {
    const code = String(charge?.qrCode || "").trim();
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setErrorMsg("Não foi possível copiar automaticamente. Selecione e copie o código manualmente.");
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#FAF8F5] p-5 flex items-center justify-center gap-2.5 text-sm text-[#0F2C59]">
        <Loader2 size={18} className="animate-spin text-[#A88334]" />
        <span>Gerando QR Code PIX individual no Mercado Pago...</span>
      </div>
    );
  }

  const countdown = formatRemainingCountdown(charge?.expiresAt, nowMs);
  const effectiveStatus =
    charge?.alreadyPaid || charge?.pixStatus === "approved"
      ? "approved"
      : countdown.expired && charge?.pixStatus === "pending"
        ? "expired"
        : String(charge?.pixStatus || "pending");
  const statusInfo = resolvePixStatusLabelPT(effectiveStatus);

  const badgeToneClass =
    statusInfo.tone === "approved"
      ? "bg-emerald-50 text-emerald-800 border-emerald-200"
      : statusInfo.tone === "expired"
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : statusInfo.tone === "error"
          ? "bg-rose-50 text-rose-800 border-rose-200"
          : "bg-[#0F2C59]/8 text-[#0F2C59] border-[#0F2C59]/20";

  if (effectiveStatus === "approved") {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/90 p-5 text-center space-y-2">
        <CheckCircle2 size={32} className="mx-auto text-emerald-600" />
        <p className="text-sm font-bold text-emerald-900">Pagamento PIX confirmado!</p>
        {typeof charge?.amount === "number" && charge.amount > 0 && (
          <p className="text-xs text-emerald-800">
            Valor quitado: <strong>{formatCurrency(charge.amount)}</strong>
            {charge?.paymentId ? ` • Transação #${charge.paymentId}` : ""}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-[#D4AF37]/35 bg-[#FAF8F5] shadow-[0_10px_28px_-14px_rgba(15,44,89,0.28)] ${
        compact ? "p-3.5 space-y-3" : "p-4 sm:p-5 space-y-4"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0F2C59] text-[#D4AF37] flex items-center justify-center shrink-0">
            <QrCode size={18} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-[#0F2C59] leading-tight truncate">
              PIX Individual {orderCode ? `• Pedido #${orderCode}` : ""}
            </p>
            <p className="text-[11px] text-[#64748B]">Mercado Pago oficial</p>
          </div>
        </div>
        <span
          className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap ${badgeToneClass}`}
        >
          {statusInfo.label}
        </span>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 flex items-start gap-2 text-[12px] text-amber-900">
          <AlertCircle size={16} className="shrink-0 mt-0.5 text-amber-700" />
          <span>{errorMsg}</span>
        </div>
      )}

      {charge?.available && (
        <>
          <div
            className={`grid gap-4 items-center ${
              compact ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-[190px_1fr]"
            }`}
          >
            {/* QR Code */}
            <div className="flex flex-col items-center justify-center gap-2">
              {qrDataUrl && effectiveStatus === "pending" ? (
                <div className="p-2.5 bg-white rounded-xl border border-[#D4AF37]/30 shadow-sm">
                  <img
                    src={qrDataUrl}
                    alt={`QR Code PIX do pedido ${orderCode || orderId}`}
                    className={compact ? "w-40 h-40 object-contain" : "w-44 h-44 object-contain"}
                  />
                </div>
              ) : (
                <div className="w-40 h-40 rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-center p-3 text-[11px] text-slate-500 gap-1.5">
                  <QrCode size={28} className="text-slate-400" />
                  <span>
                    {effectiveStatus === "expired"
                      ? "QR Code expirado"
                      : "QR Code indisponível"}
                  </span>
                </div>
              )}
            </div>

            {/* Amount, expiration, copy-paste */}
            <div className="space-y-3 min-w-0">
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-white border border-[#D4AF37]/25 px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Valor da cobrança
                  </span>
                  <span className="text-[16px] font-bold text-[#0F2C59] tabular-nums">
                    {formatCurrency(Number(charge.amount || 0))}
                  </span>
                </div>
                <div className="rounded-xl bg-white border border-[#D4AF37]/25 px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Validade
                  </span>
                  <span className="text-[12px] font-semibold text-[#1B2537] flex items-center gap-1">
                    <Clock size={12} className="text-[#A88334] shrink-0" />
                    <span className="truncate">{formatPixExpirationBR(charge.expiresAt)}</span>
                  </span>
                  {effectiveStatus === "pending" && countdown.label !== "—" && (
                    <span className="block text-[10px] text-[#A88334] font-semibold">
                      Expira em {countdown.label}
                    </span>
                  )}
                </div>
              </div>

              {charge.qrCode && effectiveStatus === "pending" && (
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-[#0F2C59]">
                    PIX Copia e Cola
                  </span>
                  <div className="flex items-stretch gap-2">
                    <input
                      type="text"
                      readOnly
                      value={charge.qrCode}
                      aria-label="Código PIX Copia e Cola"
                      className="flex-1 min-w-0 h-[38px] px-2.5 rounded-lg bg-white border border-slate-200 text-[11px] font-mono text-[#1B2537] outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCopyCode}
                      className="h-[38px] px-3 rounded-lg bg-[#0F2C59] hover:bg-[#163B75] text-white text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    >
                      {copied ? <Check size={15} /> : <Copy size={15} />}
                      <span>{copied ? "Copiado!" : "Copiar"}</span>
                    </button>
                  </div>
                </div>
              )}

              {charge.paymentId && (
                <p className="text-[10px] text-[#64748B]">
                  Cobrança Mercado Pago #{charge.paymentId}
                </p>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#D4AF37]/20">
            <button
              type="button"
              onClick={() => void handleCheckStatus(false)}
              disabled={isChecking}
              className="h-[36px] px-3 rounded-lg border border-[#0F2C59]/25 bg-white hover:bg-[#0F2C59]/5 text-[#0F2C59] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={14} className={isChecking ? "animate-spin" : ""} />
              <span>{isChecking ? "Verificando..." : "Verificar pagamento"}</span>
            </button>

            {(effectiveStatus === "expired" ||
              effectiveStatus === "cancelled" ||
              effectiveStatus === "rejected" ||
              isAdmin) && (
              <button
                type="button"
                onClick={() => void loadOrRenewCharge(true)}
                className="h-[36px] px-3 rounded-lg bg-[#0F2C59] hover:bg-[#163B75] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <QrCode size={14} />
                <span>
                  {effectiveStatus === "pending" ? "Atualizar QR Code" : "Gerar novo QR Code"}
                </span>
              </button>
            )}
          </div>
        </>
      )}

      {!charge?.available && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void loadOrRenewCharge(false)}
            className="h-[36px] px-3 rounded-lg bg-[#0F2C59] hover:bg-[#163B75] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} />
            <span>Tentar novamente</span>
          </button>
        </div>
      )}
    </div>
  );
};
