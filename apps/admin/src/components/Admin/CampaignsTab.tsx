import React, { useState, useEffect } from "react";
import {
  Plus,
  Search,
  Trash2,
  Edit2,
  Copy,
  Archive,
  Eye,
  X,
  Megaphone,
  Clock,
  ChevronUp,
  ChevronDown,
  Layout,
  Layers,
  Palette,
  Flag,
  Monitor,
  Smartphone,
  AppWindow,
  Type,
  ListFilter
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { appConfirm, appToast } from "../AppDialogProvider";
import { Product, Campaign, CompanyId } from "@lapallyra/contracts";
import {
  subscribeToCampaigns,
  saveCampaign,
  deleteCampaign,
  subscribeToProducts,
} from "../../services/firebaseService";
import { ImageUpload } from "./ImageUpload";
import { ImageWithFallback } from "../ImageWithFallback";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { NumericInput } from "../ui/NumericInput";

interface CampaignsTabProps { products: Product[]; }
export const CampaignsTab: React.FC<CampaignsTabProps> = React.memo(({ products }) => {
  const orchestrator = useAdminOrchestrator();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  // Modals / Editors
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<Partial<Campaign> | null>(null);
  const [viewingCampaign, setViewingCampaign] = useState<Campaign | null>(null);

  // Search query inside product selector
  const [prodSearchQuery, setProdSearchQuery] = useState("");
  const [saving, setSaving] = useState(false);

  // Load Campaigns and Products
  useEffect(() => {
    const unsubCamp = subscribeToCampaigns((data) => {
      setCampaigns(data);
      setLoading(false);
    });

    return () => {
      unsubCamp();
      };
  }, []);

  const handleOpenNewForm = () => {
    setEditingCampaign({
      internalName: "",
      title: "",
      subtitle: "",
      description: "",
      type: "seasonal_campaign",
      active: true,
      startDate: "",
      endDate: "",
      priority: 0,
      companyId: "madrinha",
      items: [],
      targetPages: ["home"],
      highlightProductId: "",
      imageUrl: "",
      mobileImageUrl: "",
      colorTheme: "",
      linkUrl: "",
    });
    setProdSearchQuery("");
    setIsFormOpen(true);
  };

  const handleOpenEditForm = (camp: Campaign) => {
    setEditingCampaign({ ...camp });
    setProdSearchQuery("");
    setIsFormOpen(true);
  };

  const handleDuplicate = async (camp: Campaign) => {
    try {
      const duplicated: Partial<Campaign> = {
        ...camp,
        id: undefined,
        title: `${camp.title} (Cópia)`,
        createdAt: new Date(),
      };
      await saveCampaign(duplicated);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao duplicar campanha.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleToggleActive = async (camp: Campaign) => {
    try {
      await saveCampaign({
        ...camp,
        active: !camp.active,
      });
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao alterar status da campanha.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleReorderCampaign = async (index: number, direction: 'up' | 'down') => {
    const list = [...filteredCampaigns];
    if (direction === 'up' && index > 0) {
      const current = list[index];
      const previous = list[index - 1];
      const currentPrio = current.priority ?? 0;
      const prevPrio = previous.priority ?? 0;

      if (currentPrio === prevPrio) {
        current.priority = prevPrio + 1;
      } else {
        current.priority = prevPrio;
        previous.priority = currentPrio;
      }
      await saveCampaign(current);
      await saveCampaign(previous);
    } else if (direction === 'down' && index < list.length - 1) {
      const current = list[index];
      const next = list[index + 1];
      const currentPrio = current.priority ?? 0;
      const nextPrio = next.priority ?? 0;

      if (currentPrio === nextPrio) {
        current.priority = Math.max(0, nextPrio - 1);
      } else {
        current.priority = nextPrio;
        next.priority = currentPrio;
      }
      await saveCampaign(current);
      await saveCampaign(next);
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await appConfirm({
      title: "Excluir Campanha?",
      message: "Deseja realmente excluir esta campanha? Esta ação não pode ser desfeita.",
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteCampaign(id);
      appToast("Campanha excluída com sucesso!", "success");
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao excluir campanha.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCampaign?.title || !editingCampaign?.type) {
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Título e Tipo são obrigatórios.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Aviso' }
    });
      return;
    }

    setSaving(true);
    try {
      await saveCampaign(editingCampaign);
      setIsFormOpen(false);
      setEditingCampaign(null);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao salvar campanha.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: 'madrinha',
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setSaving(false);
    }
  };

  const handleMoveItem = (index: number, direction: "up" | "down") => {
    if (!editingCampaign || !editingCampaign.items) return;
    const list = [...editingCampaign.items];
    if (direction === "up" && index > 0) {
      const temp = list[index];
      list[index] = list[index - 1];
      list[index - 1] = temp;
    } else if (direction === "down" && index < list.length - 1) {
      const temp = list[index];
      list[index] = list[index + 1];
      list[index + 1] = temp;
    }
    setEditingCampaign({ ...editingCampaign, items: list });
  };

  const handleToggleProduct = (productId: string) => {
    if (!editingCampaign) return;
    const list = [...(editingCampaign.items || [])];
    const idx = list.indexOf(productId);
    if (idx > -1) {
      list.splice(idx, 1);
      let highlight = editingCampaign.highlightProductId;
      if (highlight === productId) highlight = "";
      setEditingCampaign({ ...editingCampaign, items: list, highlightProductId: highlight });
    } else {
      list.push(productId);
      setEditingCampaign({ ...editingCampaign, items: list });
    }
  };

  const handleSetHighlight = (productId: string) => {
    if (!editingCampaign) return;
    setEditingCampaign({
      ...editingCampaign,
      highlightProductId: editingCampaign.highlightProductId === productId ? "" : productId,
    });
  };

  const handleToggleTargetPage = (page: 'home' | 'catalog' | 'product') => {
    if (!editingCampaign) return;
    const targetPages = [...(editingCampaign.targetPages || [])];
    const idx = targetPages.indexOf(page);
    if (idx > -1) {
      targetPages.splice(idx, 1);
    } else {
      targetPages.push(page);
    }
    setEditingCampaign({ ...editingCampaign, targetPages: targetPages as any });
  };

  const campaignTypes = [
    { value: "banner", label: "Banner Principal", icon: <Monitor size={14} /> },
    { value: "carousel", label: "Carrossel de Produtos", icon: <Layers size={14} /> },
    { value: "product_highlight", label: "Destaque de Produto", icon: <Flag size={14} /> },
    { value: "seasonal_campaign", label: "Campanha Sazonal", icon: <Palette size={14} /> },
  ];

  const filteredCampaigns = campaigns.filter((camp) =>
    camp.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (isFormOpen && editingCampaign) {
    return (
      <AdminFormPageShell
        title={editingCampaign.id ? "Editar Campanha" : "Nova Campanha de Marketing"}
        subtitle="Configure o motor de vitrine dinâmica"
        breadcrumb={`Campanhas / ${editingCampaign.id ? "Editar Campanha" : "Nova Campanha"}`}
        backLabel="Voltar para Campanhas"
        icon={<Megaphone size={18} />}
        onBack={() => {
          setIsFormOpen(false);
          setEditingCampaign(null);
        }}
      >
        <form onSubmit={handleSave} className="flex-1 flex flex-col lg:flex-row">
          <div className="flex-1 p-3 sm:p-4 space-y-4 lg:border-r border-slate-200/80">
            <div className="space-y-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="admin-form-label">Nome Interno (Administrativo) *</label>
                  <input
                    type="text"
                    required
                    className="admin-form-input"
                    value={editingCampaign.internalName || ""}
                    onChange={e => setEditingCampaign({...editingCampaign, internalName: e.target.value})}
                  />
                </div>
                <div>
                  <label className="admin-form-label">Título da Campanha (Público) *</label>
                  <input
                    type="text"
                    required
                    className="admin-form-input"
                    value={editingCampaign.title}
                    onChange={e => setEditingCampaign({...editingCampaign, title: e.target.value})}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="admin-form-label">Subtítulo</label>
                  <input
                    type="text"
                    className="admin-form-input"
                    value={editingCampaign.subtitle || ""}
                    onChange={e => setEditingCampaign({...editingCampaign, subtitle: e.target.value})}
                  />
                </div>
                <div>
                  <label className="admin-form-label">Link de Destino</label>
                  <input
                    type="text"
                    placeholder="Ex: /madrinha?category=Maternidade"
                    className="admin-form-input"
                    value={editingCampaign.linkUrl || ""}
                    onChange={e => setEditingCampaign({...editingCampaign, linkUrl: e.target.value})}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="admin-form-label">Tipo de Campanha *</label>
                  <select
                    required
                    className="admin-form-select"
                    value={editingCampaign.type}
                    onChange={e => setEditingCampaign({...editingCampaign, type: e.target.value as any})}
                  >
                    {campaignTypes.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="admin-form-label">Prioridade</label>
                  <NumericInput
                    className="admin-form-input"
                    value={editingCampaign.priority ?? ""}
                    onChange={e =>
                      setEditingCampaign({
                        ...editingCampaign,
                        priority: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                      })
                    }
                  />
                </div>
              </div>

              <div>
                <label className="admin-form-label">Páginas de Destino</label>
                <div className="flex flex-wrap gap-3 p-3 rounded-[10px] bg-slate-50/80 border border-slate-200/80">
                  {['home', 'catalog', 'product'].map(page => (
                    <label key={page} className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editingCampaign.targetPages?.includes(page as any)}
                        onChange={() => handleToggleTargetPage(page as any)}
                        className="w-4 h-4 rounded border-slate-300 text-[#0F2C59]"
                      />
                      <span className="text-[13px] font-medium text-[#1B2537] capitalize">{page}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="admin-form-label">Data Início</label>
                  <input
                    type="date"
                    className="admin-form-input"
                    value={editingCampaign.startDate}
                    onChange={e => setEditingCampaign({...editingCampaign, startDate: e.target.value})}
                  />
                </div>
                <div>
                  <label className="admin-form-label">Data Fim</label>
                  <input
                    type="date"
                    className="admin-form-input"
                    value={editingCampaign.endDate}
                    onChange={e => setEditingCampaign({...editingCampaign, endDate: e.target.value})}
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-2 rounded-[10px] bg-slate-50/80 border border-slate-200/80">
                  <input
                    type="checkbox"
                    checked={editingCampaign.active}
                    onChange={e => setEditingCampaign({...editingCampaign, active: e.target.checked})}
                    className="w-4 h-4"
                  />
                  <span className="text-[13px] font-medium text-[#1B2537]">Campanha ativa</span>
                </label>
                <div className="flex-1 flex items-center gap-2">
                  <Palette size={16} className="text-[#64748B] shrink-0" />
                  <input
                    type="text"
                    placeholder="Tema de cor (ex: #D4AF37)"
                    className="admin-form-input"
                    value={editingCampaign.colorTheme}
                    onChange={e => setEditingCampaign({...editingCampaign, colorTheme: e.target.value})}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
                <ImageUpload label="Banner Desktop" path="campaigns/desktop" currentUrl={editingCampaign.imageUrl} onUploadComplete={url => setEditingCampaign({...editingCampaign, imageUrl: url})} onRemove={() => setEditingCampaign({...editingCampaign, imageUrl: ""})} />
                <ImageUpload label="Banner Mobile" path="campaigns/mobile" currentUrl={editingCampaign.mobileImageUrl} onUploadComplete={url => setEditingCampaign({...editingCampaign, mobileImageUrl: url})} onRemove={() => setEditingCampaign({...editingCampaign, mobileImageUrl: ""})} />
              </div>
            </div>
          </div>

          <div className="w-full lg:w-[400px] xl:w-[440px] bg-white p-3 sm:p-4 flex flex-col justify-between border-t lg:border-t-0 border-slate-200/80">
            <div className="space-y-3">
              <h5 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Itens da Campanha ({editingCampaign.items?.length || 0})
              </h5>

              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
                <input
                  type="text"
                  placeholder="Buscar produto..."
                  className="admin-form-input pl-9"
                  value={prodSearchQuery}
                  onChange={e => setProdSearchQuery(e.target.value)}
                />
              </div>

              <div className="space-y-2 max-h-[240px] overflow-y-auto">
                {editingCampaign.items?.map((itemId, idx) => {
                  const p = products.find(prod => prod.id === itemId);
                  if (!p) return null;
                  const isHigh = editingCampaign.highlightProductId === itemId;
                  return (
                    <div key={itemId} className={`p-2.5 border rounded-[10px] flex items-center justify-between gap-2 ${isHigh ? "border-[#D4AF37] bg-[#FCF9F3]" : "border-slate-200/80 bg-white"}`}>
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <img src={p.image} alt="" className="w-9 h-9 rounded-[8px] object-cover border border-slate-200/70 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#1B2537] truncate">{p.product_name}</p>
                          <button
                            type="button"
                            onClick={() => handleSetHighlight(itemId)}
                            className={`text-[12px] font-medium cursor-pointer ${isHigh ? "text-[#A88334]" : "text-[#64748B] hover:text-[#0F2C59]"}`}
                          >
                            {isHigh ? "★ Destaque" : "☆ Marcar destaque"}
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button type="button" onClick={() => handleMoveItem(idx, 'up')} disabled={idx === 0} className="p-1.5 rounded-[8px] text-[#64748B] hover:text-[#0F2C59] disabled:opacity-30 cursor-pointer"><ChevronUp size={15}/></button>
                        <button type="button" onClick={() => handleMoveItem(idx, 'down')} disabled={idx === (editingCampaign.items?.length || 0) - 1} className="p-1.5 rounded-[8px] text-[#64748B] hover:text-[#0F2C59] disabled:opacity-30 cursor-pointer"><ChevronDown size={15}/></button>
                        <button type="button" onClick={() => handleToggleProduct(itemId)} className="p-1.5 rounded-[8px] text-rose-500 hover:bg-rose-50 cursor-pointer"><Trash2 size={15}/></button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-slate-200/70 space-y-2">
                <span className="text-[12px] font-medium text-[#64748B] block">Disponíveis para vincular:</span>
                <div className="space-y-1.5 max-h-[220px] overflow-y-auto">
                  {products.filter(p => p.product_name.toLowerCase().includes(prodSearchQuery.toLowerCase()) && !editingCampaign.items?.includes(p.id)).slice(0, 10).map(p => (
                    <div key={p.id} className="p-2 border border-slate-200/80 rounded-[10px] flex items-center justify-between gap-2 hover:border-[#0F2C59]/40 bg-white">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <img src={p.image} alt="" className="w-7 h-7 rounded-[6px] object-cover shrink-0" />
                        <p className="text-[13px] font-medium text-[#1B2537] truncate">{p.product_name}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleProduct(p.id)}
                        className="admin-btn-secondary admin-btn-compact px-2.5 h-[32px] rounded-[8px] text-[12px] font-medium cursor-pointer shrink-0"
                      >
                        Adicionar
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-4 mt-4 border-t border-slate-200/70 flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                onClick={() => { setIsFormOpen(false); setEditingCampaign(null); }}
                className="admin-btn-secondary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="admin-btn-primary min-h-[44px] md:min-h-[38px] md:h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer disabled:opacity-50"
              >
                {saving ? "Salvando..." : "Salvar Campanha"}
              </button>
            </div>
          </div>
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-300 pb-4">
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Megaphone size={20} strokeWidth={1.75} className="text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <h3 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] truncate">
              Marketing & Campanhas
            </h3>
            <p className="text-[12px] text-[#64748B] truncate">
              Motor de vitrine dinâmica ({filteredCampaigns.length})
            </p>
          </div>
        </div>

        <button
          onClick={handleOpenNewForm}
          className="admin-btn-primary inline-flex items-center justify-center gap-2 min-h-[44px] md:min-h-[38px] md:h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus size={16} /> Nova Campanha
        </button>
      </div>

      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
          <input
            type="text"
            placeholder="Pesquisar campanha pelo nome..."
            className="admin-form-input pl-9"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {loading ? (
        <div className="h-48 flex items-center justify-center">
          <div className="w-7 h-7 border-3 border-[#0F2C59] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filteredCampaigns.length === 0 ? (
        <div className="admin-glass-surface rounded-[12px] flex flex-col items-center justify-center text-center p-6 sm:p-8 gap-2">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#64748B] shrink-0">
            <Megaphone size={20} strokeWidth={1.75} />
          </div>
          <h4 className="text-[16px] font-semibold text-[#0F2C59]">Nenhuma campanha encontrada</h4>
          <button
            onClick={handleOpenNewForm}
            className="admin-btn-secondary mt-1 min-h-[38px] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer"
          >
            Criar campanha agora
          </button>
        </div>
      ) : (
        <div className="admin-grid-cards">
          {filteredCampaigns.map((camp, idx) => (
            <div
              key={camp.id}
              className="group admin-glass-surface rounded-[12px] overflow-hidden transition-all duration-200 flex flex-col justify-between"
            >
              <div className="relative aspect-[21/9] bg-slate-100/80 border-b border-slate-200/70 overflow-hidden">
                {camp.imageUrl ? (
                  <ImageWithFallback src={camp.imageUrl} alt={camp.title} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-102" />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-[#94A3B8] p-3">
                    <Megaphone size={24} />
                    <span className="text-[12px] font-medium mt-1">Sem banner</span>
                  </div>
                )}
                <div className="absolute top-2.5 left-2.5">
                  <span className={`px-2 py-0.5 rounded-[8px] text-[12px] font-medium border flex items-center gap-1.5 bg-white/95 backdrop-blur-sm ${camp.active ? "text-emerald-700 border-emerald-200" : "text-slate-600 border-slate-200"}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${camp.active ? "bg-emerald-500" : "bg-slate-400"}`} />
                    {camp.active ? "Ativa" : "Pausada"}
                  </span>
                </div>
              </div>

              <div className="p-3 sm:p-4 flex-1 space-y-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-[#A88334] bg-[#FCF9F3] border border-[#D4AF37]/30 px-2 py-0.5 rounded-[8px]">
                      {campaignTypes.find(t => t.value === camp.type)?.label || camp.type}
                    </span>
                    <span className="text-[12px] font-medium text-[#64748B]">Prio: {camp.priority}</span>
                  </div>
                  <h4 className="text-[15px] font-semibold text-[#0F2C59] mt-2 truncate">{camp.title}</h4>
                  {camp.internalName && (
                    <span className="text-[12px] text-[#A88334] font-mono block mt-0.5 truncate">Ref: {camp.internalName}</span>
                  )}
                  {camp.subtitle && (
                    <p className="text-[12px] text-[#64748B] line-clamp-1 mt-0.5">{camp.subtitle}</p>
                  )}
                  {camp.description && <p className="text-[12px] text-[#64748B] line-clamp-1 mt-0.5">{camp.description}</p>}
                </div>

                {camp.targetPages && camp.targetPages.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {camp.targetPages.map(page => (
                      <span key={page} className="px-2 py-0.5 bg-slate-100/80 text-[#1B2537] rounded-[8px] text-[12px] font-medium border border-slate-200/80 capitalize">
                        {page}
                      </span>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-slate-200/70">
                  <div>
                    <span className="text-[12px] text-[#64748B] flex items-center gap-1"><Clock size={12} /> Início</span>
                    <span className="text-[13px] font-medium text-[#1B2537]">{camp.startDate || "-"}</span>
                  </div>
                  <div>
                    <span className="text-[12px] text-[#64748B] flex items-center gap-1"><Clock size={12} /> Fim</span>
                    <span className="text-[13px] font-medium text-[#1B2537]">{camp.endDate || "-"}</span>
                  </div>
                </div>
              </div>

              <div className="px-3 sm:px-4 py-2.5 bg-slate-50/80 border-t border-slate-200/70 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => { setViewingCampaign(camp); setIsPreviewOpen(true); }} className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] cursor-pointer" title="Visualizar"><Eye size={14} /></button>
                  <button type="button" onClick={() => handleOpenEditForm(camp)} className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] cursor-pointer" title="Editar"><Edit2 size={14} /></button>
                  <button type="button" onClick={() => handleDuplicate(camp)} className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] cursor-pointer" title="Duplicar"><Copy size={14} /></button>
                  <div className="flex items-center gap-1 border-l border-slate-200 pl-1.5 ml-0.5">
                    <button type="button" onClick={() => handleReorderCampaign(idx, 'up')} disabled={idx === 0} className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] disabled:opacity-30 cursor-pointer" title="Mover para cima"><ChevronUp size={14} /></button>
                    <button type="button" onClick={() => handleReorderCampaign(idx, 'down')} disabled={idx === filteredCampaigns.length - 1} className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#64748B] hover:text-[#0F2C59] disabled:opacity-30 cursor-pointer" title="Mover para baixo"><ChevronDown size={14} /></button>
                  </div>
                </div>
                <button type="button" onClick={() => handleDelete(camp.id)} className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer" title="Excluir"><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  );
});
