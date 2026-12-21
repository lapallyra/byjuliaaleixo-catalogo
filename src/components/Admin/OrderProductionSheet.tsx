import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Layers,
  Lock,
  PackageCheck,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import type {
  CanonicalProductionStage,
  CheckoutAddon,
  Insumo,
  Order,
  OrderStockMaterialRecord,
  Product,
} from "../../types";
import { asArray, asNumber, asString } from "../../utils/safeData";
import {
  formatMeasureQuantity,
  formatUnitCost,
  getUnitShortLabel,
  roundDecimalPrecision,
} from "../../utils/insumoPricing";
import {
  getAddonChargeModeLabel,
  normalizeAddonSourceType,
  normalizeSelectedAddonsForItem,
} from "../../utils/addons";
import {
  PRODUCTION_STAGES,
  calculateOrderMaterialRequirements,
  getProductionStageDefinition,
  normalizeProductionStage,
  resolveDeliveryStatus,
  resolveFinancialStatus,
  toStockMaterialSnapshotRecords,
} from "../../utils/orderMaterials";
import {
  cancelAndRecoverOrderAPI,
  deductOrderStockAPI,
  reserveOrderStockAPI,
  updateProductionStageAPI,
} from "../../services/productionService";
import { safeFormatISO } from "../../lib/dateUtils";
import { appToast } from "../AppDialogProvider";

interface OrderProductionSheetProps {
  order: Order;
  products: Product[];
  insumos: Insumo[];
  addons?: CheckoutAddon[];
  currentUserLabel?: string;
  onOrderUpdated?: (patch: Partial<Order>) => void;
}

const STOCK_STATE_LABELS: Record<
  string,
  { label: string; badgeClass: string; desc: string }
> = {
  none: {
    label: "Sem reserva",
    badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
    desc: "Os materiais ainda não foram reservados nem baixados.",
  },
  reserved: {
    label: "Materiais reservados",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    desc: "Reserva ativa sem baixa definitiva do estoque.",
  },
  deducted: {
    label: "Estoque baixado",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
    desc: "Consumo efetivado e registrado no histórico de movimentações.",
  },
  partially_recovered: {
    label: "Recuperação parcial",
    badgeClass: "bg-sky-50 text-sky-800 border-sky-200",
    desc: "Parte dos materiais consumidos retornou ao estoque no cancelamento.",
  },
  recovered: {
    label: "Recuperado integral",
    badgeClass: "bg-indigo-50 text-indigo-800 border-indigo-200",
    desc: "Todos os materiais consumidos foram devolvidos ao estoque.",
  },
  released: {
    label: "Reserva liberada",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
    desc: "A reserva pendente foi liberada sem devolução automática de consumo.",
  },
};

