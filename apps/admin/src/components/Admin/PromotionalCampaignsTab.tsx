import React, { useState, useEffect } from "react";
import {
  Plus,
  Search,
  Trash2,
  Edit2,
  X,
  Megaphone,
  AlertCircle,
  Calendar,
  Clock,
  CheckCircle2,
  PauseCircle,
  XCircle,
  Sparkles,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { PromotionalCampaign, Product } from "@lapallyra/contracts";
import { promotionalCampaignService } from "../../services/promotionalCampaignService";
import { ImageUpload } from "./ImageUpload";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { appConfirm, appToast } from "../AppDialogProvider";
import { formatCurrency } from "@lapallyra/domain-rules";
import { NumericInput } from "../ui/NumericInput";

interface PromotionalCampaignsTabProps {
  products: Product[];
}

function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/--+/g, "-")
    .trim();
}

type CampaignStatus = "ativa" | "agendada" | "expirada" | "pausada";

function getCampaignStatus(campaign: PromotionalCampaign): CampaignStatus {
  if (!campaign.active) return "pausada";
  
  const now = new Date();
  
  if (campaign.startDate && new Date(campaign.startDate) > now) {
    return "agendada";
  }
  
  if (campaign.endDate && new Date(campaign.endDate) < now) {
    return "expirada";
  }
  
  return "ativa";
}

const statusConfig: Record<CampaignStatus, { label: string; color: string; icon: any; bgColor: string }> = {
  ativa: { label: "Ativa", color: "text-emerald-600", bgColor: "bg-emerald-50", icon: CheckCircle2 },
  agendada: { label: "Agendada", color: "text-blue-600", bgColor: "bg-blue-50", icon: Clock },
  expirada: { label: "Expirada", color: "text-rose-600", bgColor: "bg-rose-50", icon: XCircle },
  pausada: { label: "Pausada", color: "text-amber-600", bgColor: "bg-amber-50", icon: PauseCircle },
};

