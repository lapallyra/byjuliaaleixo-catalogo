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
  Equipment,
  Insumo,
  Order,
  OrderEquipmentUsageItem,
  OrderStockMaterialRecord,
  Product,
} from "@lapallyra/contracts";
import { asArray, asNumber, asString } from "@lapallyra/domain-rules";
import { formatOrderDateBR } from "@lapallyra/domain-rules";
import {
  computeMultiPersonalizationSummary,
  consolidateOrderProductionSummary,
  ensureOrderItemUnits,
  extractEmbeddedProductionDate,
  resolveInternalOrderObservations,
  resolvePublicOrderObservations,
  resolveUnitPersonalizationValue,
} from "@lapallyra/domain-rules";
import { formatCurrency } from "@lapallyra/domain-rules";
import {
  formatMeasureQuantity,
  getUnitShortLabel,
  roundDecimalPrecision,
} from "@lapallyra/domain-rules";
import {
  calculateEquipmentMetrics,
  calculateOrderEstimatedEquipmentUsage,
  getEquipmentStatusMeta,
  getEquipmentUsageUnitMeta,
  normalizeEquipmentUsageUnit,
} from "@lapallyra/domain-rules";
import {
  getAddonChargeModeLabel,
  normalizeAddonSourceType,
  normalizeSelectedAddonsForItem,
} from "@lapallyra/domain-rules";
import {
  PRODUCTION_STAGES,
  calculateOrderMaterialRequirements,
  getProductionStageDefinition,
  normalizeProductionStage,
  resolveDeliveryStatus,
  resolveFinancialStatus,
  toStockMaterialSnapshotRecords,
} from "@lapallyra/domain-rules";
import {
  getServiceGroupQuantity,
  getServiceVariationAllocationQuantity,
  isServiceProduct,
  summarizeServiceGroupQuantities,
} from "@lapallyra/domain-rules";
import {
  cancelAndRecoverOrderAPI,
  deductOrderStockAPI,
  recordOrderEquipmentUsageAPI,
  reserveOrderStockAPI,
  updateProductionStageAPI,
} from "../../services/productionService";
import { safeFormatISO } from "@lapallyra/domain-rules";
import { appToast } from "../AppDialogProvider";
import { NumericInput } from "../ui/NumericInput";

