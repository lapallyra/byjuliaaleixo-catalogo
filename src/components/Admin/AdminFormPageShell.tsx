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
      <div className="w-full admin-glass-surface admin-glass-reflect-lilac rounded-[16px] flex flex-col overflow-hidden">
        <div className="bg-white/85 backdrop-blur-md border-b border-slate-200/75 px-4 py-3.5 sm:px-6 sm:py-4 shrink-0 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="admin-btn-secondary h-[40px] px-3.5 rounded-[12px] flex items-center gap-1.5 text-[14px] font-medium shrink-0 cursor-pointer"
              title={backLabel}
            >
              <ArrowLeft size={16} strokeWidth={1.75} />
              <span className="hidden sm:inline">{backLabel}</span>
            </button>

            <div className="flex items-center gap-3 min-w-0">
              {icon && (
                <div className="admin-icon-orb w-10 h-10 rounded-[12px] text-[#DB2777] flex items-center justify-center shrink-0">
                  {icon}
                </div>
              )}
              <div className="min-w-0">
                {breadcrumb && (
                  <span className="text-[12px] font-medium text-[#64748B] block truncate">
                    {breadcrumb}
                  </span>
                )}
                <h1 className="whitespace-nowrap text-[clamp(1.125rem,2.4vw,1.5rem)] font-semibold text-[#1E293B] tracking-[-0.02em] leading-tight">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-[13px] text-[#64748B] mt-0.5 truncate">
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
              className="admin-btn-secondary w-[40px] h-[40px] p-0 rounded-[12px] flex items-center justify-center text-[#64748B] hover:text-[#1E293B] cursor-pointer"
              aria-label="Fechar página de cadastro"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="w-full flex-1 flex flex-col bg-white/95">{children}</div>
      </div>
    </div>
  );
};
