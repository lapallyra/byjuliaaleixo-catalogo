import React, { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Calendar, CalendarClock, Check, RefreshCw, AlertCircle, PackageCheck, Clock, MessageCircle } from "lucide-react";
import { orderTrackingService, OrderTrackingApiError } from "../services/orderTrackingService";
import type { PublicOrderTrackingView, PublicTrackingStage } from "@lapallyra/domain-rules";
import { buildWhatsappUrl, OFFICIAL_WHATSAPP_CONTACT } from "@lapallyra/domain-rules";
import { openExternalUrl } from "../lib/openExternal";

const RING_SIZE = 78;
const RING_STROKE = 6;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function getStageVisuals(stage: PublicTrackingStage) {
  switch (stage.status) {
    case "completed":
      return {
        circleClass: "bg-emerald-500 text-white border-emerald-500",
        stripClass: "bg-emerald-500",
        cardClass:
          "bg-white/90 border-slate-200/75 shadow-[0_4px_20px_rgba(15,44,89,0.04)]",
        badgeClass: "bg-emerald-50 text-emerald-700 border border-emerald-200/70",
        titleClass: "text-[#0F2C59] font-semibold",
        descClass: "text-slate-600",
        metaClass: "text-slate-500",
      };
    case "current":
      return {
        circleClass:
          "bg-[#D4AF37] text-white border-[#D4AF37] shadow-[0_0_0_5px_rgba(212,175,55,0.18)]",
        stripClass: "bg-[#D4AF37]",
        cardClass:
          "bg-white border-[#D4AF37]/45 shadow-[0_10px_28px_rgba(212,175,55,0.12)]",
        badgeClass: "bg-[#D4AF37]/12 text-[#8C6D1F] border border-[#D4AF37]/35",
        titleClass: "text-[#0F2C59] font-semibold",
        descClass: "text-slate-700",
        metaClass: "text-[#8C6D1F]",
      };
    case "delayed":
      return {
        circleClass:
          "bg-[#A88334] text-white border-[#A88334] shadow-[0_0_0_5px_rgba(168,131,52,0.16)]",
        stripClass: "bg-[#A88334]",
        cardClass:
          "bg-[#FFFFFF] border-[#A88334]/45 shadow-[0_8px_24px_rgba(15,44,89,0.08)]",
        badgeClass: "bg-[#FAF8F5] text-[#A88334] border border-[#A88334]/45",
        titleClass: "text-[#0F2C59] font-semibold",
        descClass: "text-slate-700",
        metaClass: "text-[#A88334]",
      };
    case "future":
    default:
      return {
        circleClass: "bg-slate-100 text-slate-400 border-slate-200",
        stripClass: "bg-slate-200",
        cardClass:
          "bg-white/70 border-slate-200/60 shadow-[0_2px_10px_rgba(15,44,89,0.025)] opacity-75",
        badgeClass: "bg-slate-100/90 text-slate-500 border border-slate-200/70",
        titleClass: "text-slate-500 font-medium",
        descClass: "text-slate-400",
        metaClass: "text-slate-400",
      };
  }
}

