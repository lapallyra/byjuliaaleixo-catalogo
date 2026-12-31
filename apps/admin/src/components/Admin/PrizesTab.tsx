import React, { useState, useEffect, useRef } from "react";
import { motion } from "motion/react";
import {
  Gift,
  Plus,
  Trash2,
  Save,
  Loader2,
  Edit,
  MoreVertical,
  Copy,
} from "lucide-react";
import {
  subscribeToPrizes,
  savePrize,
  deletePrize,
  getAdminSiteSettings,
  saveSiteSettings,
} from "../../services/firebaseService";
import { CompanyId } from "@lapallyra/contracts";
import { ImageWithFallback } from "../ImageWithFallback";
import { ImageUpload } from "./ImageUpload";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { NumericInput } from "../ui/NumericInput";

interface Prize {
  id: string;
  name: string;
  type: "discount" | "special" | "product";
  value: string;
  image: string;
  weight: number;
  companyId: string;
  active?: boolean;
}

export const PrizesTab: React.FC<{ companyId?: CompanyId }> = React.memo(() => {
  const orchestrator = useAdminOrchestrator();
  const [prizes, setPrizes] = useState<Prize[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPrize, setEditingPrize] = useState<Partial<Prize> | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cardBackImage, setCardBackImage] = useState<string | null>(null);
  const [loadingCardBack, setLoadingCardBack] = useState(false);
  const [savingCardBack, setSavingCardBack] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLoading(true);
    const unsub = subscribeToPrizes((items) => {
      setPrizes(items);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingCardBack(true);
    getAdminSiteSettings("madrinha")
      .then((settings) => {
        if (!cancelled) {
          setCardBackImage(settings?.surprise_card_back_image || null);
        }
      })
      .catch((error) => {
        console.error("Erro ao carregar imagem do verso dos Cards Surpresa:", error);
      })
      .finally(() => {
        if (!cancelled) setLoadingCardBack(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (openMenuId && menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenuId(null);
        setConfirmDeleteId(null);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [openMenuId]);

  const activeCount = prizes.filter((p) => p.active !== false).length;

  const handleSave = async () => {
    if (!editingPrize?.name?.trim() || !editingPrize?.type) {
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Preencha os campos obrigatórios.",
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: "madrinha",
        data: { success: false, title: 'Aviso' }
      });
      return;
    }

    setIsSaving(true);
    try {
      await savePrize({
        ...editingPrize,
        name: editingPrize.name.trim(),
        companyId: editingPrize.id ? (editingPrize.companyId || "madrinha") : "madrinha",
        weight: editingPrize.weight || 1,
        image: editingPrize.image || "🎁",
        active: editingPrize.active !== false,
      });
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: editingPrize.id ? "Brinde atualizado com sucesso." : "Novo brinde adicionado aos Cards Surpresa.",
        priority: 'MEDIUM',
        customerName: '',
        productName: editingPrize.name.trim(),
        companyId: "madrinha",
        data: { success: true, title: 'Sucesso' }
      });
      setIsModalOpen(false);
      setEditingPrize(null);
    } catch (error) {
      console.error(error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (prize: Prize) => {
    if (togglingId === prize.id) return;
    const nextActive = !(prize.active !== false);
    setTogglingId(prize.id);
    try {
      await savePrize({
        id: prize.id,
        active: nextActive,
        companyId: prize.companyId || "madrinha",
      });
    } catch (error) {
      console.error("Erro ao alterar status do brinde:", error);
    } finally {
      setTogglingId(null);
    }
  };

  const handleDuplicate = async (prize: Prize) => {
    setOpenMenuId(null);
    if (duplicatingId === prize.id) return;
    setDuplicatingId(prize.id);
    try {
      await savePrize({
        name: `${prize.name} (Cópia)`,
        type: prize.type || "special",
        value: prize.value || "",
        image: prize.image || "🎁",
        weight: prize.weight || 1,
        active: prize.active !== false,
        companyId: "madrinha",
      });
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: `Brinde "${prize.name}" duplicado com sucesso.`,
        priority: 'MEDIUM',
        customerName: '',
        productName: prize.name,
        companyId: "madrinha",
        data: { success: true, title: 'Duplicado' }
      });
    } catch (error) {
      console.error("Erro ao duplicar brinde:", error);
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleConfirmDelete = async (prize: Prize) => {
    if (deletingId === prize.id) return;
    setDeletingId(prize.id);
    try {
      await deletePrize(prize.id);
      setConfirmDeleteId(null);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: `Brinde "${prize.name}" excluído.`,
        priority: 'MEDIUM',
        customerName: '',
        productName: prize.name,
        companyId: "madrinha",
        data: { success: true, title: 'Excluído' }
      });
    } catch (error) {
      console.error("Erro ao excluir brinde:", error);
    } finally {
      setDeletingId(null);
    }
  };

  const handleCardBackUploadComplete = async (url: string) => {
    setSavingCardBack(true);
    try {
      await saveSiteSettings("madrinha", { surprise_card_back_image: url });
      setCardBackImage(url);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Imagem do verso dos Cards Surpresa salva com sucesso.",
        priority: 'MEDIUM',
        customerName: '',
        productName: '',
        companyId: "madrinha",
        data: { success: true, title: 'Sucesso' }
      });
    } catch (error) {
      console.error("Erro ao salvar imagem do verso:", error);
    } finally {
      setSavingCardBack(false);
    }
  };

  const handleCardBackRemove = async () => {
    setSavingCardBack(true);
    try {
      await saveSiteSettings("madrinha", { surprise_card_back_image: null });
      setCardBackImage(null);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Imagem do verso removida. Os cards usarão o visual padrão.",
        priority: 'MEDIUM',
        customerName: '',
        productName: '',
        companyId: "madrinha",
        data: { success: true, title: 'Removida' }
      });
    } catch (error) {
      console.error("Erro ao remover imagem do verso:", error);
    } finally {
      setSavingCardBack(false);
    }
  };

  if (loading) {
    return (
      <div className="h-48 flex items-center justify-center">
        <Loader2 className="animate-spin text-[#0F2C59]" size={28} />
      </div>
    );
  }

  if (isModalOpen) {
    const formIsActive = editingPrize?.active !== false;
    return (
      <AdminFormPageShell
        title={editingPrize?.id ? "Editar Brinde" : "Configurar Novo Brinde"}
        subtitle="Cards Surpresa (+R$ 500,00)"
        breadcrumb={editingPrize?.id ? "Cards Surpresa / Editar Brinde" : "Cards Surpresa / Novo Brinde"}
        onBack={() => {
          setIsModalOpen(false);
          setEditingPrize(null);
        }}
        icon={<Gift size={18} />}
      >
        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
            <div>
              <label className="admin-form-label">Nome do Brinde</label>
              <input
                className="admin-form-input"
                placeholder="Ex: 10% de Desconto"
                value={editingPrize?.name || ""}
                onChange={(e) =>
                  setEditingPrize({ ...editingPrize, name: e.target.value })
                }
              />
            </div>

            <div>
              <label className="admin-form-label">Peso (Referência)</label>
              <NumericInput
                className="admin-form-input"
                placeholder="1"
                value={editingPrize?.weight ?? ""}
                onChange={(e) =>
                  setEditingPrize({
                    ...editingPrize,
                    weight: e.target.value === "" ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200/70 space-y-3">
            <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
              Configurações Avançadas
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Tipo</label>
                <select
                  className="admin-form-select"
                  value={editingPrize?.type || "special"}
                  onChange={(e) =>
                    setEditingPrize({
                      ...editingPrize,
                      type: e.target.value as any,
                    })
                  }
                >
                  <option value="discount">Desconto</option>
                  <option value="product">Produto</option>
                  <option value="special">Especial</option>
                </select>
              </div>
              <div>
                <label className="admin-form-label">Valor / Código</label>
                <input
                  className="admin-form-input"
                  placeholder="Valor/Código"
                  value={editingPrize?.value || ""}
                  onChange={(e) =>
                    setEditingPrize({
                      ...editingPrize,
                      value: e.target.value,
                    })
                  }
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 bg-slate-50/80 rounded-[10px] border border-slate-200/80">
              <div>
                <p className="text-[13px] font-medium text-[#1B2537]">Exibir nos Cards Surpresa</p>
                <p className="text-[12px] text-[#64748B]">
                  Apenas brindes ativos aparecem como cards no Checkout.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={formIsActive}
                onClick={() =>
                  setEditingPrize({
                    ...editingPrize,
                    active: !formIsActive,
                  })
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                  formIsActive ? "bg-emerald-500" : "bg-slate-300"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                    formIsActive ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-slate-200/70">
            <button
              type="button"
              onClick={() => {
                setIsModalOpen(false);
                setEditingPrize(null);
              }}
              className="admin-btn-secondary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="admin-btn-primary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="animate-spin" size={16} />
              ) : (
                <>
                  <Save size={16} /> Salvar Brinde
                </>
              )}
            </button>
          </div>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      <header className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Gift size={20} strokeWidth={1.75} className="text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] truncate">
              Cards Surpresa
            </h2>
            <p className="text-[12px] text-[#64748B] truncate">
              {activeCount} {activeCount === 1 ? "brinde ativo" : "brindes ativos"} · 1 card exibido para cada brinde ativo (+R$ 500,00)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingPrize({ type: "special", weight: 1, active: true, image: "🎁" });
            setIsModalOpen(true);
          }}
          className="admin-btn-primary inline-flex items-center justify-center gap-2 min-h-[44px] md:min-h-[38px] md:h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus size={16} /> Novo Brinde ({prizes.length})
        </button>
      </header>

      <section className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-xl">
            <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
              Imagem do Verso dos Cards Surpresa
            </h3>
            <p className="text-[12px] text-[#64748B] leading-relaxed">
              Aparência comum exibida na face fechada de todos os Cards Surpresa desta loja no Checkout. Ao escolher um card, o sistema revela o brinde correspondente.
            </p>
            {cardBackImage && (
              <div className="pt-1 flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={savingCardBack}
                  onClick={handleCardBackRemove}
                  className="admin-btn-secondary admin-btn-compact inline-flex items-center gap-1.5 px-3 h-[34px] rounded-[8px] border-rose-200 text-rose-600 hover:bg-rose-50 text-[12px] font-medium cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={14} /> Remover Imagem
                </button>
                {savingCardBack && (
                  <span className="text-[12px] font-medium text-[#64748B]">
                    Salvando...
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="w-full lg:w-[320px] shrink-0">
            {loadingCardBack ? (
              <div className="min-h-[140px] rounded-[12px] border border-dashed border-slate-200 flex items-center justify-center bg-slate-50">
                <Loader2 className="animate-spin text-[#0F2C59]" size={22} />
              </div>
            ) : (
              <ImageUpload
                label="Verso do Card Surpresa"
                path="catalogos/madrinha/cards-surpresa-verso"
                currentUrl={cardBackImage}
                onUploadComplete={handleCardBackUploadComplete}
                onRemove={handleCardBackRemove}
              />
            )}
          </div>
        </div>
      </section>

      <div
        ref={menuContainerRef}
        className="admin-grid-cards"
      >
        {prizes.map((prize) => {
          const isActive = prize.active !== false;
          const isMenuOpen = openMenuId === prize.id;
          const isConfirmingDelete = confirmDeleteId === prize.id;

          return (
            <motion.div
              layout
              key={prize.id}
              className={`admin-glass-surface rounded-[12px] p-3 sm:p-4 transition-all relative ${
                isActive ? "" : "opacity-75"
              }`}
            >
              <div className="flex items-center justify-between gap-2.5 mb-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    aria-label={isActive ? `Desativar ${prize.name}` : `Ativar ${prize.name}`}
                    disabled={togglingId === prize.id}
                    onClick={() => handleToggleActive(prize)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out disabled:opacity-50 ${
                      isActive ? "bg-emerald-500" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                        isActive ? "translate-x-5" : "translate-x-0"
                      }`}
                    />
                  </button>
                  <span
                    className={`text-[12px] font-medium px-2 py-0.5 rounded-[8px] ${
                      isActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {togglingId === prize.id ? "Salvando..." : isActive ? "Ativo" : "Inativo"}
                  </span>
                </div>

                <div className="relative">
                  <button
                    type="button"
                    aria-label={`Ações para ${prize.name}`}
                    aria-expanded={isMenuOpen}
                    onClick={() =>
                      setOpenMenuId((prev) => (prev === prize.id ? null : prize.id))
                    }
                    className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] cursor-pointer"
                  >
                    <MoreVertical size={16} />
                  </button>

                  {isMenuOpen && (
                    <div className="absolute right-0 mt-1.5 w-40 bg-white border border-slate-200 rounded-[10px] shadow-lg py-1 z-30">
                      <button
                        type="button"
                        onClick={() => handleDuplicate(prize)}
                        disabled={duplicatingId === prize.id}
                        className="w-full px-3 py-2 text-left text-[13px] font-medium text-[#1B2537] hover:bg-slate-50 flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        <Copy size={14} className="text-[#64748B]" />
                        <span>{duplicatingId === prize.id ? "Duplicando..." : "Duplicar"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setConfirmDeleteId(null);
                          setEditingPrize({ ...prize, active: isActive });
                          setIsModalOpen(true);
                        }}
                        className="w-full px-3 py-2 text-left text-[13px] font-medium text-[#1B2537] hover:bg-slate-50 flex items-center gap-2 cursor-pointer"
                      >
                        <Edit size={14} className="text-[#64748B]" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setConfirmDeleteId(prize.id);
                        }}
                        className="w-full px-3 py-2 text-left text-[13px] font-medium text-rose-600 hover:bg-rose-50 flex items-center gap-2 cursor-pointer"
                      >
                        <Trash2 size={14} className="text-rose-500" />
                        <span>Excluir</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {isConfirmingDelete && (
                <div className="mb-3 p-2.5 rounded-[10px] bg-rose-50 border border-rose-200 flex items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-rose-800">
                    Excluir este brinde?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-1 rounded-[8px] bg-white border border-slate-200 text-[12px] font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === prize.id}
                      onClick={() => handleConfirmDelete(prize)}
                      className="px-2.5 py-1 rounded-[8px] bg-rose-600 text-white text-[12px] font-medium hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                    >
                      {deletingId === prize.id ? "..." : "Confirmar"}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-3 mb-3">
                <div className="w-14 h-14 rounded-[10px] bg-slate-50 border border-slate-200/80 flex items-center justify-center text-2xl shrink-0 overflow-hidden">
                  {prize.image && prize.image.length > 5 ? (
                    <ImageWithFallback
                      src={prize.image}
                      alt={prize.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    prize.image || "🎁"
                  )}
                </div>
                <div className="min-w-0">
                  <span
                    className={`text-[12px] font-medium px-2 py-0.5 rounded-[8px] mb-1 inline-block ${
                      prize.type === "discount"
                        ? "bg-emerald-50 text-emerald-700"
                        : prize.type === "product"
                          ? "bg-sky-50 text-sky-700"
                          : "bg-[#FCF9F3] text-[#A88334]"
                    }`}
                  >
                    {prize.type === "discount"
                      ? "Desconto"
                      : prize.type === "product"
                        ? "Produto"
                        : "Especial"}
                  </span>
                  <h3 className="text-[15px] font-semibold text-[#0F2C59] break-words">
                    {prize.name}
                  </h3>
                </div>
              </div>

              <div className="space-y-1.5 pt-2.5 border-t border-slate-200/70">
                <div className="flex justify-between items-center text-[13px]">
                  <span className="text-[#64748B]">Valor/Texto</span>
                  <span className="font-medium text-[#1B2537]">{prize.value || "—"}</span>
                </div>
                <div className="flex justify-between items-center text-[13px]">
                  <span className="text-[#64748B]">Peso (Referência)</span>
                  <span className="font-medium text-[#1B2537]">{prize.weight}</span>
                </div>
              </div>
            </motion.div>
          );
        })}

        {prizes.length === 0 && (
          <div className="col-span-full admin-glass-surface rounded-[12px] py-10 flex flex-col items-center justify-center text-[#64748B]">
            <Gift size={32} className="mb-2 opacity-50" />
            <p className="text-[13px] font-medium">
              Nenhum brinde cadastrado
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
