import React, { useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Factory,
  GitBranch,
  Layers,
  PackageCheck,
  RefreshCw,
} from "lucide-react";
import { formatCurrency } from "../../lib/currencyUtils";
import { formatMeasureQuantity, getUnitShortLabel } from "../../utils/insumoPricing";
import type { OrderMaterialEvaluation } from "../../utils/orderMaterials";

interface OrderMaterialSummaryPanelProps {
  evaluation: OrderMaterialEvaluation;
  variant?: "full" | "sidebar" | "compact";
  title?: string;
  onNavigateToProduction?: () => void;
}

export const OrderMaterialSummaryPanel: React.FC<OrderMaterialSummaryPanelProps> = ({
  evaluation,
  variant = "full",
  title,
  onNavigateToProduction,
}) => {
  const [showAllMaterials, setShowAllMaterials] = useState(variant === "full");

  const hasAnyTrackedRequirement =
    evaluation.materials.length > 0 || evaluation.productStocks.length > 0;

  const shortages = evaluation.materials.filter((m) => m.status === "falta");
  const lowStocks = evaluation.materials.filter((m) => m.status === "baixo");
  const productShortages = evaluation.productStocks.filter((p) => p.shortageQty > 0);
  const replenishmentItems = evaluation.materials.filter((m) => m.needsReplenishment);
  const cap = evaluation.productionCapacity;

  const isSidebar = variant === "sidebar";
  const isCompact = variant === "compact";

  const statusTone = evaluation.hasShortage
    ? {
        badgeBg: "bg-rose-50 text-rose-700 border-rose-200",
        bannerBg: "bg-rose-50/75 border-rose-200/80 text-rose-900",
        label: `Insuficiência (${shortages.length + productShortages.length})`,
      }
    : evaluation.lowStockCount > 0
    ? {
        badgeBg: "bg-amber-50 text-amber-800 border-amber-200",
        bannerBg: "bg-amber-50/75 border-amber-200/80 text-amber-950",
        label: `Reposição recomendada (${evaluation.lowStockCount})`,
      }
    : hasAnyTrackedRequirement
    ? {
        badgeBg: "bg-emerald-50 text-emerald-700 border-emerald-200",
        bannerBg: "bg-emerald-50/60 border-emerald-200/75 text-emerald-950",
        label: "Materiais disponíveis",
      }
    : {
        badgeBg: "bg-slate-100 text-slate-600 border-slate-200",
        bannerBg: "bg-[#FAF8F5] border-slate-200/80 text-[#1B2537]",
        label: "Sem composição vinculada",
      };

  const primarySingleItem = cap.items.length === 1 ? cap.items[0] : null;
  const headingText =
    title ||
    (isSidebar
      ? "Materiais & Capacidade"
      : "Análise de Materiais, Reposição e Capacidade Real");

  if (!hasAnyTrackedRequirement && evaluation.serviceAddons.length === 0) {
    return (
      <div className="w-full rounded-[12px] border border-slate-200/80 bg-[#FAF8F5] p-3 text-[12px] text-[#64748B] flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-[#1B2537]">
          <Layers size={15} className="text-[#0F2C59] shrink-0" />
          <span>Sem insumos ou produtos com controle de estoque neste pedido.</span>
        </span>
      </div>
    );
  }

  return (
    <div
      className={`w-full rounded-[12px] border border-[#D4AF37]/30 bg-white ${
        isSidebar ? "p-3 space-y-2.5" : "p-3 sm:p-4 space-y-3"
      }`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-[8px] bg-[#FAF8F5] border border-[#D4AF37]/35 flex items-center justify-center shrink-0">
            <Factory size={15} className="text-[#0F2C59]" />
          </div>
          <h3
            className={`font-semibold text-[#0F2C59] whitespace-nowrap truncate ${
              isSidebar
                ? "text-[clamp(0.82rem,1.4vw,0.92rem)]"
                : "text-[clamp(0.92rem,1.6vw,1rem)]"
            }`}
          >
            {headingText}
          </h3>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[8px] border text-[11px] font-semibold ${statusTone.badgeBg}`}
          >
            {evaluation.hasShortage ? (
              <AlertTriangle size={12} />
            ) : evaluation.lowStockCount > 0 ? (
              <RefreshCw size={12} />
            ) : (
              <CheckCircle2 size={12} />
            )}
            <span>{statusTone.label}</span>
          </span>

          {onNavigateToProduction && !isSidebar && (
            <button
              type="button"
              onClick={onNavigateToProduction}
              className="h-[32px] px-2.5 rounded-[8px] border border-[#0F2C59]/20 bg-[#FAF8F5] hover:bg-[#F3ECDF] text-[#0F2C59] text-[12px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
            >
              <span>Ficha de produção</span>
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* Recursive sob_encomenda notice */}
      {evaluation.expandedComponentNames.length > 0 && (
        <div className="rounded-[10px] border border-[#D4AF37]/35 bg-[#FCF9F3] px-2.5 py-2 text-[12px] text-[#1B2537] flex items-start gap-2">
          <GitBranch size={14} className="text-[#A88334] shrink-0 mt-0.5" />
          <div className="min-w-0 leading-snug">
            <span className="font-semibold text-[#0F2C59]">
              Receitas sob encomenda expandidas recursivamente:
            </span>{" "}
            <span>{evaluation.expandedComponentNames.join(", ")}.</span>{" "}
            <span className="text-[#64748B]">
              Estoque intermediário não exigido; totais consolidados sem duplicidade.
            </span>
          </div>
        </div>
      )}

      {/* Key Operational Metrics: Capacidade Real + Cobertura + Reposição */}
      <div
        className={`grid gap-2 ${
          isSidebar
            ? "grid-cols-1"
            : "grid-cols-1 sm:grid-cols-3"
        }`}
      >
        {/* Capacidade Real de Produção */}
        <div className="rounded-[10px] border border-slate-200/80 bg-[#FAF8F5] px-3 py-2 space-y-0.5">
          <span className="text-[11px] font-medium text-[#64748B] block">
            Capacidade real de produção
          </span>
          {primarySingleItem ? (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`text-[15px] font-semibold tabular-nums ${
                    primarySingleItem.canFulfillItemAlone
                      ? "text-emerald-700"
                      : "text-rose-700"
                  }`}
                >
                  {primarySingleItem.maxProducibleQty}{" "}
                  {primarySingleItem.maxProducibleQty === 1 ? "unidade" : "unidades"}
                </span>
                <span className="text-[11px] text-[#64748B] tabular-nums">
                  Pedido: {primarySingleItem.requestedQty} unid.
                </span>
              </div>
              {primarySingleItem.bottlenecks.length > 0 && (
                <p className="text-[11px] text-[#64748B] truncate" title={primarySingleItem.bottlenecks.map((b) => b.name).join(", ")}>
                  Gargalo:{" "}
                  <strong className="text-[#1B2537]">
                    {primarySingleItem.bottlenecks[0].name}
                  </strong>
                  {primarySingleItem.bottlenecks.length > 1
                    ? ` +${primarySingleItem.bottlenecks.length - 1}`
                    : ""}
                </p>
              )}
            </>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={`text-[15px] font-semibold tabular-nums ${
                    cap.canProduceOrder ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {cap.maxCompleteOrders}{" "}
                  {cap.maxCompleteOrders === 1 ? "pedido completo" : "pedidos completos"}
                </span>
                <span className="text-[11px] text-[#64748B] tabular-nums">
                  Atende {cap.fulfillableUnitsAtBest}/{cap.totalRequestedUnits} unid.
                </span>
              </div>
              {cap.orderBottlenecks.length > 0 && (
                <p className="text-[11px] text-[#64748B] truncate">
                  Limitante:{" "}
                  <strong className="text-[#1B2537]">{cap.orderBottlenecks[0].name}</strong>
                </p>
              )}
            </>
          )}
        </div>

        {/* Insuficiência & Cobertura */}
        <div className="rounded-[10px] border border-slate-200/80 bg-[#FAF8F5] px-3 py-2 space-y-0.5">
          <span className="text-[11px] font-medium text-[#64748B] block">
            Disponibilidade de insumos
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={`text-[15px] font-semibold tabular-nums ${
                evaluation.hasShortage ? "text-rose-700" : "text-[#0F2C59]"
              }`}
            >
              {cap.materialCoveragePercent.toFixed(0)}% atendido
            </span>
            <span className="text-[11px] text-[#64748B] tabular-nums">
              {evaluation.materials.length} {evaluation.materials.length === 1 ? "item base" : "itens base"}
            </span>
          </div>
          <p className="text-[11px] text-[#64748B]">
            {shortages.length > 0
              ? `${shortages.length} material(is) insuficiente(s) para produzir`
              : "Estoque cobre integralmente o pedido"}
          </p>
        </div>

        {/* Necessidade de Reposição & Custo Base */}
        <div className="rounded-[10px] border border-slate-200/80 bg-[#FAF8F5] px-3 py-2 space-y-0.5">
          <span className="text-[11px] font-medium text-[#64748B] block">
            Reposição & Custo base
          </span>
          <div className="flex items-baseline justify-between gap-2">
            <span
              className={`text-[15px] font-semibold tabular-nums ${
                replenishmentItems.length > 0 ? "text-amber-700" : "text-emerald-700"
              }`}
            >
              {replenishmentItems.length}{" "}
              {replenishmentItems.length === 1 ? "item p/ repor" : "itens p/ repor"}
            </span>
            <span className="text-[12px] font-semibold text-[#0F2C59] tabular-nums">
              {formatCurrency(evaluation.totalEstimatedMaterialCost)}
            </span>
          </div>
          <p className="text-[11px] text-[#64748B]">
            {lowStocks.length > 0 && shortages.length === 0
              ? `${lowStocks.length} material(is) atingirão estoque mínimo`
              : shortages.length > 0
              ? "Inclui faltas imediatas e estoque mínimo"
              : "Sem necessidade de reposição imediata"}
          </p>
        </div>
      </div>

      {/* Multi-item individual real capacities */}
      {cap.items.length > 1 && (
        <div className="rounded-[10px] border border-slate-200/80 bg-white px-3 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0F2C59]">
              Capacidade real por item do pedido
            </span>
            {cap.hasSharedMaterialContention && (
              <span className="text-[11px] text-[#A88334] font-medium">
                Itens compartilham materiais base (validados sem duplicidade no pedido completo)
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {cap.items.map((ic) => (
              <div
                key={ic.itemKey}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[8px] bg-[#FAF8F5] border border-slate-200/75 text-[12px]"
              >
                <span className="font-medium text-[#1B2537] truncate">{ic.productName}</span>
                <span
                  className={`font-semibold tabular-nums shrink-0 ${
                    ic.canFulfillItemAlone ? "text-emerald-700" : "text-rose-700"
                  }`}
                >
                  {ic.maxProducibleQty} cap. / {ic.requestedQty} ped.
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Material Insufficiency, Production Impact & Replenishment Alerts */}
      {(shortages.length > 0 || productShortages.length > 0) && (
        <div className="rounded-[10px] border border-rose-200 bg-rose-50/75 p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-rose-800">
            <AlertTriangle size={14} className="shrink-0" />
            <span>Disponibilidade de Materiais & Impacto na Produção</span>
          </div>
          <div className="space-y-1.5">
            {productShortages.map((ps) => (
              <div
                key={`ps-${ps.productId}`}
                className="flex flex-wrap items-center justify-between gap-1.5 text-[12px] bg-white/85 border border-rose-200/75 rounded-[8px] px-2.5 py-1.5"
              >
                <span className="font-medium text-[#1B2537] truncate">
                  {ps.name} <span className="text-[11px] text-[#64748B]">(produto acabado)</span>
                </span>
                <span className="font-semibold text-rose-700 tabular-nums">
                  Falta {ps.shortageQty} unid. (disp. {ps.stockQty} / nec. {ps.quantity})
                </span>
              </div>
            ))}
            {(evaluation.productionImpactAlerts || []).map((alert) => (
              <div
                key={`impact-${alert.insumoId}`}
                className="text-[12px] bg-white/90 border border-rose-200/80 rounded-[8px] px-2.5 py-1.5 space-y-0.5"
              >
                <p className="font-semibold text-rose-800">{alert.shortageLine}</p>
                <p className="text-[#1B2537] leading-snug">{alert.impactMessage}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {lowStocks.length > 0 && (
        <div className="rounded-[10px] border border-amber-200 bg-amber-50/75 p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-900">
            <RefreshCw size={14} className="shrink-0" />
            <span>Necessidade de reposição (estoque atingirá mínimo após o pedido)</span>
          </div>
          <div className="space-y-1">
            {lowStocks.map((m) => {
              const u = getUnitShortLabel(m.unit);
              return (
                <div
                  key={`low-${m.insumoId}`}
                  className="flex flex-wrap items-center justify-between gap-1.5 text-[12px] bg-white/85 border border-amber-200/75 rounded-[8px] px-2.5 py-1"
                >
                  <span className="font-medium text-[#1B2537] truncate">{m.name}</span>
                  <span className="font-semibold text-amber-800 tabular-nums shrink-0">
                    Repor {formatMeasureQuantity(m.replenishmentQty)} {u}{" "}
                    <span className="font-normal text-[#64748B]">
                      (restará {formatMeasureQuantity(Math.max(0, m.remainingAfterOrder))} {u} / mín.{" "}
                      {formatMeasureQuantity(m.minStock)} {u})
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Detailed Expanded Leaf Materials Table / Accordion */}
      {evaluation.materials.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-[#0F2C59] flex items-center gap-1.5">
              <PackageCheck size={14} className="text-[#A88334]" />
              <span>
                Insumos base consolidados ({evaluation.materials.length})
              </span>
            </span>

            {(isSidebar || isCompact) && (
              <button
                type="button"
                onClick={() => setShowAllMaterials((v) => !v)}
                className="text-[12px] font-semibold text-[#0F2C59] hover:text-[#163B75] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>{showAllMaterials ? "Ocultar lista" : "Ver materiais"}</span>
                {showAllMaterials ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            )}
          </div>

          {showAllMaterials && (
            <>
              {/* Sidebar / Mobile concise cards */}
              <div className={isSidebar ? "space-y-1.5" : "md:hidden space-y-1.5"}>
                {evaluation.materials.map((m) => {
                  const u = getUnitShortLabel(m.unit);
                  return (
                    <div
                      key={`mob-${m.insumoId}`}
                      className={`rounded-[8px] border px-2.5 py-2 text-[12px] space-y-1 ${
                        m.status === "falta"
                          ? "bg-rose-50/40 border-rose-200/80"
                          : m.status === "baixo"
                          ? "bg-amber-50/40 border-amber-200/80"
                          : "bg-[#FAF8F5] border-slate-200/75"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold text-[#1B2537] block truncate">
                            {m.name}
                          </span>
                          {m.expandedFrom.length > 0 && (
                            <span className="text-[11px] text-[#64748B] block truncate">
                              Via {m.expandedFrom.join(" | ")}
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-1.5 py-0.5 rounded-[6px] text-[10px] font-semibold shrink-0 ${
                            m.status === "falta"
                              ? "bg-rose-100 text-rose-800"
                              : m.status === "baixo"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {m.status === "falta"
                            ? `Falta ${formatMeasureQuantity(m.shortageQty)} ${u}`
                            : m.status === "baixo"
                            ? `Repor ${formatMeasureQuantity(m.replenishmentQty)} ${u}`
                            : "OK"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-[#64748B] tabular-nums">
                        <span>
                          Precisa:{" "}
                          <strong className="text-[#0F2C59]">
                            {formatMeasureQuantity(m.requiredQty)} {u}
                          </strong>
                        </span>
                        <span>
                          Livre: {formatMeasureQuantity(m.effectiveAvailableQty)} {u}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop full table */}
              {!isSidebar && (
                <div className="hidden md:block overflow-x-auto rounded-[10px] border border-slate-200/80">
                  <table className="w-full text-left border-collapse text-[12px]">
                    <thead>
                      <tr className="bg-[#FAF8F5] text-[#0F2C59] border-b border-slate-200/80 font-semibold">
                        <th className="px-3 py-2">Material base / Expansão</th>
                        <th className="px-3 py-2">Origem</th>
                        <th className="px-3 py-2 text-right">Necessário</th>
                        <th className="px-3 py-2 text-right">Disponível livre</th>
                        <th className="px-3 py-2 text-right">Faltante</th>
                        <th className="px-3 py-2 text-left">Impacto na produção</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {evaluation.materials.map((m) => {
                        const u = getUnitShortLabel(m.unit);
                        return (
                          <tr
                            key={`tbl-${m.insumoId}`}
                            className={
                              m.status === "falta"
                                ? "bg-rose-50/35"
                                : m.status === "baixo"
                                ? "bg-amber-50/30"
                                : "hover:bg-slate-50/60"
                            }
                          >
                            <td className="px-3 py-2">
                              <div className="font-semibold text-[#1B2537] flex items-center gap-1.5">
                                <span>{m.name}</span>
                                {m.code && (
                                  <span className="font-mono text-[10px] text-[#64748B] bg-slate-100 px-1.5 py-0.5 rounded">
                                    {m.code}
                                  </span>
                                )}
                              </div>
                              {m.expandedFrom.length > 0 && (
                                <span className="text-[11px] text-[#A88334] block">
                                  Via {m.expandedFrom.join(" | ")}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-[#64748B]">{m.sourceLabel}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold text-[#0F2C59] tabular-nums">
                              {formatMeasureQuantity(m.requiredQty)} {u}
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-[#1B2537] tabular-nums">
                              {formatMeasureQuantity(m.effectiveAvailableQty)} {u}
                              {m.reservedQty > 0 && (
                                <span className="block text-[10px] text-amber-700">
                                  (-{formatMeasureQuantity(m.reservedQty)} {u} res.)
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">
                              {m.shortageQty > 0 ? (
                                <span className="font-semibold text-rose-700">
                                  {formatMeasureQuantity(m.shortageQty)} {u}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-left">
                              {m.status === "falta" ? (
                                <span className="inline-block px-2 py-0.5 rounded-[6px] bg-rose-100 text-rose-800 border border-rose-200 text-[11px] font-semibold">
                                  {m.impactText}
                                </span>
                              ) : m.status === "baixo" ? (
                                <span className="inline-block px-2 py-0.5 rounded-[6px] bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                                  {m.impactText}
                                </span>
                              ) : (
                                <span className="inline-block px-2 py-0.5 rounded-[6px] bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                                  {m.impactText}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