export const PublicOrderTrackingPage: React.FC = () => {
  const { code = "" } = useParams<{ code: string }>();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("t") || "";

  const [tracking, setTracking] = useState<PublicOrderTrackingView | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [errorRetryable, setErrorRetryable] = useState<boolean>(true);
  const [logoFailed, setLogoFailed] = useState(false);
  const activeRequestRef = useRef<AbortController | null>(null);

  const loadTracking = useCallback(
    async (isManualRefresh = false) => {
      activeRequestRef.current?.abort();

      const cleanCode = code.trim();
      const cleanToken = token.trim();
      if (!cleanCode || !cleanToken) {
        setTracking(null);
        setErrorStatus(404);
        setErrorRetryable(false);
        setErrorMsg("Link de acompanhamento inválido ou incompleto. Solicite um novo link à loja.");
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const controller = new AbortController();
      activeRequestRef.current = controller;

      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMsg(null);
      setErrorStatus(null);

      try {
        const data = await orderTrackingService.fetchPublicTracking(cleanCode, cleanToken, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || activeRequestRef.current !== controller) return;
        setTracking(data);
        setErrorMsg(null);
        setErrorStatus(null);
        setLogoFailed(false);
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === "AbortError" || activeRequestRef.current !== controller) {
          return;
        }
        if (err instanceof OrderTrackingApiError) {
          setErrorMsg(err.message);
          setErrorStatus(err.status);
          setErrorRetryable(err.retryable);
        } else {
          setErrorMsg("Não foi possível carregar o acompanhamento agora. Tente novamente.");
          setErrorStatus(0);
          setErrorRetryable(true);
        }
        if (!isManualRefresh) {
          setTracking(null);
        }
      } finally {
        if (activeRequestRef.current === controller) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [code, token]
  );

  useEffect(() => {
    loadTracking(false);
    return () => {
      activeRequestRef.current?.abort();
    };
  }, [loadTracking]);

  const handleOpenSupportWhatsapp = () => {
    const cleanCode = code.trim().toUpperCase();
    const msg = cleanCode
      ? `Olá! Estou tentando acompanhar o pedido ${cleanCode}, mas a página apresentou instabilidade.`
      : "Olá! Preciso de ajuda com o link de acompanhamento do meu pedido.";
    const url = buildWhatsappUrl(OFFICIAL_WHATSAPP_CONTACT, msg, { fallbackToOfficial: true });
    if (url) openExternalUrl(url);
  };

  useEffect(() => {
    const prevOverflowY = document.documentElement.style.overflowY;
    document.documentElement.classList.add("tracking-subtle-scroll");
    if (tracking?.code) {
      document.title = `Pedido ${tracking.code} | Acompanhe seu pedido`;
    } else {
      document.title = "Acompanhe seu pedido";
    }
    return () => {
      document.documentElement.classList.remove("tracking-subtle-scroll");
      document.documentElement.style.overflowY = prevOverflowY;
    };
  }, [tracking?.code]);

  const progressOffset = tracking
    ? RING_CIRCUMFERENCE - (tracking.progressPercent / 100) * RING_CIRCUMFERENCE
    : RING_CIRCUMFERENCE;

  const progressAccentColor = tracking?.isCancelled
    ? "#94A3B8"
    : tracking?.isCompleted
      ? "#0F2C59"
      : tracking?.isDelayed
        ? "#A88334"
        : "#D4AF37";

  const productSummaryLine = tracking
    ? tracking.itemsSummary.length > 0
      ? tracking.itemsSummary
          .map((item) => `${item.quantity}× ${item.name}${item.variation ? ` (${item.variation})` : ""}`)
          .join(" · ")
      : `${tracking.totalItemsCount || 1} item(ns)`
    : "";

  return (
    <div className="min-h-screen w-full bg-[radial-gradient(ellipse_at_top_right,rgba(212,175,55,0.09),transparent_48%),radial-gradient(ellipse_at_bottom_left,rgba(15,44,89,0.06),transparent_52%),#FAF8F5] text-[#1B2537] font-['Poppins',sans-serif] overflow-y-auto [scrollbar-width:thin] [scrollbar-color:rgba(15,44,89,0.12)_transparent] [&::-webkit-scrollbar]:w-[4px] [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-[#0F2C59]/10 [&::-webkit-scrollbar-thumb]:rounded-full">
      <style>{`
        html.tracking-subtle-scroll::-webkit-scrollbar { width: 4px; }
        html.tracking-subtle-scroll::-webkit-scrollbar-track { background: transparent; }
        html.tracking-subtle-scroll::-webkit-scrollbar-thumb { background: rgba(15, 44, 89, 0.12); border-radius: 9999px; }
        html.tracking-subtle-scroll { scrollbar-width: thin; scrollbar-color: rgba(15, 44, 89, 0.12) transparent; }
      `}</style>

      <main className="w-full max-w-[760px] mx-auto px-4 py-6 sm:py-10">
        {loading ? (
          <div className="space-y-5 animate-pulse">
            <div className="space-y-2.5">
              <div className="w-10 h-10 rounded-full bg-slate-100" />
              <div className="h-3 w-24 rounded bg-slate-100" />
              <div className="h-7 w-64 rounded bg-slate-100" />
              <div className="h-3.5 w-48 rounded bg-slate-100" />
            </div>
            <div className="h-28 w-full rounded-2xl bg-slate-50 border border-slate-100" />
            <div className="space-y-3">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-full bg-slate-100 shrink-0 mt-3" />
                  <div className="h-24 flex-1 rounded-[14px] bg-slate-50 border border-slate-100" />
                </div>
              ))}
            </div>
          </div>
        ) : errorMsg || !tracking ? (
          <section className="pt-10 pb-12 text-center">
            <div className="w-12 h-12 rounded-full bg-[#FAF8F5] border border-[#D4AF37]/30 flex items-center justify-center mx-auto mb-4">
              <AlertCircle size={22} className="text-[#A88334]" />
            </div>
            <h1 className="whitespace-nowrap text-[clamp(1.2rem,4.5vw,1.6rem)] font-semibold text-[#0F2C59] tracking-tight">
              {errorStatus === 404 ? "Link indisponível" : "Não foi possível carregar agora"}
            </h1>
            <p className="mt-2.5 text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              {errorMsg || "Não foi possível localizar o acompanhamento deste pedido."}
            </p>
            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-2.5">
              {code.trim() && token.trim() && (errorRetryable || errorStatus !== 404) && (
                <button
                  type="button"
                  onClick={() => loadTracking(false)}
                  disabled={loading || refreshing}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F2C59] text-white text-xs font-medium hover:bg-[#163B75] transition-colors cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw size={14} className={loading || refreshing ? "animate-spin" : ""} />
                  Tentar novamente
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenSupportWhatsapp}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#FAF8F5] text-[#0F2C59] border border-[#D4AF37]/35 text-xs font-medium hover:bg-[#F3ECDF] transition-colors cursor-pointer"
              >
                <MessageCircle size={14} />
                Falar no WhatsApp
              </button>
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            {/* CABEÇALHO ALINHADO À ESQUERDA */}
            <header className="text-left space-y-2">
              <div className="flex items-center gap-2.5 mb-1">
                {tracking.storeLogo && !logoFailed ? (
                  <img
                    src={tracking.storeLogo}
                    alt={tracking.storeName}
                    referrerPolicy="no-referrer"
                    onError={() => setLogoFailed(true)}
                    className="h-8 w-auto max-w-[120px] object-contain"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-lg bg-[#0F2C59] text-[#D4AF37] flex items-center justify-center text-xs font-semibold tracking-wide shrink-0">
                    MP
                  </div>
                )}
                <span className="text-[11px] font-medium text-slate-400 tracking-wide truncate">
                  {tracking.storeName}
                </span>
              </div>

              <p className="text-xs font-semibold tracking-[0.12em] text-[#A88334] uppercase tabular-nums">
                {tracking.code}
              </p>

              <h1 className="whitespace-nowrap text-[clamp(1.3rem,5vw,1.8rem)] font-semibold text-[#0F2C59] tracking-tight leading-tight">
                Acompanhe seu pedido
              </h1>

              <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed pt-0.5">
                {productSummaryLine}
              </p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar size={13} className="text-[#A88334] shrink-0" />
                  <span>
                    {tracking.deliveryType === "retirada"
                      ? `Previsão de retirada: ${tracking.estimatedDateLabel}${tracking.retiradaTime ? ` às ${tracking.retiradaTime}` : ""}`
                      : `Previsão de entrega: ${tracking.estimatedDateLabel}`}
                  </span>
                </span>
                {tracking.isDeliveryRescheduled && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FCF9F3] border border-[#D4AF37]/50 px-2 py-0.5 text-[11px] font-semibold text-[#A88334]">
                    <CalendarClock size={12} className="shrink-0" />
                    <span>Entrega reagendada</span>
                  </span>
                )}
                {tracking.isDeliveryRescheduled && tracking.originalEstimatedDateLabel && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <span>Previsão original: {tracking.originalEstimatedDateLabel}</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5 text-slate-400">
                  <Clock size={13} className="shrink-0" />
                  <span>{tracking.deliveryTypeLabel}</span>
                </span>
                {tracking.productionLeadTimeLabel && (
                  <span className="inline-flex items-center gap-1.5 text-[#0F2C59]/80 font-medium">
                    <span>Produção: {tracking.productionLeadTimeLabel}</span>
                  </span>
                )}
              </div>
            </header>

            {/* CARD DE PROGRESSO GERAL */}
            <section
              aria-label="Progresso do pedido"
              className="w-full rounded-[16px] bg-white/90 backdrop-blur-md border border-slate-200/75 shadow-[0_8px_30px_rgba(15,44,89,0.05)] p-4 sm:p-5"
            >
              <div className="flex items-center gap-4 sm:gap-5">
                {/* Indicador Circular */}
                <div className="relative shrink-0" style={{ width: RING_SIZE, height: RING_SIZE }}>
                  <svg width={RING_SIZE} height={RING_SIZE} className="-rotate-90">
                    <circle
                      cx={RING_SIZE / 2}
                      cy={RING_SIZE / 2}
                      r={RING_RADIUS}
                      fill="none"
                      stroke="#EEF2F6"
                      strokeWidth={RING_STROKE}
                    />
                    <circle
                      cx={RING_SIZE / 2}
                      cy={RING_SIZE / 2}
                      r={RING_RADIUS}
                      fill="none"
                      stroke={progressAccentColor}
                      strokeWidth={RING_STROKE}
                      strokeLinecap="round"
                      strokeDasharray={RING_CIRCUMFERENCE}
                      strokeDashoffset={progressOffset}
                      className="transition-all duration-700 ease-out"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center">
                    <span className="text-[15px] font-semibold text-[#0F2C59] tabular-nums">
                      {tracking.progressPercent}%
                    </span>
                  </div>
                </div>

                {/* Lado direito */}
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-400 uppercase tracking-[0.08em]">
                    Progresso do pedido
                  </p>
                  <p className="text-[15px] sm:text-base font-semibold text-[#0F2C59] leading-snug truncate">
                    {tracking.currentStageTitle}
                  </p>

                  {/* Barra horizontal */}
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden mt-1">
                    <div
                      className="h-full rounded-full transition-all duration-700 ease-out"
                      style={{
                        width: `${tracking.progressPercent}%`,
                        backgroundColor: progressAccentColor,
                      }}
                    />
                  </div>

                  <p className="text-[11px] text-slate-500 pt-0.5 tabular-nums">
                    {tracking.isCancelled
                      ? `Pedido cancelado · ${tracking.completedCount} de ${tracking.totalStages} etapa(s) realizada(s)`
                      : tracking.isCompleted
                        ? `Todas as ${tracking.totalStages} etapas concluídas`
                        : `${tracking.completedCount} de ${tracking.totalStages} etapas concluídas · ${tracking.remainingCount} restante${tracking.remainingCount === 1 ? "" : "s"}`}
                  </p>
                </div>
              </div>

              {tracking.isDelayed && (
                <div className="mt-3.5 pt-3 border-t border-[#D4AF37]/30 flex items-center gap-2 text-xs text-[#A88334]">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>
                    Prazo previsto ({tracking.estimatedDateLabel}) ultrapassado. Estamos priorizando seu pedido.
                  </span>
                </div>
              )}

              {tracking.isCompleted && (
                <div className="mt-3.5 pt-3 border-t border-emerald-100 flex items-center gap-2 text-xs text-emerald-700">
                  <PackageCheck size={14} className="shrink-0" />
                  <span>Pedido finalizado e entregue. Obrigado por confiar no nosso trabalho!</span>
                </div>
              )}
            </section>

            {/* CARD LIQUID GLASS — PROGRESSO DE UNIDADES PRODUZIDAS */}
            {tracking.unitChecklistProgress &&
              tracking.unitChecklistProgress.totalUnits > 0 &&
              (() => {
                const unitProg = tracking.unitChecklistProgress;
                const clampedPct = Math.max(0, Math.min(100, unitProg.percent));
                const isUnitDone = unitProg.producedUnits >= unitProg.totalUnits;

                return (
                  <section
                    aria-label="Unidades produzidas"
                    data-testid="public-unit-progress-card"
                    className="relative w-full overflow-hidden rounded-[18px] border border-[#0F2C59]/14 bg-white/70 backdrop-blur-xl p-4 sm:p-5 shadow-[0_14px_36px_-10px_rgba(15,44,89,0.14),0_2px_10px_rgba(212,175,55,0.08),inset_0_1px_0_rgba(255,255,255,0.95)] transition-all duration-500"
                  >
                    {/* Reflexo sutil superior do vidro */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/55 via-white/15 to-transparent"
                    />

                    {/* Glow neon suave concentrado na borda inferior */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-2 inset-x-6 h-5 rounded-full blur-[10px] opacity-65 transition-all duration-700"
                      style={{
                        background: isUnitDone
                          ? "linear-gradient(90deg, rgba(15,44,89,0.22) 0%, rgba(212,175,55,0.52) 55%, rgba(168,131,52,0.40) 100%)"
                          : "linear-gradient(90deg, rgba(15,44,89,0.28) 0%, rgba(15,44,89,0.48) 50%, rgba(212,175,55,0.42) 100%)",
                      }}
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 inset-x-0 h-[2px]"
                      style={{
                        background: isUnitDone
                          ? "linear-gradient(90deg, transparent 4%, rgba(15,44,89,0.85) 30%, rgba(212,175,55,0.90) 68%, transparent 96%)"
                          : "linear-gradient(90deg, transparent 4%, rgba(15,44,89,0.80) 32%, rgba(212,175,55,0.82) 72%, transparent 96%)",
                      }}
                    />

                    <div className="relative z-10 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[11px] font-medium uppercase tracking-[0.09em] text-[#64748B]">
                            Unidades produzidas
                          </p>
                          <div className="mt-0.5 flex items-baseline gap-1 tabular-nums">
                            <span
                              data-testid="public-unit-counter-produced"
                              className="text-[24px] sm:text-[28px] font-bold leading-none text-[#0F2C59] tracking-tight transition-all duration-300"
                            >
                              {unitProg.producedUnits}
                            </span>
                            <span
                              data-testid="public-unit-counter-total"
                              className="text-[15px] sm:text-[17px] font-semibold text-[#64748B]"
                            >
                              /{unitProg.totalUnits}
                            </span>
                          </div>
                        </div>

                        <span
                          data-testid="public-unit-percent"
                          className={`shrink-0 rounded-full px-3 py-1 text-[13px] sm:text-[14px] font-bold tabular-nums border backdrop-blur-sm transition-all duration-500 ${
                            isUnitDone
                              ? "bg-[#0F2C59] border-[#D4AF37]/70 text-[#FFFFFF] shadow-[0_2px_10px_rgba(15,44,89,0.22)]"
                              : "bg-[#FAF8F5]/95 border-[#D4AF37]/50 text-[#0F2C59] shadow-[0_2px_10px_rgba(212,175,55,0.18)]"
                          }`}
                        >
                          {unitProg.percentLabel}
                        </span>
                      </div>

                      {/* Barra horizontal Azul Royal com brilho neon inferior acompanhando a evolução */}
                      <div className="relative pt-0.5 pb-1.5">
                        <div className="relative h-2.5 w-full rounded-full bg-[#0F2C59]/[0.09] border border-[#0F2C59]/[0.08] overflow-hidden shadow-[inset_0_1px_2px_rgba(15,44,89,0.08)]">
                          <div
                            data-testid="public-unit-progress-bar"
                            className="h-full rounded-full transition-all duration-700 ease-out"
                            style={{
                              width: `${clampedPct}%`,
                              background: isUnitDone
                                ? "linear-gradient(90deg, #0F2C59 0%, #A88334 65%, #D4AF37 100%)"
                                : "linear-gradient(90deg, #0F2C59 0%, #0F2C59 68%, #A88334 100%)",
                              boxShadow: isUnitDone
                                ? "0 0 10px rgba(212,175,55,0.55)"
                                : "0 0 10px rgba(15,44,89,0.40)",
                            }}
                          />
                        </div>
                        {/* Brilho neon inferior acompanhando a largura exata do preenchimento */}
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute left-0 bottom-0 h-[6px] rounded-full blur-[5px] transition-all duration-700 ease-out"
                          style={{
                            width: `${clampedPct}%`,
                            opacity: clampedPct > 0 ? 0.72 : 0,
                            background: isUnitDone
                              ? "linear-gradient(90deg, rgba(15,44,89,0.55) 0%, rgba(212,175,55,0.75) 100%)"
                              : "linear-gradient(90deg, rgba(15,44,89,0.58) 0%, rgba(168,131,52,0.55) 70%, rgba(212,175,55,0.68) 100%)",
                          }}
                        />
                      </div>
                    </div>
                  </section>
                );
              })()}

            {/* Barra discreta de atualização */}
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] text-slate-400">
                {tracking.lastUpdatedLabel
                  ? `Atualizado em ${tracking.lastUpdatedLabel}`
                  : "Linha do tempo em tempo real"}
              </span>
              <button
                type="button"
                onClick={() => loadTracking(true)}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0F2C59] hover:text-[#A88334] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />
                <span>{refreshing ? "Atualizando..." : "Atualizar"}</span>
              </button>
            </div>

            {/* LINHA DO TEMPO VERTICAL */}
            <section aria-label="Etapas do pedido" className="relative">
              <div className="flex flex-col gap-3">
                {tracking.stages.map((stage, idx) => {
                  const visuals = getStageVisuals(stage);
                  const isLast = idx === tracking.stages.length - 1;
                  const connectorFilled = stage.status === "completed";

                  return (
                    <div key={stage.key} className="relative flex items-stretch gap-3 sm:gap-3.5">
                      {/* Coluna esquerda: indicador ~28px + linha vertical */}
                      <div className="relative flex flex-col items-center shrink-0 w-7">
                        <div
                          className={`relative z-10 w-7 h-7 rounded-full border flex items-center justify-center text-[11px] font-semibold mt-3.5 transition-all ${visuals.circleClass}`}
                        >
                          {stage.status === "completed" ? (
                            <Check size={14} strokeWidth={2.6} />
                          ) : (
                            <span className="tabular-nums">{stage.order}</span>
                          )}
                        </div>
                        {!isLast && (
                          <div
                            className={`absolute top-10 -bottom-4 w-[1.5px] transition-colors ${
                              connectorFilled ? "bg-emerald-300" : "bg-slate-200"
                            }`}
                          />
                        )}
                      </div>

                      {/* Card Liquid Glass à direita com faixa fina colorida na borda esquerda */}
                      <article
                        className={`relative flex-1 min-w-0 rounded-[14px] border backdrop-blur-md p-4 overflow-hidden transition-all ${visuals.cardClass}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`absolute left-0 top-0 bottom-0 w-[3px] ${visuals.stripClass}`}
                        />

                        <div className="pl-1">
                          <div className="flex items-start justify-between gap-2.5">
                            <h2 className={`text-[13.5px] sm:text-sm leading-snug ${visuals.titleClass}`}>
                              {stage.title}
                            </h2>
                            <span
                              className={`shrink-0 text-[10px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${visuals.badgeClass}`}
                            >
                              {stage.badgeLabel}
                            </span>
                          </div>

                          <div className={`mt-1.5 flex items-center gap-1.5 text-[11px] ${visuals.metaClass}`}>
                            <Calendar size={12} className="shrink-0 opacity-80" />
                            <span className="tabular-nums">
                              {stage.dateLabel
                                ? stage.timeLabel
                                  ? `${stage.dateLabel} às ${stage.timeLabel}`
                                  : stage.dateLabel
                                : stage.status === "future"
                                  ? "Aguardando etapa"
                                  : "Data em atualização"}
                            </span>
                          </div>

                          <p className={`mt-2 text-xs leading-relaxed ${visuals.descClass}`}>
                            {stage.description}
                          </p>
                        </div>
                      </article>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Rodapé minimalista */}
            <footer className="pt-4 pb-6 text-center">
              <p className="text-[11px] text-slate-400">
                {tracking.storeName} · Acompanhamento exclusivo do pedido{" "}
                <span className="font-medium text-[#A88334] tabular-nums">{tracking.code}</span>
              </p>
            </footer>
          </div>
        )}
      </main>
    </div>
  );
};
