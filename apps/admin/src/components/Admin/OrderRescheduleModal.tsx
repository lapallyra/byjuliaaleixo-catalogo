import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CalendarClock,
  History,
  Loader2,
  X,
} from "lucide-react";
import type { Order } from "@lapallyra/contracts";
import { rescheduleOrderDelivery } from "../../services/firebaseService";
import {
  RESCHEDULE_REASON_MAX_LENGTH,
  formatDateKeyBR,
  getOrderRescheduleHistory,
  hasOrderDeliveryReschedule,
  resolveOrderActiveDeliveryDate,
  resolveOrderOriginalDeliveryDate,
  validateDeliveryRescheduleInput,
} from "@lapallyra/domain-rules";
import { safeParseDate } from "@lapallyra/domain-rules";
import { appToast } from "../AppDialogProvider";

interface OrderRescheduleModalProps {
  order: Order;
  onClose: () => void;
  onSuccess: (updatedOrder: Order) => void;
}

export const OrderRescheduleModal: React.FC<OrderRescheduleModalProps> = ({
  order,
  onClose,
  onSuccess,
}) => {
  const originalDateKey = useMemo(() => resolveOrderOriginalDeliveryDate(order), [order]);
  const currentDateKey = useMemo(() => resolveOrderActiveDeliveryDate(order), [order]);
  const isRescheduled = useMemo(() => hasOrderDeliveryReschedule(order), [order]);
  const history = useMemo(() => getOrderRescheduleHistory(order), [order]);

  const [newDate, setNewDate] = useState("");
  const [reason, setReason] = useState("");
  const [fieldError, setFieldError] = useState<{ field?: "newDate" | "reason"; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, submitting]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const validation = validateDeliveryRescheduleInput({
      newDate,
      reason,
      currentDate: currentDateKey,
    });

    if ("error" in validation) {
      setFieldError({ field: validation.field, message: validation.error });
      return;
    }

    setFieldError(null);
    setSubmitting(true);
    try {
      const { order: updatedOrder } = await rescheduleOrderDelivery(order.id, {
        newDate: validation.normalizedDate,
        reason: validation.normalizedReason,
      });
      appToast("Entrega reagendada com sucesso!", "success");
      onSuccess(updatedOrder);
    } catch (err: any) {
      setFieldError({
        message: err?.message || "Não foi possível confirmar o reagendamento.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const originalDateLabel = originalDateKey ? formatDateKeyBR(originalDateKey) : "Não registrada";
  const currentDateLabel = currentDateKey ? formatDateKeyBR(currentDateKey) : "A combinar";

  return (
    <div
      className="fixed inset-0 z-[1200] bg-[#0F2C59]/45 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reschedule-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-lg max-h-[92vh] flex flex-col rounded-2xl border border-[#D4AF37]/45 bg-[#FAF8F5] shadow-2xl overflow-hidden text-[#1B2537]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header band */}
        <div className="bg-[#0F2C59] px-4 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-[#D4AF37]/45 flex items-center justify-center text-[#D4AF37] shrink-0">
              <CalendarClock size={18} />
            </div>
            <div className="min-w-0">
              <h2
                id="reschedule-modal-title"
                className="whitespace-nowrap text-[clamp(1rem,2.4vw,1.15rem)] font-semibold text-[#D4AF37] leading-tight"
              >
                Reagendar entrega
              </h2>
              <p className="text-[12px] text-white/80 truncate">
                Pedido #{order.code || order.id} · {order.customerName || "Cliente"}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fechar modal"
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Original & Current forecast summary */}
          <div className={`grid gap-2.5 ${isRescheduled && originalDateKey !== currentDateKey ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
            <div className="rounded-xl border border-[#D4AF37]/40 bg-[#FCF9F3] p-3">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#A88334] block">
                Previsão original de entrega
              </span>
              <div className="mt-1 flex items-center gap-1.5 text-[15px] font-semibold text-[#0F2C59] tabular-nums">
                <Calendar size={15} className="text-[#A88334] shrink-0" />
                <span>{originalDateLabel}</span>
              </div>
              <span className="text-[11px] text-[#64748B] block mt-0.5">
                Preservada no histórico (prazo de 15 dias corridos).
              </span>
            </div>

            {isRescheduled && originalDateKey !== currentDateKey && (
              <div className="rounded-xl border border-[#0F2C59]/20 bg-white p-3">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[#0F2C59] block">
                  Previsão atual (reagendada)
                </span>
                <div className="mt-1 flex items-center gap-1.5 text-[15px] font-semibold text-[#1B2537] tabular-nums">
                  <CalendarClock size={15} className="text-[#0F2C59] shrink-0" />
                  <span>{currentDateLabel}</span>
                </div>
                <span className="text-[11px] text-[#64748B] block mt-0.5">
                  {history.length} {history.length === 1 ? "reagendamento registrado" : "reagendamentos registrados"}.
                </span>
              </div>
            )}
          </div>

          {/* New Date */}
          <div>
            <label
              htmlFor="reschedule-new-date"
              className="block text-[13px] font-semibold text-[#0F2C59] mb-1.5"
            >
              Nova data de entrega <span className="text-rose-600">*</span>
            </label>
            <input
              id="reschedule-new-date"
              type="date"
              required
              disabled={submitting}
              value={newDate}
              onChange={(e) => {
                setNewDate(e.target.value);
                if (fieldError?.field === "newDate" || !fieldError?.field) {
                  setFieldError(null);
                }
              }}
              className={`w-full h-[42px] px-3.5 rounded-xl border bg-white text-[14px] text-[#1B2537] tabular-nums outline-none transition-colors ${
                fieldError?.field === "newDate"
                  ? "border-rose-400 focus:border-rose-500 ring-1 ring-rose-200"
                  : "border-slate-200 focus:border-[#0F2C59]"
              }`}
            />
          </div>

          {/* Justification */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="reschedule-reason"
                className="text-[13px] font-semibold text-[#0F2C59]"
              >
                Justificativa obrigatória <span className="text-rose-600">*</span>
              </label>
              <span className="text-[11px] text-[#64748B] tabular-nums">
                {reason.length}/{RESCHEDULE_REASON_MAX_LENGTH}
              </span>
            </div>
            <textarea
              id="reschedule-reason"
              rows={3}
              required
              maxLength={RESCHEDULE_REASON_MAX_LENGTH}
              disabled={submitting}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (fieldError?.field === "reason" || !fieldError?.field) {
                  setFieldError(null);
                }
              }}
              placeholder="Ex: Solicitação do cliente para nova data, aguardando aprovação da arte ou atraso de fornecedor..."
              className={`w-full px-3.5 py-2.5 rounded-xl border bg-white text-[13px] text-[#1B2537] outline-none resize-y transition-colors ${
                fieldError?.field === "reason"
                  ? "border-rose-400 focus:border-rose-500 ring-1 ring-rose-200"
                  : "border-slate-200 focus:border-[#0F2C59]"
              }`}
            />
            <p className="text-[11px] text-[#64748B] mt-1">
              Registrada para conferência interna; não é exibida publicamente ao cliente.
            </p>
          </div>

          {/* Validation / API Error */}
          {fieldError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 flex items-start gap-2 text-[12.5px] text-rose-800"
            >
              <AlertCircle size={15} className="text-rose-600 shrink-0 mt-0.5" />
              <span>{fieldError.message}</span>
            </div>
          )}

          {/* Previous history preview */}
          {history.length > 0 && (
            <div className="rounded-xl border border-slate-200/85 bg-white p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#0F2C59]">
                <History size={14} className="text-[#A88334]" />
                <span>Reagendamentos anteriores ({history.length})</span>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {[...history].reverse().map((item) => {
                  const dt = safeParseDate(item.changedAt);
                  const dtLabel = dt
                    ? dt.toLocaleString("pt-BR", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : item.changedAt;
                  return (
                    <div
                      key={item.id}
                      className="rounded-lg bg-[#FAF8F5] border border-slate-200/70 px-2.5 py-2 text-[11.5px] space-y-0.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-[#0F2C59] tabular-nums">
                        <span>
                          {item.previousDate ? formatDateKeyBR(item.previousDate) : "—"} →{" "}
                          {formatDateKeyBR(item.newDate)}
                        </span>
                        <span className="font-normal text-[#64748B]">{dtLabel}</span>
                      </div>
                      <p className="text-[#1B2537] break-words">{item.reason}</p>
                      <p className="text-[11px] text-[#64748B]">Responsável: {item.changedBy}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="pt-2 border-t border-slate-200/80 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-[13px] font-medium text-[#1B2537] transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-[40px] px-4 rounded-xl bg-[#0F2C59] hover:bg-[#163B75] text-white text-[13px] font-semibold inline-flex items-center justify-center gap-2 transition-colors shadow-sm cursor-pointer disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="animate-spin text-[#D4AF37]" />
                  <span>Confirmando...</span>
                </>
              ) : (
                <>
                  <CalendarClock size={15} className="text-[#D4AF37]" />
                  <span>Confirmar reagendamento</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
