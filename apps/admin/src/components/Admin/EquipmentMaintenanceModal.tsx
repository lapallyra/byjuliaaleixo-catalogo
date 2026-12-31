import React, { useState } from "react";
import { X, Wrench, Calendar, History, CheckCircle2, Loader2 } from "lucide-react";
import type { Equipment } from "@lapallyra/contracts";
import { formatCurrency } from "@lapallyra/domain-rules";
import { formatMeasureQuantity } from "@lapallyra/domain-rules";
import { getEquipmentUsageUnitMeta } from "@lapallyra/domain-rules";
import { asArray } from "@lapallyra/domain-rules";
import { NumericInput } from "../ui/NumericInput";

interface EquipmentMaintenanceModalProps {
  equipment: Equipment;
  onClose: () => void;
  onSubmit: (payload: {
    equipmentId: string;
    date: string;
    cost: number;
    notes?: string;
    performedBy?: string;
    nextMaintenanceAt?: string;
    setAvailable?: boolean;
  }) => Promise<void>;
}

export const EquipmentMaintenanceModal: React.FC<EquipmentMaintenanceModalProps> = ({
  equipment,
  onClose,
  onSubmit,
}) => {
  const unitMeta = getEquipmentUsageUnitMeta(equipment.usageUnit);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [costStr, setCostStr] = useState(
    equipment.maintenanceEstimatedCost ? String(equipment.maintenanceEstimatedCost) : "0"
  );
  const [nextMaintenanceAt, setNextMaintenanceAt] = useState("");
  const [performedBy, setPerformedBy] = useState("");
  const [notes, setNotes] = useState("");
  const [setAvailable, setSetAvailable] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const history = [
    ...asArray<NonNullable<Equipment["maintenanceHistory"]>[number]>(equipment.maintenanceHistory),
  ].sort((a, b) =>
    String(b.createdAt || b.date || "").localeCompare(String(a.createdAt || a.date || ""))
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedCost = Math.max(0, Number(String(costStr || "0").replace(",", ".")) || 0);
    setIsSubmitting(true);
    try {
      await onSubmit({
        equipmentId: equipment.id,
        date,
        cost: parsedCost,
        notes: notes.trim(),
        performedBy: performedBy.trim() || "Administrador",
        nextMaintenanceAt: nextMaintenanceAt.trim(),
        setAvailable,
      });
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[160] flex items-center justify-center p-3 sm:p-4 bg-slate-900/45 backdrop-blur-xs">
      <div className="admin-glass-surface admin-glass-elevated bg-white w-full max-w-2xl rounded-[12px] overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
              <Wrench size={16} />
            </div>
            <div className="min-w-0">
              <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
                Manutenção — {equipment.name}
              </h2>
              <p className="text-[12px] text-[#64748B] font-mono">
                {equipment.code} • Uso atual: {formatMeasureQuantity(equipment.accumulatedUsage)}{" "}
                {unitMeta.shortLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar manutenção"
            className="w-9 h-9 rounded-[10px] inline-flex items-center justify-center hover:bg-slate-100 text-[#64748B] cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="maint-date" className="admin-form-label flex items-center gap-1">
                  <Calendar size={12} /> Data realizada
                </label>
                <input
                  id="maint-date"
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="admin-form-input tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="maint-cost" className="admin-form-label">
                  Custo efetivo (R$)
                </label>
                <NumericInput
                  id="maint-cost"
                  step="0.01"
                  min="0"
                  value={costStr}
                  onChange={(e) => setCostStr(e.target.value)}
                  className="admin-form-input tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="maint-next-date" className="admin-form-label">
                  Próxima data prevista
                </label>
                <input
                  id="maint-next-date"
                  type="date"
                  value={nextMaintenanceAt}
                  onChange={(e) => setNextMaintenanceAt(e.target.value)}
                  className="admin-form-input tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="maint-by" className="admin-form-label">
                  Técnico / responsável
                </label>
                <input
                  id="maint-by"
                  type="text"
                  placeholder="Ex: Assistência Técnica Oficial"
                  value={performedBy}
                  onChange={(e) => setPerformedBy(e.target.value)}
                  className="admin-form-input"
                />
              </div>
              <div>
                <label htmlFor="maint-notes" className="admin-form-label">
                  Serviço executado / observações
                </label>
                <input
                  id="maint-notes"
                  type="text"
                  placeholder="Ex: Troca de lâmina, limpeza de cabeçote..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="admin-form-input"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-[13px] text-[#1B2537] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={setAvailable}
                onChange={(e) => setSetAvailable(e.target.checked)}
                className="w-4 h-4 rounded accent-[#0F2C59]"
              />
              <span>Marcar equipamento como disponível após registrar a manutenção</span>
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="admin-btn-secondary"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="admin-btn-primary"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Registrando...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={15} />
                    <span>Registrar manutenção</span>
                  </>
                )}
              </button>
            </div>
          </form>

          <div className="border-t border-slate-200 pt-3">
            <h3 className="text-[13px] font-semibold text-[#0F2C59] flex items-center gap-1.5 mb-2.5">
              <History size={15} />
              Histórico de manutenções ({history.length})
            </h3>
            {history.length === 0 ? (
              <p className="text-[12px] text-[#64748B] py-4 text-center bg-slate-50/70 rounded-[10px]">
                Nenhuma manutenção registrada ainda para este equipamento.
              </p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-[10px] border border-slate-200/80 bg-slate-50/60 flex items-start justify-between gap-3 text-[12px]"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#1B2537] block">
                        {item.date || "---"} • {item.performedBy || "Técnico"}
                      </span>
                      <span className="text-[#64748B] block mt-0.5">
                        {item.notes || "Manutenção preventiva"} (no contador:{" "}
                        {formatMeasureQuantity(item.usageAtMaintenance)} {unitMeta.shortLabel})
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-[#0F2C59] shrink-0 tabular-nums">
                      {formatCurrency(item.cost || 0)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
