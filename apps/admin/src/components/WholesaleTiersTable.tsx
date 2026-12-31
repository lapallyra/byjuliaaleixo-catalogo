import React from "react";
import type { Product } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import {
  getEffectiveWholesaleTiers,
  isWholesaleEnabledForProduct,
  resolveProductSaleMode,
  resolveProductUnitPriceForQty,
} from "@lapallyra/domain-rules";
import { roundCurrency } from "@lapallyra/domain-rules";
import { resolveProductLeadTimeForQty } from "@lapallyra/domain-rules";

interface WholesaleTiersTableProps {
  product: Partial<Product>;
  quantity: number;
  variant?: "storefront" | "compact";
  onSelectQuantity?: (qty: number) => void;
  /** Optional unit price including variation/personalization extras (addons excluded). */
  effectiveUnitPrice?: number;
  /** Optional addons subtotal displayed separately from the product total. */
  addonsTotal?: number;
  /** Show the live "Qtd × Preço / Total" summary footer below the list. */
  showSummary?: boolean;
}

interface SelectableTierRow {
  key: string;
  qty: number;
  unitPrice: number;
  leadTimeLabel: string;
  isRetailOption: boolean;
  isActive: boolean;
}

export const WholesaleTiersTable: React.FC<WholesaleTiersTableProps> = ({
  product,
  quantity,
  variant = "storefront",
  onSelectQuantity,
  effectiveUnitPrice,
  addonsTotal = 0,
  showSummary,
}) => {
  if (!isWholesaleEnabledForProduct(product)) return null;

  const tiers = getEffectiveWholesaleTiers(product);
  if (tiers.length === 0) return null;

  const saleMode = resolveProductSaleMode(product);
  const resolved = resolveProductUnitPriceForQty(product, quantity);
  const retailBase = roundCurrency(
    Math.max(0, Number(product.retail_price ?? product.current_price ?? product.price ?? 0))
  );

  const rows: SelectableTierRow[] = [];

  // Preserve the single-unit retail option when the product sells in both retail and wholesale
  // and the first wholesale tier starts above 1 unit.
  if (saleMode === "ambos" && tiers[0].minQty > 1 && retailBase > 0) {
    const retailLead = resolveProductLeadTimeForQty(product, 1);
    rows.push({
      key: "retail-1",
      qty: 1,
      unitPrice: retailBase,
      leadTimeLabel: retailLead.isPending ? "Prazo a confirmar" : retailLead.label,
      isRetailOption: true,
      isActive: !resolved.isWholesaleTierApplied,
    });
  }

  tiers.forEach((tier, idx) => {
    const isActive =
      Boolean(resolved.appliedTier) &&
      resolved.appliedTier!.minQty === tier.minQty &&
      (resolved.appliedTier!.maxQty ?? null) === (tier.maxQty ?? null);

    const tierLead = resolveProductLeadTimeForQty(product, tier.minQty);

    rows.push({
      key: tier.id || `tier-${idx}-${tier.minQty}`,
      qty: tier.minQty,
      unitPrice: tier.unitPrice,
      leadTimeLabel: tierLead.isPending ? "Prazo a confirmar" : tierLead.label,
      isRetailOption: false,
      isActive,
    });
  });

  const isCompact = variant === "compact";
  const shouldShowSummary = showSummary ?? !isCompact;
  const safeQty = Math.max(1, Math.floor(Number(quantity) || 1));
  const unitForSummary =
    typeof effectiveUnitPrice === "number" && Number.isFinite(effectiveUnitPrice)
      ? effectiveUnitPrice
      : resolved.unitPrice;
  const productTotal = roundCurrency(unitForSummary * safeQty);
  const safeAddonsTotal = roundCurrency(Math.max(0, Number(addonsTotal) || 0));

  if (isCompact) {
    return (
      <div className="w-full rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
        <div className="flex flex-wrap divide-x divide-[#E8E2D5]/70">
          {rows.map((row) => {
            const qtyText = `${row.qty} unid.`;
            const cls = `flex-1 min-w-[7.5rem] flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11.5px] transition-colors ${
              row.isActive
                ? "bg-[#0F2C59] text-white"
                : "bg-white text-[#1B2537] hover:bg-[#FAF8F5]"
            } ${onSelectQuantity ? "cursor-pointer" : ""}`;

            const content = (
              <>
                <span className={`font-semibold whitespace-nowrap ${row.isActive ? "text-white" : "text-[#0F2C59]"}`}>
                  {qtyText}
                </span>
                <span
                  className={`pl-2 border-l text-[11px] font-bold tabular-nums whitespace-nowrap ${
                    row.isActive
                      ? "border-white/25 text-[#D4AF37]"
                      : "border-[#E8E2D5] text-[#475569]"
                  }`}
                >
                  {formatCurrency(row.unitPrice)}/unid.
                </span>
              </>
            );

            return onSelectQuantity ? (
              <button
                key={row.key}
                type="button"
                aria-pressed={row.isActive}
                onClick={() => onSelectQuantity(row.qty)}
                className={cls}
              >
                {content}
              </button>
            ) : (
              <div key={row.key} className={cls}>
                {content}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full rounded-xl border border-[#E2E8F0] bg-white overflow-hidden">
      <div className="divide-y divide-[#E8E2D5]/80" role="listbox" aria-label="Opções de quantidade e preço">
        {rows.map((row) => {
          const qtyLabel = `${row.qty} ${row.qty === 1 ? "unidade" : "unidades"}`;
          const rowClass = `w-full flex items-center justify-between gap-3 px-3.5 py-2.5 text-[13px] transition-colors text-left ${
            row.isActive
              ? "bg-[#0F2C59] text-white"
              : "bg-white text-[#1B2537] hover:bg-[#FAF8F5]"
          } ${onSelectQuantity ? "cursor-pointer" : ""}`;

          const content = (
            <>
              <div className="flex flex-col min-w-0">
                <span
                  className={`font-semibold tabular-nums whitespace-nowrap ${
                    row.isActive ? "text-white" : "text-[#0F2C59]"
                  }`}
                >
                  {qtyLabel}
                </span>
                <span
                  className={`text-[11px] tabular-nums whitespace-nowrap ${
                    row.isActive ? "text-white/75" : "text-[#64748B]"
                  }`}
                >
                  {row.leadTimeLabel}
                </span>
              </div>
              <span
                className={`pl-3 border-l font-bold tabular-nums whitespace-nowrap ${
                  row.isActive
                    ? "border-white/25 text-[#D4AF37]"
                    : "border-[#E8E2D5] text-[#1B2537]"
                }`}
              >
                {formatCurrency(row.unitPrice)}/unid.
              </span>
            </>
          );

          return onSelectQuantity ? (
            <button
              key={row.key}
              type="button"
              role="option"
              aria-selected={row.isActive}
              onClick={() => onSelectQuantity(row.qty)}
              className={rowClass}
            >
              {content}
            </button>
          ) : (
            <div key={row.key} className={rowClass}>
              {content}
            </div>
          );
        })}
      </div>

      {shouldShowSummary && (
        <div className="border-t border-[#E8E2D5] bg-[#FAF8F5] px-3.5 py-2.5 flex flex-col gap-0.5">
          <p className="text-[11.5px] font-medium text-[#475569] tabular-nums">
            {safeQty} {safeQty === 1 ? "unidade" : "unidades"} × {formatCurrency(unitForSummary)}
          </p>
          <p className="text-[14px] font-bold text-[#0F2C59] tabular-nums">
            Total: {formatCurrency(productTotal)}
          </p>
          {safeAddonsTotal > 0 && (
            <p className="text-[11px] font-medium text-[#64748B] tabular-nums">
              + Adicionais: {formatCurrency(safeAddonsTotal)}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
