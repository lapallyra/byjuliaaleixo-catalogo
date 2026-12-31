import React, { useState } from "react";
import { Plus, Trash2, Calendar, User, MessageSquare } from "lucide-react";
import { CustomerInteraction } from "@lapallyra/contracts";
import { useAuth } from "../../components/AuthProvider";
import { asArray, asDateMs, safeToDate } from "@lapallyra/domain-rules";

interface InteractionsSectionProps {
  interactions: CustomerInteraction[];
  onChange: (interactions: CustomerInteraction[]) => void;
}

export function InteractionsSection({ interactions, onChange }: InteractionsSectionProps) {
  const { user, displayName } = useAuth();
  const [isAdding, setIsAdding] = useState(false);
  const [description, setDescription] = useState("");
  const [actionType, setActionType] = useState<CustomerInteraction['actionType']>('contato');
  const safeInteractions = asArray<CustomerInteraction>(interactions).filter(
    (item) => item && typeof item === "object"
  );

  const handleAdd = () => {
    if (!description.trim() || !user) return;

    const newInteraction: CustomerInteraction = {
      id: crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).substring(2, 9),
      date: new Date().toISOString(),
      userId: user.uid,
      userName: displayName || 'Administrador',
      actionType,
      description: description.trim()
    };

    onChange([...safeInteractions, newInteraction]);
    setDescription("");
    setIsAdding(false);
  };

  const handleRemove = (id: string) => {
    onChange(safeInteractions.filter(i => i.id !== id));
  };

  const getActionLabel = (type: string) => {
    switch (type) {
      case 'contato': return 'Contato Realizado';
      case 'mensagem': return 'Mensagem Enviada';
      case 'observacao': return 'Observação Comercial';
      case 'campanha': return 'Campanha Associada';
      default: return type;
    }
  };

  const getActionColor = (type: string) => {
    switch (type) {
      case 'contato': return 'bg-blue-100 text-blue-800 border-blue-200';
      case 'mensagem': return 'bg-green-100 text-green-800 border-green-200';
      case 'observacao': return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'campanha': return 'bg-purple-100 text-purple-800 border-purple-200';
      default: return 'bg-gray-100 text-gray-800 border-gray-200';
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between border-b border-slate-200/80 pb-2">
        <span className="text-[13px] font-semibold text-[#1B2537] flex items-center gap-1.5">
          <MessageSquare size={14} className="text-[#0F2C59]" /> Histórico de interações comerciais
        </span>
        <button
          type="button"
          onClick={() => setIsAdding(true)}
          className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer"
          title="Nova Interação"
        >
          <Plus size={16} /> Nova interação
        </button>
      </div>

      {isAdding && (
        <div className="bg-slate-50/75 p-3 rounded-[12px] border border-slate-200/80 space-y-2.5">
          <div>
            <label className="admin-form-label">Tipo de ação</label>
            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as any)}
              className="admin-form-select"
            >
              <option value="contato">Contato Realizado</option>
              <option value="mensagem">Mensagem Enviada</option>
              <option value="observacao">Observação Comercial</option>
              <option value="campanha">Campanha Associada</option>
            </select>
          </div>
          <div>
            <label className="admin-form-label">Descrição</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descreva os detalhes da interação..."
              className="admin-form-textarea"
              rows={3}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setIsAdding(false)}
              className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!description.trim()}
              className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] text-[13px] font-semibold disabled:opacity-50 cursor-pointer"
            >
              Salvar interação
            </button>
          </div>
        </div>
      )}

      {safeInteractions.length === 0 ? (
        <div className="text-center py-5 bg-slate-50/60 rounded-[10px] border border-dashed border-slate-200">
          <p className="text-[12px] text-[#64748B]">Nenhuma interação registrada.</p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {[...safeInteractions].sort((a, b) => asDateMs(b?.date) - asDateMs(a?.date)).map((interaction, idx) => {
            const parsedDate = safeToDate(interaction?.date);
            return (
              <div key={interaction.id || idx} className="bg-white p-3 rounded-[10px] border border-slate-200/80 group relative">
                <div className="flex justify-between items-start mb-1.5">
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-[6px] border ${getActionColor(interaction.actionType)}`}>
                    {getActionLabel(interaction.actionType)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleRemove(interaction.id)}
                    className="h-7 w-7 rounded-[8px] text-[#64748B] hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                    title="Remover"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                <p className="text-[13px] text-[#1B2537] whitespace-pre-wrap leading-relaxed mb-2">
                  {interaction.description}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#64748B]">
                  <div className="flex items-center gap-1 tabular-nums">
                    <Calendar size={12} />
                    {parsedDate ? parsedDate.toLocaleDateString("pt-BR", {
                      day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"
                    }) : "---"}
                  </div>
                  <div className="flex items-center gap-1">
                    <User size={12} />
                    {interaction.userName || "Sistema"}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}