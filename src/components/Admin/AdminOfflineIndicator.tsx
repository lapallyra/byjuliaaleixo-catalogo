import React from "react";
import type { AdminOfflineVisualState } from "../../hooks/useAdminOffline";

interface AdminOfflineIndicatorProps {
  visualState: AdminOfflineVisualState;
  pendingCount: number;
  conflictCount?: number;
  onClick: () => void;
}

const STATE_CONFIG: Record<
  AdminOfflineVisualState,
  {
    dotClass: string;
    label: string;
    textClass: string;
    borderClass: string;
    title: string;
  }
> = {
  online: {
    dotClass: "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.55)]",
    label: "Online",
    textClass: "text-[#0F2C59]",
    borderClass: "border-[#0F2C59]/12 hover:border-[#D4AF37]/50",
    title: "Painel online e sincronizado — clique para abrir a Central Offline",
  },
  offline: {
    dotClass: "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.6)]",
    label: "Offline",
    textClass: "text-amber-800",
    borderClass: "border-amber-300/80 hover:border-amber-400",
    title: "Modo offline ativo — consultas, rascunhos e checklist protegidos localmente",
  },
  syncing: {
    dotClass: "bg-[#0F2C59] animate-pulse shadow-[0_0_8px_rgba(15,44,89,0.55)]",
    label: "Sincronizando",
    textClass: "text-[#0F2C59]",
    borderClass: "border-[#D4AF37]/60",
    title: "Sincronizando alterações pendentes com o servidor",
  },
  pending: {
    dotClass: "bg-[#D4AF37] shadow-[0_0_8px_rgba(212,175,55,0.65)]",
    label: "Alterações pendentes",
    textClass: "text-[#0F2C59]",
    borderClass: "border-[#D4AF37]/60 hover:border-[#A88334]",
    title: "Existem alterações locais aguardando envio ao servidor",
  },
};

export const AdminOfflineIndicator: React.FC<AdminOfflineIndicatorProps> = ({
  visualState,
  pendingCount,
  conflictCount = 0,
  onClick,
}) => {
  const cfg = STATE_CONFIG[visualState];

  return (
    <button
      type="button"
      onClick={onClick}
      title={cfg.title}
      aria-label={`Status de conexão: ${cfg.label}${pendingCount > 0 ? `, ${pendingCount} pendente(s)` : ""}`}
      className={`h-[38px] px-2.5 sm:px-3 rounded-[10px] bg-white/75 backdrop-blur-md border ${cfg.borderClass} inline-flex items-center gap-2 text-[12px] font-medium ${cfg.textClass} shrink-0 cursor-pointer transition-all shadow-[0_4px_14px_-6px_rgba(15,44,89,0.22),inset_0_-1px_0_rgba(212,175,55,0.35)] hover:shadow-[0_6px_18px_-6px_rgba(212,175,55,0.35)]`}
    >
      <span className={`w-2 h-2 rounded-full shrink-0 ${cfg.dotClass}`} />
      <span className="hidden md:inline whitespace-nowrap">{cfg.label}</span>
      {pendingCount > 0 && (
        <span
          className={`min-w-[18px] h-[18px] px-1 rounded-[6px] text-[10px] font-semibold inline-flex items-center justify-center tabular-nums ${
            conflictCount > 0
              ? "bg-rose-600 text-white"
              : "bg-[#0F2C59] text-[#FAF8F5] border border-[#D4AF37]/70"
          }`}
        >
          {pendingCount > 99 ? "99+" : pendingCount}
        </span>
      )}
    </button>
  );
};