interface OrderProductionSheetProps {
  order: Order;
  products: Product[];
  insumos: Insumo[];
  equipments?: Equipment[];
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
  equipments = [],
  addons,
  currentUserLabel = "Administrador",
  onOrderUpdated,
}) => {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [stageNote, setStageNote] = useState("");
  const [showRecoveryPanel, setShowRecoveryPanel] = useState(false);
  const [recoveryNotes, setRecoveryNotes] = useState("");
  const [recoveryQuantities, setRecoveryQuantities] = useState<Record<string, string>>({});
  const [markOrderCancelledOnRecover, setMarkOrderCancelledOnRecover] = useState(false);
  const [extraEquipmentToAdd, setExtraEquipmentToAdd] = useState("");
  const [equipmentActualDrafts, setEquipmentActualDrafts] = useState<Record<string, string>>({});
  const [extraEquipmentIds, setExtraEquipmentIds] = useState<string[]>([]);

  const currentStage = normalizeProductionStage(order.productionStage, order.status);
  const productionInfo = getProductionStageDefinition(currentStage);
  const financialInfo = resolveFinancialStatus(order);
  const deliveryInfo = resolveDeliveryStatus(order);

  const stockState =
    order.stockControl?.state || (order.insumosDeducted ? "deducted" : "none");
  const stockMeta = STOCK_STATE_LABELS[stockState] || STOCK_STATE_LABELS.none;

  const items = asArray<any>(order.items).filter(Boolean);

  const productionSummary = useMemo(
    () => consolidateOrderProductionSummary(order),
    [order]
  );

  const evaluation = useMemo(
    () =>
      calculateOrderMaterialRequirements(order, {
        products,
        insumos,
        addons,
      }),
    [order, products, insumos, addons]
  );

  const estimatedEquipmentUsages = useMemo(
    () => calculateOrderEstimatedEquipmentUsage(order, products, equipments),
    [order, products, equipments]
  );

  const equipmentUsageRows = useMemo<OrderEquipmentUsageItem[]>(() => {
    const map = new Map<string, OrderEquipmentUsageItem>();
    const savedEst = asArray<OrderEquipmentUsageItem>(order.equipmentUsageControl?.estimatedUsages);
    const savedActual = asArray<OrderEquipmentUsageItem>(order.equipmentUsageControl?.actualUsages);

    for (const est of savedEst) {
      if (!est?.equipmentId) continue;
      map.set(est.equipmentId, { ...est });
    }
    for (const est of estimatedEquipmentUsages) {
      if (!est?.equipmentId) continue;
      const existing = map.get(est.equipmentId);
      if (existing) {
        existing.estimatedQuantity = est.estimatedQuantity;
        if (!order.equipmentUsageControl?.appliedToEquipment && existing.actualQuantity === 0) {
          existing.actualQuantity = est.estimatedQuantity;
        }
      } else {
        map.set(est.equipmentId, { ...est });
      }
    }
    for (const act of savedActual) {
      if (!act?.equipmentId) continue;
      const existing = map.get(act.equipmentId);
      if (existing) {
        existing.actualQuantity = asNumber(act.actualQuantity, existing.actualQuantity);
        if (act.notes) existing.notes = act.notes;
      } else {
        map.set(act.equipmentId, { ...act });
      }
    }
    for (const eqId of extraEquipmentIds) {
      if (map.has(eqId)) continue;
      const eq = equipments.find((item) => item.id === eqId);
      if (!eq) continue;
      map.set(eqId, {
        equipmentId: eq.id,
        equipmentName: eq.name,
        equipmentCode: eq.code || "",
        usageUnit: normalizeEquipmentUsageUnit(eq.usageUnit),
        estimatedQuantity: 0,
        actualQuantity: 0,
      });
    }
    return Array.from(map.values());
  }, [estimatedEquipmentUsages, order.equipmentUsageControl, extraEquipmentIds, equipments]);

  const equipmentRowsSignature = useMemo(
    () =>
      equipmentUsageRows
        .map((r) => `${r.equipmentId}:${r.actualQuantity}:${r.estimatedQuantity}`)
        .join("|"),
    [equipmentUsageRows]
  );

  React.useEffect(() => {
    const nextDrafts: Record<string, string> = {};
    for (const row of equipmentUsageRows) {
      nextDrafts[row.equipmentId] = String(asNumber(row.actualQuantity, 0));
    }
    setEquipmentActualDrafts(nextDrafts);
  }, [order.id, order.equipmentUsageControl?.lastUpdatedAt, equipmentRowsSignature]);

  const availableExtraEquipments = useMemo(() => {
    const usedIds = new Set(equipmentUsageRows.map((r) => r.equipmentId));
    return equipments.filter((eq) => !usedIds.has(eq.id));
  }, [equipments, equipmentUsageRows]);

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

  const handleSaveEquipmentUsage = async () => {
    if (busyAction || equipmentUsageRows.length === 0) return;
    setBusyAction("equipment-usage");
    try {
      const actualUsages = equipmentUsageRows.map((row) => {
        const rawDraft = equipmentActualDrafts[row.equipmentId];
        const parsedQty =
          rawDraft !== undefined
            ? Math.max(0, roundDecimalPrecision(Number(String(rawDraft).replace(",", ".")) || 0, 4))
            : Math.max(0, row.actualQuantity);
        return {
          equipmentId: row.equipmentId,
          equipmentName: row.equipmentName,
          equipmentCode: row.equipmentCode,
          usageUnit: row.usageUnit,
          estimatedQuantity: row.estimatedQuantity,
          actualQuantity: parsedQty,
          ...(row.notes ? { notes: row.notes } : {}),
        };
      });

      const res = await recordOrderEquipmentUsageAPI({
        orderId: order.id,
        actualUsages,
        estimatedUsages: estimatedEquipmentUsages,
        userId: currentUserLabel,
      });

      appToast(
        res.message || "Utilização efetiva dos equipamentos registrada com sucesso.",
        res.alreadyProcessed ? "info" : "success"
      );
      if (res.equipmentUsageControl) {
        onOrderUpdated?.({ equipmentUsageControl: res.equipmentUsageControl });
      }
    } catch (err: any) {
      appToast(err?.message || "Erro ao registrar utilização dos equipamentos.", "error");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePrintSheet = () => {
    const styleId = "madrinha-production-a4-print-style";
    const existing = document.getElementById(styleId);
    if (existing) existing.remove();

    const styleEl = document.createElement("style");
    styleEl.id = styleId;
    styleEl.textContent = `
      @media print {
        @page {
          size: A4 portrait;
          margin: 10mm;
        }
        html, body {
          width: 100% !important;
          height: auto !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #FFFFFF !important;
          -webkit-print-color-adjust: exact !important;
          print-color-adjust: exact !important;
        }
        body * {
          visibility: hidden !important;
        }
        #printable-production-sheet,
        #printable-production-sheet * {
          visibility: visible !important;
        }
        #printable-production-sheet {
          position: absolute !important;
          left: 0 !important;
          top: 0 !important;
          width: 100% !important;
          max-width: 100% !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #FFFFFF !important;
          box-sizing: border-box !important;
        }
        #printable-production-sheet .print\\:hidden {
          display: none !important;
          visibility: hidden !important;
        }
      }
    `;
    document.head.appendChild(styleEl);

    const cleanup = () => {
      styleEl.remove();
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    setTimeout(cleanup, 60_000);
    window.print();
  };

  return (
    <div
      id="printable-production-sheet"
      className="w-full space-y-3 text-[#1B2537] print:space-y-2 print:bg-white"
    >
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
            onClick={handlePrintSheet}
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

        {/* RESUMO CONSOLIDADO DE PRODUÇÃO */}
        <div className="bg-[#FCF9F3] border border-[#D4AF37]/35 rounded-xl px-3 py-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[clamp(0.72rem,1.2vw,0.8rem)] font-black text-[#0F2C59] uppercase tracking-wider whitespace-nowrap">
              Resumo Consolidado de Produção
            </h4>
            <span className="text-[10px] font-bold text-[#A88334] whitespace-nowrap">
              Sincronizado com checklist individual
            </span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
            <div className="bg-white border border-[#D4AF37]/25 rounded-lg px-2.5 py-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Itens / Unidades
              </span>
              <strong className="text-sm font-black text-[#0F2C59] tabular-nums">
                {productionSummary.totalItems} item(ns) · {productionSummary.totalUnits} un.
              </strong>
            </div>
            <div className="bg-white border border-[#D4AF37]/25 rounded-lg px-2.5 py-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Checklist Individual
              </span>
              <strong className="text-sm font-black text-[#0F2C59] tabular-nums">
                {productionSummary.hasChecklist
                  ? `${productionSummary.checklistProduced}/${productionSummary.checklistTotal} · ${productionSummary.checklistPercentLabel}`
                  : "Não iniciado"}
              </strong>
            </div>
            <div className="bg-white border border-[#D4AF37]/25 rounded-lg px-2.5 py-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Arquivos Anexados
              </span>
              <strong className="text-sm font-black text-[#0F2C59] tabular-nums">
                {productionSummary.totalFilesCount}{" "}
                <span className="text-[10px] font-semibold text-slate-500">
                  ({productionSummary.sharedFilesCount} comp. · {productionSummary.individualFilesCount} ind.)
                </span>
              </strong>
            </div>
            <div className="bg-white border border-[#D4AF37]/25 rounded-lg px-2.5 py-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                Adicionais
              </span>
              <strong className="text-sm font-black text-[#0F2C59] tabular-nums">
                {productionSummary.addonsSummary.length} tipo(s)
              </strong>
            </div>
          </div>

          {productionSummary.addonsSummary.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {productionSummary.addonsSummary.map((ad, aIdx) => (
                <span
                  key={`${ad.name}-${aIdx}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-[#0F2C59]/15 text-[10px] font-bold text-[#1B2537]"
                >
                  <span className="text-[#0F2C59]">{ad.name}</span>
                  <span className="text-[#A88334] tabular-nums">
                    {ad.appliedUnits}/{ad.totalUnits} un.
                  </span>
                  <span className="text-slate-500">
                    · {ad.sourceType === "stock" ? "Físico" : "Serviço"}
                  </span>
                </span>
              ))}
            </div>
          )}

          {productionSummary.incompletePersonalizations.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
              <AlertTriangle size={14} className="text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <strong className="font-bold">Personalizações pendentes:</strong>{" "}
                {productionSummary.incompletePersonalizations.join(" • ")}
              </div>
            </div>
          )}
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
                aria-pressed={isActive}
                data-admin-selected={isActive ? "true" : undefined}
                disabled={Boolean(busyAction)}
                onClick={() => handleStageChange(stage.id)}
                className={`admin-wizard-option px-2 py-2 rounded-xl text-[11px] font-bold transition-all flex items-center justify-center gap-1 text-center cursor-pointer ${
                  isActive ? "admin-wizard-option-active" : ""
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
                            <NumericInput
                              min={0}
                              max={maxRec}
                              step="any"
                              disabled={maxRec <= 0}
                              value={recoveryQuantities[c.insumoId] ?? ""}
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
                    {isServiceProduct(item) && (
                      <span className="px-2 py-0.5 rounded bg-amber-50 border border-[#D4AF37]/60 text-[10px] font-bold text-[#0F2C59]">
                        Serviço · Produto do cliente
                      </span>
                    )}
                    {Array.isArray(item.selectedVariationDetails) && item.selectedVariationDetails.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {item.selectedVariationDetails.map((d: any, dIdx: number) => (
                          <span
                            key={`${d.variationId || d.variationName || dIdx}-${dIdx}`}
                            className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px] font-semibold text-slate-700"
                          >
                            {d.variationName || d.groupName}: {d.optionName}
                            {d.description ? ` (${d.description})` : ""}
                          </span>
                        ))}
                      </div>
                    ) : item.selectedVariation ? (
                      <span className="text-[11px] font-semibold text-slate-500">
                        ({item.selectedVariation})
                      </span>
                    ) : null}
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

                {isServiceProduct(item) && (
                  <div className="bg-[#FCF9F3] border border-[#D4AF37]/45 rounded-xl p-2.5 space-y-2 mt-1">
                    {(item.customerSuppliedProductName || item.customerSuppliedProductDescription) && (
                      <div className="text-xs text-[#1B2537] border-b border-[#D4AF37]/25 pb-1.5">
                        <span className="text-[10px] font-black uppercase tracking-wider text-[#A88334] block">
                          Produto físico fornecido pelo cliente
                        </span>
                        {item.customerSuppliedProductName && (
                          <p className="font-bold text-[#0F2C59]">
                            {item.customerSuppliedProductName}
                          </p>
                        )}
                        {item.customerSuppliedProductDescription && (
                          <p className="text-[11px] text-slate-600">
                            {item.customerSuppliedProductDescription}
                          </p>
                        )}
                      </div>
                    )}

                    {Array.isArray(item.multiPersonalizations) &&
                      item.multiPersonalizations.length > 0 &&
                      (() => {
                        const mpUnits = ensureOrderItemUnits(item.personalizationUnits, qty, item);
                        const mpSummary = computeMultiPersonalizationSummary(
                          item.multiPersonalizations,
                          mpUnits
                        );
                        return (
                          <div className="space-y-1.5 rounded-lg border border-[#D4AF37]/40 bg-[#FCF9F3] p-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[10px] font-black uppercase tracking-wider text-[#0F2C59]">
                                Matriz de Personalizações ({mpUnits.length} un. ·{" "}
                                {item.multiPersonalizations.length} col.)
                              </span>
                              <span
                                className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                                  mpSummary.isComplete
                                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                    : "border-amber-300 bg-amber-50 text-amber-800"
                                }`}
                              >
                                {mpSummary.totalFilled}/{mpSummary.totalExpected}
                                {mpSummary.isComplete ? " completo" : " pendente"}
                              </span>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full border-collapse text-[10px]">
                                <thead>
                                  <tr className="bg-[#F3ECDF] text-[#0F2C59]">
                                    <th className="border border-[#D4AF37]/30 px-1.5 py-1 text-left font-bold">
                                      Unidade
                                    </th>
                                    {item.multiPersonalizations.map((def: any) => (
                                      <th
                                        key={def.id}
                                        className="border border-[#D4AF37]/30 px-1.5 py-1 text-left font-bold whitespace-nowrap"
                                      >
                                        {def.label}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {mpUnits.map((u) => (
                                    <tr key={u.id} className="bg-white">
                                      <td className="border border-gray-200 px-1.5 py-1 font-bold text-[#0F2C59] whitespace-nowrap">
                                        #{u.unitIndex}
                                        {u.variationLabel ? ` (${u.variationLabel})` : ""}
                                      </td>
                                      {item.multiPersonalizations.map((def: any) => {
                                        const r = resolveUnitPersonalizationValue(def, u.id);
                                        if (!r.applied) {
                                          return (
                                            <td
                                              key={def.id}
                                              className="border border-gray-200 px-1.5 py-1 text-gray-400"
                                            >
                                              —
                                            </td>
                                          );
                                        }
                                        if (def.kind === "addon") {
                                          return (
                                            <td
                                              key={def.id}
                                              className="border border-gray-200 px-1.5 py-1 font-semibold text-emerald-700"
                                            >
                                              ✓ {def.label}
                                            </td>
                                          );
                                        }
                                        if (def.fieldType === "image") {
                                          const previewSrc =
                                            typeof r.fileUrl === "string" &&
                                            (r.fileUrl.startsWith("http") || r.fileUrl.startsWith("data:"))
                                              ? r.fileUrl
                                              : null;
                                          return (
                                            <td
                                              key={def.id}
                                              className="border border-gray-200 px-1.5 py-1 text-[#0F2C59]"
                                            >
                                              <div className="flex items-center gap-1.5 min-w-0">
                                                {previewSrc && (
                                                  <div className="admin-checkerboard-bg w-7 h-7 rounded border border-[#D4AF37]/40 overflow-hidden shrink-0 flex items-center justify-center">
                                                    <img
                                                      src={previewSrc}
                                                      alt={r.fileName || def.label}
                                                      className="w-full h-full object-contain"
                                                    />
                                                  </div>
                                                )}
                                                <span className="truncate">
                                                  {r.fileName || (r.fileUrl || r.fileRef ? "Arquivo anexado" : "Pendente")}
                                                </span>
                                              </div>
                                            </td>
                                          );
                                        }
                                        return (
                                          <td
                                            key={def.id}
                                            className="border border-gray-200 px-1.5 py-1 text-[#1B2537]"
                                          >
                                            {r.text || "Pendente"}
                                          </td>
                                        );
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })()}

                    {Array.isArray(item.servicePersonalizationGroups) &&
                      item.servicePersonalizationGroups.length > 0 && (() => {
                        const srvSummary = summarizeServiceGroupQuantities(
                          item.servicePersonalizationGroups,
                          qty
                        );
                        return (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[10px] font-black uppercase tracking-wider text-[#0F2C59]">
                                Grupos de Personalização ({item.servicePersonalizationGroups.length})
                              </span>
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                  srvSummary.hasDivergence
                                    ? "bg-amber-50 border-amber-300 text-amber-800"
                                    : "bg-emerald-50 border-emerald-200 text-emerald-700"
                                }`}
                              >
                                {srvSummary.totalAllocated} / {qty} un.
                              </span>
                            </div>

                            <div className="space-y-1.5">
                              {item.servicePersonalizationGroups.map((grp: any, gIdx: number) => {
                                const grpQty = getServiceGroupQuantity(grp);
                                const allocs = Array.isArray(grp.allocations) ? grp.allocations : [];
                                const grpNames = Array.isArray(grp.names) ? grp.names : [];
                                return (
                                  <div
                                    key={grp.id || gIdx}
                                    className="bg-white border border-[#D4AF37]/30 rounded-lg p-2 space-y-1 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-bold text-[#0F2C59]">
                                        {grp.title || `Grupo ${String(gIdx + 1).padStart(2, "0")}`}
                                      </span>
                                      <span className="text-[11px] font-bold text-[#1B2537] tabular-nums">
                                        {grpQty} un. · {grp.mode === "individual" ? "Individual" : "Coletiva"}
                                      </span>
                                    </div>
                                    {grp.collectiveText && (
                                      <p className="text-[11px] text-[#1B2537]">
                                        <span className="font-semibold text-[#A88334]">Arte / texto: </span>
                                        {grp.collectiveText}
                                      </p>
                                    )}
                                    {grp.notes && (
                                      <p className="text-[11px] text-slate-600">Obs.: {grp.notes}</p>
                                    )}
                                    {allocs.length > 0 && (
                                      <div className="space-y-1 pt-0.5">
                                        {allocs.map((alloc: any, aIdx: number) => {
                                          const aQty = getServiceVariationAllocationQuantity(alloc);
                                          const aNames = Array.isArray(alloc.names) ? alloc.names : [];
                                          return (
                                            <div key={alloc.id || aIdx} className="pl-2 border-l-2 border-[#D4AF37]/50">
                                              <p className="text-[11px] font-semibold text-[#0F2C59]">
                                                {alloc.variationLabel || "Padrão"} — {aQty} un.
                                              </p>
                                              {aNames.length > 0 && (
                                                <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-3 list-decimal list-inside text-[11px] text-[#1B2537] mt-0.5">
                                                  {aNames.map((nm: string, nIdx: number) => (
                                                    <li key={nIdx} className="truncate">{nm}</li>
                                                  ))}
                                                </ol>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                    {grpNames.length > 0 && (
                                      <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-3 list-decimal list-inside text-[11px] text-[#1B2537] pt-0.5">
                                        {grpNames.map((nm: string, nIdx: number) => (
                                          <li key={nIdx} className="truncate">{nm}</li>
                                        ))}
                                      </ol>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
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

        {(() => {
          const publicObs = resolvePublicOrderObservations(order);
          const internalObs = resolveInternalOrderObservations(order);
          const prodDateLabel = formatOrderDateBR(
            order.productionDate || extractEmbeddedProductionDate(order.observations)
          );
          if (
            !publicObs &&
            !internalObs &&
            !prodDateLabel &&
            !order.customizationName &&
            !order.customizationTheme &&
            !order.customizationNotes
          ) {
            return null;
          }
          return (
            <div className="bg-[#FCF9F3] border border-[#D4AF37]/30 rounded-xl p-2.5 text-xs space-y-1.5">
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
              {prodDateLabel && (
                <p className="font-semibold text-[#0F2C59] tabular-nums">
                  Previsão de produção: {prodDateLabel}
                </p>
              )}
              {order.customizationNotes && (
                <p className="whitespace-pre-wrap">{order.customizationNotes}</p>
              )}
              {publicObs && (
                <p className="whitespace-pre-wrap">
                  <strong className="text-[#0F2C59]">Obs. do cliente:</strong> {publicObs}
                </p>
              )}
              {internalObs && (
                <p className="whitespace-pre-wrap bg-[#0F2C59]/5 border border-[#0F2C59]/15 rounded-lg px-2 py-1 text-[#0F2C59]">
                  <strong>Obs. interna (Admin):</strong> {internalObs}
                </p>
              )}
            </div>
          );
        })()}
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
              Custo estimado: {formatCurrency(evaluation.totalEstimatedMaterialCost)}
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

      {/* USO DE EQUIPAMENTOS NA PRODUÇÃO (ESTIMADO × EFETIVO) */}
      <div className="w-full bg-white border border-slate-200/80 rounded-2xl px-3 py-3 space-y-2.5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div>
            <h4 className="text-[clamp(0.8rem,1.4vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider flex items-center gap-1.5">
              <Wrench size={14} className="text-[#A88334] shrink-0" />
              Equipamentos na Produção (Estimado × Efetivo)
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Contabiliza desgaste e manutenção por delta idempotente sem descontar estoque físico de insumos.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {order.equipmentUsageControl?.appliedToEquipment ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                <CheckCircle2 size={12} /> Uso contabilizado
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                Aguardando confirmação efetiva
              </span>
            )}
          </div>
        </div>

        {availableExtraEquipments.length > 0 && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-[#FAF8F5] border border-slate-200/80 rounded-xl p-2">
            <select
              value={extraEquipmentToAdd}
              onChange={(e) => setExtraEquipmentToAdd(e.target.value)}
              className="flex-1 h-[38px] px-2.5 text-xs bg-white border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
            >
              <option value="">Adicionar equipamento extra utilizado nesta produção...</option>
              {availableExtraEquipments.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.code ? `[${eq.code}] ` : ""}{eq.name} ({getEquipmentUsageUnitMeta(eq.usageUnit).label})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!extraEquipmentToAdd}
              onClick={() => {
                if (!extraEquipmentToAdd) return;
                setExtraEquipmentIds((prev) =>
                  prev.includes(extraEquipmentToAdd) ? prev : [...prev, extraEquipmentToAdd]
                );
                setExtraEquipmentToAdd("");
              }}
              className="h-[38px] px-3 rounded-lg bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] disabled:opacity-40 cursor-pointer shrink-0"
            >
              + Incluir equipamento
            </button>
          </div>
        )}

        {equipmentUsageRows.length === 0 ? (
          <p className="text-xs text-slate-500 py-2 text-center">
            Nenhum equipamento vinculado aos itens deste pedido. Se utilizou alguma máquina, inclua acima para registrar o desgaste real.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto border border-slate-200/80 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-[#FAF8F5] text-[#0F2C59] text-[10px] font-black uppercase tracking-wider border-b border-slate-200">
                  <tr>
                    <th className="px-2.5 py-2 text-left">Equipamento / Status</th>
                    <th className="px-2.5 py-2 text-right">Estimado</th>
                    <th className="px-2.5 py-2 text-right">Efetivo Real</th>
                    <th className="px-2.5 py-2 text-right">Desgaste + Manut.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {equipmentUsageRows.map((row) => {
                    const eq = equipments.find((item) => item.id === row.equipmentId);
                    const metrics = eq ? calculateEquipmentMetrics(eq) : null;
                    const statusMeta = getEquipmentStatusMeta(eq?.status);
                    const unitMeta = getEquipmentUsageUnitMeta(eq?.usageUnit || row.usageUnit);
                    const draftVal = equipmentActualDrafts[row.equipmentId];
                    const actualQty =
                      draftVal !== undefined
                        ? Math.max(0, roundDecimalPrecision(Number(String(draftVal).replace(",", ".")) || 0, 4))
                        : Math.max(0, row.actualQuantity);
                    const effectiveCost = metrics
                      ? roundDecimalPrecision(actualQty * metrics.totalRatePerUnit, 4)
                      : 0;
                    const diff = roundDecimalPrecision(actualQty - row.estimatedQuantity, 4);

                    return (
                      <tr key={row.equipmentId}>
                        <td className="px-2.5 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-[#1B2537]">
                              {eq?.name || row.equipmentName}
                            </span>
                            {(eq?.code || row.equipmentCode) && (
                              <span className="text-[10px] font-mono text-slate-400">
                                {eq?.code || row.equipmentCode}
                              </span>
                            )}
                            {eq && (
                              <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${statusMeta.badgeClass}`}>
                                {statusMeta.label}
                              </span>
                            )}
                          </div>
                          {metrics?.maintenanceAlertMessage && (
                            <p className={`text-[10px] font-semibold mt-0.5 ${
                              metrics.maintenanceAlertLevel === "overdue" ? "text-rose-600" : "text-amber-700"
                            }`}>
                              {metrics.maintenanceAlertMessage}
                            </p>
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono text-slate-600 tabular-nums">
                          {formatMeasureQuantity(row.estimatedQuantity)} {unitMeta.shortLabel}
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <div className="inline-flex items-center gap-1 justify-end">
                            <NumericInput
                              min={0}
                              step="any"
                              value={equipmentActualDrafts[row.equipmentId] ?? String(actualQty)}
                              onChange={(e) =>
                                setEquipmentActualDrafts((prev) => ({
                                  ...prev,
                                  [row.equipmentId]: e.target.value,
                                }))
                              }
                              className="w-20 px-2 py-1 text-right font-mono border border-slate-200 rounded-lg focus:border-[#0F2C59] outline-none bg-white"
                            />
                            <span className="text-[11px] text-slate-500 w-9 text-left">
                              {unitMeta.shortLabel}
                            </span>
                            {row.estimatedQuantity > 0 && Math.abs(diff) > 0.0001 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setEquipmentActualDrafts((prev) => ({
                                    ...prev,
                                    [row.equipmentId]: String(row.estimatedQuantity),
                                  }))
                                }
                                title="Igualar ao estimado"
                                className="text-[10px] font-bold text-[#0F2C59] hover:underline cursor-pointer"
                              >
                                Est.
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono font-bold text-[#0F2C59] tabular-nums">
                          {formatCurrency(effectiveCost)}
                          {Math.abs(diff) > 0.0001 && (
                            <span className={`block text-[10px] font-normal ${diff > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                              {diff > 0 ? "+" : ""}{formatMeasureQuantity(diff)} {unitMeta.shortLabel} vs est.
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-500">
                {order.equipmentUsageControl?.lastUpdatedAt ? (
                  <span>
                    Último registro:{" "}
                    <strong>{safeFormatISO(order.equipmentUsageControl.lastUpdatedAt, "dd/MM/yyyy 'às' HH:mm")}</strong>
                    {order.equipmentUsageControl.lastUpdatedBy
                      ? ` por ${order.equipmentUsageControl.lastUpdatedBy}`
                      : ""}
                  </span>
                ) : (
                  <span>Os valores efetivos incrementam o uso acumulado do equipamento ao salvar.</span>
                )}
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={handleSaveEquipmentUsage}
                className="h-[38px] px-3.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] transition-colors flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <CheckCircle2 size={14} />
                {busyAction === "equipment-usage"
                  ? "Contabilizando..."
                  : order.equipmentUsageControl?.appliedToEquipment
                  ? "Atualizar Uso Efetivo"
                  : "Confirmar Uso na Produção"}
              </button>
            </div>
          </>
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
