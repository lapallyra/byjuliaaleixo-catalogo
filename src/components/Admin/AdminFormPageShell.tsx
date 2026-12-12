import React, { useEffect, useRef } from "react";
import { ArrowLeft, X } from "lucide-react";

interface AdminFormPageShellProps {
  title: string;
  subtitle?: string;
  breadcrumb?: string;
  backLabel?: string;
  icon?: React.ReactNode;
  onBack: () => void;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export const AdminFormPageShell: React.FC<AdminFormPageShellProps> = ({
  title,
  subtitle,
  breadcrumb,
  backLabel = "Voltar",
  icon,
  onBack,
  headerRight,
  children,
  className = "",
}) => {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (el) {
      let parent = el.parentElement;
      while (parent) {
        const style = window.getComputedStyle(parent);
        if (
          style.overflowY === "auto" ||
          style.overflowY === "scroll" ||
          parent.classList.contains("overflow-y-auto")
        ) {
          parent.scrollTo({ top: 0, behavior: "auto" });
          break;
        }
        parent = parent.parentElement;
      }
    }
    window.scrollTo({ top: 0, behavior: "auto" });
  }, []);

  return (
    <div
      ref={rootRef}
      className={`w-full px-2 sm:px-3 pb-12 animate-in fade-in duration-200 ${className}`}
    >
      <div className="w-full bg-white rounded-2xl border border-[#D4AF37]/25 shadow-sm flex flex-col overflow-hidden">
        <div className="bg-[#FAF8F5] border-b border-[#D4AF37]/20 px-4 py-3.5 sm:px-6 sm:py-4 shrink-0 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="px-3 py-2 rounded-xl bg-white hover:bg-[#F3ECDF] text-[#0F2C59] transition-all border border-slate-200/80 flex items-center gap-1.5 text-xs font-bold shrink-0 cursor-pointer"
              title={backLabel}
            >
              <ArrowLeft size={15} />
              <span className="hidden sm:inline">{backLabel}</span>
            </button>

            <div className="flex items-center gap-3 min-w-0">
              {icon && (
                <div className="w-9 h-9 rounded-xl bg-[#0F2C59] text-[#D4AF37] flex items-center justify-center shrink-0 shadow-xs">
                  {icon}
                </div>
              )}
              <div className="min-w-0">
                {breadcrumb && (
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#A88334] block truncate">
                    {breadcrumb}
                  </span>
                )}
                <h1 className="whitespace-nowrap text-[clamp(0.95rem,2.3vw,1.25rem)] font-black text-[#0F2C59] tracking-tight leading-tight">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-[11px] text-[#1B2537]/70 mt-0.5 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={onBack}
              className="p-2 rounded-xl bg-white hover:bg-[#F3ECDF] text-slate-500 hover:text-[#0F2C59] transition-all border border-slate-200/80 cursor-pointer"
              aria-label="Fechar página de cadastro"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="w-full flex-1 flex flex-col bg-white">{children}</div>
      </div>
    </div>
  );
};
