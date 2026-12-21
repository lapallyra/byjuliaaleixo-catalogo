import React, { useState } from 'react';
import { Star, MessageSquare, Plus, Trash2, CheckCircle2, AlertCircle } from 'lucide-react';
import { addFeedback, deleteFeedback, updateFeedbackStatus } from '../../services/firebaseService';
import { appConfirm, appToast } from '../AppDialogProvider';
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from './AdminFormPageShell';

interface FeedbacksTabProps {
  feedbacks: any[];
}

export const FeedbacksTab: React.FC<FeedbacksTabProps> = ({ feedbacks = [] }) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newFeedback, setNewFeedback] = useState({ name: '', text: '', stars: 5 });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const totalCount = feedbacks.length;
  
  const averageStars = totalCount > 0
    ? (feedbacks.reduce((sum, f) => sum + (f.stars || 5), 0) / totalCount).toFixed(1)
    : "5.0";

  const getFormattedDate = (createdAt?: any) => {
    if (!createdAt) return "Data não disponível";
    try {
      if (createdAt.toDate) {
        return createdAt.toDate().toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });
      }
      if (createdAt.seconds) {
        return new Date(createdAt.seconds * 1000).toLocaleDateString('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });
      }
      return new Date(createdAt).toLocaleDateString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch {
      return "Data não disponível";
    }
  };

  const toggleStatus = async (id: string, currentStatus: string) => {
    const newStatus = currentStatus === 'approved' ? 'pending' : 'approved';
    try {
      await updateFeedbackStatus(id, newStatus);
    } catch (error) {
      console.error("Error updating status:", error);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    if (!newFeedback.name.trim()) {
      appToast("Informe o nome do cliente.", "warning");
      focusFirstFormError(formEl, '[data-field="feedback-name"]');
      return;
    }
    if (!newFeedback.text.trim()) {
      appToast("Informe o depoimento do cliente.", "warning");
      focusFirstFormError(formEl, '[data-field="feedback-text"]');
      return;
    }
    
    setIsSubmitting(true);
    try {
      await addFeedback(newFeedback.name.trim(), newFeedback.text.trim(), newFeedback.stars);
      setNewFeedback({ name: '', text: '', stars: 5 });
      setIsModalOpen(false);
      appToast("Depoimento salvo com sucesso!", "success");
    } catch (error) {
      console.error("Error adding feedback:", error);
      appToast("Erro ao salvar depoimento.", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await appConfirm({
      title: "Excluir Depoimento?",
      message: "Tem certeza que deseja excluir este depoimento?",
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteFeedback(id);
      appToast("Depoimento excluído com sucesso!", "success");
    } catch (error) {
      console.error("Error deleting feedback:", error);
      appToast("Erro ao excluir depoimento.", "error");
    }
  };

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title="Novo depoimento"
        onBack={() => setIsModalOpen(false)}
        icon={<Star size={18} strokeWidth={1.75} />}
      >
        <form onSubmit={handleSubmit} noValidate className="w-full flex flex-col">
          <AdminFormSection title="Dados do depoimento" tint="rose">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="admin-form-label">Nome do cliente *</label>
                <input
                  data-field="feedback-name"
                  type="text"
                  required
                  value={newFeedback.name}
                  onChange={(e) => setNewFeedback({ ...newFeedback, name: e.target.value })}
                  className="admin-form-input"
                  placeholder="Ex: Maria Oliveira"
                />
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Avaliação (estrelas)</label>
                <div className="flex items-center gap-2 h-[42px]">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setNewFeedback({ ...newFeedback, stars: star })}
                      className={`h-[42px] w-[42px] rounded-[12px] border flex items-center justify-center transition-colors ${
                        newFeedback.stars >= star
                          ? "bg-amber-50/90 border-amber-200 text-amber-500"
                          : "bg-white border-slate-200 text-slate-300 hover:border-slate-300"
                      }`}
                    >
                      <Star size={18} fill={newFeedback.stars >= star ? "currentColor" : "none"} />
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="admin-form-label">Depoimento *</label>
              <textarea
                data-field="feedback-text"
                required
                rows={5}
                value={newFeedback.text}
                onChange={(e) => setNewFeedback({ ...newFeedback, text: e.target.value })}
                className="admin-form-textarea"
                placeholder="Cole aqui o depoimento enviado pelo cliente..."
              />
            </div>
          </AdminFormSection>

          <AdminFormActions
            onCancel={() => setIsModalOpen(false)}
            submitLabel="Salvar depoimento"
            savingLabel="Salvando..."
            isSaving={isSubmitting}
          />
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="admin-stage-container space-y-4 w-full">
      {/* Cabeçalho */}
      <header className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 text-[#A88334]">
            <Star size={16} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] whitespace-nowrap truncate">
              Feedback de Clientes
            </h1>
            <p className="text-[12px] text-[#64748B] truncate">
              Parede de Amor — depoimentos e avaliações recebidos pelo WhatsApp
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="admin-btn-primary w-full sm:w-auto shrink-0"
        >
          <Plus size={16} />
          Novo Depoimento
        </button>
      </header>

      {/* Indicadores */}
      <div className="admin-grid-kpi">
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
          <div className="admin-icon-orb w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 text-[#A88334]">
            <Star size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-[12px] font-medium text-[#64748B] block">Média geral</span>
            <span className="text-[20px] font-semibold text-[#0F2C59] leading-tight">{averageStars} / 5.0</span>
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex items-center gap-3">
          <div className="admin-icon-orb w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 text-[#0F2C59]">
            <MessageSquare size={16} />
          </div>
          <div className="min-w-0">
            <span className="text-[12px] font-medium text-[#64748B] block">Total de avaliações</span>
            <span className="text-[20px] font-semibold text-[#0F2C59] leading-tight">{totalCount} avaliações</span>
          </div>
        </div>
      </div>

      {/* Grade de Depoimentos */}
      {feedbacks.length === 0 ? (
        <div className="admin-glass-surface rounded-[12px] p-6 text-center">
          <p className="text-[13px] font-medium text-[#64748B]">Nenhum feedback recebido ainda.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {feedbacks.map((fb, idx) => (
            <div
              key={fb.id || idx}
              className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col gap-3 transition-shadow hover:shadow-md"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-[14px] font-semibold text-[#0F2C59] truncate">
                    {fb.name || "Anônimo"}
                  </span>

                  <button
                    type="button"
                    onClick={() => toggleStatus(fb.id, fb.status)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[10px] text-[12px] font-medium transition-colors border shrink-0 ${
                      fb.status === 'approved'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
                        : 'bg-slate-50 text-[#64748B] border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {fb.status === 'approved' ? (
                      <>
                        <CheckCircle2 size={14} />
                        Validado
                      </>
                    ) : (
                      <>
                        <AlertCircle size={14} />
                        Pendente
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[12px] text-[#64748B]">
                    {getFormattedDate(fb.createdAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDelete(fb.id)}
                    className="w-8 h-8 rounded-[10px] border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50 flex items-center justify-center transition-colors"
                    title="Excluir"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {/* Avaliação */}
              <div className="flex gap-1">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star
                    key={i}
                    size={15}
                    fill={i < (fb.stars || 5) ? "#D4AF37" : "none"}
                    className={i < (fb.stars || 5) ? "text-[#D4AF37]" : "text-slate-200"}
                  />
                ))}
              </div>

              {/* Mensagem */}
              <p className="text-[13px] text-[#1B2537] leading-relaxed whitespace-pre-line bg-slate-50/80 rounded-[10px] p-3 border border-slate-200/80">
                "{fb.text}"
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
