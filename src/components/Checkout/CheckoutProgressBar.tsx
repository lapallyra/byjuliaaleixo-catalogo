import React from "react";
import {
  Package,
  Truck,
  CreditCard,
  MessageCircle,
  CheckCircle2,
} from "lucide-react";

export type CheckoutStep = 1 | 2 | 3 | 4;

interface CheckoutProgressBarProps {
  currentStep: CheckoutStep;
  onSelectStep?: (step: CheckoutStep) => void;
  isCompletedOrder?: boolean;
}

interface StepConfig {
  step: CheckoutStep;
  title: string;
  mobileLabel: string;
  subtitle: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

const CHECKOUT_STEPS: StepConfig[] = [
  {
    step: 1,
    title: "Resumo da Compra / Personalização",
    mobileLabel: "Resumo",
    subtitle: "Conferência de itens e arte",
    icon: Package,
  },
  {
    step: 2,
    title: "Dados e Frete",
    mobileLabel: "Dados e Frete",
    subtitle: "Cadastro, endereço e envio",
    icon: Truck,
  },
  {
    step: 3,
    title: "Pagamento",
    mobileLabel: "Pagamento",
    subtitle: "Pix ou cartão de crédito",
    icon: CreditCard,
  },
  {
    step: 4,
    title: "Confirmação e WhatsApp",
    mobileLabel: "Confirmação",
    subtitle: "Envio do resumo ao madrinha",
    icon: MessageCircle,
  },
];

export const CheckoutProgressBar: React.FC<CheckoutProgressBarProps> = ({
  currentStep,
  onSelectStep,
  isCompletedOrder = false,
}) => {
  const activeStepInfo =
    CHECKOUT_STEPS.find((item) => item.step === currentStep) || CHECKOUT_STEPS[0];
  const progressPercent = Math.round((currentStep / 4) * 100);
  const trackScale = isCompletedOrder ? 1 : (currentStep - 1) / 3;

  return (
    <section
      aria-label="Progresso da finalização do pedido"
      className="w-full bg-[#FAF8F5] border-b border-[#D4AF37]/30 px-2 sm:px-3 py-3 sm:py-4"
    >
      <div className="w-full space-y-3">
        {/* Linha superior: Título da etapa atual em 1 linha + progresso numérico tabular */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2">
            <span className="text-[11px] font-bold text-[#A88334] tabular-nums shrink-0">
              {currentStep}.
            </span>
            <h2 className="whitespace-nowrap truncate text-[clamp(0.85rem,2.1vw,1.05rem)] font-bold text-[#0F2C59] tracking-tight">
              {activeStepInfo.title}
            </h2>
          </div>

          <div className="shrink-0 flex items-center gap-2 text-[11px] sm:text-xs font-semibold text-[#1B2537]/75 tabular-nums whitespace-nowrap">
            <span>Etapa {currentStep} de 4</span>
            <span aria-hidden="true" className="text-[#D4AF37]">
              ·
            </span>
            <span className="text-[#0F2C59] font-bold">{progressPercent}%</span>
          </div>
        </div>

        {/* Barra contínua de progresso (visível em todas as telas, foco principal no mobile) */}
        <div
          role="progressbar"
          aria-valuenow={progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Etapa ${currentStep} de 4: ${activeStepInfo.title}`}
          className="relative w-full h-2 rounded-full bg-[#F3ECDF] overflow-hidden border border-[#D4AF37]/20"
        >
          <div
            className="h-full w-full origin-left bg-gradient-to-r from-[#0F2C59] via-[#1B427E] to-[#D4AF37] transition-transform duration-300 ease-out"
            style={{
              transform: `scaleX(${Math.max(0.25, currentStep / 4)})`,
            }}
          />
        </div>

        {/* Stepper visual conectado das 4 etapas */}
        <nav aria-label="Etapas do checkout" className="relative pt-1">
          {/* Trilha de conexão horizontal no desktop */}
          <div
            aria-hidden="true"
            className="hidden md:block absolute top-[22px] left-[12.5%] right-[12.5%] h-0.5 bg-[#E6DCCA] overflow-hidden"
          >
            <div
              className="h-full w-full origin-left bg-[#D4AF37] transition-transform duration-300 ease-out"
              style={{ transform: `scaleX(${trackScale})` }}
            />
          </div>

          <ol className="grid grid-cols-4 gap-1.5 sm:gap-3 relative z-10">
            {CHECKOUT_STEPS.map((item) => {
              const Icon = item.icon;
              const isCompleted =
                currentStep > item.step || (isCompletedOrder && item.step === 4);
              const isActive = currentStep === item.step && !isCompleted;
              const isClickable = Boolean(onSelectStep && item.step < currentStep);

              return (
                <li key={item.step} className="min-w-0">
                  <button
                    type="button"
                    disabled={!isClickable}
                    onClick={() => {
                      if (isClickable && onSelectStep) {
                        onSelectStep(item.step);
                      }
                    }}
                    aria-current={isActive ? "step" : undefined}
                    className={`w-full min-h-[44px] flex flex-col items-center text-center rounded-xl px-1.5 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2C59] ${
                      isClickable
                        ? "cursor-pointer hover:bg-[#F3ECDF]/70"
                        : "cursor-default"
                    }`}
                  >
                    {/* Nó da etapa */}
                    <div
                      className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center border transition-all shrink-0 ${
                        isCompleted
                          ? "bg-[#D4AF37] border-[#D4AF37] text-[#0F2C59] shadow-xs"
                          : isActive
                            ? "bg-[#0F2C59] border-[#0F2C59] text-white ring-3 ring-[#D4AF37]/35 shadow-sm"
                            : "bg-[#FCF9F3] border-[#D4AF37]/30 text-[#1B2537]/45"
                      }`}
                    >
                      {isCompleted ? (
                        <CheckCircle2 size={16} strokeWidth={2.5} />
                      ) : (
                        <Icon size={15} />
                      )}
                    </div>

                    {/* Rótulo da etapa */}
                    <div className="mt-1.5 w-full min-w-0">
                      <p
                        className={`text-[10px] sm:text-xs font-bold leading-tight truncate ${
                          isActive
                            ? "text-[#0F2C59]"
                            : isCompleted
                              ? "text-[#1B2537]"
                              : "text-[#1B2537]/50"
                        }`}
                        title={item.title}
                      >
                        <span className="tabular-nums mr-1">{item.step}.</span>
                        <span className="hidden md:inline">{item.title}</span>
                        <span className="md:hidden">{item.mobileLabel}</span>
                      </p>
                      <p
                        className={`hidden lg:block text-[10px] mt-0.5 truncate ${
                          isActive ? "text-[#A88334] font-medium" : "text-[#1B2537]/55"
                        }`}
                      >
                        {item.subtitle}
                      </p>
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>
    </section>
  );
};
