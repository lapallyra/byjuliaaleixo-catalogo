import React from "react";
import { Minus, Plus, Package, Wrench, Check } from "lucide-react";
import type { CheckoutAddon, SelectedOrderAddon } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import {
  buildSelectedAddonSnapshot,
  calculateAddonLineTotal,
  getAddonChargeModeLabel,
  normalizeAddonChargeMode,
  normalizeAddonSourceType,
  normalizeSelectedAddonsForItem,
} from "@lapallyra/domain-rules";

interface OrderItemAddonsSelectorProps {
  availableAddons: CheckoutAddon[];
  selectedAddons: SelectedOrderAddon[] | any[] | undefined;
  itemQuantity: number;
  onChange: (nextSelected: SelectedOrderAddon[]) => void;
  variant?: "storefront" | "admin";
  title?: string;
  readOnly?: boolean;
}

export const OrderItemAddonsSelector: React.FC<OrderItemAddonsSelectorProps> = ({
  availableAddons,
  selectedAddons,
  itemQuantity,
  onChange,
  variant = "storefront",
  title = "Adicionais disponíveis",
  readOnly = false,
}) => {
  const safeItemQty = Math.max(1, Number(itemQuantity) || 1);
  const currentSelected = normalizeSelectedAddonsForItem(selectedAddons, safeItemQty);

  // Merge any historical selected addons that may no longer be in availableAddons
  // so legacy orders keep displaying and preserving them cleanly.
  const availableIds = new Set(availableAddons.map((a) => a.id));
  const legacySelectedOnly = currentSelected.filter((s) => !availableIds.has(s.addonId));

  if (availableAddons.length === 0 && legacySelectedOnly.length === 0) {
    return null;
  }

  const isStorefront = variant === "storefront";

  const selectedMap = new Map<string, SelectedOrderAddon>();
  for (const s of currentSelected) {
    selectedMap.set(s.addonId, s);
  }

  const toggleAddon = (addon: CheckoutAddon) => {
    if (readOnly) return;
    if (selectedMap.has(addon.id)) {
      onChange(currentSelected.filter((s) => s.addonId !== addon.id));
    } else {
      const next = [...currentSelected, buildSelectedAddonSnapshot(addon, 1, safeItemQty)];
      onChange(next);
    }
  };

  const updateAddonQuantity = (addonId: string, delta: number) => {
    if (readOnly) return;
    const existing = selectedMap.get(addonId);
    if (!existing) return;
    const nextQty = existing.quantity + delta;
    if (nextQty <= 0) {
      onChange(currentSelected.filter((s) => s.addonId !== addonId));
      return;
    }
    const next = currentSelected.map((s) =>
      s.addonId === addonId
        ? {
            ...s,
            quantity: nextQty,
            totalPrice: calculateAddonLineTotal(s.unitPrice, nextQty, safeItemQty, s.chargeMode),
          }
        : s
    );
    onChange(next);
  };

  const addonsSubtotal = currentSelected.reduce((sum, s) => sum + s.totalPrice, 0);

  return (
    <div
      className={
        isStorefront
          ? "space-y-2.5 rounded-2xl border border-[#D4AF37]/30 bg-[#FCF9F3] p-3.5"
          : "space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3"
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={
            isStorefront
              ? "text-[11px] font-bold uppercase tracking-wider text-[#0F2C59]"
              : "text-[11px] font-semibold uppercase tracking-wide text-slate-700"
          }
        >
          {title}
        </span>
        {addonsSubtotal > 0 && (
          <span
            className={
              isStorefront
                ? "text-[11px] font-bold text-[#A88334]"
                : "text-[11px] font-semibold text-emerald-700"
            }
          >
            + {formatCurrency(addonsSubtotal)}
          </span>
        )}
      </div>

      <div className="space-y-2">
        {availableAddons.map((addon) => {
          const selected = selectedMap.get(addon.id);
          const isSelected = Boolean(selected);
          const sourceType = normalizeAddonSourceType(addon);
          const chargeMode = selected
            ? selected.chargeMode
            : normalizeAddonChargeMode(addon.chargeMode);
          const unitPrice = selected ? selected.unitPrice : addon.price;
          const addonQty = selected ? selected.quantity : 1;
          const lineTotal = calculateAddonLineTotal(unitPrice, addonQty, safeItemQty, chargeMode);

          return (
            <div
              key={addon.id}
              className={`rounded-xl border transition-all p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                isSelected
                  ? isStorefront
                    ? "bg-white border-[#0F2C59]/40 shadow-xs"
                    : "bg-white border-[#0F2C59]/40 shadow-2xs"
                  : isStorefront
                  ? "bg-white/70 border-[#D4AF37]/20 hover:border-[#0F2C59]/25"
                  : "bg-white border-slate-200 hover:border-slate-300"
              }`}
            >
              <button
                type="button"
                disabled={readOnly}
                onClick={() => toggleAddon(addon)}
                className="flex items-start gap-2.5 text-left flex-1 min-w-0"
              >
                <span
                  className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                    isSelected
                      ? "bg-[#0F2C59] border-[#0F2C59] text-white"
                      : "bg-white border-slate-300"
                  }`}
                >
                  {isSelected && <Check size={11} strokeWidth={3} />}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-semibold text-[#1B2537] leading-tight">
                      {addon.name}
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-semibold ${
                        sourceType === "stock"
                          ? "bg-blue-50 text-[#0F2C59]"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {sourceType === "stock" ? <Package size={9} /> : <Wrench size={9} />}
                      {sourceType === "stock" ? "Físico" : "Serviço"}
                    </span>
                    <span className="text-[9px] font-medium text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                      {getAddonChargeModeLabel(chargeMode, true)}
                    </span>
                    {addon.active === false && (
                      <span className="text-[9px] font-semibold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded">
                        Inativo
                      </span>
                    )}
                  </div>
                  {addon.description && (
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      {addon.description}
                    </p>
                  )}
                  <p className="text-[10px] text-slate-500 mt-0.5">
                    {formatCurrency(unitPrice)}{" "}
                    {chargeMode === "per_item"
                      ? "fixo por item do pedido"
                      : `por unidade (${safeItemQty} un. no item)`}
                  </p>
                </div>
              </button>

              <div className="flex items-center justify-between sm:justify-end gap-2.5 pl-6 sm:pl-0 shrink-0">
                {isSelected && (
                  <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50">
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => updateAddonQuantity(addon.id, -1)}
                      className="p-1.5 text-slate-600 hover:text-[#0F2C59] disabled:opacity-40"
                      aria-label="Diminuir quantidade do adicional"
                    >
                      <Minus size={12} />
                    </button>
                    <span className="px-2 text-xs font-bold text-[#1B2537] tabular-nums min-w-[24px] text-center">
                      {addonQty}
                    </span>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() => updateAddonQuantity(addon.id, 1)}
                      className="p-1.5 text-slate-600 hover:text-[#0F2C59] disabled:opacity-40"
                      aria-label="Aumentar quantidade do adicional"
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                )}

                <span
                  className={`text-xs font-bold tabular-nums min-w-[74px] text-right ${
                    isSelected ? "text-[#0F2C59]" : "text-slate-500"
                  }`}
                >
                  + {formatCurrency(lineTotal)}
                </span>
              </div>
            </div>
          );
        })}

        {legacySelectedOnly.map((legacy) => (
          <div
            key={legacy.addonId}
            className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 flex items-center justify-between gap-2 text-xs"
          >
            <div className="min-w-0">
              <p className="font-semibold text-amber-900 truncate">
                {legacy.quantity > 1 ? `${legacy.quantity}x ` : ""}
                {legacy.name}{" "}
                <span className="text-[10px] font-normal">(registro do pedido)</span>
              </p>
              <p className="text-[10px] text-amber-800">
                {formatCurrency(legacy.unitPrice)} • {getAddonChargeModeLabel(legacy.chargeMode, true)}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-bold text-amber-900">+ {formatCurrency(legacy.totalPrice)}</span>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() =>
                    onChange(currentSelected.filter((s) => s.addonId !== legacy.addonId))
                  }
                  className="text-[10px] font-semibold text-rose-700 hover:underline"
                >
                  Remover
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
