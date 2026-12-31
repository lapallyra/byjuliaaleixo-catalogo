import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Link2,
  Plus,
  RotateCcw,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { Componente, Equipment, Insumo, Order } from "@lapallyra/contracts";
import {
  MACHINE_DAMAGE_CATEGORY_OPTIONS,
  PRODUCTION_LOSS_TYPE_OPTIONS,
  asArray,
  asNumber,
  calculateLossLineTotal,
  computeLossesSummary,
  ensureOrderItemUnits,
  formatCurrency,
  formatMeasureQuantity,
  getProductionLossTypeMeta,
  resolveAllowedUnitsForLoss,
  resolveLossUnitConversion,
  resolveUnitCostForLossItem,
  roundDecimalPrecision,
  type LossLineDraft,
  type MachineDamageCategory,
  type ProductionLossEntryView,
  type ProductionLossType,
} from "@lapallyra/domain-rules";
import {
  listProductionLossesAPI,
  registerProductionLossesAPI,
  reverseProductionLossAPI,
} from "../../services/productionService";
import { subscribeToComponentes } from "../../services/firebaseService";
import { db } from "../../lib/firebase";
import { doc, getDoc } from "../../services/backendDataStore";
import { useAuth } from "../AuthProvider";
import { appToast } from "../AppDialogProvider";
import { NumericInput } from "../ui/NumericInput";

interface OrderLossesPanelProps {
  order: Order;
  insumos: Insumo[];
  equipments?: Equipment[];
  componentes?: Componente[];
  initialShowForm?: boolean;
  onClose?: () => void;
}

