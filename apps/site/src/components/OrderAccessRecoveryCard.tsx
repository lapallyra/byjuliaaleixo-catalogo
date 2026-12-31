import { buildApiUrl } from "@lapallyra/api-client";
import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  Mail,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { auth } from "../lib/firebase";
import { buildWhatsappUrl, OFFICIAL_WHATSAPP_CONTACT } from "@lapallyra/domain-rules";

export type OrderRecoveryScope = "checkout" | "remaining" | "tracking";

export interface RecoveredOrderAccessResult {
  scope: OrderRecoveryScope;
  orderId: string;
  code: string;
  checkoutToken?: string;
  checkoutPath?: string;
  remainingPaymentSlug?: string;
  remainingPaymentUrl?: string;
  trackingToken?: string;
  trackingPath?: string;
}

interface OrderAccessRecoveryCardProps {
  scope: OrderRecoveryScope;
  initialOrderRef?: string;
  allowOrderRefEdit?: boolean;
  title?: string;
  subtitle?: string;
  onRecovered: (result: RecoveredOrderAccessResult) => void;
  onBack?: () => void;
}

const SCOPE_ENDPOINTS: Record<
  OrderRecoveryScope,
  {
    requestChallenge: string;
    verifyCode: string;
    poll: string;
    session: string;
    defaultTitle: string;
    defaultSubtitle: string;
    whatsappIntro: string;
  }
> = {
  checkout: {
    requestChallenge: "/api/checkout/recovery/request-challenge",
    verifyCode: "/api/checkout/recovery/verify-code",
    poll: "/api/checkout/recovery/poll",
    session: "/api/checkout/recovery/session",
    defaultTitle: "Confirmar Acesso ao Pedido",
    defaultSubtitle:
      "Por segurança, este pedido exige validação de titularidade para exibir os detalhes e continuar o pagamento.",
    whatsappIntro: "Olá! Preciso de um novo link seguro para acessar o checkout do meu pedido",
  },
  remaining: {
    requestChallenge: "/api/orders/public/recovery/request-challenge",
    verifyCode: "/api/orders/public/recovery/verify-code",
    poll: "/api/orders/public/recovery/poll",
    session: "/api/orders/public/recovery/session",
    defaultTitle: "Recuperar Link de Pagamento",
    defaultSubtitle:
      "Confirme sua titularidade para emitir o link individual seguro do valor restante do pedido.",
    whatsappIntro: "Olá! Preciso do link atualizado de pagamento restante do meu pedido",
  },
  tracking: {
    requestChallenge: "/api/public/tracking/recovery/request-challenge",
    verifyCode: "/api/public/tracking/recovery/verify-code",
    poll: "/api/public/tracking/recovery/poll",
    session: "/api/public/tracking/recovery/session",
    defaultTitle: "Acessar Acompanhamento",
    defaultSubtitle:
      "Informe o código do pedido e confirme sua titularidade para abrir o acompanhamento seguro em tempo real.",
    whatsappIntro: "Olá! Preciso do link seguro de acompanhamento do meu pedido",
  },
};

