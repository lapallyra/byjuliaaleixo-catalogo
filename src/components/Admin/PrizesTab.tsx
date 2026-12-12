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
  getSiteSettings,
  saveSiteSettings,
} from "../../services/firebaseService";
import { CompanyId } from "../../types";
import { ImageWithFallback } from "../ImageWithFallback";
import { ImageUpload } from "./ImageUpload";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { AdminFormPageShell } from "./AdminFormPageShell";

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

export const PrizesTab: React.FC<{ companyId?: CompanyId }> = React.memo(({
  companyId: propCompanyId,
}) => {
  const orchestrator = useAdminOrchestrator();
  const [selectedAtelier, setSelectedAtelier] = useState<CompanyId>(propCompanyId || "pallyra");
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
    }, selectedAtelier);
    return () => unsub();
  }, [selectedAtelier]);

  useEffect(() => {
    let cancelled = false;
    setLoadingCardBack(true);
    getSiteSettings(selectedAtelier)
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
  }, [selectedAtelier]);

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
        companyId: selectedAtelier as any,
        data: { success: false, title: 'Aviso' }
      });
      return;
    }

    setIsSaving(true);
    try {
      await savePrize({
        ...editingPrize,
        name: editingPrize.name.trim(),
        companyId: editingPrize.companyId || selectedAtelier,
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
        companyId: selectedAtelier as any,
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
        companyId: prize.companyId || selectedAtelier,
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
        companyId: prize.companyId || selectedAtelier,
      });
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: `Brinde "${prize.name}" duplicado com sucesso.`,
        priority: 'MEDIUM',
        customerName: '',
        productName: prize.name,
        companyId: selectedAtelier as any,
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
        companyId: selectedAtelier as any,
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
      await saveSiteSettings(selectedAtelier, { surprise_card_back_image: url });
      setCardBackImage(url);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Imagem do verso dos Cards Surpresa salva com sucesso.",
        priority: 'MEDIUM',
        customerName: '',
        productName: '',
        companyId: selectedAtelier as any,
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
      await saveSiteSettings(selectedAtelier, { surprise_card_back_image: null });
      setCardBackImage(null);
      orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: "Imagem do verso removida. Os cards usarão o visual padrão.",
        priority: 'MEDIUM',
        customerName: '',
        productName: '',
        companyId: selectedAtelier as any,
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
      <div className="h-64 flex items-center justify-center">
        <Loader2 className="animate-spin text-lilac" size={32} />
      </div>
    );
  }

  if (isModalOpen) {
    const formIsActive = editingPrize?.active !== false;
    return (
      <AdminFormPageShell
        title={editingPrize?.id ? "Editar Brinde" : "Configurar Novo Brinde"}
        subtitle="Cards Surpresa (+R$500)"
        breadcrumb={editingPrize?.id ? "Cards Surpresa / Editar Brinde" : "Cards Surpresa / Novo Brinde"}
        onBack={() => {
          setIsModalOpen(false);
          setEditingPrize(null);
        }}
        icon={<Gift size={18} />}
      >
        <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm p-4 sm:p-6 md:p-8 space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <label className="text-[9px] font-black uppercase tracking-widest text-[#FF007F] ml-2">
                Nome do Brinde
              </label>
              <input
                className="w-full bg-slate-50 border border-slate-200 focus:border-[#0F2C59] rounded-2xl px-6 py-4 outline-none text-sm font-bold text-slate-800 transition-all"
                placeholder="Ex: 10% de Desconto"
                value={editingPrize?.name || ""}
                onChange={(e) =>
                  setEditingPrize({ ...editingPrize, name: e.target.value })
                }
              />
            </div>

            <div className="space-y-2">
              <label className="text-[9px] font-black uppercase tracking-widest text-[#FF007F] ml-2">
                Peso (Referência)
              </label>
              <input
                type="number"
                className="w-full bg-slate-50 border border-slate-200 focus:border-[#0F2C59] rounded-2xl px-6 py-4 outline-none text-sm font-bold text-slate-800 transition-all"
                placeholder="1"
                value={editingPrize?.weight || 1}
                onChange={(e) =>
                  setEditingPrize({
                    ...editingPrize,
                    weight: Number(e.target.value),
                  })
                }
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 space-y-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
              Configurações Avançadas
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <select
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 outline-none text-xs font-bold text-slate-800"
                value={editingPrize?.type || "special"}
                onChange={(e) =>
                  setEditingPrize({
                    ...editingPrize,
                    type: e.target.value as any,
                  })
                }
              >
                <option value="discount">💰 Desconto</option>
                <option value="product">🎁 Produto</option>
                <option value="special">✨ Especial</option>
              </select>
              <input
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 outline-none text-xs font-bold text-slate-800"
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

            <div className="flex items-center justify-between p-4 bg-slate-50 rounded-2xl border border-slate-200">
              <div>
                <p className="text-xs font-bold text-slate-800">Exibir nos Cards Surpresa</p>
                <p className="text-[11px] text-slate-500">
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

          <div className="flex flex-wrap justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => {
                setIsModalOpen(false);
                setEditingPrize(null);
              }}
              className="px-6 py-4 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-2xl font-bold text-xs uppercase tracking-wider transition-all"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="px-8 py-4 bg-[#0F2C59] hover:bg-[#091d3d] text-white rounded-2xl font-black uppercase text-[11px] tracking-widest shadow-lg transition-all flex items-center justify-center gap-3 disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="animate-spin" size={18} />
              ) : (
                <>
                  <Save size={18} /> Salvar Brinde
                </>
              )}
            </button>
          </div>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4">
      <header className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
        <div>
          <h2 className="text-3xl font-black uppercase tracking-tighter text-slate-900 italic">
            Cards Surpresa
          </h2>
          <p className="text-[10px] text-slate-500 font-bold uppercase tracking-[0.2em] mt-2">
            {activeCount} {activeCount === 1 ? "brinde ativo" : "brindes ativos"} · 1 card exibido para cada brinde ativo (+R$500)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 bg-white border border-slate-200 px-3 py-2 rounded-2xl shadow-sm">
            <span className="text-[10px] font-bold text-slate-500 uppercase">Ateliê / Loja:</span>
            <select
              value={selectedAtelier}
              onChange={(e) => setSelectedAtelier(e.target.value as CompanyId)}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              <option value="pallyra">La Pallyra</option>
              <option value="guennita">Guennita</option>
              <option value="mimada">Mimada</option>
              <option value="tuttymimo">Tutty Mimo</option>
              <option value="madrinha">Madrinha</option>
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingPrize({ type: "special", weight: 1, active: true, image: "🎁" });
              setIsModalOpen(true);
            }}
            className="flex items-center gap-2 px-6 py-2.5 rounded-2xl font-black uppercase text-[10px] tracking-widest transition-all bg-black text-white hover:scale-105 active:scale-95 shadow-xl shadow-black/10 cursor-pointer"
          >
            <Plus size={16} /> Novo Brinde ({prizes.length})
          </button>
        </div>
      </header>

      <section className="bg-white border border-slate-200/80 rounded-3xl p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1.5 max-w-xl">
            <h3 className="text-sm font-black uppercase tracking-tight text-slate-900">
              Imagem do Verso dos Cards Surpresa
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Aparência comum exibida na face fechada de todos os Cards Surpresa desta loja no Checkout. Ao escolher um card, o sistema revela o brinde correspondente.
            </p>
            {cardBackImage && (
              <div className="pt-2 flex items-center gap-3">
                <button
                  type="button"
                  disabled={savingCardBack}
                  onClick={handleCardBackRemove}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 size={12} /> Remover Imagem
                </button>
                {savingCardBack && (
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Salvando...
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="w-full lg:w-[340px] shrink-0">
            {loadingCardBack ? (
              <div className="min-h-[160px] rounded-3xl border-2 border-dashed border-slate-200 flex items-center justify-center bg-slate-50">
                <Loader2 className="animate-spin text-slate-400" size={24} />
              </div>
            ) : (
              <ImageUpload
                label={`Verso do Card (${selectedAtelier.toUpperCase()})`}
                path={`catalogos/${selectedAtelier}/cards-surpresa-verso`}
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
        className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
      >
        {prizes.map((prize) => {
          const isActive = prize.active !== false;
          const isMenuOpen = openMenuId === prize.id;
          const isConfirmingDelete = confirmDeleteId === prize.id;

          return (
            <motion.div
              layout
              key={prize.id}
              className={`bg-white border rounded-3xl p-8 shadow-sm hover:shadow-xl transition-all relative ${
                isActive ? "border-rose-50" : "border-slate-200 opacity-75"
              }`}
            >
              {/* Controls: Active/Inactive Switch + Three-dots menu */}
              <div className="flex items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-2.5">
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
                    className={`text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-md ${
                      isActive ? "bg-emerald-50 text-emerald-600" : "bg-slate-100 text-slate-500"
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
                    className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <MoreVertical size={16} />
                  </button>

                  {isMenuOpen && (
                    <div className="absolute right-0 mt-2 w-40 bg-white border border-slate-200 rounded-2xl shadow-xl py-1.5 z-30">
                      <button
                        type="button"
                        onClick={() => handleDuplicate(prize)}
                        disabled={duplicatingId === prize.id}
                        className="w-full px-4 py-2.5 text-left text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                      >
                        <Copy size={14} className="text-slate-500" />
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
                        className="w-full px-4 py-2.5 text-left text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                      >
                        <Edit size={14} className="text-slate-500" />
                        <span>Editar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          setConfirmDeleteId(prize.id);
                        }}
                        className="w-full px-4 py-2.5 text-left text-xs font-bold text-rose-600 hover:bg-rose-50 flex items-center gap-2.5 cursor-pointer"
                      >
                        <Trash2 size={14} className="text-rose-500" />
                        <span>Excluir</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {isConfirmingDelete && (
                <div className="mb-5 p-3 rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-rose-800">
                    Excluir este brinde?
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === prize.id}
                      onClick={() => handleConfirmDelete(prize)}
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold hover:bg-rose-700 cursor-pointer disabled:opacity-50"
                    >
                      {deletingId === prize.id ? "..." : "Confirmar"}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center gap-6 mb-6">
                <div className="w-20 h-20 rounded-3xl bg-slate-50 border border-rose-100 flex items-center justify-center text-4xl shrink-0 overflow-hidden shadow-inner">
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
                    className={`text-[8px] font-black uppercase tracking-widest px-2 py-1 rounded-md mb-2 inline-block ${
                      prize.type === "discount"
                        ? "bg-emerald-50 text-emerald-500"
                        : prize.type === "product"
                          ? "bg-blue-50 text-blue-500"
                          : "bg-lilac/10 text-lilac"
                    }`}
                  >
                    {prize.type === "discount"
                      ? "Desconto"
                      : prize.type === "product"
                        ? "Produto"
                        : "Especial"}
                  </span>
                  <h3 className="text-sm font-black uppercase tracking-tight text-slate-900 break-words">
                    {prize.name}
                  </h3>
                </div>
              </div>

              <div className="space-y-4 pt-6 border-t border-rose-50/50">
                <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-widest">
                  <span className="text-[#A09898]">Valor/Texto</span>
                  <span className="text-slate-900">{prize.value || "—"}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] font-black uppercase tracking-widest">
                  <span className="text-[#A09898]">Peso (Referência)</span>
                  <span className="text-slate-900">{prize.weight}</span>
                </div>
              </div>
            </motion.div>
          );
        })}

        {prizes.length === 0 && (
          <div className="col-span-full py-20 flex flex-col items-center justify-center text-[#D1CACA] border-2 border-dashed border-rose-50 rounded-3xl">
            <Gift size={48} className="mb-4 opacity-50" />
            <p className="text-[10px] font-black uppercase tracking-[0.3em]">
              Nenhum brinde cadastrado
            </p>
          </div>
        )}
      </div>
    </div>
  );
});
