import { buildApiUrl } from "@lapallyra/api-client";
import React, { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  CheckCircle2,
  Clock,
  CreditCard,
  AlertCircle,
  Truck,
  Package,
  Loader2,
  MessageCircle,
  Lock,
} from "lucide-react";
import { playSuccessSound } from "../utils/audio";
import { buildWhatsappUrl } from "@lapallyra/domain-rules";
import { formatPickupDateBR } from "@lapallyra/domain-rules";
import { formatServicePersonalizationLines, isServiceProduct } from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import { OrderAccessRecoveryCard } from "./OrderAccessRecoveryCard";

export const PublicOrderPaymentPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [order, setOrder] = useState<any>(null);
  const [store, setStore] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPaying, setIsPaying] = useState(false);
  const [payingError, setPayingError] = useState<string | null>(null);
  const [returnBanner, setReturnBanner] = useState<"success" | "pending" | "failure" | null>(null);

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      if (!slug) {
        setError("Link de pagamento inválido.");
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);

      try {
        const res = await fetch(buildApiUrl(`/api/orders/public/${encodeURIComponent(slug)}`));
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success || !json?.order) {
          throw new Error(json?.error || "Pedido não encontrado.");
        }

        let currentOrder = json.order;
        if (mounted) {
          setStore(json.store || null);
        }

        const params = new URLSearchParams(window.location.search);
        const paymentParam =
          params.get("payment_status") ||
          params.get("status") ||
          params.get("collection_status");
        const mpPaymentId =
          params.get("payment_id") ||
          params.get("collection_id") ||
          undefined;

        if (paymentParam || mpPaymentId) {
          try {
            const verifyRes = await fetch(buildApiUrl("/api/payment/verify-return"), {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Remaining-Slug": slug,
              },
              body: JSON.stringify({
                orderId: currentOrder.id,
                remainingSlug: slug,
                paymentId: mpPaymentId,
                paymentStatus: paymentParam,
              }),
            });
            const verifyJson = await verifyRes.json().catch(() => null);
            if (verifyRes.ok && verifyJson?.order) {
              currentOrder = {
                ...currentOrder,
                ...verifyJson.order,
              };
            }
          } catch (vErr) {
            console.warn("Erro ao validar retorno MP:", vErr);
          }

          if (
            paymentParam === "approved" ||
            paymentParam === "success" ||
            currentOrder.paymentStatus === "paid"
          ) {
            setReturnBanner("success");
            playSuccessSound();
          } else if (paymentParam === "pending" || paymentParam === "in_process") {
            setReturnBanner("pending");
          } else if (
            paymentParam === "rejected" ||
            paymentParam === "cancelled" ||
            paymentParam === "failed" ||
            paymentParam === "failure"
          ) {
            setReturnBanner("failure");
          }

          navigate(window.location.pathname, { replace: true });
        }

        if (mounted) {
          setOrder(currentOrder);
        }
      } catch (err: any) {
        if (mounted) {
          setError(err?.message || "Erro ao carregar dados do pedido.");
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    load();
    return () => {
      mounted = false;
    };
  }, [slug, navigate]);

  const handlePayRemaining = async () => {
    if (!order?.id || isPaying) return;
    setIsPaying(true);
    setPayingError(null);
    try {
      const response = await fetch(buildApiUrl("/api/payment/create-preference"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(slug ? { "X-Remaining-Slug": slug } : {}),
        },
        body: JSON.stringify({
          orderId: order.id,
          paymentPhase: "remaining",
          ...(slug ? { remainingSlug: slug } : {}),
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success || !data?.initPoint) {
        throw new Error(data?.error || data?.message || "Não foi possível gerar o link do Mercado Pago.");
      }
      window.location.href = data.initPoint;
    } catch (err: any) {
      setPayingError(err?.message || "Erro ao conectar com o Mercado Pago.");
      setIsPaying(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-[65vh] flex flex-col items-center justify-center gap-3 bg-[#FAF8F5] px-2 sm:px-3">
        <Loader2 size={32} className="animate-spin text-[#0F2C59]" />
        <p className="text-xs font-bold uppercase tracking-widest text-[#A88334]">
          Carregando detalhes do pedido...
        </p>
      </div>
    );
  }

  if (error || !order) {
    return (
      <OrderAccessRecoveryCard
        scope="remaining"
        initialOrderRef={slug || ""}
        allowOrderRefEdit={!slug}
        title="Link de Pagamento Atualizado"
        subtitle={
          error ||
          "Este link antigo ou incompleto exige validação de titularidade para gerar seu link seguro de pagamento."
        }
        onBack={() => navigate("/")}
        onRecovered={(recovered) => {
          const targetUrl =
            recovered.remainingPaymentUrl ||
            (recovered.remainingPaymentSlug
              ? `/pagamento-restante/${encodeURIComponent(recovered.remainingPaymentSlug)}`
              : "/");
          navigate(targetUrl, { replace: true });
        }}
      />
    );
  }

  const remainingValue = Math.max(0, Number(order.remainingValue ?? 0));
  const paidAmount = Math.max(0, Number(order.paidAmount ?? 0));
  const totalValue = Math.max(0, Number(order.total ?? 0));
  const isPaid = order.paymentStatus === "paid" || remainingValue <= 0.009;
  const isOnTheWay = order.status === "delivery" || order.status === "delivered";

  const formattedWaUrl = buildWhatsappUrl(
    store?.whatsapp,
    `Olá! Acabei de quitar o saldo restante do pedido #${order.code}.`
  );

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1B2537] py-6 sm:py-10 px-2 sm:px-3">
      <div className="w-full max-w-4xl mx-auto space-y-6">
        <div className="bg-white rounded-3xl border border-[#D4AF37]/30 p-5 sm:p-8 shadow-sm space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#D4AF37]/20 pb-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#A88334] mb-1">
                Pedido #{order.code}
              </p>
              <h1 className="whitespace-nowrap text-[clamp(1.05rem,2.6vw,1.55rem)] font-bold text-[#0F2C59] tracking-tight">
                {isPaid ? "Pagamento Integral Confirmado" : "Pagamento do Valor Restante"}
              </h1>
            </div>
            <span
              className={`px-4 py-2 rounded-full text-[10px] font-black uppercase tracking-widest border self-start sm:self-auto ${
                isPaid
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-[#F3ECDF] text-[#0F2C59] border-[#D4AF37]/40"
              }`}
            >
              {isOnTheWay
                ? "A caminho"
                : isPaid
                  ? "Pagamento Confirmado"
                  : "Aguardando Liberação de Entrega"}
            </span>
          </div>

          {/* Payment return feedback */}
          {returnBanner === "failure" && !isPaid && (
            <div className="p-4 rounded-2xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold flex items-center gap-2.5">
              <AlertCircle size={18} className="text-[#A88334] shrink-0" />
              <span>O pagamento não foi aprovado. Você pode tentar novamente abaixo via Mercado Pago.</span>
            </div>
          )}
          {returnBanner === "pending" && !isPaid && (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-semibold flex items-center gap-2.5">
              <Clock size={18} className="text-amber-600 shrink-0" />
              <span>Seu pagamento está em análise no Mercado Pago. Assim que compensar, a entrega será liberada automaticamente.</span>
            </div>
          )}

          {/* Client & Delivery details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bg-[#FAF8F5] border border-[#D4AF37]/25 p-4 sm:p-5 rounded-2xl text-xs">
            <div>
              <p className="text-[10px] font-bold uppercase text-[#A88334]">Cliente</p>
              <p className="font-bold text-[#0F2C59] mt-0.5">{order.customerName}</p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-[#A88334]">Entrega / Retirada</p>
              <p className="font-bold text-[#1B2537] mt-0.5">
                {order.deliveryType === "retirada"
                  ? `Retirada no ateliê${order.retiradaDate ? ` (${formatPickupDateBR(order.retiradaDate)}${order.retiradaTime ? ` às ${order.retiradaTime}` : ""})` : ""}${Number(order.pickupFee || 0) > 0 ? ` · + ${formatCurrency(Number(order.pickupFee))}` : " · Grátis"}`
                  : `Entrega Local (${formatCurrency(Number(order.shippingCost ?? 2.5))})`}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-[#A88334]">Pago Anteriormente (Legado)</p>
              <p className="font-bold text-emerald-700 mt-0.5 tabular-nums">
                {formatCurrency(paidAmount)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-bold uppercase text-[#A88334]">Valor Restante</p>
              <p className="font-black text-[#0F2C59] text-base mt-0.5 tabular-nums">
                {formatCurrency(remainingValue)}
              </p>
            </div>
          </div>

          {/* Items list */}
          <div className="space-y-2">
            <h2 className="whitespace-nowrap text-[clamp(0.9rem,2vw,1.05rem)] font-bold text-[#0F2C59] flex items-center gap-2">
              <Package size={16} className="text-[#A88334]" /> Itens do Pedido
            </h2>
            <div className="divide-y divide-[#D4AF37]/15 border border-[#D4AF37]/20 rounded-2xl px-4 bg-[#FAF8F5]/60">
              {(order.items || []).map((item: any, idx: number) => {
                const isSvc = isServiceProduct(item);
                const srvLines = isSvc ? formatServicePersonalizationLines(item) : [];
                return (
                  <div key={item.id || idx} className="py-3 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-1">
                      <p className="font-bold text-[#1B2537]">
                        {item.quantity}x {item.product_name}
                      </p>
                      {isSvc && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-white border border-[#D4AF37]/60 text-[10px] font-bold text-[#0F2C59]">
                          Serviço · Produto fornecido pelo cliente
                        </span>
                      )}
                      {Array.isArray(item.selectedVariationDetails) && item.selectedVariationDetails.length > 0 ? (
                        <div className="text-[11px] text-[#0F2C59]/80 space-y-0.5 mt-0.5">
                          {item.selectedVariationDetails.map((d: any, dIdx: number) => (
                            <p key={`${d.variationId || d.variationName || dIdx}-${dIdx}`}>
                              <span className="font-semibold">{d.variationName || d.groupName}:</span> {d.optionName}
                              {d.description ? ` (${d.description})` : ""}
                            </p>
                          ))}
                        </div>
                      ) : item.selectedVariation ? (
                        <p className="text-[11px] text-[#0F2C59]/75">{item.selectedVariation}</p>
                      ) : null}
                      {srvLines.length > 0 && (
                        <div className="text-[11px] text-[#0F2C59]/85 bg-white border border-[#D4AF37]/30 rounded-lg px-2.5 py-1.5 space-y-0.5">
                          {srvLines.map((line, sIdx) => (
                            <p key={`ps-${sIdx}`} className="break-words">{line}</p>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="font-bold text-[#0F2C59] tabular-nums shrink-0">
                      {formatCurrency(Number(item.current_price || 0) * Number(item.quantity || 1))}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Payment Action or Paid State */}
          {isPaid ? (
            <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-3">
              <CheckCircle2 size={36} className="text-emerald-600 mx-auto" />
              <p className="text-base font-bold text-[#0F2C59]">
                Saldo quitado com sucesso!
              </p>
              <p className="text-xs text-[#1B2537]/80 max-w-md mx-auto">
                O pedido <strong>#{order.code}</strong> está com o pagamento 100% aprovado (total de {formatCurrency(totalValue)}) e com entrega liberada ({isOnTheWay ? "A caminho" : "Pronto para envio/retirada"}).
              </p>
              <div className="flex flex-wrap gap-3 justify-center pt-2">
                <button
                  type="button"
                  onClick={() =>
                    navigate(
                      order.trackingToken
                        ? `/acompanhar/${encodeURIComponent(order.code)}?t=${encodeURIComponent(order.trackingToken)}`
                        : `/rastreamento`
                    )
                  }
                  className="px-6 py-3 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2 cursor-pointer"
                >
                  <Truck size={15} /> Acompanhar Pedido
                </button>
                {formattedWaUrl && (
                  <a
                    href={formattedWaUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2"
                  >
                    <MessageCircle size={15} /> Falar no WhatsApp
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="p-5 sm:p-6 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/35 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#D4AF37]/20">
                <div>
                  <p className="text-xs font-bold text-[#0F2C59] uppercase tracking-wider">
                    Seu pedido está pronto para liberação!
                  </p>
                  <p className="text-xs text-[#1B2537]/75 mt-0.5">
                    Realize o pagamento do saldo restante abaixo para liberar o envio ou retirada.
                  </p>
                </div>
                <div className="text-left sm:text-right">
                  <span className="text-[10px] font-bold uppercase text-[#A88334] block">Total do Pedido: {formatCurrency(totalValue)}</span>
                  <span className="text-xl font-black text-[#0F2C59] tabular-nums">
                    Restante: {formatCurrency(remainingValue)}
                  </span>
                </div>
              </div>

              {payingError && (
                <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold">
                  {payingError}
                </div>
              )}

              <button
                type="button"
                onClick={handlePayRemaining}
                disabled={isPaying}
                className="w-full min-h-[52px] py-4 px-6 rounded-2xl bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-60 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2.5 shadow-md transition-all cursor-pointer"
              >
                {isPaying ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    <span>Conectando ao Mercado Pago...</span>
                  </>
                ) : (
                  <>
                    <CreditCard size={18} className="text-[#D4AF37]" />
                    <span>Pagar Valor Restante ({formatCurrency(remainingValue)}) via Mercado Pago</span>
                  </>
                )}
              </button>

              <p className="text-[11px] text-center text-[#1B2537]/65 flex items-center justify-center gap-1.5 font-medium">
                <Lock size={12} className="text-[#A88334]" /> Ambiente seguro processado pelo Mercado Pago
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
