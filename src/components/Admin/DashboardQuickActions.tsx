import React from "react";
import { Plus } from "lucide-react";

export type DashboardQuickActionId =
  | "new_order"
  | "new_client"
  | "new_insumo"
  | "new_purchase";

interface QuickActionItem {
  id: DashboardQuickActionId;
  label: string;
  accentClass: string;
  iconColorClass: string;
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    id: "new_order",
    label: "Novo pedido",
    accentClass: "dashboard-action-rose",
    iconColorClass: "text-[#DB2777]",
  },
  {
    id: "new_client",
    label: "Novo cliente",
    accentClass: "dashboard-action-lilac",
    iconColorClass: "text-[#7C3AED]",
  },
  {
    id: "new_insumo",
    label: "Novo insumo",
    accentClass: "dashboard-action-pink",
    iconColorClass: "text-[#E11D74]",
  },
  {
    id: "new_purchase",
    label: "Nova compra",
    accentClass: "dashboard-action-sky",
    iconColorClass: "text-[#0284C7]",
  },
];

interface DashboardQuickActionsProps {
  onSelect: (actionId: DashboardQuickActionId) => void;
}

export const DashboardQuickActions: React.FC<DashboardQuickActionsProps> = ({
  onSelect,
}) => {
  return (
    <div
      role="group"
      aria-label="Ações rápidas"
      className="grid grid-cols-2 sm:flex sm:flex-wrap lg:flex-nowrap items-center gap-2 w-full sm:w-auto"
    >
      {QUICK_ACTIONS.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item.id)}
          className={`dashboard-action-btn ${item.accentClass} h-[38px] min-h-[38px] px-3 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium text-[#1E293B] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300/60`}
        >
          <Plus size={16} strokeWidth={2} className={`${item.iconColorClass} shrink-0`} />
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );
};