export const OrderLossesPanel: React.FC<OrderLossesPanelProps> = ({
  order,
  insumos,
  equipments = [],
  componentes: externalComponentes,
  initialShowForm = false,
  onClose,
}) => {
  const { can, displayName } = useAuth();
  const canRead = can("losses_reworks", "read");
  const canCreate = can("losses_reworks", "create");
  const canReverse = can("losses_reworks", "update");

  const [componentes, setComponentes] = useState<Componente[]>(externalComponentes || []);
  const [laborRatePerMinute, setLaborRatePerMinute] = useState<number>(0);

  const [records, setRecords] = useState<ProductionLossEntryView[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showForm, setShowForm] = useState(initialShowForm || false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [batchKey, setBatchKey] = useState<string>(
    () => `batch_${order.id}_${Date.now().toString(36)}`
  );

  // Draft entry form state
  const [lossType, setLossType] = useState<ProductionLossType>("material_loss");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [customItemName, setCustomItemName] = useState<string>("");
  const [selectedOrderItemIdx, setSelectedOrderItemIdx] = useState<string>("");
  const [selectedUnitId, setSelectedUnitId] = useState<string>("");
  const [occurredDate, setOccurredDate] = useState<string>(
    () => new Date().toISOString().slice(0, 10)
  );
  const [entryQty, setEntryQty] = useState<string>("1");
  const [entryUnit, setEntryUnit] = useState<string>("unid");
  const [packageMultiplier, setPackageMultiplier] = useState<string>("");
  const [entryUnitCost, setEntryUnitCost] = useState<string>("0");
  const [entryReason, setEntryReason] = useState<string>("");
  const [entryNotes, setEntryNotes] = useState<string>("");
  const [damageCategory, setDamageCategory] = useState<MachineDamageCategory>("reparo");
  const [setEquipmentStatus, setSetEquipmentStatus] = useState<
    "em_manutencao" | "inoperante" | ""
  >("");
  const [linkExistingMovementId, setLinkExistingMovementId] = useState<string>("");

  // Pending editable list before saving
  const [pendingList, setPendingList] = useState<LossLineDraft[]>([]);

  // Traceable reversal modal state (never deletes history!)
  const [reversalTarget, setReversalTarget] = useState<ProductionLossEntryView | null>(null);
  const [reversalReason, setReversalReason] = useState<string>("");
  const [restoreStockOnReversal, setRestoreStockOnReversal] = useState<boolean>(true);
  const [isReversing, setIsReversing] = useState(false);

  const orderItems = useMemo(() => asArray<any>(order.items).filter(Boolean), [order.items]);

  const selectedOrderItem = useMemo(() => {
    if (selectedOrderItemIdx === "") return null;
    const idx = Number(selectedOrderItemIdx);
    return Number.isInteger(idx) && orderItems[idx] ? orderItems[idx] : null;
  }, [selectedOrderItemIdx, orderItems]);

  const availableOrderUnits = useMemo(() => {
    if (!selectedOrderItem) return [];
    const qty = Math.max(1, asNumber(selectedOrderItem.quantity, 1));
    return ensureOrderItemUnits(
      selectedOrderItem.personalizationUnits,
      qty,
      selectedOrderItem
    );
  }, [selectedOrderItem]);

  useEffect(() => {
    if (externalComponentes) {
      setComponentes(externalComponentes);
      return;
    }
    const unsub = subscribeToComponentes((data) => {
      setComponentes(asArray<Componente>(data));
    });
    return () => unsub();
  }, [externalComponentes]);

  useEffect(() => {
    let active = true;
    getDoc(doc(db, "settings", "global"))
      .then((snap) => {
        if (!active || !snap?.exists()) return;
        const data = snap.data() as any;
        const perMin = Number(data?.laborRatePerMinute ?? data?.custoMaoDeObraMinuto ?? 0);
        if (Number.isFinite(perMin) && perMin > 0) {
          setLaborRatePerMinute(roundDecimalPrecision(perMin, 6));
          return;
        }
        const perHour = Number(data?.laborHourlyRate ?? data?.custoHoraMaoDeObra ?? 0);
        if (Number.isFinite(perHour) && perHour > 0) {
          setLaborRatePerMinute(roundDecimalPrecision(perHour / 60, 6));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const loadLosses = async () => {
    if (!canRead || !order.id) return;
    setIsLoading(true);
    try {
      const res = await listProductionLossesAPI({ orderId: order.id, limit: 200 });
      setRecords(asArray<ProductionLossEntryView>(res.records));
    } catch (err: any) {
      appToast(err?.message || "Erro ao carregar perdas do pedido.", "error");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadLosses();
  }, [order.id, canRead]);

  useEffect(() => {
    if (initialShowForm) setShowForm(true);
  }, [initialShowForm]);

  const selectedInsumo = useMemo(() => {
    if (!selectedItemId) return null;
    if (lossType === "component_loss") {
      return (
        componentes.find((c) => c.id === selectedItemId) ||
        insumos.find((i) => i.id === selectedItemId) ||
        null
      );
    }
    if (lossType === "material_loss" || lossType === "rework") {
      return (
        insumos.find((i) => i.id === selectedItemId) ||
        componentes.find((c) => c.id === selectedItemId) ||
        null
      );
    }
    return null;
  }, [lossType, selectedItemId, insumos, componentes]);

  const selectedEquipment = useMemo(() => {
    if (!selectedItemId) return null;
    if (lossType === "equipment_usage" || lossType === "machine_damage") {
      return equipments.find((e) => e.id === selectedItemId) || null;
    }
    return null;
  }, [lossType, selectedItemId, equipments]);

  const allowedUnits = useMemo(() => {
    const baseUnit = selectedInsumo?.unit || selectedEquipment?.usageUnit || "unid";
    const hasPkg =
      Boolean(
        asNumber((selectedInsumo as any)?.quantityPerPackage, 0) > 0 ||
          asNumber((selectedInsumo as any)?.packageQuantity, 0) > 0 ||
          asNumber(packageMultiplier, 0) > 0
      ) ||
      lossType === "material_loss" ||
      lossType === "component_loss";
    return resolveAllowedUnitsForLoss(lossType, baseUnit, hasPkg);
  }, [lossType, selectedInsumo, selectedEquipment, packageMultiplier]);

  // Reset item/unit defaults smoothly when loss type changes
  const handleLossTypeChange = (nextType: ProductionLossType) => {
    setLossType(nextType);
    setSelectedItemId("");
    setCustomItemName("");
    setPackageMultiplier("");
    setLinkExistingMovementId("");
    if (nextType === "additional_time") {
      setEntryUnit("minutos");
      const costInfo = resolveUnitCostForLossItem({
        lossType: "additional_time",
        entryUnit: "minutos",
        laborRatePerMinute,
      });
      setEntryUnitCost(String(costInfo.unitCost));
    } else if (nextType === "machine_damage" || nextType === "other_cost") {
      setEntryUnit("unid");
      setEntryUnitCost("0");
    } else {
      setEntryUnit("unid");
      setEntryUnitCost("0");
    }
  };

  // Auto-retrieve unit cost when selecting a catalog item or unit or damage category
  useEffect(() => {
    if (lossType === "additional_time") {
      const info = resolveUnitCostForLossItem({
        lossType: "additional_time",
        entryUnit,
        laborRatePerMinute,
      });
      setEntryUnitCost(String(info.unitCost));
      return;
    }
    if (!selectedInsumo && !selectedEquipment) return;
    const pkgOverride = asNumber(packageMultiplier, 0) || undefined;
    const info = resolveUnitCostForLossItem({
      lossType,
      entryUnit,
      insumo: selectedInsumo,
      equipment: selectedEquipment,
      laborRatePerMinute,
      damageCategory,
      packageMultiplierOverride: pkgOverride,
    });
    setEntryUnitCost(String(info.unitCost));
    if (info.packageMultiplier && !packageMultiplier) {
      setPackageMultiplier(String(info.packageMultiplier));
    }
  }, [selectedInsumo, selectedEquipment, lossType, entryUnit, damageCategory, laborRatePerMinute]);

  const handleSelectCatalogItem = (id: string) => {
    setSelectedItemId(id);
    if (!id) return;
    if (lossType === "material_loss" || lossType === "component_loss" || lossType === "rework") {
      const item =
        insumos.find((i) => i.id === id) || componentes.find((c) => c.id === id);
      if (item) {
        const base = item.unit || "unid";
        setEntryUnit(base);
        const pkg = asNumber((item as any).quantityPerPackage || (item as any).packageQuantity, 0);
        setPackageMultiplier(pkg > 0 ? String(pkg) : "");
      }
    } else if (lossType === "equipment_usage" || lossType === "machine_damage") {
      const eq = equipments.find((e) => e.id === id);
      if (eq) {
        setEntryUnit(lossType === "machine_damage" ? "unid" : eq.usageUnit || "minutos");
      }
    }
  };

  const liveConversion = useMemo(() => {
    return resolveLossUnitConversion({
      lossType,
      quantity: asNumber(entryQty, 0),
      entryUnit,
      stockUnit: selectedInsumo?.unit || selectedEquipment?.usageUnit,
      packageMultiplier: asNumber(packageMultiplier, 0) || undefined,
    });
  }, [lossType, entryQty, entryUnit, selectedInsumo, selectedEquipment, packageMultiplier]);

  const liveLinePreview = useMemo(
    () => calculateLossLineTotal(asNumber(entryQty, 0), asNumber(entryUnitCost, 0)),
    [entryQty, entryUnitCost]
  );

  const handleAddToList = () => {
    const qty = asNumber(entryQty, 0);
    if (qty <= 0) {
      appToast("Informe uma quantidade maior que zero.", "warning");
      return;
    }
    if (!entryReason.trim()) {
      appToast("Informe o motivo da perda ou retrabalho.", "warning");
      return;
    }
    const typeMeta = getProductionLossTypeMeta(lossType);
    const catalogName = selectedInsumo?.name || selectedEquipment?.name || "";
    const itemName = (catalogName || customItemName || typeMeta.label).trim();
    const itemCode = selectedInsumo?.code || selectedEquipment?.code || undefined;
    const unitCost = Math.max(0, asNumber(entryUnitCost, 0));
    const { totalCost, monetaryImpact } = calculateLossLineTotal(qty, unitCost);

    const linkedUnitObj = availableOrderUnits.find((u) => u.id === selectedUnitId);
    const draft: LossLineDraft = {
      draftId: `drf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      lossType,
      itemId: selectedItemId || undefined,
      itemName,
      itemCode,
      orderItemId: selectedOrderItem?.id || undefined,
      orderItemUnitId: linkedUnitObj?.id || undefined,
      productLabel: selectedOrderItem
        ? String(selectedOrderItem.product_name || selectedOrderItem.name || "")
        : undefined,
      unitLabel: linkedUnitObj ? `UN-${String(linkedUnitObj.unitIndex).padStart(2, "0")}` : undefined,
      quantity: qty,
      unit: entryUnit,
      packageMultiplier: asNumber(packageMultiplier, 0) || undefined,
      stockUnit: selectedInsumo?.unit || selectedEquipment?.usageUnit || undefined,
      unitCost,
      totalCost,
      monetaryImpact,
      additionalMinutes: liveConversion.additionalMinutes,
      reason: entryReason.trim(),
      occurredDate,
      notes: entryNotes.trim() || undefined,
      damageCategory: lossType === "machine_damage" ? damageCategory : undefined,
      setEquipmentStatus:
        lossType === "machine_damage" && setEquipmentStatus
          ? setEquipmentStatus
          : null,
      linkExistingMovementId: linkExistingMovementId.trim() || undefined,
    };

    setPendingList((prev) => [...prev, draft]);
    setEntryReason("");
    setEntryNotes("");
    setLinkExistingMovementId("");
    appToast(`Incluído na lista: ${itemName}`, "success");
  };

  const handleUpdatePendingRow = (
    draftId: string,
    patch: Partial<Pick<LossLineDraft, "quantity" | "unit" | "unitCost" | "reason">>
  ) => {
    setPendingList((prev) =>
      prev.map((row) => {
        if (row.draftId !== draftId) return row;
        const nextQty = patch.quantity !== undefined ? Math.max(0, patch.quantity) : row.quantity;
        const nextUnit = patch.unit !== undefined ? patch.unit : row.unit;
        const nextCost = patch.unitCost !== undefined ? Math.max(0, patch.unitCost) : row.unitCost;
        const { totalCost, monetaryImpact } = calculateLossLineTotal(nextQty, nextCost);
        const conv = resolveLossUnitConversion({
          lossType: row.lossType,
          quantity: nextQty,
          entryUnit: nextUnit,
          stockUnit: row.stockUnit,
          packageMultiplier: row.packageMultiplier,
        });
        return {
          ...row,
          quantity: nextQty,
          unit: nextUnit,
          unitCost: nextCost,
          totalCost,
          monetaryImpact,
          additionalMinutes: conv.additionalMinutes,
          reason: patch.reason !== undefined ? patch.reason : row.reason,
        };
      })
    );
  };

  const handleRemovePendingRow = (draftId: string) => {
    setPendingList((prev) => prev.filter((r) => r.draftId !== draftId));
  };

  const pendingTotal = useMemo(
    () =>
      roundDecimalPrecision(
        pendingList.reduce((acc, row) => acc + row.totalCost, 0),
        2
      ),
    [pendingList]
  );

  const summary = useMemo(() => computeLossesSummary(records), [records]);

  const handleSubmitPendingList = async () => {
    if (isSubmitting || pendingList.length === 0) return;
    if (pendingList.some((r) => r.quantity <= 0 || !r.reason.trim())) {
      appToast("Revise quantidade (> 0) e motivo de todos os itens da lista.", "warning");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await registerProductionLossesAPI({
        orderId: order.id,
        companyId: order.companyId,
        batchIdempotencyKey: batchKey,
        userId: displayName || "Equipe",
        entries: pendingList.map((row) => ({
          idempotencyKey: `${batchKey}:${row.draftId}`,
          lossType: row.lossType,
          itemId: row.itemId || null,
          itemName: row.itemName,
          itemCode: row.itemCode,
          orderItemId: row.orderItemId || null,
          orderItemUnitId: row.orderItemUnitId || null,
          productLabel: row.productLabel,
          unitLabel: row.unitLabel,
          quantity: row.quantity,
          unit: row.unit,
          packageMultiplier: row.packageMultiplier,
          stockUnit: row.stockUnit,
          unitCost: row.unitCost,
          totalCost: row.totalCost,
          additionalMinutes: row.additionalMinutes,
          reason: row.reason,
          occurredDate: row.occurredDate,
          notes: row.notes,
          damageCategory: row.damageCategory,
          setEquipmentStatus: row.setEquipmentStatus ?? null,
          linkExistingMovementId: row.linkExistingMovementId || null,
          laborRatePerMinute: row.lossType === "additional_time" ? laborRatePerMinute : undefined,
        })),
      });

      appToast(
        `${res.createdCount} perda(s) registrada(s) (${formatCurrency(res.totalAddedCost)}).`,
        "success"
      );
      setPendingList([]);
      setBatchKey(`batch_${order.id}_${Date.now().toString(36)}`);
      setShowForm(false);
      await loadLosses();
    } catch (err: any) {
      appToast(err?.message || "Erro ao registrar perdas.", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReversal = async () => {
    if (!reversalTarget || isReversing) return;
    if (!reversalReason.trim()) {
      appToast("Informe o motivo do estorno.", "warning");
      return;
    }
    setIsReversing(true);
    try {
      await reverseProductionLossAPI(reversalTarget.id, {
        reason: reversalReason.trim(),
        restoreStock: restoreStockOnReversal,
        userId: displayName || "Equipe",
      });
      appToast("Estorno compensatório registrado com sucesso.", "success");
      setReversalTarget(null);
      setReversalReason("");
      await loadLosses();
    } catch (err: any) {
      appToast(err?.message || "Erro ao estornar perda.", "error");
    } finally {
      setIsReversing(false);
    }
  };

  if (!canRead) return null;

  return (
    <div className="w-full bg-[#FAF8F5] border border-[#D4AF37]/35 rounded-2xl px-2.5 sm:px-3 py-3 space-y-3 text-[#1B2537]">
      {/* CABEÇALHO */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D4AF37]/25 pb-2.5">
        <div className="min-w-0">
          <h3 className="text-[clamp(0.95rem,1.6vw,1.1rem)] font-black text-[#0F2C59] whitespace-nowrap flex items-center gap-2">
            <AlertTriangle size={16} className="text-[#A88334] shrink-0" />
            Perdas e Retrabalhos • #{order.code || order.id}
          </h3>
          <p className="text-[11px] font-semibold text-[#1B2537]/70 mt-0.5 truncate">
            Registros vinculados ao pedido sem alterar preço contratado, pagamentos ou faturamento.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {canCreate && (
            <button
              type="button"
              onClick={() => setShowForm((prev) => !prev)}
              className="px-3 py-1.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} />
              {showForm ? "Ocultar formulário" : "Registrar perda"}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar perdas e retrabalhos"
              className="p-1.5 rounded-xl border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* RESUMO KPI */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
        <div className="bg-white border border-[#D4AF37]/30 rounded-xl px-2.5 py-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Total Líquido de Perdas
          </span>
          <strong className="text-sm font-black text-[#0F2C59] tabular-nums">
            {formatCurrency(summary.netMonetaryImpact)}
          </strong>
          <span className="block text-[10px] text-slate-500">
            {summary.activeRecords} ativo(s) · {summary.reversedRecords} estornado(s)
          </span>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-xl px-2.5 py-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Materiais / Componentes
          </span>
          <strong className="text-sm font-black text-[#1B2537] tabular-nums">
            {formatCurrency(summary.materialsTotal)}
          </strong>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-xl px-2.5 py-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Mão de Obra / Retrabalho
          </span>
          <strong className="text-sm font-black text-[#1B2537] tabular-nums">
            {formatCurrency(summary.laborAndReworkTotal)}
          </strong>
        </div>
        <div className="bg-white border border-slate-200/80 rounded-xl px-2.5 py-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
            Equipamentos / Danos
          </span>
          <strong className="text-sm font-black text-[#1B2537] tabular-nums">
            {formatCurrency(summary.equipmentAndDamageTotal + summary.otherTotal)}
          </strong>
        </div>
      </div>

      {/* FORMULÁRIO DE INCLUSÃO */}
      {showForm && canCreate && (
        <div className="bg-white border border-[#D4AF37]/40 rounded-xl p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-[clamp(0.8rem,1.3vw,0.9rem)] font-black text-[#0F2C59] whitespace-nowrap uppercase tracking-wider">
              Nova Perda ou Retrabalho
            </h4>
            <span className="text-[10px] font-semibold text-[#A88334]">
              Taxa mão de obra atual: {formatCurrency(laborRatePerMinute)}/min
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Tipo de registro
              </label>
              <select
                value={lossType}
                onChange={(e) => handleLossTypeChange(e.target.value as ProductionLossType)}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
              >
                {PRODUCTION_LOSS_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Data da ocorrência
              </label>
              <input
                type="date"
                value={occurredDate}
                onChange={(e) => setOccurredDate(e.target.value)}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59] tabular-nums"
              />
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Produto do pedido (opcional)
              </label>
              <select
                value={selectedOrderItemIdx}
                onChange={(e) => {
                  setSelectedOrderItemIdx(e.target.value);
                  setSelectedUnitId("");
                }}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
              >
                <option value="">Pedido inteiro</option>
                {orderItems.map((it, idx) => (
                  <option key={it.id || idx} value={String(idx)}>
                    {it.quantity}x {it.product_name || it.name || `Item ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Unidade específica (opcional)
              </label>
              <select
                disabled={!selectedOrderItem}
                value={selectedUnitId}
                onChange={(e) => setSelectedUnitId(e.target.value)}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59] disabled:opacity-50"
              >
                <option value="">Todas as unidades</option>
                {availableOrderUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.unitIndex} ({u.unitCode || `UN-${u.unitIndex}`})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {/* Seletor de item conforme o tipo */}
            <div className="lg:col-span-2">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                {lossType === "material_loss"
                  ? "Insumo cadastrado"
                  : lossType === "component_loss"
                    ? "Componente cadastrado"
                    : lossType === "equipment_usage" || lossType === "machine_damage"
                      ? "Equipamento cadastrado"
                      : "Item / descrição"}
              </label>
              {lossType === "material_loss" || lossType === "rework" ? (
                <select
                  value={selectedItemId}
                  onChange={(e) => handleSelectCatalogItem(e.target.value)}
                  className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
                >
                  <option value="">
                    {lossType === "rework"
                      ? "Retrabalho sem insumo / selecionar material..."
                      : "Selecione um insumo do estoque..."}
                  </option>
                  {insumos.map((ins) => (
                    <option key={ins.id} value={ins.id}>
                      {ins.code ? `[${ins.code}] ` : ""}
                      {ins.name} ({formatMeasureQuantity(ins.quantity)} {ins.unit})
                    </option>
                  ))}
                </select>
              ) : lossType === "component_loss" ? (
                <select
                  value={selectedItemId}
                  onChange={(e) => handleSelectCatalogItem(e.target.value)}
                  className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
                >
                  <option value="">Selecione um componente...</option>
                  {componentes.map((comp) => (
                    <option key={comp.id} value={comp.id}>
                      {comp.code ? `[${comp.code}] ` : ""}
                      {comp.name} ({comp.unit || "unid"})
                    </option>
                  ))}
                </select>
              ) : lossType === "equipment_usage" || lossType === "machine_damage" ? (
                <select
                  value={selectedItemId}
                  onChange={(e) => handleSelectCatalogItem(e.target.value)}
                  className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
                >
                  <option value="">Selecione um equipamento...</option>
                  {equipments.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      {eq.code ? `[${eq.code}] ` : ""}
                      {eq.name} ({eq.usageUnit})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={customItemName}
                  onChange={(e) => setCustomItemName(e.target.value)}
                  placeholder={
                    lossType === "additional_time"
                      ? "Ex.: Tempo extra acabamento / reimpressão"
                      : "Ex.: Motoboy extra / reenvio"
                  }
                  className="w-full h-[36px] px-2.5 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
                />
              )}
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Quantidade
              </label>
              <NumericInput
                min={0}
                step="any"
                value={entryQty}
                onChange={(e) => setEntryQty(e.target.value)}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-right font-mono outline-none focus:border-[#0F2C59]"
              />
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Unidade
              </label>
              <select
                value={entryUnit}
                onChange={(e) => setEntryUnit(e.target.value)}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-[#1B2537] outline-none focus:border-[#0F2C59]"
              >
                {allowedUnits.map((u) => (
                  <option key={u.code} value={u.code}>
                    {u.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Custo unitário (R$)
              </label>
              <NumericInput
                min={0}
                step="any"
                value={entryUnitCost}
                onChange={(e) => setEntryUnitCost(e.target.value)}
                className="w-full h-[36px] px-2 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg text-right font-mono outline-none focus:border-[#0F2C59]"
              />
            </div>
          </div>

          {/* Configurações contextuais */}
          {(entryUnit === "pct" ||
            entryUnit === "cx" ||
            entryUnit === "rolo" ||
            entryUnit === "frasco") &&
            (lossType === "material_loss" ||
              lossType === "component_loss" ||
              lossType === "rework") && (
              <div className="flex flex-wrap items-center gap-2 bg-[#FCF9F3] border border-[#D4AF37]/30 rounded-lg px-2.5 py-2 text-[11px]">
                <span className="font-bold text-[#0F2C59]">Fator do pacote:</span>
                <NumericInput
                  min={0}
                  step="any"
                  value={packageMultiplier}
                  onChange={(e) => setPackageMultiplier(e.target.value)}
                  placeholder="Ex.: 50"
                  className="w-20 h-[30px] px-2 text-right font-mono bg-white border border-slate-200 rounded-md"
                />
                <span className="text-slate-600">
                  {selectedInsumo?.unit || "unid"} por {entryUnit}
                </span>
                {liveConversion.conversionLabel && (
                  <span className="font-bold text-[#A88334]">
                    ({liveConversion.conversionLabel})
                  </span>
                )}
              </div>
            )}

          {lossType === "machine_damage" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-rose-50/60 border border-rose-200 rounded-lg p-2.5">
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block mb-1">
                  Classificação do dano
                </label>
                <select
                  value={damageCategory}
                  onChange={(e) => setDamageCategory(e.target.value as MachineDamageCategory)}
                  className="w-full h-[34px] px-2 text-xs bg-white border border-rose-200 rounded-lg outline-none"
                >
                  {MACHINE_DAMAGE_CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-rose-700 block mb-1">
                  Status do equipamento após ocorrência
                </label>
                <select
                  disabled={damageCategory === "baixa_patrimonial"}
                  value={
                    damageCategory === "baixa_patrimonial" ? "inoperante" : setEquipmentStatus
                  }
                  onChange={(e) =>
                    setSetEquipmentStatus(e.target.value as "em_manutencao" | "inoperante" | "")
                  }
                  className="w-full h-[34px] px-2 text-xs bg-white border border-rose-200 rounded-lg outline-none disabled:opacity-60"
                >
                  <option value="">Manter status atual</option>
                  <option value="em_manutencao">Em manutenção</option>
                  <option value="inoperante">Inoperante</option>
                </select>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
            <div className="lg:col-span-2">
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Motivo (obrigatório)
              </label>
              <input
                type="text"
                value={entryReason}
                onChange={(e) => setEntryReason(e.target.value)}
                placeholder="Ex.: Erro de corte, atolamento na plastificadora, mancha de impressão..."
                className="w-full h-[36px] px-2.5 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg outline-none focus:border-[#0F2C59]"
              />
            </div>

            {(lossType === "material_loss" ||
              lossType === "component_loss" ||
              lossType === "rework") && (
              <div>
                <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1 flex items-center gap-1">
                  <Link2 size={11} /> Vincular mov. já baixada (opcional)
                </label>
                <input
                  type="text"
                  value={linkExistingMovementId}
                  onChange={(e) => setLinkExistingMovementId(e.target.value)}
                  placeholder="ID da movimentação existente"
                  className="w-full h-[36px] px-2.5 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg font-mono outline-none focus:border-[#0F2C59]"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
            <div className="text-xs font-semibold text-[#1B2537]">
              Prévia da linha:{" "}
              <strong className="text-[#0F2C59] font-mono tabular-nums">
                {formatCurrency(liveLinePreview.monetaryImpact)}
              </strong>
              {liveConversion.conversionLabel && (
                <span className="ml-2 text-[11px] text-[#A88334]">
                  • {liveConversion.conversionLabel}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={handleAddToList}
              className="px-3 py-1.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Plus size={14} /> Incluir na lista
            </button>
          </div>
        </div>
      )}

      {/* TABELA EDITÁVEL DE PERDAS PENDENTES */}
      {pendingList.length > 0 && (
        <div className="bg-white border border-[#D4AF37]/50 rounded-xl p-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-black text-[#0F2C59] uppercase tracking-wider whitespace-nowrap">
              Lista de Perdas a Registrar ({pendingList.length})
            </h4>
            <div className="text-xs font-black text-[#0F2C59] tabular-nums">
              Total da lista: {formatCurrency(pendingTotal)}
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-[#F3ECDF] text-[#0F2C59] text-[10px] font-black uppercase tracking-wider">
                <tr>
                  <th className="px-2 py-2 text-left">Item</th>
                  <th className="px-2 py-2 text-right">Quantidade</th>
                  <th className="px-2 py-2 text-left">Unidade</th>
                  <th className="px-2 py-2 text-right">Custo unitário</th>
                  <th className="px-2 py-2 text-right">Total</th>
                  <th className="px-2 py-2 text-left">Motivo</th>
                  <th className="px-2 py-2 text-center">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pendingList.map((row) => {
                  const meta = getProductionLossTypeMeta(row.lossType);
                  return (
                    <tr key={row.draftId}>
                      <td className="px-2 py-1.5">
                        <div className="font-bold text-[#1B2537]">{row.itemName}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.shortLabel}
                          </span>
                          <span className="text-[10px] text-slate-500">{row.occurredDate}</span>
                          {row.linkExistingMovementId && (
                            <span className="text-[9px] font-bold text-sky-700 bg-sky-50 border border-sky-200 rounded px-1">
                              Mov. vinculada
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <NumericInput
                          min={0}
                          step="any"
                          value={String(row.quantity)}
                          onChange={(e) =>
                            handleUpdatePendingRow(row.draftId, {
                              quantity: asNumber(e.target.value, 0),
                            })
                          }
                          className="w-20 px-1.5 py-1 text-right font-mono border border-slate-200 rounded-md"
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.unit}
                          onChange={(e) =>
                            handleUpdatePendingRow(row.draftId, { unit: e.target.value })
                          }
                          className="w-16 px-1.5 py-1 font-mono border border-slate-200 rounded-md"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <NumericInput
                          min={0}
                          step="any"
                          value={String(row.unitCost)}
                          onChange={(e) =>
                            handleUpdatePendingRow(row.draftId, {
                              unitCost: asNumber(e.target.value, 0),
                            })
                          }
                          className="w-24 px-1.5 py-1 text-right font-mono border border-slate-200 rounded-md"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-bold text-[#0F2C59] tabular-nums whitespace-nowrap">
                        {formatCurrency(row.monetaryImpact)}
                      </td>
                      <td className="px-2 py-1.5">
                        <input
                          type="text"
                          value={row.reason}
                          onChange={(e) =>
                            handleUpdatePendingRow(row.draftId, { reason: e.target.value })
                          }
                          className="w-full min-w-[140px] px-1.5 py-1 border border-slate-200 rounded-md"
                        />
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemovePendingRow(row.draftId)}
                          aria-label="Remover item da lista"
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded-md cursor-pointer"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setPendingList([])}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-bold hover:bg-slate-50 cursor-pointer"
            >
              Limpar lista
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleSubmitPendingList}
              className="px-4 py-1.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] transition-colors flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <CheckCircle2 size={14} />
              {isSubmitting
                ? "Registrando..."
                : `Confirmar e registrar (${pendingList.length})`}
            </button>
          </div>
        </div>
      )}

      {/* HISTÓRICO REGISTRADO */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-[clamp(0.75rem,1.2vw,0.85rem)] font-black text-[#0F2C59] uppercase tracking-wider whitespace-nowrap flex items-center gap-1.5">
            <Clock size={13} className="text-[#A88334]" />
            Histórico Registrado ({records.length})
          </h4>
        </div>

        {isLoading ? (
          <p className="text-xs text-slate-500 py-3 text-center">Carregando perdas...</p>
        ) : records.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center">
            Nenhuma perda ou retrabalho registrado para este pedido.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200/80 rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-[#FAF8F5] text-[#0F2C59] text-[10px] font-black uppercase tracking-wider">
                <tr>
                  <th className="px-2 py-2 text-left">Item</th>
                  <th className="px-2 py-2 text-right">Quantidade</th>
                  <th className="px-2 py-2 text-left">Unidade</th>
                  <th className="px-2 py-2 text-right">Custo unitário</th>
                  <th className="px-2 py-2 text-right">Total</th>
                  <th className="px-2 py-2 text-left">Motivo</th>
                  <th className="px-2 py-2 text-center">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((rec) => {
                  const meta = getProductionLossTypeMeta(rec.lossType);
                  const muted = rec.isReversed || rec.isReversal;
                  return (
                    <tr
                      key={rec.id}
                      className={
                        rec.isReversal
                          ? "bg-emerald-50/40"
                          : rec.isReversed
                            ? "bg-slate-50 text-slate-400 line-through"
                            : ""
                      }
                    >
                      <td className="px-2 py-1.5">
                        <div className="font-bold text-[#1B2537]">{rec.itemName}</div>
                        <div className="flex flex-wrap items-center gap-1 mt-0.5 no-underline">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.shortLabel}
                          </span>
                          <span className="text-[10px] text-slate-500">{rec.occurredDate}</span>
                          <span className="text-[10px] text-slate-500">
                            • {rec.responsibleName}
                          </span>
                          {rec.alreadyStockAccounted && (
                            <span className="px-1 rounded bg-sky-50 border border-sky-200 text-sky-700 text-[9px] font-bold">
                              Mov. vinculada
                            </span>
                          )}
                          {rec.equipmentMaintenanceId && (
                            <span className="inline-flex items-center gap-0.5 px-1 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[9px] font-bold">
                              <Wrench size={9} /> Manutenção
                            </span>
                          )}
                          {rec.isReversed && (
                            <span className="px-1 rounded bg-slate-200 text-slate-700 text-[9px] font-bold">
                              Estornado
                            </span>
                          )}
                          {rec.isReversal && (
                            <span className="px-1 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                              Compensatório
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                        {formatMeasureQuantity(rec.quantity)}
                      </td>
                      <td className="px-2 py-1.5 font-mono">{rec.unit}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">
                        {formatCurrency(rec.unitCostSnapshot)}
                      </td>
                      <td
                        className={`px-2 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                          muted ? "text-slate-500" : "text-[#0F2C59]"
                        }`}
                      >
                        {formatCurrency(rec.monetaryImpact)}
                      </td>
                      <td className="px-2 py-1.5 max-w-[220px] truncate" title={rec.reason}>
                        {rec.reason}
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        {!rec.isReversed && !rec.isReversal && canReverse ? (
                          <button
                            type="button"
                            onClick={() => {
                              setReversalTarget(rec);
                              setReversalReason("");
                              setRestoreStockOnReversal(
                                Boolean(rec.insumoId && rec.stockMovementId && !rec.alreadyStockAccounted)
                              );
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-200 bg-amber-50 text-amber-800 text-[10px] font-bold hover:bg-amber-100 cursor-pointer"
                          >
                            <RotateCcw size={11} /> Estornar
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* MODAL DE ESTORNO COMPENSATÓRIO (PRESERVA HISTÓRICO) */}
      {reversalTarget && (
        <div className="fixed inset-0 z-[260] flex items-center justify-center p-3 bg-slate-900/50 backdrop-blur-xs">
          <div className="bg-white border border-[#D4AF37]/40 rounded-2xl w-full max-w-md p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <h4 className="text-sm font-black text-[#0F2C59] whitespace-nowrap">
                Estorno Compensatório
              </h4>
              <button
                type="button"
                onClick={() => setReversalTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              O registro histórico <strong>{reversalTarget.itemName}</strong> (
              {formatCurrency(reversalTarget.monetaryImpact)}) será preservado e receberá um
              movimento compensatório rastreável.
            </p>
            <div>
              <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                Motivo do estorno (obrigatório)
              </label>
              <input
                type="text"
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                placeholder="Ex.: Lançamento duplicado / material recuperado"
                className="w-full h-[36px] px-2.5 text-xs bg-[#FAF8F5] border border-slate-200 rounded-lg outline-none focus:border-[#0F2C59]"
              />
            </div>
            {reversalTarget.insumoId &&
              reversalTarget.stockMovementId &&
              !reversalTarget.alreadyStockAccounted && (
                <label className="flex items-center gap-2 text-xs font-semibold text-[#1B2537] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={restoreStockOnReversal}
                    onChange={(e) => setRestoreStockOnReversal(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Estornar também a baixa de estoque ({reversalTarget.stockDeductedQty || reversalTarget.quantity}{" "}
                  {reversalTarget.stockUnit || reversalTarget.unit})
                </label>
              )}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isReversing}
                onClick={() => setReversalTarget(null)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isReversing}
                onClick={handleConfirmReversal}
                className="px-3 py-1.5 rounded-xl bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#173d78] disabled:opacity-60 cursor-pointer"
              >
                {isReversing ? "Estornando..." : "Confirmar estorno"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
