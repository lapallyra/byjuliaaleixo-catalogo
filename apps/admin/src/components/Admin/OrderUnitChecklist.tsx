import React, { useCallback, useEffect, useMemo, useState } from "react";
import type { Order, OrderUnitChecklistItem } from "@lapallyra/contracts";
import { updateOrderProductionChecklist } from "../../services/firebaseService";
import {
  computeChecklistStats,
  extractOrderChecklistUnits,
  splitChecklistByGenderColumns,
} from "@lapallyra/domain-rules";
import { appToast } from "../AppDialogProvider";

interface OrderUnitChecklistProps {
  order: Order;
  onOrderUpdated?: (updatedOrder: Order) => void;
}

const formatRowMeta = (unit: OrderUnitChecklistItem): string => {
  const parts: string[] = [];
  if (unit.color) parts.push(unit.color);
  if (unit.model && unit.model !== unit.color) parts.push(unit.model);
  return parts.join(" · ");
};

export const OrderUnitChecklist: React.FC<OrderUnitChecklistProps> = ({
  order,
  onOrderUpdated,
}) => {
  const serverUnits = useMemo(() => extractOrderChecklistUnits(order), [order]);
  const [localUnits, setLocalUnits] = useState<OrderUnitChecklistItem[]>(serverUnits);
  const [pendingIds, setPendingIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setLocalUnits(serverUnits);
  }, [serverUnits]);

  const stats = useMemo(() => computeChecklistStats(localUnits), [localUnits]);
  const columns = useMemo(() => splitChecklistByGenderColumns(localUnits), [localUnits]);

  const setPending = (unitId: string, active: boolean) => {
    setPendingIds((prev) => {
      if (active) return { ...prev, [unitId]: true };
      const next = { ...prev };
      delete next[unitId];
      return next;
    });
  };

  const handleToggleCompleted = useCallback(
    async (unit: OrderUnitChecklistItem) => {
      if (!order.id || pendingIds[unit.id]) return;
      const nextCompleted = !unit.completed;
      const snapshot = localUnits;

      setPending(unit.id, true);
      setLocalUnits((prev) =>
        prev.map((u) =>
          u.id === unit.id
            ? { ...u, completed: nextCompleted, locked: nextCompleted }
            : u
        )
      );

      try {
        const res = await updateOrderProductionChecklist(order.id, {
          unitId: unit.id,
          action: "toggle",
          completed: nextCompleted,
        });
        const synced = extractOrderChecklistUnits(res.order);
        setLocalUnits(synced);
        if (onOrderUpdated) onOrderUpdated(res.order);
      } catch (err: any) {
        setLocalUnits(snapshot);
        appToast(
          err?.message || "Não foi possível salvar a alteração do checklist.",
          "error"
        );
      } finally {
        setPending(unit.id, false);
      }
    },
    [localUnits, onOrderUpdated, order.id, pendingIds]
  );

  const handleClassifyGender = useCallback(
    async (unit: OrderUnitChecklistItem, gender: "feminino" | "masculino") => {
      if (!order.id || pendingIds[unit.id] || unit.completed || unit.locked) return;
      const snapshot = localUnits;

      setPending(unit.id, true);
      setLocalUnits((prev) =>
        prev.map((u) =>
          u.id === unit.id ? { ...u, gender, genderConfirmed: true } : u
        )
      );

      try {
        const res = await updateOrderProductionChecklist(order.id, {
          unitId: unit.id,
          action: "classify",
          gender,
        });
        const synced = extractOrderChecklistUnits(res.order);
        setLocalUnits(synced);
        if (onOrderUpdated) onOrderUpdated(res.order);
      } catch (err: any) {
        setLocalUnits(snapshot);
        appToast(
          err?.message || "Não foi possível salvar a classificação.",
          "error"
        );
      } finally {
        setPending(unit.id, false);
      }
    },
    [localUnits, onOrderUpdated, order.id, pendingIds]
  );

  if (localUnits.length === 0) {
    return null;
  }

  const renderRow = (
    unit: OrderUnitChecklistItem,
    index: number,
    showGenderButtons = false
  ) => {
    const numberLabel = String(index + 1).padStart(2, "0");
    const isCompleted = Boolean(unit.completed);
    const isBusy = Boolean(pendingIds[unit.id]);
    const meta = formatRowMeta(unit);

    return (
      <div
        key={unit.id}
        data-unit-id={unit.id}
        data-completed={isCompleted ? "true" : "false"}
        className={`flex items-center gap-2 rounded-[7px] border px-2 py-1.5 text-[12.5px] leading-tight transition-colors ${
          isCompleted
            ? "bg-slate-100 border-slate-200/90 text-slate-400"
            : "bg-white border-slate-200/80 text-[#1B2537] hover:border-[#D4AF37]/60"
        }`}
      >
        <input
          type="checkbox"
          checked={isCompleted}
          disabled={isBusy}
          aria-label={`${isCompleted ? "Desfazer conclusão de" : "Marcar como produzida"} ${unit.name}`}
          onChange={() => handleToggleCompleted(unit)}
          className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-[#0F2C59] accent-[#0F2C59] cursor-pointer disabled:cursor-wait"
        />
        <span
          className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
            isCompleted ? "text-slate-400 line-through" : "text-[#A88334]"
          }`}
        >
          {numberLabel}
        </span>
        <div className="min-w-0 flex-1 flex items-baseline gap-1.5">
          <span
            className={`truncate font-medium ${
              isCompleted ? "line-through text-slate-400" : "text-[#1B2537]"
            }`}
            title={unit.name}
          >
            {unit.name}
          </span>
          {meta && (
            <span
              className={`truncate text-[10.5px] shrink-0 max-w-[44%] ${
                isCompleted ? "line-through text-slate-400/80" : "text-[#64748B]"
              }`}
              title={meta}
            >
              {meta}
            </span>
          )}
        </div>
        {showGenderButtons && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={isCompleted || isBusy}
              aria-label={`Classificar ${unit.name} como feminino`}
              onClick={() => handleClassifyGender(unit, "feminino")}
              className="h-[22px] min-h-[22px] w-[22px] rounded-[5px] border border-slate-200 bg-[#FCF9F3] text-[10px] font-bold text-[#0F2C59] hover:border-[#D4AF37] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center p-0"
            >
              F
            </button>
            <button
              type="button"
              disabled={isCompleted || isBusy}
              aria-label={`Classificar ${unit.name} como masculino`}
              onClick={() => handleClassifyGender(unit, "masculino")}
              className="h-[22px] min-h-[22px] w-[22px] rounded-[5px] border border-slate-200 bg-[#FCF9F3] text-[10px] font-bold text-[#0F2C59] hover:border-[#D4AF37] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center p-0"
            >
              M
            </button>
          </div>
        )}
      </div>
    );
  };

  const progressWidth = Math.max(0, Math.min(100, stats.percent));
  const isDone = stats.total > 0 && stats.produced >= stats.total;

  return (
    <div className="w-full space-y-2.5" data-testid="order-unit-checklist">
      {/* Progress indicator ONLY: counter, percentage, horizontal bar */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 tabular-nums">
          <span
            className="text-[13.5px] font-bold text-[#0F2C59]"
            data-testid="checklist-counter"
          >
            {stats.produced}/{stats.total}
          </span>
          <span
            className="text-[13.5px] font-bold text-[#0F2C59]"
            data-testid="checklist-percent"
          >
            {stats.percentLabel}
          </span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-[#F3ECDF] overflow-hidden">
          <div
            data-testid="checklist-progress-bar"
            className={`h-full rounded-full transition-all duration-200 ${
              isDone ? "bg-emerald-500" : "bg-[#0F2C59]"
            }`}
            style={{ width: `${progressWidth}%` }}
          />
        </div>
      </div>

      {/* Fixed compact 2-column layout: Feminino (left), Masculino (right), no titles or selectors */}
      {(columns.feminino.length > 0 || columns.masculino.length > 0) && (
        <div className="grid grid-cols-2 gap-2.5 items-start">
          <div className="space-y-1 min-w-0" data-testid="checklist-col-feminino">
            {columns.feminino.map((unit, idx) => renderRow(unit, idx, false))}
          </div>
          <div className="space-y-1 min-w-0" data-testid="checklist-col-masculino">
            {columns.masculino.map((unit, idx) => renderRow(unit, idx, false))}
          </div>
        </div>
      )}

      {/* Unclassified units awaiting admin gender confirmation (compact, no heading/selector) */}
      {columns.unclassified.length > 0 && (
        <div
          className={`space-y-1 ${
            columns.feminino.length > 0 || columns.masculino.length > 0
              ? "pt-2 border-t border-slate-200/80"
              : ""
          }`}
          data-testid="checklist-unclassified"
        >
          {columns.unclassified.map((unit, idx) => renderRow(unit, idx, true))}
        </div>
      )}
    </div>
  );
};
