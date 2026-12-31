import React, { useState } from "react";
import { Plus, Pencil, Trash2, Check, X, AlertCircle, Type } from "lucide-react";

interface WholesalePersonalizationListEditorProps {
  items: string[];
  onChange: (next: string[]) => void;
  targetQuantity: number;
  label?: string;
  placeholder?: string;
  charLimit?: number;
  required?: boolean;
  readOnly?: boolean;
  variant?: "storefront" | "admin";
}

export const WholesalePersonalizationListEditor: React.FC<
  WholesalePersonalizationListEditorProps
> = ({
  items,
  onChange,
  targetQuantity,
  label = "Lista de personalização individual",
  placeholder = "Digite o nome ou texto desta unidade...",
  charLimit = 0,
  required = false,
  readOnly = false,
  variant = "storefront",
}) => {
  const [draft, setDraft] = useState("");
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState("");

  const safeQty = Math.max(1, Math.floor(targetQuantity || 1));
  const filledCount = items.length;
  const isComplete = filledCount >= safeQty;
  const isExcess = filledCount > safeQty;
  const isAdmin = variant === "admin";

  const handleAdd = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const finalText = charLimit > 0 ? trimmed.slice(0, charLimit) : trimmed;
    onChange([...items, finalText]);
    setDraft("");
  };

  const handleStartEdit = (idx: number) => {
    setEditingIndex(idx);
    setEditingValue(items[idx] || "");
  };

  const handleConfirmEdit = () => {
    if (editingIndex === null) return;
    const trimmed = editingValue.trim();
    if (!trimmed) {
      // Do not save an empty string; cancel edit cleanly
      setEditingIndex(null);
      setEditingValue("");
      return;
    }
    const finalText = charLimit > 0 ? trimmed.slice(0, charLimit) : trimmed;
    const next = [...items];
    next[editingIndex] = finalText;
    onChange(next);
    setEditingIndex(null);
    setEditingValue("");
  };

  const handleCancelEdit = () => {
    setEditingIndex(null);
    setEditingValue("");
  };

  const handleRemove = (idx: number) => {
    if (editingIndex === idx) {
      setEditingIndex(null);
      setEditingValue("");
    }
    onChange(items.filter((_, i) => i !== idx));
  };

  const wrapperClass = isAdmin
    ? "rounded-xl border border-slate-200/90 bg-slate-50/55 p-3 space-y-2.5"
    : "rounded-2xl border border-[#D4AF37]/30 bg-[#FCF9F3] p-3.5 space-y-3";

  const badgeClass = isComplete
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : required
    ? "bg-amber-50 text-amber-800 border-amber-200"
    : "bg-slate-100 text-slate-600 border-slate-200";

  return (
    <div className={wrapperClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Type
            size={14}
            className={isAdmin ? "text-[#0F2C59] shrink-0" : "text-[#A88334] shrink-0"}
          />
          <span
            className={`text-[12px] font-semibold truncate ${
              isAdmin ? "text-[#1E293B]" : "text-[#0F2C59]"
            }`}
          >
            {label}
            {required && <span className="text-rose-500 ml-0.5">*</span>}
          </span>
        </div>

        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border tabular-nums shrink-0 ${badgeClass}`}
        >
          {filledCount} / {safeQty} {filledCount === 1 ? "preenchida" : "preenchidas"}
        </span>
      </div>

      {!readOnly && (
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <input
              type="text"
              value={draft}
              maxLength={charLimit > 0 ? charLimit : undefined}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.stopPropagation();
                  handleAdd();
                }
              }}
              placeholder={placeholder}
              className={
                isAdmin
                  ? "admin-form-input h-[38px] text-[13.5px]"
                  : "w-full h-[40px] rounded-xl bg-white border border-[#D4AF37]/35 px-3.5 text-sm font-medium text-[#1B2537] outline-none focus:border-[#0F2C59] transition-colors"
              }
            />
          </div>
          <button
            type="button"
            onClick={handleAdd}
            disabled={!draft.trim()}
            aria-label="Adicionar personalização à lista"
            title="Adicionar à lista"
            className={`h-[38px] sm:h-[40px] px-3.5 rounded-xl font-semibold text-xs inline-flex items-center justify-center gap-1 shrink-0 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-default ${
              isAdmin
                ? "bg-[#0F2C59] hover:bg-[#0B2246] text-white"
                : "bg-[#0F2C59] hover:bg-[#1B3A6B] text-white"
            }`}
          >
            <Plus size={15} strokeWidth={2.25} />
            <span className="hidden sm:inline">Adicionar</span>
          </button>
        </div>
      )}

      {items.length > 0 ? (
        <ol className="divide-y divide-slate-200/70 rounded-xl border border-slate-200/80 bg-white overflow-hidden">
          {items.map((text, idx) => {
            const isEditing = editingIndex === idx;
            return (
              <li
                key={idx}
                className="flex items-center justify-between gap-2 px-3 py-2 text-[13px] text-[#1B2537]"
              >
                {isEditing ? (
                  <div className="flex items-center gap-1.5 flex-1 min-w-0">
                    <span className="text-[11.5px] font-semibold text-[#64748B] w-6 shrink-0 tabular-nums">
                      {idx + 1}.
                    </span>
                    <input
                      type="text"
                      autoFocus
                      value={editingValue}
                      maxLength={charLimit > 0 ? charLimit : undefined}
                      onChange={(e) => setEditingValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.stopPropagation();
                          handleConfirmEdit();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          handleCancelEdit();
                        }
                      }}
                      className="flex-1 min-w-0 h-8 rounded-lg border border-[#0F2C59]/40 px-2.5 text-[13px] text-[#1E293B] outline-none focus:border-[#0F2C59]"
                    />
                    <button
                      type="button"
                      onClick={handleConfirmEdit}
                      aria-label="Salvar edição"
                      className="w-7 h-7 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Check size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      aria-label="Cancelar edição"
                      className="w-7 h-7 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 inline-flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-[11.5px] font-semibold text-[#64748B] w-6 shrink-0 tabular-nums">
                        {idx + 1}.
                      </span>
                      <span className="font-medium text-[#1E293B] break-words min-w-0">
                        {text}
                      </span>
                    </div>
                    {!readOnly && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEdit(idx)}
                          aria-label={`Editar item ${idx + 1}`}
                          title="Editar"
                          className="w-7 h-7 rounded-lg text-slate-400 hover:text-[#0F2C59] hover:bg-slate-100 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Pencil size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemove(idx)}
                          aria-label={`Remover item ${idx + 1}`}
                          title="Remover"
                          className="w-7 h-7 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-[11.5px] text-[#64748B] px-1">
          {readOnly
            ? "Nenhuma personalização individual informada."
            : "Adicione um texto por vez usando o campo acima e o botão \"+\". Textos repetidos são permitidos."}
        </p>
      )}

      {!readOnly && required && !isComplete && (
        <p className="text-[11.5px] text-amber-800 flex items-center gap-1.5 font-medium">
          <AlertCircle size={13} className="shrink-0" />
          <span>
            Falta(m) <strong>{safeQty - filledCount}</strong> personalização(ões) obrigatória(s) para completar as {safeQty} unidades.
          </span>
        </p>
      )}

      {!readOnly && isExcess && (
        <p className="text-[11.5px] text-[#0F2C59] flex items-center gap-1.5 font-medium">
          <AlertCircle size={13} className="shrink-0" />
          <span>
            Há {filledCount} personalizações para {safeQty} unidade(s). Remova {filledCount - safeQty} item(ns) se desejar alinhar com a quantidade.
          </span>
        </p>
      )}
    </div>
  );
};
