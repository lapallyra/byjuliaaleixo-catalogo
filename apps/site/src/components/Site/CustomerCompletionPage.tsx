import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  MessageCircle,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import {
  customerCompletionService,
  CustomerCompletionApiError,
  type PublicCompletionLoadResponse,
} from "../../services/customerCompletionService";
import { formatCPFOrCNPJ, formatPhone } from "@lapallyra/domain-rules";
import { fetchAddressByCep, formatCep } from "@lapallyra/domain-rules";
import { validateCpfOrCnpj } from "@lapallyra/domain-rules";
import { buildWhatsappUrl, OFFICIAL_WHATSAPP_CONTACT } from "@lapallyra/domain-rules";
import { openExternalUrl } from "../../lib/openExternal";

const BRAZILIAN_UFS = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA",
  "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN",
  "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface FormValues {
  name: string;
  contact: string;
  personType: "PF" | "PJ";
  cpfCnpj: string;
  email: string;
  birthDate: string;
  zipCode: string;
  address: string;
  number: string;
  complement: string;
  neighborhood: string;
  city: string;
  state: string;
}

export const CustomerCompletionPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code?: string; message: string } | null>(null);
  const [sessionInfo, setSessionInfo] = useState<PublicCompletionLoadResponse | null>(null);

  const [values, setValues] = useState<FormValues>({
    name: "",
    contact: "",
    personType: "PF",
    cpfCnpj: "",
    email: "",
    birthDate: "",
    zipCode: "",
    address: "",
    number: "",
    complement: "",
    neighborhood: "",
    city: "",
    state: "",
  });

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState<string | null>(null);
  const [loadingCep, setLoadingCep] = useState(false);
  const [cepNotice, setCepNotice] = useState<string | null>(null);
  const lastQueriedCepRef = useRef<string>("");
  const numberInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    const rawToken = (token || "").trim();

    if (!rawToken) {
      setLoadError({
        code: "INVALID_TOKEN",
        message: "Link de cadastro inválido ou incompleto.",
      });
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    customerCompletionService
      .loadPublicForm(rawToken)
      .then((data) => {
        if (!active) return;
        setSessionInfo(data);
        setValues({
          name: data.prefill.name || "",
          contact: data.prefill.contact || "",
          personType: data.prefill.personType || "PF",
          cpfCnpj: "",
          email: data.prefill.email || "",
          birthDate: data.prefill.birthDate || "",
          zipCode: data.prefill.zipCode || "",
          address: data.prefill.address || "",
          number: data.prefill.number || "",
          complement: data.prefill.complement || "",
          neighborhood: data.prefill.neighborhood || "",
          city: data.prefill.city || "",
          state: data.prefill.state || "",
        });
      })
      .catch((err: unknown) => {
        if (!active) return;
        if (err instanceof CustomerCompletionApiError) {
          setLoadError({ code: err.code, message: err.message });
        } else {
          setLoadError({
            code: "LOAD_ERROR",
            message: "Não foi possível carregar este link de cadastro no momento.",
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const missingKeySet = useMemo(() => {
    return new Set(sessionInfo?.missingFieldKeys || []);
  }, [sessionInfo]);

  const isFieldPending = (key: string): boolean => missingKeySet.has(key);

  const clearFieldError = (key: string) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleFieldChange = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    clearFieldError(key);
    setSubmitError(null);
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const handlePersonTypeChange = (nextType: "PF" | "PJ") => {
    clearFieldError("cpfCnpj");
    clearFieldError("personType");
    setSubmitError(null);
    setValues((prev) => {
      const digits = prev.cpfCnpj.replace(/\D/g, "");
      const maxLen = nextType === "PF" ? 11 : 14;
      const clipped = digits.slice(0, maxLen);
      return {
        ...prev,
        personType: nextType,
        cpfCnpj: clipped ? formatCPFOrCNPJ(clipped) : "",
      };
    });
  };

  const handleCpfCnpjChange = (raw: string) => {
    const maxLen = values.personType === "PF" ? 11 : 14;
    const digits = raw.replace(/\D/g, "").slice(0, maxLen);
    handleFieldChange("cpfCnpj", formatCPFOrCNPJ(digits));
  };

  const lookupCep = async (rawCep: string) => {
    const digits = rawCep.replace(/\D/g, "");
    if (digits.length !== 8 || digits === lastQueriedCepRef.current) return;

    lastQueriedCepRef.current = digits;
    setLoadingCep(true);
    setCepNotice(null);

    try {
      const result = await fetchAddressByCep(digits);
      if (result) {
        setValues((prev) => ({
          ...prev,
          zipCode: result.zipCode || formatCep(digits),
          address: result.address || prev.address,
          neighborhood: result.neighborhood || prev.neighborhood,
          city: result.city || prev.city,
          state: result.state ? result.state.toUpperCase() : prev.state,
        }));
        clearFieldError("zipCode");
        if (result.address) clearFieldError("address");
        if (result.neighborhood) clearFieldError("neighborhood");
        if (result.city) clearFieldError("city");
        if (result.state) clearFieldError("state");
        requestAnimationFrame(() => {
          const input = numberInputRef.current;
          if (input) {
            input.focus();
            try {
              input.select();
            } catch {
              // ignore
            }
          }
        });
      } else {
        setCepNotice("CEP não localizado automaticamente. Preencha o endereço manualmente.");
      }
    } catch {
      setCepNotice("Não foi possível consultar o CEP agora. Preencha o endereço manualmente.");
    } finally {
      setLoadingCep(false);
    }
  };

  const handleCepChange = (raw: string) => {
    const formatted = formatCep(raw);
    handleFieldChange("zipCode", formatted);
    setCepNotice(null);
    const digits = formatted.replace(/\D/g, "");
    if (digits.length === 8) {
      void lookupCep(digits);
    }
  };

  const validateClientForm = (): Record<string, string> => {
    const errs: Record<string, string> = {};

    if (values.name.trim().length < 2) {
      errs.name = "Informe seu nome completo.";
    }

    const phoneDigits = values.contact.replace(/\D/g, "");
    if (phoneDigits.length < 10) {
      errs.contact = "Informe um WhatsApp válido com DDD.";
    }

    const hasExistingDoc = Boolean(sessionInfo?.prefill?.hasValidDocumentOnFile);
    if (!hasExistingDoc || values.cpfCnpj.trim().length > 0) {
      const docCheck = validateCpfOrCnpj(values.cpfCnpj, values.personType);
      if (!docCheck.valid) {
        errs.cpfCnpj =
          docCheck.error ||
          (values.personType === "PJ"
            ? "Informe um CNPJ válido com 14 dígitos."
            : "Informe um CPF válido com 11 dígitos.");
      }
    }

    if (!EMAIL_REGEX.test(values.email.trim())) {
      errs.email = "Informe um e-mail válido.";
    }

    if (values.zipCode.replace(/\D/g, "").length !== 8) {
      errs.zipCode = "Informe um CEP válido com 8 dígitos.";
    }
    if (values.address.trim().length < 2) {
      errs.address = "Informe a rua ou logradouro.";
    }
    if (!values.number.trim()) {
      errs.number = "Informe o número.";
    }
    if (values.neighborhood.trim().length < 2) {
      errs.neighborhood = "Informe o bairro.";
    }
    if (values.city.trim().length < 2) {
      errs.city = "Informe a cidade.";
    }
    if (values.state.trim().length !== 2) {
      errs.state = "Selecione o estado (UF).";
    }

    return errs;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || submitting) return;

    const clientErrors = validateClientForm();
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setSubmitError("Revise os campos obrigatórios destacados abaixo para concluir.");
      const firstKey = Object.keys(clientErrors)[0];
      const el = document.getElementById(`completion-${firstKey}`);
      el?.focus();
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setFieldErrors({});

    try {
      const response = await customerCompletionService.submitPublicForm(token, {
        name: values.name.trim(),
        contact: values.contact.trim(),
        personType: values.personType,
        cpfCnpj: values.cpfCnpj.trim(),
        email: values.email.trim().toLowerCase(),
        birthDate: values.birthDate.trim() || undefined,
        zipCode: values.zipCode.trim(),
        address: values.address.trim(),
        number: values.number.trim(),
        complement: values.complement.trim() || undefined,
        neighborhood: values.neighborhood.trim(),
        city: values.city.trim(),
        state: values.state.trim().toUpperCase(),
      });
      setSubmittedSuccess(response.message || "Seu cadastro foi atualizado com sucesso!");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err: unknown) {
      if (err instanceof CustomerCompletionApiError) {
        if (err.fieldErrors && Object.keys(err.fieldErrors).length > 0) {
          setFieldErrors(err.fieldErrors);
        }
        if (err.status === 404 || err.status === 410) {
          setLoadError({ code: err.code, message: err.message });
        } else {
          setSubmitError(err.message);
        }
      } else {
        setSubmitError("Não foi possível enviar seus dados agora. Tente novamente.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleContactSupport = () => {
    const msg =
      "Olá! Preciso de um novo link para completar meu cadastro na Madrinha dos Personalizados.";
    const waUrl = buildWhatsappUrl(OFFICIAL_WHATSAPP_CONTACT, msg, { fallbackToOfficial: true });
    if (waUrl) openExternalUrl(waUrl);
  };

  const expiresFormatted = useMemo(() => {
    if (!sessionInfo?.expiresAt) return null;
    const d = new Date(sessionInfo.expiresAt);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  }, [sessionInfo]);

  const inputBaseClass =
    "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-white border text-[15px] text-[#1B2537] placeholder:text-[#1B2537]/40 transition-colors focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/35 focus:border-[#0F2C59]";

  const getFieldClass = (key: string) => {
    if (fieldErrors[key]) {
      return `${inputBaseClass} border-[#A88334] bg-[#FAF8F5]`;
    }
    if (isFieldPending(key)) {
      return `${inputBaseClass} border-[#D4AF37]/70 bg-[#FCF9F3]`;
    }
    return `${inputBaseClass} border-[#D4AF37]/30 hover:border-[#D4AF37]/60`;
  };

  return (
    <div className="min-h-screen w-full bg-[#FAF8F5] text-[#1B2537] flex flex-col">
      {/* Brand Header */}
      <header className="w-full bg-[linear-gradient(180deg,#F3ECDF_0%,#FAF8F5_100%)] border-b border-[#D4AF37]/25 px-2 sm:px-3 py-4 sm:py-5">
        <div className="w-full flex flex-col items-center justify-center text-center">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="flex flex-col items-center justify-center cursor-pointer group focus:outline-none"
            aria-label="Madrinha dos Personalizados"
          >
            <span
              className="text-[clamp(2.2rem,7vw,3.35rem)] text-[#0F2C59] leading-none tracking-wide whitespace-nowrap"
              style={{
                fontFamily: "'Mea Culpa', cursive",
                textShadow: "0 2px 16px rgba(212, 175, 55, 0.22)",
              }}
            >
              Madrinha
            </span>
            <span className="text-[10px] tracking-[0.28em] uppercase text-[#A88334] font-semibold -mt-0.5 whitespace-nowrap">
              dos Personalizados
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full px-2 sm:px-3 py-6 sm:py-9">
        <div className="w-full max-w-4xl mx-auto">
          {loading ? (
            <div className="bg-white rounded-2xl border border-[#D4AF37]/25 p-10 sm:p-14 flex flex-col items-center justify-center text-center">
              <Loader2 className="w-8 h-8 text-[#0F2C59] animate-spin mb-4" />
              <h1 className="text-[clamp(1.1rem,3vw,1.35rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                Validando seu link de cadastro
              </h1>
              <p className="text-sm text-[#1B2537]/70 mt-2">
                Aguarde um instante enquanto preparamos o formulário seguro.
              </p>
            </div>
          ) : submittedSuccess ? (
            <div className="bg-white rounded-2xl border border-[#D4AF37]/30 p-8 sm:p-12 text-center space-y-5">
              <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-2">
                <h1 className="text-[clamp(1.15rem,3.4vw,1.65rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                  {submittedSuccess}
                </h1>
                <p className="text-sm sm:text-base text-[#1B2537]/75 max-w-xl mx-auto leading-relaxed">
                  Obrigado por atualizar suas informações na Madrinha dos Personalizados.
                  Por segurança, este link individual foi encerrado automaticamente.
                </p>
              </div>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => navigate("/loja")}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#0F2C59] hover:bg-[#0B2246] text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Conhecer a loja
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#FCF9F3] hover:bg-[#F3ECDF] text-[#0F2C59] border border-[#D4AF37]/40 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Ir para o início
                </button>
              </div>
            </div>
          ) : loadError ? (
            <div className="bg-white rounded-2xl border border-[#D4AF37]/30 p-8 sm:p-12 text-center space-y-5">
              <div className="w-14 h-14 rounded-full bg-[#FCF9F3] border border-[#D4AF37]/45 text-[#A88334] flex items-center justify-center mx-auto">
                {loadError.code === "TOKEN_USED" ? (
                  <UserCheck className="w-7 h-7 text-emerald-700" />
                ) : loadError.code === "TOKEN_EXPIRED" ? (
                  <Clock className="w-7 h-7" />
                ) : (
                  <AlertCircle className="w-7 h-7 text-[#A88334]" />
                )}
              </div>
              <div className="space-y-2">
                <h1 className="text-[clamp(1.15rem,3.4vw,1.6rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                  {loadError.code === "TOKEN_USED"
                    ? "Cadastro já concluído"
                    : loadError.code === "TOKEN_EXPIRED"
                    ? "Link expirado"
                    : loadError.code === "TOKEN_REVOKED"
                    ? "Link substituído"
                    : "Link indisponível"}
                </h1>
                <p className="text-sm sm:text-base text-[#1B2537]/75 max-w-lg mx-auto leading-relaxed">
                  {loadError.message}
                </p>
              </div>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleContactSupport}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#0F2C59] hover:bg-[#0B2246] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  Falar pelo WhatsApp
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/")}
                  className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#FCF9F3] hover:bg-[#F3ECDF] text-[#0F2C59] border border-[#D4AF37]/40 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
                >
                  Voltar ao site
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-6">
              {/* Intro Header */}
              <section className="bg-white rounded-2xl border border-[#D4AF37]/25 p-5 sm:p-7 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <h1 className="text-[clamp(1.2rem,3.4vw,1.65rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    Complete seu cadastro
                  </h1>
                  <div className="flex items-center gap-2 text-xs text-[#A88334] font-medium">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      Link individual seguro
                      {expiresFormatted ? ` · válido até ${expiresFormatted}` : ""}
                    </span>
                  </div>
                </div>

                <p className="text-sm sm:text-[15px] text-[#1B2537]/80 leading-relaxed">
                  Olá, <strong className="font-semibold text-[#0F2C59]">{sessionInfo?.customerFirstName}</strong>!
                  Preencha os campos pendentes abaixo e confira seus dados para mantermos seu cadastro atualizado na Madrinha dos Personalizados.
                </p>

                {sessionInfo && sessionInfo.missingFields.length > 0 && (
                  <div className="pt-2 border-t border-[#D4AF37]/20 text-xs sm:text-sm text-[#1B2537]/85">
                    <span className="font-semibold text-[#A88334]">Informações pendentes: </span>
                    <span>{sessionInfo.missingSummary}</span>
                  </div>
                )}
              </section>

              {submitError && (
                <div
                  role="alert"
                  className="bg-[#FAF8F5] border border-[#A88334]/50 text-[#0F2C59] rounded-xl px-4 py-3 text-sm flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-[#A88334]" />
                  <span>{submitError}</span>
                </div>
              )}

              {/* Block 1: Identificação e Documento */}
              <section className="bg-white rounded-2xl border border-[#D4AF37]/25 p-5 sm:p-7 space-y-5">
                <div className="border-b border-[#D4AF37]/20 pb-3">
                  <h2 className="text-[clamp(1rem,2.6vw,1.15rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    Dados de identificação
                  </h2>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Nome completo */}
                  <div className="md:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-name" className="text-sm font-medium text-[#1B2537]">
                        Nome completo <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("name") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-name"
                      type="text"
                      autoComplete="name"
                      value={values.name}
                      onChange={(e) => handleFieldChange("name", e.target.value)}
                      placeholder="Seu nome completo"
                      aria-invalid={Boolean(fieldErrors.name)}
                      className={getFieldClass("name")}
                    />
                    {fieldErrors.name && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.name}</p>
                    )}
                  </div>

                  {/* WhatsApp */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-contact" className="text-sm font-medium text-[#1B2537]">
                        WhatsApp <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("contact") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-contact"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={values.contact}
                      onChange={(e) => handleFieldChange("contact", formatPhone(e.target.value))}
                      placeholder="(44) 99999-9999"
                      aria-invalid={Boolean(fieldErrors.contact)}
                      className={getFieldClass("contact")}
                    />
                    {fieldErrors.contact && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.contact}</p>
                    )}
                  </div>

                  {/* Tipo de pessoa */}
                  <div className="space-y-1.5">
                    <span className="text-sm font-medium text-[#1B2537] block">
                      Tipo de pessoa <span className="text-[#A88334]">*</span>
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Tipo de pessoa"
                      className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F3ECDF]/75 border border-[#D4AF37]/25"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={values.personType === "PF"}
                        onClick={() => handlePersonTypeChange("PF")}
                        className={`min-h-[38px] rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          values.personType === "PF"
                            ? "bg-[#0F2C59] text-white"
                            : "text-[#1B2537]/80 hover:text-[#0F2C59]"
                        }`}
                      >
                        Pessoa Física
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={values.personType === "PJ"}
                        onClick={() => handlePersonTypeChange("PJ")}
                        className={`min-h-[38px] rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          values.personType === "PJ"
                            ? "bg-[#0F2C59] text-white"
                            : "text-[#1B2537]/80 hover:text-[#0F2C59]"
                        }`}
                      >
                        Pessoa Jurídica
                      </button>
                    </div>
                  </div>

                  {/* CPF ou CNPJ */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-cpfCnpj" className="text-sm font-medium text-[#1B2537]">
                        {values.personType === "PJ" ? "CNPJ" : "CPF"}{" "}
                        {!sessionInfo?.prefill.hasValidDocumentOnFile && (
                          <span className="text-[#A88334]">*</span>
                        )}
                      </label>
                      {isFieldPending("cpfCnpj") ? (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      ) : sessionInfo?.prefill.hasValidDocumentOnFile ? (
                        <span className="text-xs text-emerald-700 font-medium">Já cadastrado</span>
                      ) : null}
                    </div>
                    <input
                      id="completion-cpfCnpj"
                      type="text"
                      inputMode="numeric"
                      value={values.cpfCnpj}
                      onChange={(e) => handleCpfCnpjChange(e.target.value)}
                      placeholder={
                        sessionInfo?.prefill.hasValidDocumentOnFile
                          ? "Deixe em branco para manter o documento atual"
                          : values.personType === "PJ"
                            ? "00.000.000/0000-00"
                            : "000.000.000-00"
                      }
                      aria-invalid={Boolean(fieldErrors.cpfCnpj)}
                      className={getFieldClass("cpfCnpj")}
                    />
                    {sessionInfo?.prefill.hasValidDocumentOnFile && !fieldErrors.cpfCnpj && (
                      <p className="text-xs text-[#1B2537]/60">
                        Por segurança, não exibimos o documento já salvo. Deixe em branco para manter ou informe um novo{" "}
                        {values.personType === "PJ" ? "CNPJ" : "CPF"} caso deseje atualizar.
                      </p>
                    )}
                    {fieldErrors.cpfCnpj && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.cpfCnpj}</p>
                    )}
                  </div>

                  {/* E-mail */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-email" className="text-sm font-medium text-[#1B2537]">
                        E-mail <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("email") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-email"
                      type="email"
                      autoComplete="email"
                      value={values.email}
                      onChange={(e) => handleFieldChange("email", e.target.value)}
                      placeholder="seuemail@exemplo.com"
                      aria-invalid={Boolean(fieldErrors.email)}
                      className={getFieldClass("email")}
                    />
                    {fieldErrors.email && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.email}</p>
                    )}
                  </div>

                  {/* Data de nascimento (opcional) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-birthDate" className="text-sm font-medium text-[#1B2537]">
                        Data de nascimento
                      </label>
                      <span className="text-xs text-[#1B2537]/50">Opcional</span>
                    </div>
                    <input
                      id="completion-birthDate"
                      type="date"
                      value={values.birthDate}
                      onChange={(e) => handleFieldChange("birthDate", e.target.value)}
                      aria-invalid={Boolean(fieldErrors.birthDate)}
                      className={getFieldClass("birthDate")}
                    />
                    {fieldErrors.birthDate && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.birthDate}</p>
                    )}
                  </div>
                </div>
              </section>

              {/* Block 2: Endereço completo */}
              <section className="bg-white rounded-2xl border border-[#D4AF37]/25 p-5 sm:p-7 space-y-5">
                <div className="border-b border-[#D4AF37]/20 pb-3 flex items-center justify-between gap-2">
                  <h2 className="text-[clamp(1rem,2.6vw,1.15rem)] font-semibold text-[#0F2C59] whitespace-nowrap">
                    Endereço completo
                  </h2>
                  <span className="text-xs text-[#A88334] inline-flex items-center gap-1 whitespace-nowrap">
                    <MapPin className="w-3.5 h-3.5" />
                    Busca automática por CEP
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-6 gap-4">
                  {/* CEP */}
                  <div className="sm:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-zipCode" className="text-sm font-medium text-[#1B2537]">
                        CEP <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("zipCode") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="completion-zipCode"
                        type="text"
                        inputMode="numeric"
                        autoComplete="postal-code"
                        value={values.zipCode}
                        onChange={(e) => handleCepChange(e.target.value)}
                        onBlur={() => void lookupCep(values.zipCode)}
                        placeholder="00000-000"
                        aria-invalid={Boolean(fieldErrors.zipCode)}
                        className={getFieldClass("zipCode")}
                      />
                      {loadingCep && (
                        <Loader2 className="w-4 h-4 text-[#0F2C59] animate-spin absolute right-3.5 top-1/2 -translate-y-1/2" />
                      )}
                    </div>
                    {fieldErrors.zipCode && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.zipCode}</p>
                    )}
                    {cepNotice && !fieldErrors.zipCode && (
                      <p className="text-xs text-[#A88334]">{cepNotice}</p>
                    )}
                  </div>

                  {/* Rua / Logradouro */}
                  <div className="sm:col-span-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-address" className="text-sm font-medium text-[#1B2537]">
                        Rua / Logradouro <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("address") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-address"
                      type="text"
                      autoComplete="street-address"
                      value={values.address}
                      onChange={(e) => handleFieldChange("address", e.target.value)}
                      placeholder="Nome da rua, avenida..."
                      aria-invalid={Boolean(fieldErrors.address)}
                      className={getFieldClass("address")}
                    />
                    {fieldErrors.address && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.address}</p>
                    )}
                  </div>

                  {/* Número */}
                  <div className="sm:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-number" className="text-sm font-medium text-[#1B2537]">
                        Número <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("number") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-number"
                      ref={numberInputRef}
                      type="text"
                      value={values.number}
                      onChange={(e) => handleFieldChange("number", e.target.value)}
                      placeholder="Ex: 123 ou S/N"
                      aria-invalid={Boolean(fieldErrors.number)}
                      className={getFieldClass("number")}
                    />
                    {fieldErrors.number && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.number}</p>
                    )}
                  </div>

                  {/* Complemento */}
                  <div className="sm:col-span-4 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-complement" className="text-sm font-medium text-[#1B2537]">
                        Complemento
                      </label>
                      <span className="text-xs text-[#1B2537]/50">Opcional</span>
                    </div>
                    <input
                      id="completion-complement"
                      type="text"
                      value={values.complement}
                      onChange={(e) => handleFieldChange("complement", e.target.value)}
                      placeholder="Apartamento, bloco, referência..."
                      className={getFieldClass("complement")}
                    />
                  </div>

                  {/* Bairro */}
                  <div className="sm:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-neighborhood" className="text-sm font-medium text-[#1B2537]">
                        Bairro <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("neighborhood") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-neighborhood"
                      type="text"
                      value={values.neighborhood}
                      onChange={(e) => handleFieldChange("neighborhood", e.target.value)}
                      placeholder="Seu bairro"
                      aria-invalid={Boolean(fieldErrors.neighborhood)}
                      className={getFieldClass("neighborhood")}
                    />
                    {fieldErrors.neighborhood && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.neighborhood}</p>
                    )}
                  </div>

                  {/* Cidade */}
                  <div className="sm:col-span-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-city" className="text-sm font-medium text-[#1B2537]">
                        Cidade <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("city") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <input
                      id="completion-city"
                      type="text"
                      autoComplete="address-level2"
                      value={values.city}
                      onChange={(e) => handleFieldChange("city", e.target.value)}
                      placeholder="Sua cidade"
                      aria-invalid={Boolean(fieldErrors.city)}
                      className={getFieldClass("city")}
                    />
                    {fieldErrors.city && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.city}</p>
                    )}
                  </div>

                  {/* UF */}
                  <div className="sm:col-span-1 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="completion-state" className="text-sm font-medium text-[#1B2537]">
                        UF <span className="text-[#A88334]">*</span>
                      </label>
                      {isFieldPending("state") && (
                        <span className="text-xs font-medium text-[#A88334]">Pendente</span>
                      )}
                    </div>
                    <select
                      id="completion-state"
                      value={values.state}
                      onChange={(e) => handleFieldChange("state", e.target.value)}
                      aria-invalid={Boolean(fieldErrors.state)}
                      className={getFieldClass("state")}
                    >
                      <option value="">UF</option>
                      {BRAZILIAN_UFS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.state && (
                      <p className="text-xs text-[#A88334]">{fieldErrors.state}</p>
                    )}
                  </div>
                </div>
              </section>

              {/* Submit Action */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
                <p className="text-xs text-[#1B2537]/65">
                  Seus dados são utilizados exclusivamente pela Madrinha dos Personalizados para atendimento, entregas e notas fiscais.
                </p>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[48px] px-7 py-3 rounded-xl bg-[#0F2C59] hover:bg-[#0B2246] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Salvando cadastro...</span>
                    </>
                  ) : (
                    <span>Salvar e concluir cadastro</span>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      {/* Quiet Footer */}
      <footer className="w-full border-t border-[#D4AF37]/20 bg-[#F3ECDF]/50 px-2 sm:px-3 py-4 text-center text-xs text-[#1B2537]/65">
        Madrinha dos Personalizados · Atualização segura de cadastro
      </footer>
    </div>
  );
};