export function PromotionalCampaignsTab({ products }: PromotionalCampaignsTabProps) {
  const [campaigns, setCampaigns] = useState<PromotionalCampaign[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<Partial<PromotionalCampaign> | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [productSearchTerm, setProductSearchTerm] = useState("");

  useEffect(() => {
    const unsub = promotionalCampaignService.subscribe(setCampaigns);
    return () => unsub();
  }, []);

  const filteredCampaigns = campaigns.filter((campaign) =>
    campaign.name.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const availableProductsForSearch = products.filter(
    (product) =>
      product.product_name.toLowerCase().includes(productSearchTerm.toLowerCase()) &&
      !editingCampaign?.products?.includes(product.id)
  );

  const toggleProduct = (productId: string) => {
    if (!editingCampaign) return;
    
    const currentProducts = editingCampaign.products || [];
    if (currentProducts.includes(productId)) {
      setEditingCampaign({
        ...editingCampaign,
        products: currentProducts.filter(id => id !== productId)
      });
    } else {
      setEditingCampaign({
        ...editingCampaign,
        products: [...currentProducts, productId]
      });
    }
  };

  const openModal = (campaign: Partial<PromotionalCampaign> | null) => {
    setEditingCampaign(campaign);
    setFormError(null);
    setProductSearchTerm("");
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingCampaign(null);
    setFormError(null);
    setProductSearchTerm("");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    
    if (!editingCampaign?.name) return;

    if (editingCampaign.startDate && editingCampaign.endDate) {
      if (new Date(editingCampaign.endDate) <= new Date(editingCampaign.startDate)) {
        setFormError("A data de término deve ser posterior à data de início.");
        return;
      }
    }

    const currentSlug = slugify(editingCampaign.name);
    const isDuplicateSlug = campaigns.some(
      (c) => c.id !== editingCampaign.id && slugify(c.name) === currentSlug
    );

    if (isDuplicateSlug) {
      setFormError(`Já existe outra campanha promocional com um nome que gera o mesmo endereço/slug ("${currentSlug}").`);
      return;
    }

    const data = {
      ...editingCampaign,
      slug: currentSlug,
      priority: Number(editingCampaign.priority || 1),
      active: editingCampaign.active ?? true,
      products: editingCampaign.products || [],
    } as Omit<PromotionalCampaign, "id" | "createdAt" | "updatedAt">;

    try {
      if (editingCampaign.id) {
        await promotionalCampaignService.update(editingCampaign.id, data);
      } else {
        await promotionalCampaignService.create(data);
      }
      closeModal();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Erro ao salvar a campanha promocional.");
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await appConfirm({
      title: "Excluir Campanha Promocional?",
      message: "Tem certeza que deseja excluir esta campanha promocional?",
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (confirmed) {
      await promotionalCampaignService.delete(id);
      appToast("Campanha promocional excluída!", "success");
    }
  };

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title={editingCampaign?.id ? "Editar Campanha Promocional" : "Nova Campanha Promocional"}
        subtitle="Configure os detalhes da campanha promocional"
        breadcrumb={editingCampaign?.id ? "Campanhas Promocionais / Editar" : "Campanhas Promocionais / Nova Campanha"}
        onBack={closeModal}
        icon={<Megaphone size={18} />}
      >
        <div className="w-full admin-glass-surface rounded-[12px] overflow-hidden">
          <form onSubmit={handleSave} className="flex flex-col">
            <div className="p-3 sm:p-4 space-y-4">
              <div>
                <label className="admin-form-label">Nome da Campanha</label>
                <input
                  type="text"
                  required
                  value={editingCampaign?.name || ""}
                  onChange={(e) =>
                    setEditingCampaign({
                      ...editingCampaign,
                      name: e.target.value,
                    })
                  }
                  placeholder="Ex: Black Friday 2024"
                  className="admin-form-input"
                />
              </div>

              <div>
                <label className="admin-form-label">Descrição</label>
                <textarea
                  value={editingCampaign?.description || ""}
                  onChange={(e) =>
                    setEditingCampaign({
                      ...editingCampaign,
                      description: e.target.value,
                    })
                  }
                  placeholder="Descrição da campanha..."
                  className="admin-form-textarea resize-none"
                />
              </div>

              <div>
                <label className="admin-form-label">Frase de Marketing</label>
                <input
                  type="text"
                  value={editingCampaign?.marketing_phrase || ""}
                  onChange={(e) =>
                    setEditingCampaign({
                      ...editingCampaign,
                      marketing_phrase: e.target.value,
                    })
                  }
                  placeholder="Ex: Aproveite nossos descontos!"
                  className="admin-form-input"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="admin-form-label">Data de Início</label>
                  <input
                    type="datetime-local"
                    value={editingCampaign?.startDate || ""}
                    onChange={(e) =>
                      setEditingCampaign({
                        ...editingCampaign,
                        startDate: e.target.value,
                      })
                    }
                    className="admin-form-input"
                  />
                </div>

                <div>
                  <label className="admin-form-label">Data de Término</label>
                  <input
                    type="datetime-local"
                    value={editingCampaign?.endDate || ""}
                    onChange={(e) =>
                      setEditingCampaign({
                        ...editingCampaign,
                        endDate: e.target.value,
                      })
                    }
                    className="admin-form-input"
                  />
                </div>
              </div>

              <div className="border-t border-slate-200/70 pt-4 space-y-3">
                <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                  Configurações Adicionais
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                  <div>
                    <label className="admin-form-label">Banner Desktop (opcional)</label>
                    <ImageUpload
                      label="Upload do Banner"
                      path="promotional_campaigns"
                      currentUrl={editingCampaign?.banner || undefined}
                      onUploadComplete={(url) => setEditingCampaign({ ...editingCampaign, banner: url })}
                      onRemove={() => setEditingCampaign({ ...editingCampaign, banner: "" })}
                    />
                  </div>

                  <div>
                    <label className="admin-form-label">Banner Mobile (opcional)</label>
                    <ImageUpload
                      label="Upload do Banner Mobile"
                      path="promotional_campaigns"
                      currentUrl={editingCampaign?.bannerMobile || undefined}
                      onUploadComplete={(url) => setEditingCampaign({ ...editingCampaign, bannerMobile: url })}
                      onRemove={() => setEditingCampaign({ ...editingCampaign, bannerMobile: "" })}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                  <div>
                    <label className="admin-form-label">Cor Temática</label>
                    <div className="flex items-center gap-2.5">
                      <input
                        type="color"
                        value={editingCampaign?.theme_color || "#0F2C59"}
                        onChange={(e) =>
                          setEditingCampaign({
                            ...editingCampaign,
                            theme_color: e.target.value,
                          })
                        }
                        className="w-[42px] h-[42px] bg-white border border-slate-300 rounded-[10px] p-1 cursor-pointer shrink-0"
                      />
                      <input
                        type="text"
                        value={editingCampaign?.theme_color || "#0F2C59"}
                        onChange={(e) =>
                          setEditingCampaign({
                            ...editingCampaign,
                            theme_color: e.target.value,
                          })
                        }
                        placeholder="#0F2C59"
                        className="admin-form-input uppercase font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="admin-form-label">Prioridade (Menor = Mais importante)</label>
                    <NumericInput
                      value={editingCampaign?.priority ?? ""}
                      onChange={(e) =>
                        setEditingCampaign({
                          ...editingCampaign,
                          priority: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                        })
                      }
                      min="1"
                      className="admin-form-input"
                    />
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200/70 pt-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                    Produtos Vinculados
                  </h4>
                  <span className="bg-[#0F2C59]/10 text-[#0F2C59] px-2.5 py-0.5 rounded-[8px] text-[12px] font-medium">
                    {editingCampaign?.products?.length || 0} selecionados
                  </span>
                </div>

                <div className="space-y-2.5">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
                    <input
                      type="text"
                      placeholder="Buscar produtos para vincular..."
                      value={productSearchTerm}
                      onChange={(e) => setProductSearchTerm(e.target.value)}
                      className="admin-form-input pl-9"
                    />
                  </div>

                  {editingCampaign?.products && editingCampaign.products.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {editingCampaign.products.map(productId => {
                        const product = products.find(p => p.id === productId);
                        if (!product) return null;
                        return (
                          <div key={productId} className="flex items-center gap-2 bg-[#0F2C59]/8 text-[#0F2C59] px-2.5 py-1 rounded-[8px] text-[13px] font-medium border border-[#0F2C59]/15">
                            <span className="max-w-[200px] truncate">{product.product_name}</span>
                            <button
                              type="button"
                              onClick={() => toggleProduct(productId)}
                              className="text-[#64748B] hover:text-rose-600 transition-colors cursor-pointer"
                            >
                              <X size={14} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {productSearchTerm && availableProductsForSearch.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-[10px] max-h-48 overflow-y-auto shadow-sm">
                      {availableProductsForSearch.map(product => (
                        <button
                          key={product.id}
                          type="button"
                          onClick={() => {
                            toggleProduct(product.id);
                            setProductSearchTerm("");
                          }}
                          className="w-full text-left px-3 py-2.5 hover:bg-slate-50 border-b border-slate-100 last:border-0 text-[13px] flex items-center justify-between group cursor-pointer"
                        >
                          <span className="text-[#1B2537] truncate pr-3">{product.product_name}</span>
                          <Plus size={16} className="text-[#64748B] group-hover:text-[#0F2C59] shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}

                  {productSearchTerm && availableProductsForSearch.length === 0 && (
                    <div className="text-center py-3 text-[12px] text-[#64748B] bg-slate-50 rounded-[10px] border border-slate-200/70">
                      Nenhum produto disponível encontrado.
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-slate-200/70 pt-4 space-y-3">
                <div>
                  <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] flex items-center gap-2">
                    <Sparkles size={16} className="text-[#D4AF37]" />
                    Produto Exclusivo da Edição
                  </h4>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Produto destaque da edição exibido na campanha com os selos "Exclusivo" e "Edição {editingCampaign?.edition_year || new Date().getFullYear()}".
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="sm:col-span-1">
                    <label className="admin-form-label">Ano da Edição</label>
                    <NumericInput
                      min="2020"
                      max="2040"
                      value={editingCampaign?.edition_year ?? ""}
                      onChange={(e) =>
                        setEditingCampaign({
                          ...editingCampaign,
                          edition_year: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                        })
                      }
                      className="admin-form-input font-semibold"
                      placeholder="2026"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="admin-form-label">Selecionar dos Produtos Vinculados</label>
                    <select
                      value={editingCampaign?.exclusive_product_id || ""}
                      onChange={(e) =>
                        setEditingCampaign({
                          ...editingCampaign,
                          exclusive_product_id: e.target.value || undefined,
                          edition_year: editingCampaign?.edition_year || new Date().getFullYear(),
                        })
                      }
                      className="admin-form-select"
                    >
                      <option value="">Nenhum (usar padrão)</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.product_name} - {formatCurrency(p.current_price || 0)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {editingCampaign?.exclusive_product_id && (
                  (() => {
                    const selectedProd = products.find(p => p.id === editingCampaign.exclusive_product_id);
                    if (!selectedProd) return null;
                    return (
                      <div className="p-3 bg-[#FCF9F3] border border-[#D4AF37]/40 rounded-[10px] flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-12 h-12 rounded-[8px] overflow-hidden bg-white shrink-0 border border-[#D4AF37]/30">
                            <img src={selectedProd.image || selectedProd.main_image} alt="" className="w-full h-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                              <span className="inline-flex items-center gap-1 text-[12px] font-medium bg-[#D4AF37] text-[#0F2C59] px-2 py-0.5 rounded-[6px]">
                                <Sparkles size={12} />
                                Exclusivo
                              </span>
                              <span className="text-[12px] font-medium bg-[#0F2C59] text-white px-2 py-0.5 rounded-[6px]">
                                Edição {editingCampaign?.edition_year || new Date().getFullYear()}
                              </span>
                            </div>
                            <p className="text-[13px] font-semibold text-[#0F2C59] truncate">{selectedProd.product_name}</p>
                            <p className="text-[12px] text-[#64748B]">{formatCurrency(selectedProd.current_price || 0)}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditingCampaign({ ...editingCampaign, exclusive_product_id: undefined })}
                          className="p-2 text-rose-600 hover:bg-rose-50 rounded-[8px] transition-colors shrink-0 cursor-pointer"
                          title="Remover produto exclusivo"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })()
                )}
              </div>

              <div className="bg-slate-50/80 p-3 rounded-[10px] border border-slate-200/80 flex items-center justify-between">
                <label className="flex items-center gap-3 cursor-pointer">
                  <div
                    className={`w-11 h-6 rounded-full p-0.5 transition-all duration-200 ${editingCampaign?.active ?? true ? "bg-emerald-500" : "bg-slate-300"}`}
                  >
                    <div
                      className={`w-5 h-5 bg-white rounded-full shadow-sm transition-all duration-200 ${editingCampaign?.active ?? true ? "translate-x-5" : "translate-x-0"}`}
                    />
                  </div>
                  <input
                    type="checkbox"
                    className="hidden"
                    checked={editingCampaign?.active ?? true}
                    onChange={(e) =>
                      setEditingCampaign({
                        ...editingCampaign,
                        active: e.target.checked,
                      })
                    }
                  />
                  <span className="text-[13px] font-medium text-[#1B2537]">
                    Campanha ativa
                  </span>
                </label>
              </div>

              {formError && (
                <div className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2.5 rounded-[10px] text-[13px] flex items-center gap-2">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-slate-200/70">
                <button
                  type="button"
                  onClick={closeModal}
                  className="admin-btn-secondary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="admin-btn-primary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
                >
                  Salvar Campanha
                </button>
              </div>
            </div>
          </form>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4">
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row justify-between sm:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Megaphone size={20} strokeWidth={1.75} className="text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] truncate">
              Campanhas Promocionais
            </h2>
            <p className="text-[12px] text-[#64748B] truncate">
              Gerencie campanhas independentes com regras de período e produtos
            </p>
          </div>
        </div>
        <button
          onClick={() => {
            openModal({
              active: true,
              priority: 1,
              products: [],
            });
          }}
          className="admin-btn-primary inline-flex items-center justify-center gap-2 min-h-[44px] md:min-h-[38px] md:h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus size={16} />
          <span>Nova Campanha</span>
        </button>
      </div>

      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
            size={16}
          />
          <input
            type="text"
            placeholder="Buscar campanhas..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="admin-form-input pl-9"
          />
        </div>

        <div className="admin-grid-cards">
          {filteredCampaigns.map((campaign) => {
            const status = getCampaignStatus(campaign);
            const { label, color, icon: StatusIcon, bgColor } = statusConfig[status];
            
            return (
            <div
              key={campaign.id}
              className="group relative bg-white border border-slate-200/80 rounded-[12px] p-3 sm:p-4 hover:border-[#0F2C59]/30 transition-all duration-200 flex flex-col"
            >
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className="w-10 h-10 rounded-[10px] flex items-center justify-center text-white shrink-0 border border-white shadow-xs"
                    style={{ backgroundColor: campaign.theme_color || '#0F2C59' }}
                  >
                    <Megaphone size={16} />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-semibold text-[#0F2C59] truncate">{campaign.name}</h3>
                    <span className={`inline-flex items-center gap-1 text-[12px] font-medium px-2 py-0.5 rounded-[8px] mt-0.5 ${bgColor} ${color}`}>
                      <StatusIcon size={12} />
                      {label}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openModal(campaign)}
                    className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#0F2C59] cursor-pointer"
                    title="Editar campanha"
                  >
                    <Edit2 size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(campaign.id)}
                    className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Excluir campanha"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {campaign.banner && (
                <div className="mb-3 overflow-hidden rounded-[10px] h-24 border border-slate-200/70">
                  <img src={campaign.banner} alt={campaign.name} className="w-full h-full object-cover" />
                </div>
              )}

              <div className="mt-auto space-y-1.5 pt-2.5 border-t border-slate-200/70">
                <div className="flex justify-between items-center text-[13px]">
                  <span className="text-[#64748B]">Produtos Vinculados</span>
                  <span className="font-semibold text-[#0F2C59]">
                    {campaign.products.length}
                  </span>
                </div>
                <div className="flex justify-between items-center text-[13px]">
                  <span className="text-[#64748B]">Prioridade</span>
                  <span className="font-semibold text-[#0F2C59]">
                    {campaign.priority}
                  </span>
                </div>
              </div>
            </div>
            );
          })}
        </div>

        {filteredCampaigns.length === 0 && (
          <div className="text-center py-8">
            <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center mx-auto mb-2 text-[#64748B] shrink-0">
              <Search size={20} strokeWidth={1.75} />
            </div>
            <p className="text-[13px] text-[#64748B]">Nenhuma campanha encontrada</p>
          </div>
        )}
      </div>

    </div>
  );
}