export const OrderProductionSheet: React.FC<OrderProductionSheetProps> = ({
  order,
  products,
  insumos,
  addons,
  currentUserLabel = "Madrinha Admin",
  onOrderUpdated,
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [stageNote, setStageNote] = useState("");
  const [showRecoveryPanel, setShowRecoveryPanel] = useState(false);
  const [recoveryNotes, setRecoveryNotes] = useState("");
  const [recoveryQuantities, setRecoveryQuantities] = useState<Record<string, string>>({});
  const [markOrderCancelledOnRecover, setMarkOrderCancelledOnRecover] = useState(false);

  const currentStage = normalizeProductionStage(order.productionStage, order.status);
  const productionInfo = getProductionStageDefinition(currentStage);
  const financialInfo = resolveFinancialStatus(order);
  const deliveryInfo = resolveDeliveryStatus(order);

  const stockState =
    order.stockControl?.state || (order.insumosDeducted ? "deducted" : "none");
  const stockMeta = STOCK_STATE_LABELS[stockState] || STOCK_STATE_LABELS.none;

  const items = asArray<any>(order.items).filter(Boolean);

  const evaluation = useMemo(
    () =>
      calculateOrderMaterialRequirements(order, {
        products,
        insumos,
        addons,
      }),
    [order, products, insumos, addons]
  );

  // Materials available for selective recovery when cancelling an already-deducted order
  const recoverableCandidates = useMemo<OrderStockMaterialRecord[]>(() => {
    const savedConsumed = asArray<OrderStockMaterialRecord>(order.stockControl?.consumedItems);
    if (savedConsumed.length > 0) return savedConsumed;
    if (order.insumosDeducted) {
      return toStockMaterialSnapshotRecords(evaluation);
    }
    return [];
  }, [order.stockControl?.consumedItems, order.insumosDeducted, evaluation]);

  const prodHistory = useMemo(() => {
    const raw = asArray<any>(order.productionStatusHistory);
    return [...raw].sort((a, b) => asNumber(b?.timestamp, 0) - asNumber(a?.timestamp, 0));
  }, [order.productionStatusHistory]);

  const deadlineDisplay = useMemo(() => {
    if (order.deliveryType === "retirada") {
      const dateStr = order.retiradaDate
        ? safeFormatISO(order.retiradaDate, "dd/MM/yyyy")
        : order.deliveryDate
        ? safeFormatISO(order.deliveryDate, "dd/MM/yyyy")
        : "A definir";
      const timeStr = order.retiradaTime ? ` • ${order.retiradaTime}` : "";
      return `Retirada no ateliê: ${dateStr}${timeStr}`;
    }
    const dateStr = order.deliveryDate ? safeFormatISO(order.deliveryDate, "dd/MM/yyyy") : "A definir";
    return `Entrega prevista: ${dateStr}`;
  }, [order.deliveryType, order.retiradaDate, order.retiradaTime, order.deliveryDate]);

  const handleStageChange = async (stage: CanonicalProductionStage) => {
    if (busyAction) return;
    setBusyAction(`stage:${stage}`);
    try {
      const res = await updateProductionStageAPI({
        orderId: order.id,
        stage,
        userId: currentUserLabel,
        notes: stageNote.trim() || undefined,
      });
      setStageNote("");
      appToast(`Etapa atualizada: ${res.label}`, "success");
      if (onOrderUpdated && res.order) {
        onOrderUpdated({
          productionStage: res.order.productionStage,
          productionStatusUpdatedAt: res.order.productionStatusUpdatedAt,
          productionStatusHistory: res.order.productionStatusHistory,
          deliveryStatus: res.order.deliveryStatus,
          status: res.order.status,
          timeline: res.order.timeline,
        });
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao atualizar etapa de produção.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleReserve = async () => {
    if (busyAction) return;
    setBusyAction("reserve");
    try {
      const res = await reserveOrderStockAPI({
        orderId: order.id,
        orderData: order,
        userId: currentUserLabel,
      });
      appToast(res.message || "Materiais reservados com sucesso.", "success");
      onOrderUpdated?.({ stockControl: res.stockControl });
    } catch (err: any) {
      appToast(err?.message || "Erro ao reservar materiais.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeduct = async () => {
    if (busyAction) return;
    setBusyAction("deduct");
    try {
      const res = await deductOrderStockAPI({
        orderId: order.id,
        orderData: order,
        userId: currentUserLabel,
        allowPartialStock: evaluation.hasShortage,
      });
      appToast(res.message || "Baixa de estoque realizada.", "success");
      onOrderUpdated?.({
        insumosDeducted: true,
        stockControl: res.stockControl,
      });
    } catch (err: any) {
      appToast(err?.message || "Erro ao dar baixa nos materiais.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const openRecoveryPanel = () => {
    const initialMap: Record<string, string> = {};
    for (const c of recoverableCandidates) {
      initialMap[c.insumoId] = "0";
    }
    setRecoveryQuantities(initialMap);
    setRecoveryNotes("");
    setShowRecoveryPanel(true);
  };

  const handleSubmitRecovery = async () => {
    if (busyAction) return;
    const recoveredItems = Object.entries(recoveryQuantities)
      .map(([insumoId, raw]) => ({
        insumoId,
        quantity: roundDecimalPrecision(Math.max(0, Number(String(raw).replace(",", ".")) || 0), 6),
      }))
      .filter((r) => r.quantity > 0);

    setBusyAction("recover");
    try {
      const res = await cancelAndRecoverOrderAPI({
        orderId: order.id,
        recoveredItems,
        userId: currentUserLabel,
        notes: recoveryNotes.trim() || undefined,
        markOrderCancelled: markOrderCancelledOnRecover,
      });
      appToast(res.message || "Cancelamento / recuperação processados.", "success");
      setShowRecoveryPanel(false);
      onOrderUpdated?.({
        stockControl: res.stockControl,
        insumosDeducted: res.state === "deducted" || res.state === "partially_recovered",
        ...(markOrderCancelledOnRecover ? { status: "cancelled", deliveryStatus: "cancelado" } : {}),
      });
    } catch (err: any) {
      appToast(err?.message || "Erro ao processar recuperação de materiais.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="w-full space-y-3 text-[#1B2537] print:space-y-2">
      {/* HEADER DA FICHA DE PRODUÇÃO */}
      <div className="w-full bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-2xl px-3 py-3 space-y-3 print:border-slate-300 print:bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D4AF37]/25 pb-2.5">
          <div className="min-w-0">
            <h3 className="text-[clamp(0.95rem,1.8vw,1.15rem)] font-black text-[#0F2C59] whitespace-nowrap flex items-center gap-2">
              <Wrench size={16} className="text-[#A88334] shrink-0" />
              Ficha de Produção • #{order.code || order.id}
            </h3>
            <p className="text-[11px] font-semibold text-[#1B2537]/75 mt-0.5 truncate">
              Cliente: <strong className="text-[#0F2C59]">{order.customerName || "Não informado"}</strong> • {deadlineDisplay}
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="print:hidden px-3 py-1.5 rounded-xl border border-[#0F2C59]/20 bg-white text-[#0F2C59] text-xs font-bold hover:bg-[#F3ECDF] transition-colors flex items-center gap-1.5 shrink-0"
          >
            <Printer size={14} /> Imprimir ficha
          </button>
        </div>

        {/* DISTINÇÃO CLARA ENTRE FINANCEIRO, PRODUÇÃO E ENTREGA */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="bg-white border border-slate-200/80 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">Financeiro</span>
              <span className={`mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${financialInfo.badgeClass}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${financialInfo.dotClass}`} />
                {financialInfo.label}
              </span>
            </div>
            <ShieldCheck size={16} className="text-slate-300 shrink-0" />
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">Produção</span>
              <span className={`mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${productionInfo.badgeClass}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${productionInfo.dotClass}`} />
                {productionInfo.label}
              </span>
            </div>
            <Layers size={16} className="text-[#0F2C59]/30 shrink-0" />
          </div>

          <div className="bg-white border border-slate-200/80 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block">Entrega</span>
              <span className={`mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-bold ${deliveryInfo.badgeClass}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${deliveryInfo.dotClass}`} />
                {deliveryInfo.label}
              </span>
            </div>
            <PackageCheck size={16} className="text-[#A88334]/40 shrink-0" />
          </div>
        </div>
      </div>

      {/* CONTROLE DE ETAPAS DA PRODUÇÃO */}
      <div className="w-full bg-white border border-slate-200/80 rounded-2xl px-3 py-3 space-y-2.5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[clamp(0.8rem,1.4vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider">
            Controle das Etapas de Produção
          </h4>
          {order.productionStatusUpdatedAt && (
            <span className="text-[10px] font-semibold text-slate-500 flex items-center gap-1">
              <Clock size={12} /> Última atualização:{" "}
              {safeFormatISO(order.productionStatusUpdatedAt, "dd/MM/yyyy 'às' HH:mm")}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
          {PRODUCTION_STAGES.map((stage) => {
            const isActive = currentStage === stage.id;
            const isLoading = busyAction === `stage:${stage.id}`;
            return (
              <button
                key={stage.id}
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => handleStageChange(stage.id)}
                className={`px-2 py-2 rounded-xl border text-[11px] font-bold transition-all flex items-center justify-center gap-1 text-center ${
                  isActive
                    ? "bg-[#0F2C59] text-white border-[#0F2C59] shadow-sm"
                    : "bg-[#FAF8F5] text-[#1B2537] border-slate-200 hover:border-[#D4AF37] hover:bg-[#F3ECDF]"
                } disabled:opacity-60`}
              >
                {isActive && <CheckCircle2 size={12} className="text-[#D4AF37] shrink-0" />}
                <span className="truncate">{isLoading ? "Salvando..." : stage.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center pt-1">
          <input
            type="text"
            value={stageNote}
            onChange={(e) => setStageNote(e.target.value)}
            placeholder="Observação opcional para registrar na próxima mudança de etapa..."
            className="flex-1 px-3 py-1.5 text-xs bg-[#FAF8F5] border border-slate-200 rounded-xl outline-none focus:border-[#0F2C59]"
          />
        </div>
      </div>

      {/* MOVIMENTAÇÃO & RESERVA DE ESTOQUE */}
      <div className="w-full bg-[#FCF9F3] border border-[#D4AF37]/30 rounded-2xl px-3 py-3 space-y-2.5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-[clamp(0.8rem,1.4vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider">
              Estoque do Pedido
            </h4>
            <span className={`px-2 py-0.5 rounded-lg border text-[10px] font-black uppercase tracking-wider ${stockMeta.badgeClass}`}>
              {stockMeta.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {stockState === "none" || stockState === "released" ? (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleReserve}
                className="px-2.5 py-1.5 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 transition-colors flex items-center gap-1 disabled:opacity-60"
              >
                <Lock size={13} />
                {busyAction === "reserve" ? "Reservando..." : "Reservar materiais"}
              </button>
            ) : null}

            {!order.insumosDeducted && stockState !== "deducted" && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleDeduct}
                className="px-2.5 py-1.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] transition-colors flex items-center gap-1 disabled:opacity-60"
              >
                <PackageCheck size={13} />
                {busyAction === "deduct" ? "Baixando..." : "Dar baixa no estoque"}
              </button>
            )}

            {(stockState === "reserved" ||
              stockState === "deducted" ||
              stockState === "partially_recovered" ||
              order.insumosDeducted) && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={openRecoveryPanel}
                className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 transition-colors flex items-center gap-1 disabled:opacity-60"
              >
                <RotateCcw size={13} />
                Liberar / Recuperar no cancelamento
              </button>
            )}
          </div>
        </div>
        <p className="text-[11px] text-[#1B2537]/75">{stockMeta.desc}</p>

        {/* PAINEL DE RECUPERAÇÃO SELETIVA */}
        {showRecoveryPanel && (
          <div className="mt-2 bg-white border border-rose-200 rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h5 className="text-xs font-black text-rose-700 uppercase tracking-wider whitespace-nowrap">
                Devolução Seletiva de Materiais Recuperados
              </h5>
              <button
                type="button"
                onClick={() => setShowRecoveryPanel(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X size={14} />
              </button>
            </div>
            <p className="text-[11px] text-slate-600">
              Reservas pendentes são liberadas automaticamente. Para materiais já consumidos, informe{" "}
              <strong>apenas</strong> a quantidade efetivamente recuperada que retornará ao estoque.
            </p>

            {recoverableCandidates.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-[#FAF8F5] text-[#0F2C59] text-[10px] uppercase tracking-wider">
                    <tr>
                      <th className="px-2.5 py-2 text-left">Material</th>
                      <th className="px-2.5 py-2 text-right">Consumido</th>
                      <th className="px-2.5 py-2 text-right">Já recuperado</th>
                      <th className="px-2.5 py-2 text-right">Recuperar agora</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recoverableCandidates.map((c) => {
                      const already = asNumber(c.recoveredQuantity, 0);
                      const maxRec = roundDecimalPrecision(Math.max(0, c.quantity - already), 6);
                      const unitShort = getUnitShortLabel(c.unit);
                      return (
                        <tr key={c.insumoId}>
                          <td className="px-2.5 py-1.5 font-semibold text-[#1B2537]">
                            {c.name}
                            {c.code && <span className="ml-1.5 text-[10px] text-slate-400 font-mono">{c.code}</span>}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono">
                            {formatMeasureQuantity(c.quantity)} {unitShort}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono text-slate-500">
                            {formatMeasureQuantity(already)} {unitShort}
                          </td>
                          <td className="px-2.5 py-1.5 text-right">
                            <input
                              type="number"
                              min={0}
                              max={maxRec}
                              step="any"
                              disabled={maxRec <= 0}
                              value={recoveryQuantities[c.insumoId] ?? "0"}
                              onChange={(e) =>
                                setRecoveryQuantities((prev) => ({
                                  ...prev,
                                  [c.insumoId]: e.target.value,
                                }))
                              }
                              className="w-24 px-2 py-1 text-right font-mono border border-slate-200 rounded-lg focus:border-[#0F2C59] outline-none"
                            />
                            <button
                              type="button"
                              disabled={maxRec <= 0}
                              onClick={() =>
                                setRecoveryQuantities((prev) => ({
                                  ...prev,
                                  [c.insumoId]: String(maxRec),
                                }))
                              }
                              className="ml-1.5 text-[10px] font-bold text-[#0F2C59] hover:underline disabled:opacity-40"
                            >
                              Máx
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 items-start sm:items-center justify-between pt-1">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={markOrderCancelledOnRecover}
                  onChange={(e) => setMarkOrderCancelledOnRecover(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Marcar pedido como Cancelado
              </label>
              <input
                type="text"
                value={recoveryNotes}
                onChange={(e) => setRecoveryNotes(e.target.value)}
                placeholder="Motivo / observação da recuperação..."
                className="flex-1 sm:max-w-xs w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:border-[#0F2C59]"
              />
              <button
                type="button"
                disabled={busyAction === "recover"}
                onClick={handleSubmitRecovery}
                className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 disabled:opacity-60"
              >
                {busyAction === "recover" ? "Processando..." : "Confirmar processamento"}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* PRODUTOS, QUANTIDADES, PERSONALIZAÇÕES E ADICIONAIS */}
      <div className="w-full bg-white border border-slate-200/80 rounded-2xl px-3 py-3 space-y-2.5">
        <h4 className="text-[clamp(0.8rem,1.4vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider border-b border-slate-100 pb-2">
          Produtos, Personalizações e Adicionais
        </h4>

        <div className="divide-y divide-slate-100">
          {items.map((item, idx) => {
            const qty = Math.max(1, asNumber(item.quantity, 1));
            const persList = asArray<string>(item.personalizationList)
              .map((v) => asString(v).trim())
              .filter(Boolean);
            const selectedAddons = normalizeSelectedAddonsForItem(item.selectedAddons, qty);
            return (
              <div key={item.id || idx} className="py-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-lg bg-[#0F2C59] text-white text-xs font-black shrink-0">
                      {qty}x
                    </span>
                    <span className="font-bold text-sm text-[#1B2537] truncate">
                      {item.product_name || item.name || "Produto"}
                    </span>
                    {item.selectedVariation && (
                      <span className="text-[11px] font-semibold text-slate-500">
                        ({item.selectedVariation})
                      </span>
                    )}
                    {item.appliedWholesaleTierLabel && (
                      <span className="px-1.5 py-0.5 rounded bg-[#D4AF37]/15 text-[#7A5D12] border border-[#D4AF37]/40 text-[10px] font-bold">
                        Atacado: {item.appliedWholesaleTierLabel}
                      </span>
                    )}
                  </div>
                </div>

                {selectedAddons.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pl-1">
                    {selectedAddons.map((addon) => {
                      const sourceType = normalizeAddonSourceType(addon);
                      return (
                        <span
                          key={addon.addonId}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                            sourceType === "stock"
                              ? "bg-[#FAF8F5] text-[#0F2C59] border-[#0F2C59]/20"
                              : "bg-slate-50 text-slate-600 border-slate-200"
                          }`}
                        >
                          {sourceType === "service" && <Sparkles size={10} className="text-[#A88334]" />}
                          {addon.quantity > 1 ? `${addon.quantity}x ` : ""}
                          {addon.name} • {getAddonChargeModeLabel(addon.chargeMode, true)} •{" "}
                          <strong>{sourceType === "stock" ? "Físico" : "Serviço"}</strong>
                        </span>
                      );
                    })}
                  </div>
                )}

                {persList.length > 0 && (
                  <div className="bg-[#FAF8F5] border border-[#D4AF37]/25 rounded-xl p-2 mt-1">
                    <span className="text-[10px] font-black uppercase tracking-wider text-[#A88334] block mb-1">
                      Lista de Personalização ({persList.length} item(ns))
                    </span>
                    <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-0.5 list-decimal list-inside text-xs text-[#1B2537]">
                      {persList.map((entry, pIdx) => (
                        <li key={pIdx} className="truncate">
                          {entry}
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {item.observations && (
                  <p className="text-[11px] text-slate-600 italic pl-1">Obs. do item: {item.observations}</p>
                )}
              </div>
            );
          })}
        </div>

        {(order.observations || order.customizationName || order.customizationTheme || order.customizationNotes) && (
          <div className="bg-[#FCF9F3] border border-[#D4AF37]/30 rounded-xl p-2.5 text-xs space-y-1">
            <span className="text-[10px] font-black uppercase tracking-wider text-[#A88334] block">
              Observações de Produção e Personalização
            </span>
            {(order.customizationName || order.customizationTheme || order.customizationColors) && (
              <p className="font-semibold text-[#0F2C59]">
                {[
                  order.customizationName ? `Nome: ${order.customizationName}` : "",
                  order.customizationTheme ? `Tema: ${order.customizationTheme}` : "",
                  order.customizationColors ? `Cores: ${order.customizationColors}` : "",
                ]
                  .filter(Boolean)
                  .join(" • ")}
              </p>
            )}
            {order.customizationNotes && <p>{order.customizationNotes}</p>}
            {order.observations && <p>{order.observations}</p>}
          </div>
        )}
      </div>

      {/* NECESSIDADE DE MATERIAIS CALCULADA */}
      <div className="w-full bg-white border border-slate-200/80 rounded-2xl px-3 py-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <h4 className="text-[clamp(0.8rem,1.4vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider">
            Necessidade de Materiais (Ficha Técnica + Adicionais)
          </h4>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
            {evaluation.hasShortage ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200">
                <AlertTriangle size={12} /> {evaluation.shortageCount} item(ns) com falta
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                <CheckCircle2 size={12} /> Materiais disponíveis
              </span>
            )}
            <span className="text-[#0F2C59] font-mono">
              Custo estimado: {formatUnitCost(evaluation.totalEstimatedMaterialCost, 2)}
            </span>
          </div>
        </div>

        {/* Resumo de Capacidade Real, Expansão Recursiva & Reposição */}
        {(evaluation.materials.length > 0 || evaluation.productStocks.length > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl border border-slate-200/80 bg-[#FAF8F5] px-3 py-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Capacidade Real Atual
              </span>
              {evaluation.productionCapacity.items.length === 1 ? (
                <span
                  className={`font-bold text-sm ${
                    evaluation.productionCapacity.items[0].canFulfillItemAlone
                      ? "text-emerald-700"
                      : "text-rose-700"
                  }`}
                >
                  {evaluation.productionCapacity.items[0].maxProducibleQty} unid.{" "}
                  <span className="text-[11px] font-normal text-slate-500">
                    (pedido: {evaluation.productionCapacity.items[0].requestedQty})
                  </span>
                </span>
              ) : (
                <span
                  className={`font-bold text-sm ${
                    evaluation.productionCapacity.canProduceOrder
                      ? "text-emerald-700"
                      : "text-rose-700"
                  }`}
                >
                  {evaluation.productionCapacity.maxCompleteOrders} pedido(s) completo(s)
                </span>
              )}
              {evaluation.productionCapacity.orderBottlenecks[0] && (
                <span className="block text-[10px] text-slate-500 truncate mt-0.5">
                  Limitante: {evaluation.productionCapacity.orderBottlenecks[0].name}
                </span>
              )}
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-[#FAF8F5] px-3 py-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Reposição Necessária
              </span>
              <span
                className={`font-bold text-sm ${
                  evaluation.replenishmentCount > 0 ? "text-amber-800" : "text-emerald-700"
                }`}
              >
                {evaluation.replenishmentCount} material(is)
              </span>
              <span className="block text-[10px] text-slate-500 mt-0.5">
                {evaluation.shortageCount > 0
                  ? `${evaluation.shortageCount} com falta imediata`
                  : evaluation.lowStockCount > 0
                  ? `${evaluation.lowStockCount} atingem estoque mínimo`
                  : "Estoque suficiente"}
              </span>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-[#FAF8F5] px-3 py-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                Expansão Sob Encomenda
              </span>
              <span className="font-bold text-sm text-[#0F2C59]">
                {evaluation.expandedComponentNames.length > 0
                  ? `${evaluation.expandedComponentNames.length} receita(s) expandida(s)`
                  : "Insumos diretos"}
              </span>
              <span
                className="block text-[10px] text-slate-500 truncate mt-0.5"
                title={evaluation.expandedComponentNames.join(", ")}
              >
                {evaluation.expandedComponentNames.length > 0
                  ? evaluation.expandedComponentNames.join(", ")
                  : "Sem componentes intermediários"}
              </span>
            </div>
          </div>
        )}

        {/* Alertas explícitos de impacto na produção */}
        {evaluation.productionImpactAlerts.length > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-rose-800">
              <AlertTriangle size={14} className="shrink-0" />
              <span>Impacto na Produção — Materiais Insuficientes</span>
            </div>
            <div className="space-y-1.5">
              {evaluation.productionImpactAlerts.map((alert) => (
                <div
                  key={`sheet-impact-${alert.insumoId}`}
                  className="bg-white/90 border border-rose-200/80 rounded-lg px-2.5 py-2 text-xs space-y-0.5"
                >
                  <p className="font-bold text-rose-800">{alert.shortageLine}</p>
                  <p className="text-[#1B2537] leading-snug">{alert.impactMessage}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {evaluation.materials.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center">
            Nenhum insumo, componente ou adicional físico vinculado a este pedido.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF8F5] text-[#0F2C59] text-[10px] font-black uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-2.5 py-2 text-left">Material / Código</th>
                  <th className="px-2.5 py-2 text-left">Origem</th>
                  <th className="px-2.5 py-2 text-right">Necessário</th>
                  <th className="px-2.5 py-2 text-right">Em estoque</th>
                  <th className="px-2.5 py-2 text-right">Livre</th>
                  <th className="px-2.5 py-2 text-right">Faltante</th>
                  <th className="px-2.5 py-2 text-left">Impacto na produção</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evaluation.materials.map((m) => {
                  const u = getUnitShortLabel(m.unit);
                  return (
                    <tr key={m.insumoId} className={m.status === "falta" ? "bg-rose-50/40" : ""}>
                      <td className="px-2.5 py-2">
                        <div className="font-bold text-[#1B2537]">{m.name}</div>
                        {m.code && <div className="text-[10px] font-mono text-slate-400">{m.code}</div>}
                        {m.expandedFrom.length > 0 && (
                          <div className="text-[10px] font-medium text-[#A88334]">
                            Via {m.expandedFrom.join(" | ")}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-[11px] font-semibold text-slate-600">{m.sourceLabel}</td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold text-[#0F2C59] tabular-nums">
                        {formatMeasureQuantity(m.requiredQty)} {u}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-slate-700 tabular-nums">
                        {formatMeasureQuantity(m.stockQty)} {u}
                        {m.reservedQty > 0 && (
                          <span className="block text-[10px] text-amber-700">
                            Res: {formatMeasureQuantity(m.reservedQty)} {u}
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-semibold text-[#1B2537] tabular-nums">
                        {formatMeasureQuantity(m.effectiveAvailableQty)} {u}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono font-bold tabular-nums">
                        {m.shortageQty > 0 ? (
                          <span className="text-rose-700">
                            {formatMeasureQuantity(m.shortageQty)} {u}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-left">
                        {m.status === "falta" ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold leading-snug">
                            {m.impactText}
                          </span>
                        ) : m.status === "baixo" ? (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold leading-snug">
                            {m.impactText}
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold leading-snug">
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

        {evaluation.serviceAddons.length > 0 && (
          <div className="bg-[#FAF8F5] border border-slate-200 rounded-xl p-2.5 text-xs">
            <span className="text-[10px] font-black uppercase tracking-wider text-[#A88334] block mb-1">
              Adicionais de Serviço (não movimentam estoque)
            </span>
            <ul className="flex flex-wrap gap-2">
              {evaluation.serviceAddons.map((sa, idx) => (
                <li
                  key={`${sa.addonId}-${idx}`}
                  className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-700"
                >
                  {sa.quantity > 1 ? `${sa.quantity}x ` : ""}
                  {sa.name} ({sa.productName})
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* HISTÓRICO AUTOMÁTICO DE ETAPAS DE PRODUÇÃO */}
      <div className="w-full bg-white border border-slate-200/80 rounded-2xl px-3 py-3 space-y-2">
        <h4 className="text-[clamp(0.8rem,1.4vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider border-b border-slate-100 pb-2">
          Histórico de Alterações da Produção
        </h4>
        {prodHistory.length === 0 ? (
          <p className="text-xs text-slate-500">
            Nenhuma alteração de etapa registrada ainda. Ao atualizar a etapa acima, data e hora são gravadas automaticamente.
          </p>
        ) : (
          <div className="space-y-1.5">
            {prodHistory.map((ev, idx) => (
              <div
                key={`${ev.timestamp || idx}-${ev.stage}`}
                className="flex flex-wrap items-center justify-between gap-2 text-xs bg-[#FAF8F5] border border-slate-100 rounded-xl px-2.5 py-1.5"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] font-bold text-[#0F2C59]">
                    {ev.date ? safeFormatISO(ev.date, "dd/MM/yyyy") : "--"} {ev.time || ""}
                  </span>
                  <span className="font-bold text-[#1B2537]">{ev.label || ev.stage}</span>
                  {ev.notes && <span className="text-slate-500">— {ev.notes}</span>}
                </div>
                <span className="text-[10px] font-semibold text-slate-400">
                  {ev.user || "Equipe"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
