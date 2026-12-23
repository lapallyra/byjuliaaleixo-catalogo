import React, { useState } from "react";
import { Plus, Trash2, Edit2, Check, X } from "lucide-react";
import { appConfirm, appToast } from "../AppDialogProvider";
import { formatCurrency } from "../../lib/currencyUtils";
import { NumericInput } from "../ui/NumericInput";

interface ListItem {
  id: string;
  name: string;
  value: number;
  category?: string;
}

interface DynamicPricingListProps {
  title: string;
  subtitle: string;
  items: ListItem[];
  onChange: (items: ListItem[]) => void;
  isPercentage?: boolean;
}

export const DynamicPricingList: React.FC<DynamicPricingListProps> = ({
  title,
  subtitle,
  items = [],
  onChange,
  isPercentage,
}) => {
  const [newItemName, setNewItemName] = useState("");
  const [newItemValue, setNewItemValue] = useState("");
  const [newItemCategory, setNewItemCategory] = useState("");
  const [showNewCatInput, setShowNewCatInput] = useState(false);
  const [customCategory, setCustomCategory] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);

  const categories = Array.from(
    new Set(items.map((i) => i.category).filter(Boolean)),
  ) as string[];

  const handleAdd = () => {
    if (!newItemName || !newItemValue) return;
    const finalCategory = showNewCatInput ? customCategory : newItemCategory;
    onChange([
      ...items,
      {
        id: (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9)),
        name: newItemName,
        value: Number(newItemValue),
        category: finalCategory,
      },
    ]);
    setNewItemName("");
    setNewItemValue("");
    setNewItemCategory("");
    setCustomCategory("");
    setShowNewCatInput(false);
  };

  const handleRemove = async (id: string) => {
    if (await appConfirm({ title: "Excluir item", message: "Deseja excluir este item de precificação?", danger: true, confirmText: "Excluir" })) {
      onChange(items.filter((i) => i.id !== id));
      appToast("Item removido.", "info");
    }
  };

  const handleUpdate = (id: string, newName: string, newValue: number) => {
    onChange(
      items.map((i) =>
        i.id === id ? { ...i, name: newName, value: newValue } : i,
      ),
    );
    setEditingId(null);
  };

  const total = items.reduce((acc, curr) => acc + (Number(curr.value) || 0), 0);

  return (
    <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200/70 pb-3">
        <div className="min-w-0">
          <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] truncate">
            {title}
          </h4>
          <p className="text-[12px] text-[#64748B] mt-0.5">{subtitle}</p>
        </div>
        <div className="sm:text-right shrink-0">
          <p className="text-[12px] font-medium text-[#64748B]">Total acumulado</p>
          <p className="text-[18px] font-semibold text-[#0F2C59] tabular-nums">
            {isPercentage ? `${total.toFixed(2).replace(".", ",")}%` : formatCurrency(total)}
          </p>
        </div>
      </div>

      <div className="space-y-2.5">
        {items.map((item) => (
          <div
            key={item.id}
            className="group flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-white/90 p-3 rounded-[10px] border border-slate-200/80 hover:border-[#D4AF37]/50 transition-all"
          >
            {editingId === item.id ? (
              <div className="flex-1 flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  defaultValue={item.name}
                  className="admin-form-input flex-1 min-w-[160px]"
                  onBlur={(e) =>
                    handleUpdate(item.id, e.target.value, item.value)
                  }
                  autoFocus
                />
                <NumericInput
                  defaultValue={item.value}
                  className="admin-form-input w-28"
                  onBlur={(e) =>
                    handleUpdate(item.id, item.name, Number(e.target.value))
                  }
                />
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="admin-btn-primary admin-btn-compact px-3.5 rounded-[10px] flex items-center gap-2 text-[13px] cursor-pointer"
                >
                  <Check size={16} /> Concluir
                </button>
              </div>
            ) : (
              <>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-medium text-[#1B2537]">
                      {item.name}
                    </span>
                    {item.category && (
                      <span className="text-[12px] font-medium bg-[#F3ECDF] text-[#A88334] px-2 py-0.5 rounded-[8px]">
                        {item.category}
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-[#64748B]">
                    Registrado em base global
                  </p>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <div className="text-[14px] font-semibold text-[#0F2C59] tabular-nums">
                    {isPercentage ? `${item.value.toFixed(2).replace(".", ",")}%` : formatCurrency(item.value)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(item.id)}
                      className="admin-btn-secondary admin-btn-compact px-3 rounded-[10px] flex items-center gap-2 text-[12px] cursor-pointer"
                    >
                      <Edit2 size={14} /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(item.id)}
                      className="admin-btn-danger admin-btn-compact px-3 rounded-[10px] flex items-center gap-2 text-[12px] cursor-pointer"
                    >
                      <Trash2 size={14} /> Excluir
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ))}

        {items.length === 0 && (
          <div className="text-center py-6 bg-white/60 border border-dashed border-slate-200 rounded-[10px] text-[12px] text-[#64748B]">
            Nenhum registro de custo ativo
          </div>
        )}
      </div>

      <div className="bg-white/80 p-3 rounded-[10px] border border-slate-200/80 space-y-3">
        <h5 className="text-[13px] font-semibold text-[#0F2C59]">
          Adicionar novo item
        </h5>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            type="text"
            placeholder="Nome (ex: Aluguel)"
            value={newItemName}
            onChange={(e) => setNewItemName(e.target.value)}
            className="admin-form-input"
          />

          <NumericInput
            placeholder={isPercentage ? "Valor (%)" : "Valor (R$)"}
            value={newItemValue}
            onChange={(e) => setNewItemValue(e.target.value)}
            className="admin-form-input"
          />

          <div className="admin-field-with-action">
            {!showNewCatInput ? (
              <>
                <select
                  value={newItemCategory}
                  onChange={(e) => setNewItemCategory(e.target.value)}
                  className="admin-form-select"
                >
                  <option value="">Categoria...</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowNewCatInput(true)}
                  title="Nova categoria"
                  className="admin-btn-secondary admin-btn-compact w-[42px] h-[42px] p-0 rounded-[10px] flex items-center justify-center shrink-0"
                >
                  <Plus size={16} />
                </button>
              </>
            ) : (
              <>
                <input
                  type="text"
                  placeholder="Nova categoria..."
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  className="admin-form-input"
                />
                <button
                  type="button"
                  onClick={() => setShowNewCatInput(false)}
                  title="Cancelar"
                  className="admin-btn-secondary admin-btn-compact w-[42px] h-[42px] p-0 rounded-[10px] flex items-center justify-center shrink-0"
                >
                  <X size={16} />
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleAdd}
            className="admin-btn-primary w-full flex items-center justify-center gap-2 rounded-[10px]"
          >
            <Plus size={16} /> Adicionar
          </button>
        </div>
      </div>
    </div>
  );
};
