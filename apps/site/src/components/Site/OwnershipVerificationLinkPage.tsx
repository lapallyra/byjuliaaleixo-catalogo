import { buildApiUrl } from "@lapallyra/api-client";
import React, { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ShieldCheck, ShieldAlert, Loader2, CheckCircle2, ArrowLeft } from "lucide-react";

type VerifyStatus = "loading" | "verified" | "error";

export const OwnershipVerificationLinkPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [status, setStatus] = useState<VerifyStatus>("loading");
  const [maskedCustomerName, setMaskedCustomerName] = useState<string>("");
  const [maskedDestination, setMaskedDestination] = useState<string>("");
  const [message, setMessage] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    const rawToken = String(token || "").trim();

    if (!rawToken || rawToken.length < 16) {
      setStatus("error");
      setMessage("Link de confirmação inválido ou incompleto.");
      return;
    }

    (async () => {
      try {
        const res = await fetch(buildApiUrl("/api/checkout/pending-ownership/verify-link"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: rawToken }),
        });
        const data = await res.json().catch(() => null);
        if (cancelled) return;

        if (res.ok && data?.success) {
          setStatus("verified");
          setMaskedCustomerName(typeof data.maskedCustomerName === "string" ? data.maskedCustomerName : "");
          setMaskedDestination(typeof data.maskedDestination === "string" ? data.maskedDestination : "");
          setMessage(
            typeof data.message === "string" && data.message
              ? data.message
              : "Titularidade confirmada com sucesso! Você já pode voltar para a aba do Checkout."
          );
        } else {
          setStatus("error");
          setMessage(
            data?.error ||
              "Link de confirmação inválido, expirado ou já utilizado. Solicite um novo código no Checkout."
          );
        }
      } catch {
        if (!cancelled) {
          setStatus("error");
          setMessage("Erro de conexão ao validar o link. Verifique sua internet e tente novamente.");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1B2537] flex flex-col justify-between px-2 sm:px-3 py-6 sm:py-10">
      <header className="w-full pb-4 border-b border-[#D4AF37]/25 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#A88334]">
            Madrinha dos Personalizados
          </p>
          <h1 className="whitespace-nowrap text-[clamp(1.05rem,2.8vw,1.45rem)] font-bold text-[#0F2C59] leading-tight mt-0.5">
            Confirmação de Titularidade
          </h1>
        </div>
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#D4AF37]/30 text-xs font-bold text-[#0F2C59] hover:bg-[#F3ECDF] transition-colors shrink-0"
        >
          <ArrowLeft size={14} className="text-[#A88334]" />
          Início
        </Link>
      </header>

      <main className="w-full my-auto py-8 flex justify-center">
        <section className="w-full bg-white rounded-3xl border border-[#D4AF37]/30 shadow-sm p-5 sm:p-8 space-y-5">
          {status === "loading" && (
            <div className="flex flex-col items-center text-center py-8 space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/30 flex items-center justify-center">
                <Loader2 size={28} className="animate-spin text-[#0F2C59]" />
              </div>
              <h2 className="whitespace-nowrap text-[clamp(0.95rem,2.4vw,1.25rem)] font-bold text-[#0F2C59]">
                Validando sua confirmação
              </h2>
              <p className="text-sm text-[#1B2537]/75 max-w-xl">
                Aguarde um instante enquanto confirmamos com segurança a titularidade do seu cadastro.
              </p>
            </div>
          )}

          {status === "verified" && (
            <div className="flex flex-col items-center text-center py-6 space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                <ShieldCheck size={34} className="text-emerald-700" />
              </div>
              <h2 className="whitespace-nowrap text-[clamp(1rem,2.6vw,1.35rem)] font-bold text-[#0F2C59]">
                Titularidade confirmada com sucesso
              </h2>
              <p className="text-sm text-[#1B2537]/85 max-w-xl leading-relaxed">
                {message}
              </p>

              {(maskedCustomerName || maskedDestination) && (
                <div className="w-full max-w-lg rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/30 px-4 py-3.5 text-xs text-left space-y-1.5">
                  {maskedCustomerName && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2537]/70">Cadastro validado:</span>
                      <span className="font-bold text-[#0F2C59]">{maskedCustomerName}</span>
                    </div>
                  )}
                  {maskedDestination && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#1B2537]/70">Contato verificado:</span>
                      <span className="font-bold text-[#0F2C59]">{maskedDestination}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="w-full max-w-lg rounded-2xl bg-emerald-50/70 border border-emerald-200/80 px-4 py-3 flex items-start gap-2.5 text-left text-xs text-emerald-950">
                <CheckCircle2 size={16} className="text-emerald-700 shrink-0 mt-0.5" />
                <span>
                  Volte para a aba do <strong>Checkout</strong> onde você iniciou a compra. A confirmação será reconhecida automaticamente em alguns segundos para você conferir os detalhes e finalizar o pagamento.
                </span>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    try {
                      window.close();
                    } catch {
                      // ignore
                    }
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Voltar para o Checkout
                </button>
                <Link
                  to="/"
                  className="px-5 py-2.5 rounded-xl bg-[#FAF8F5] hover:bg-[#F3ECDF] border border-[#D4AF37]/35 text-[#0F2C59] text-xs font-bold uppercase tracking-wider transition-colors"
                >
                  Ir para a loja
                </Link>
              </div>
            </div>
          )}

          {status === "error" && (
            <div className="flex flex-col items-center text-center py-6 space-y-4">
              <div className="w-16 h-16 rounded-2xl bg-[#FAF8F5] border border-[#D4AF37]/45 flex items-center justify-center">
                <ShieldAlert size={34} className="text-[#A88334]" />
              </div>
              <h2 className="whitespace-nowrap text-[clamp(1rem,2.6vw,1.35rem)] font-bold text-[#0F2C59]">
                Não foi possível confirmar o link
              </h2>
              <p className="text-sm text-[#1B2537]/80 max-w-xl leading-relaxed">
                {message}
              </p>
              <div className="pt-2">
                <Link
                  to="/"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-xs font-bold uppercase tracking-wider transition-colors"
                >
                  <ArrowLeft size={14} />
                  Voltar para a loja
                </Link>
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className="w-full pt-4 border-t border-[#D4AF37]/20 text-center text-[11px] text-[#1B2537]/60">
        Verificação de segurança protegida · Madrinha dos Personalizados
      </footer>
    </div>
  );
};