function formatCpfCnpjMask(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  if (digits.length <= 11) {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

export const OrderAccessRecoveryCard: React.FC<OrderAccessRecoveryCardProps> = ({
  scope,
  initialOrderRef = "",
  allowOrderRefEdit = false,
  title,
  subtitle,
  onRecovered,
  onBack,
}) => {
  const cfg = SCOPE_ENDPOINTS[scope];
  const [orderRef, setOrderRef] = useState(initialOrderRef.trim());
  const [cpfCnpj, setCpfCnpj] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [pollSecret, setPollSecret] = useState("");
  const [challengeDestination, setChallengeDestination] = useState("");
  const [challengeChannel, setChallengeChannel] = useState<"whatsapp" | "email">("whatsapp");
  const [challengeCode, setChallengeCode] = useState("");
  const [sendingChannel, setSendingChannel] = useState<"whatsapp" | "email" | null>(null);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [availableChannels, setAvailableChannels] = useState<{
    whatsapp: boolean;
    email: boolean;
  }>({ whatsapp: false, email: false });
  const [channelsLoaded, setChannelsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(buildApiUrl("/api/public/recovery-channels"))
      .then((res) => res.json().catch(() => null))
      .then((data) => {
        if (!active) return;
        setAvailableChannels({
          whatsapp: data?.channels?.whatsapp === true,
          email: data?.channels?.email === true,
        });
      })
      .catch(() => {
        if (!active) return;
        setAvailableChannels({ whatsapp: false, email: false });
      })
      .finally(() => {
        if (active) setChannelsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (initialOrderRef.trim()) {
      setOrderRef(initialOrderRef.trim());
    }
  }, [initialOrderRef]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  // Automatic polling while verification challenge is pending
  useEffect(() => {
    if (!challengeId || !pollSecret || !orderRef.trim()) return;
    const cpfDigits = cpfCnpj.replace(/\D/g, "");
    if (cpfDigits.length !== 11 && cpfDigits.length !== 14) return;

    let cancelled = false;
    const timer = window.setInterval(async () => {
      if (cancelled) return;
      try {
        const res = await fetch(buildApiUrl(cfg.poll), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: orderRef.trim(),
            challengeId,
            pollSecret,
            cpfCnpj: cpfDigits,
          }),
        });
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && data?.success && data?.verified) {
          onRecovered(data as RecoveredOrderAccessResult);
        }
      } catch {
        // silent poll retry
      }
    }, 4000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [challengeId, pollSecret, orderRef, cpfCnpj, cfg.poll, onRecovered]);

  const handleRequestChallenge = async (channel: "whatsapp" | "email") => {
    const cleanRef = orderRef.trim();
    const cpfDigits = cpfCnpj.replace(/\D/g, "");
    if (!cleanRef) {
      setErrorMessage("Informe o código do pedido.");
      return;
    }
    if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
      setErrorMessage("Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.");
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);
    setSendingChannel(channel);
    try {
      const res = await fetch(buildApiUrl(cfg.requestChallenge), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: cleanRef,
          cpfCnpj: cpfDigits,
          channel,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMessage(
          data?.error || "Não foi possível enviar o código de confirmação."
        );
        return;
      }

      setChallengeId(String(data.challengeId || ""));
      setPollSecret(String(data.pollSecret || ""));
      setChallengeChannel(channel);
      setChallengeDestination(String(data.maskedDestination || ""));
      setChallengeCode("");
      setResendCooldown(Number(data.resendCooldownSeconds || 30));
      setStatusMessage(
        data.message ||
          `Enviamos um código de verificação para ${data.maskedDestination || "seu contato cadastrado"}.`
      );
    } catch {
      setErrorMessage("Erro de conexão ao solicitar verificação.");
    } finally {
      setSendingChannel(null);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanRef = orderRef.trim();
    const cpfDigits = cpfCnpj.replace(/\D/g, "");
    const cleanCode = challengeCode.replace(/\D/g, "").slice(0, 6);
    if (!cleanRef || !challengeId) return;
    if (cleanCode.length !== 6) {
      setErrorMessage("Digite os 6 dígitos do código enviado.");
      return;
    }

    setErrorMessage(null);
    setVerifyingCode(true);
    try {
      const res = await fetch(buildApiUrl(cfg.verifyCode), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: cleanRef,
          challengeId,
          code: cleanCode,
          cpfCnpj: cpfDigits,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMessage(data?.error || "Código inválido ou expirado.");
        return;
      }
      onRecovered(data as RecoveredOrderAccessResult);
    } catch {
      setErrorMessage("Não foi possível validar o código agora.");
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleGoogleRecovery = async () => {
    const cleanRef = orderRef.trim();
    if (!cleanRef) {
      setErrorMessage("Informe o código do pedido antes de entrar com sua conta.");
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);
    setSessionLoading(true);
    try {
      let currentUser = auth.currentUser;
      if (!currentUser) {
        const provider = new GoogleAuthProvider();
        const credential = await signInWithPopup(auth, provider);
        currentUser = credential.user;
      }
      if (!currentUser) {
        throw new Error("Não foi possível autenticar sua conta.");
      }

      const idToken = await currentUser.getIdToken(true);
      const res = await fetch(buildApiUrl(cfg.session), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ orderId: cleanRef }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setErrorMessage(
          data?.error ||
            "A conta autenticada não corresponde ao titular deste pedido. Tente validar pelo CPF/CNPJ abaixo."
        );
        return;
      }
      onRecovered(data as RecoveredOrderAccessResult);
    } catch (err: any) {
      if (err?.code === "auth/popup-closed-by-user") {
        setErrorMessage("Login cancelado. Você pode confirmar pelo CPF/CNPJ abaixo.");
      } else {
        setErrorMessage(
          err?.message || "Não foi possível validar sua sessão agora."
        );
      }
    } finally {
      setSessionLoading(false);
    }
  };

  const whatsappHelpUrl = buildWhatsappUrl(
    OFFICIAL_WHATSAPP_CONTACT,
    `${cfg.whatsappIntro}${orderRef.trim() ? ` #${orderRef.trim().toUpperCase()}` : ""}.`,
    { fallbackToOfficial: true }
  );

  return (
    <div className="min-h-[70vh] w-full bg-[#FAF8F5] text-[#1B2537] py-8 px-2 sm:px-3 flex items-center justify-center">
      <div className="w-full max-w-xl bg-white rounded-3xl border border-[#D4AF37]/35 p-5 sm:p-8 shadow-sm space-y-5">
        <div className="text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-[#F3ECDF] border border-[#D4AF37]/40 text-[#0F2C59] flex items-center justify-center mx-auto">
            <Lock size={22} className="text-[#A88334]" />
          </div>
          <h1 className="whitespace-nowrap text-[clamp(1.05rem,3vw,1.4rem)] font-bold text-[#0F2C59] tracking-tight">
            {title || cfg.defaultTitle}
          </h1>
          <p className="text-xs sm:text-sm text-[#1B2537]/80 leading-relaxed">
            {subtitle || cfg.defaultSubtitle}
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] text-xs font-semibold flex items-start gap-2.5"
          >
            <AlertCircle size={16} className="text-[#A88334] shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {statusMessage && (
          <div className="p-3.5 rounded-2xl bg-[#FCF9F3] border border-[#D4AF37]/40 text-[#0F2C59] text-xs font-medium flex items-start gap-2.5">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
            <span>{statusMessage}</span>
          </div>
        )}

        <div className="space-y-3 bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-2xl p-4">
          {(allowOrderRefEdit || !initialOrderRef.trim()) && (
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-[#0F2C59] block">
                Código do Pedido
              </label>
              <input
                type="text"
                value={orderRef}
                onChange={(e) => setOrderRef(e.target.value.toUpperCase())}
                placeholder="Ex: MD1234567"
                className="w-full h-[42px] px-3 rounded-xl bg-white border border-[#D4AF37]/35 text-sm font-semibold uppercase tracking-wider text-[#1B2537] outline-none focus:border-[#0F2C59]"
              />
            </div>
          )}

          {(availableChannels.whatsapp || availableChannels.email) ? (
            <>
              <div className="space-y-1">
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#0F2C59] block">
                  CPF ou CNPJ do Titular
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={cpfCnpj}
                  onChange={(e) => setCpfCnpj(formatCpfCnpjMask(e.target.value))}
                  placeholder="000.000.000-00"
                  className="w-full h-[42px] px-3 rounded-xl bg-white border border-[#D4AF37]/35 text-sm font-medium text-[#1B2537] outline-none focus:border-[#0F2C59]"
                />
              </div>

              <div
                className={`grid grid-cols-1 ${
                  availableChannels.whatsapp && availableChannels.email ? "sm:grid-cols-2" : ""
                } gap-2.5 pt-1`}
              >
                {availableChannels.whatsapp && (
                  <button
                    type="button"
                    disabled={sendingChannel !== null || resendCooldown > 0}
                    onClick={() => void handleRequestChallenge("whatsapp")}
                    className="h-[42px] px-3 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {sendingChannel === "whatsapp" ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <MessageCircle size={15} className="text-[#D4AF37]" />
                    )}
                    <span>
                      {resendCooldown > 0 && challengeChannel === "whatsapp"
                        ? `Aguarde ${resendCooldown}s`
                        : "Código via WhatsApp"}
                    </span>
                  </button>
                )}

                {availableChannels.email && (
                  <button
                    type="button"
                    disabled={sendingChannel !== null || resendCooldown > 0}
                    onClick={() => void handleRequestChallenge("email")}
                    className="h-[42px] px-3 rounded-xl bg-white hover:bg-[#F3ECDF] disabled:opacity-60 border border-[#D4AF37]/45 text-[#0F2C59] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {sendingChannel === "email" ? (
                      <Loader2 size={15} className="animate-spin" />
                    ) : (
                      <Mail size={15} className="text-[#A88334]" />
                    )}
                    <span>
                      {resendCooldown > 0 && challengeChannel === "email"
                        ? `Aguarde ${resendCooldown}s`
                        : "Código por E-mail"}
                    </span>
                  </button>
                )}
              </div>

              {challengeId && (
                <form onSubmit={handleVerifyCode} className="pt-3 border-t border-[#D4AF37]/20 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#1B2537]/75">
                    <span>
                      Código enviado para <strong>{challengeDestination || "contato cadastrado"}</strong>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#A88334] font-semibold">
                      <RefreshCw size={11} className="animate-spin" />
                      Aguardando
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <KeyRound
                        size={15}
                        className="text-[#A88334] absolute left-3 top-1/2 -translate-y-1/2"
                      />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={challengeCode}
                        onChange={(e) => setChallengeCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                        placeholder="Código de 6 dígitos"
                        className="w-full h-[42px] pl-9 pr-3 rounded-xl bg-white border border-[#D4AF37]/45 text-sm font-bold tracking-[0.25em] text-[#0F2C59] outline-none focus:border-[#0F2C59]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={verifyingCode || challengeCode.replace(/\D/g, "").length !== 6}
                      className="h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-55 text-white text-xs font-bold uppercase tracking-wider cursor-pointer shrink-0"
                    >
                      {verifyingCode ? "Validando..." : "Confirmar"}
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : (
            channelsLoaded && (
              <p className="text-xs text-[#1B2537]/75 leading-relaxed">
                Para proteger seus dados, recupere o acesso entrando com sua conta Google abaixo ou solicitando um novo link seguro diretamente ao ateliê.
              </p>
            )
          )}
        </div>

        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={sessionLoading}
            onClick={() => void handleGoogleRecovery()}
            className="w-full h-[42px] px-4 rounded-xl bg-[#F3ECDF] hover:bg-[#EAE0CC] border border-[#D4AF37]/40 text-[#0F2C59] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          >
            {sessionLoading ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <LogIn size={15} className="text-[#A88334]" />
            )}
            <span>
              {auth.currentUser
                ? "Confirmar com minha conta conectada"
                : "Entrar com Google (cliente ou administrador)"}
            </span>
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
            {whatsappHelpUrl && (
              <a
                href={whatsappHelpUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-[#0F2C59] hover:underline font-semibold"
              >
                <MessageCircle size={14} className="text-emerald-600" />
                <span>Solicitar novo link ao ateliê (WhatsApp)</span>
              </a>
            )}
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="text-[#1B2537]/70 hover:text-[#0F2C59] font-semibold cursor-pointer"
              >
                Voltar
              </button>
            )}
          </div>
        </div>

        <p className="text-[11px] text-center text-[#1B2537]/60 flex items-center justify-center gap-1.5">
          <ShieldCheck size={13} className="text-[#A88334]" />
          Proteção de dados e titularidade do pedido
        </p>
      </div>
    </div>
  );
};
