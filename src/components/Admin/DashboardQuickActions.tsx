import React, { useState } from "react";
import { ShoppingBag, UserPlus, Layers, Store } from "lucide-react";
import imgNovoPedido from "../../assets/images/admin_3d_novo_pedido.png";
import imgNovoCliente from "../../assets/images/admin_3d_novo_cliente.png";
import imgNovoInsumo from "../../assets/images/admin_3d_novo_insumo.png";
import imgNovaCompra from "../../assets/images/admin_3d_nova_compra.png";
import { ADMIN_TOKENS } from "./ui";

export type DashboardQuickActionId =
  | "new_order"
  | "new_client"
  | "new_insumo"
  | "new_purchase";

interface QuickActionItem {
  id: DashboardQuickActionId;
  label: string;
  image: string;
  imageAlt: string;
  reflectionClass: string;
  fallbackIcon: React.ReactNode;
}

const QUICK_ACTIONS: QuickActionItem[] = [
  {
    id: "new_order",
    label: "Novo pedido",
    image: imgNovoPedido,
    imageAlt: "Ilustração 3D de caixa de presente rosa para novo pedido",
    reflectionClass: "admin-quick-card-rose",
    fallbackIcon: <ShoppingBag size={20} strokeWidth={1.6} className="text-[#DB2777]" />,
  },
  {
    id: "new_client",
    label: "Novo cliente",
    image: imgNovoCliente,
    imageAlt: "Ilustração 3D de caderno lilás para novo cliente",
    reflectionClass: "admin-quick-card-lilac",
    fallbackIcon: <UserPlus size={20} strokeWidth={1.6} className="text-[#8B5CF6]" />,
  },
  {
    id: "new_insumo",
    label: "Novo insumo",
    image: imgNovoInsumo,
    imageAlt: "Ilustração 3D de carretel de linha rosa bebê para novo insumo",
    reflectionClass: "admin-quick-card-babypink",
    fallbackIcon: <Layers size={20} strokeWidth={1.6} className="text-[#EC4899]" />,
  },
  {
    id: "new_purchase",
    label: "Nova compra",
    image: imgNovaCompra,
    imageAlt: "Ilustração 3D de sacola azul bebê para nova compra",
    reflectionClass: "admin-quick-card-sky",
    fallbackIcon: <Store size={20} strokeWidth={1.6} className="text-[#0284C7]" />,
  },
];

interface DashboardQuickActionsProps {
  onSelect: (actionId: DashboardQuickActionId) => void;
}

export const DashboardQuickActions: React.FC<DashboardQuickActionsProps> = ({
  onSelect,
}) => {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  return (
    <section aria-label="Ações rápidas">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 w-full">
        {QUICK_ACTIONS.map((item) => {
          const hasFailed = Boolean(failedImages[item.id]);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`admin-quick-card ${item.reflectionClass} group relative w-full h-[68px] lg:h-[72px] px-3.5 sm:px-4 rounded-[16px] flex items-center justify-between gap-2.5 text-left cursor-pointer overflow-hidden focus-visible:outline-none`}
              style={{ fontFamily: ADMIN_TOKENS.typography.fontFamily }}
            >
              {/* Soft specular top-edge glass sheen */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent via-white to-transparent opacity-95"
              />

              <span className="relative z-10 text-[13.5px] sm:text-[14.5px] font-semibold text-[#1E293B] tracking-[-0.01em] leading-snug whitespace-nowrap truncate">
                {item.label}
              </span>

              <div className="relative z-10 w-11 h-11 sm:w-[52px] sm:h-[52px] shrink-0 flex items-center justify-center">
                {!hasFailed ? (
                  <img
                    src={item.image}
                    alt={item.imageAlt}
                    referrerPolicy="no-referrer"
                    loading="eager"
                    decoding="async"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [item.id]: true }))
                    }
                    className="w-full h-full object-contain select-none pointer-events-none drop-shadow-[0_6px_12px_rgba(15,23,42,0.10)] transition-transform duration-200 ease-out group-hover:scale-[1.06] group-hover:-translate-y-0.5"
                  />
                ) : (
                  <div className="admin-icon-orb w-10 h-10 rounded-[12px] flex items-center justify-center">
                    {item.fallbackIcon}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};
