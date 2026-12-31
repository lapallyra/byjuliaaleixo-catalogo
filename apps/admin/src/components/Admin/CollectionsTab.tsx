import React, { useState, useEffect } from "react";
import {
  Layers,
  Plus,
  Search,
  Trash2,
  Edit2,
  Copy,
  Archive,
  Eye,
  ArrowUp,
  ArrowDown,
  X,
  Check,
  Calendar,
  Sparkles,
  Palette,
  Layout,
  ExternalLink,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { appConfirm, appToast } from "../AppDialogProvider";
import { Product, CompanyId } from "@lapallyra/contracts";
import {
  subscribeToCollections,
  saveCollection,
  deleteCollection,
  subscribeToProducts,
} from "../../services/firebaseService";
import { ImageUpload } from "./ImageUpload";
import { ImageWithFallback } from "../ImageWithFallback";
import { OFFICIAL_COMPANY_ID } from "@lapallyra/brand-tokens";
import { formatCurrency } from "@lapallyra/domain-rules";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { NumericInput } from "../ui/NumericInput";

interface CollectionsTabProps {
  products: Product[];
  companyId?: CompanyId;
}

export const CollectionsTab: React.FC<CollectionsTabProps> = React.memo(({ products, companyId }) => {
  const orchestrator = useAdminOrchestrator();
  const [collections, setCollections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  
  // Modal states
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  
  // Current collection being edited or viewed
  const [editingCollection, setEditingCollection] = useState<any | null>(null);
  const [viewingCollection, setViewingCollection] = useState<any | null>(null);
  
  // Product search in side-form
  const [prodSearchQuery, setProdSearchQuery] = useState("");
  const [saving, setSaving] = useState(false);

  // Load Collections & Products
  useEffect(() => {
    const unsubCol = subscribeToCollections((data) => {
      // Sort collections by order
      const sorted = [...data].sort((a, b) => (a.order || 0) - (b.order || 0));
      setCollections(sorted);
      setLoading(false);
    });

    return () => {
      unsubCol();
      };
  }, []);

  // Generate slug from name
  const generateSlug = (name: string) => {
    return name
      .toLowerCase()
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "") // remove accents
      .replace(/[^a-z0-9\s-]/g, "") // remove invalid characters
      .replace(/[\s_-]+/g, "-") // replace spaces and underscores with a single hyphen
      .replace(/^-+|-+$/g, ""); // trim leading/trailing hyphens
  };

  const handleOpenNewForm = () => {
    setEditingCollection({
      name: "",
      slug: "",
      description: "",
      image: "",
      banner: "",
      color: "#cca062",
      order: (collections.length + 1) * 10,
      active: true,
      productIds: [],
    });
    setProdSearchQuery("");
    setIsFormOpen(true);
  };

  const handleOpenEditForm = (col: any) => {
    setEditingCollection({ ...col });
    setProdSearchQuery("");
    setIsFormOpen(true);
  };

  const handleDuplicate = async (col: any) => {
    try {
      const duplicated = {
        ...col,
        id: undefined, // remove id to create a new document
        name: `${col.name} (Cópia)`,
        slug: `${col.slug}-copia-${Math.floor(Math.random() * 1000)}`,
        createdAt: new Date(),
      };
      await saveCollection(duplicated);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao duplicar coleção",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleToggleArchive = async (col: any) => {
    try {
      await saveCollection({
        ...col,
        active: !col.active,
      });
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao alterar status da coleção",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleDelete = async (id: string) => {
    const confirmed = await appConfirm({
      title: "Excluir Coleção?",
      message: "Deseja realmente excluir esta coleção? Esta ação não pode ser desfeita.",
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteCollection(id);
      appToast("Coleção excluída com sucesso!", "success");
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao excluir coleção",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Erro' }
    });
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCollection?.name || !editingCollection?.slug) {
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Nome e Slug são obrigatórios.",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Aviso' }
    });
      return;
    }

    setSaving(true);
    try {
      await saveCollection(editingCollection);
      setIsFormOpen(false);
      setEditingCollection(null);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: "Erro ao salvar coleção",
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setSaving(false);
    }
  };

  // Add product to edited collection
  const addProductToCollection = (productId: string) => {
    if (!editingCollection) return;
    const currentIds = editingCollection.productIds || [];
    if (currentIds.includes(productId)) return;
    setEditingCollection({
      ...editingCollection,
      productIds: [...currentIds, productId],
    });
  };

  // Remove product from edited collection
  const removeProductFromCollection = (productId: string) => {
    if (!editingCollection) return;
    const currentIds = editingCollection.productIds || [];
    setEditingCollection({
      ...editingCollection,
      productIds: currentIds.filter((id: string) => id !== productId),
    });
  };

  // Reorder product in collection: move up
  const moveProductUp = (index: number) => {
    if (!editingCollection || index === 0) return;
    const currentIds = [...(editingCollection.productIds || [])];
    const temp = currentIds[index];
    currentIds[index] = currentIds[index - 1];
    currentIds[index - 1] = temp;
    setEditingCollection({
      ...editingCollection,
      productIds: currentIds,
    });
  };

  // Reorder product in collection: move down
  const moveProductDown = (index: number) => {
    if (!editingCollection) return;
    const currentIds = [...(editingCollection.productIds || [])];
    if (index === currentIds.length - 1) return;
    const temp = currentIds[index];
    currentIds[index] = currentIds[index + 1];
    currentIds[index + 1] = temp;
    setEditingCollection({
      ...editingCollection,
      productIds: currentIds,
    });
  };

  // Filter collections
  const filteredCollections = collections.filter(
    (c) =>
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      (c.description && c.description.toLowerCase().includes(search.toLowerCase()))
  );

  // Available products for selection (not already added)
  const availableProducts = products.filter((p) => {
    const isAlreadyInCollection = editingCollection?.productIds?.includes(p.id);
    const matchesSearch = (p.product_name || "").toLowerCase().includes(prodSearchQuery.toLowerCase()) ||
      (p.category || "").toLowerCase().includes(prodSearchQuery.toLowerCase());
    return !isAlreadyInCollection && matchesSearch;
  });

  // Get full products lists based on selected IDs
  const getSelectedProducts = () => {
    if (!editingCollection) return [];
    return (editingCollection.productIds || [])
      .map((id: string) => products.find((p) => p.id === id))
      .filter((p: any) => !!p) as Product[];
  };

  const getViewingProducts = () => {
    if (!viewingCollection) return [];
    return (viewingCollection.productIds || [])
      .map((id: string) => products.find((p) => p.id === id))
      .filter((p: any) => !!p) as Product[];
  };

  // Format Date safely
  const formatDate = (timestamp: any) => {
    if (!timestamp) return "-";
    const date = timestamp.toDate ? timestamp.toDate() : new Date(timestamp);
    return date.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  };

  if (isFormOpen && editingCollection) {
    return (
      <AdminFormPageShell
        title={editingCollection.id ? "Editar Coleção" : "Nova Coleção"}
        subtitle="Configure os campos permanentes e produtos vinculados"
        breadcrumb={`Coleções / ${editingCollection.id ? "Editar Coleção" : "Nova Coleção"}`}
        backLabel="Voltar para Coleções"
        icon={<Layers size={16} />}
        onBack={() => {
          setIsFormOpen(false);
          setEditingCollection(null);
        }}
      >
        <form onSubmit={handleSave} className="space-y-4">
          {/* 2-Column fields */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Left Column: Basic Info */}
            <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
              <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 flex items-center gap-2 whitespace-nowrap">
                <Layout size={16} /> Dados básicos
              </h2>

              <div>
                <label className="admin-form-label">Nome da coleção</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Primavera Premium, Linha Casamento"
                  className="admin-form-input"
                  value={editingCollection.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingCollection({
                      ...editingCollection,
                      name: val,
                      slug: editingCollection.id ? editingCollection.slug : generateSlug(val),
                    });
                  }}
                />
              </div>

              <div>
                <label className="admin-form-label">Slug (URL amigável)</label>
                <input
                  type="text"
                  required
                  placeholder="ex-primavera-premium"
                  className="admin-form-input"
                  value={editingCollection.slug}
                  onChange={(e) =>
                    setEditingCollection({
                      ...editingCollection,
                      slug: generateSlug(e.target.value),
                    })
                  }
                />
              </div>

              <div>
                <label className="admin-form-label">Descrição curta</label>
                <textarea
                  rows={3}
                  placeholder="Descreva brevemente o conceito desta coleção..."
                  className="admin-form-textarea"
                  value={editingCollection.description || ""}
                  onChange={(e) =>
                    setEditingCollection({
                      ...editingCollection,
                      description: e.target.value,
                    })
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="admin-form-label flex items-center gap-1">
                    <Palette size={13} /> Cor de destaque
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      className="w-[42px] h-[42px] rounded-[10px] border border-slate-200 bg-white cursor-pointer p-1 shrink-0"
                      value={editingCollection.color || "#cca062"}
                      onChange={(e) =>
                        setEditingCollection({
                          ...editingCollection,
                          color: e.target.value,
                        })
                      }
                    />
                    <input
                      type="text"
                      className="admin-form-input font-mono"
                      value={editingCollection.color || ""}
                      onChange={(e) =>
                        setEditingCollection({
                          ...editingCollection,
                          color: e.target.value,
                        })
                      }
                    />
                  </div>
                </div>

                <div>
                  <label className="admin-form-label">Ordem de exibição</label>
                  <NumericInput
                    placeholder="10, 20, 30..."
                    className="admin-form-input tabular-nums"
                    value={editingCollection.order ?? ""}
                    onChange={(e) =>
                      setEditingCollection({
                        ...editingCollection,
                        order: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                      })
                    }
                  />
                </div>
              </div>

              <div className="flex items-center justify-between p-3 bg-slate-50/70 border border-slate-200/80 rounded-[10px]">
                <div>
                  <span className="text-[13px] font-semibold text-[#1E293B] block">
                    Status de exibição
                  </span>
                  <span className="text-[12px] text-[#64748B]">
                    Define se a coleção ficará visível na vitrine
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setEditingCollection({
                      ...editingCollection,
                      active: !editingCollection.active,
                    })
                  }
                  className={`w-11 h-6 rounded-full p-0.5 transition-colors duration-200 cursor-pointer shrink-0 ${
                    editingCollection.active ? "bg-emerald-500" : "bg-slate-300"
                  }`}
                >
                  <div
                    className={`bg-white w-5 h-5 rounded-full shadow-xs transform transition-transform duration-200 ${
                      editingCollection.active ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Right Column: Visuals (Uploads) */}
            <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
              <h2 className="text-[16px] font-semibold text-[#1E293B] border-b border-slate-100 pb-2 flex items-center gap-2 whitespace-nowrap">
                <Sparkles size={16} /> Mídias e banners
              </h2>

              <ImageUpload
                label="Imagem de Capa (Card)"
                path="collections/covers"
                currentUrl={editingCollection.image}
                onUploadComplete={(url) =>
                  setEditingCollection({ ...editingCollection, image: url })
                }
                onRemove={() =>
                  setEditingCollection({ ...editingCollection, image: "" })
                }
              />

              <ImageUpload
                label="Banner de Destaque (Opcional)"
                path="collections/banners"
                currentUrl={editingCollection.banner}
                onUploadComplete={(url) =>
                  setEditingCollection({ ...editingCollection, banner: url })
                }
                onRemove={() =>
                  setEditingCollection({ ...editingCollection, banner: "" })
                }
              />
            </div>
          </div>

          {/* PRODUCTS LINKING & MANAGE SECTION */}
          <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
            <div className="border-b border-slate-100 pb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-[#1E293B] flex items-center gap-2 whitespace-nowrap">
                  <Layers size={16} /> Seleção de produtos
                </h2>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Associe e ordene manualmente os produtos que pertencem a esta coleção.
                </p>
              </div>
              <div className="px-3 py-1 bg-slate-50 border border-slate-200/80 rounded-[8px] text-[12px] font-semibold text-[#1E293B] shrink-0 self-start sm:self-auto tabular-nums">
                {editingCollection.productIds?.length || 0} produtos vinculados
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2.5">
                <label className="admin-form-label">Pesquisar e adicionar produtos</label>
                <div className="relative">
                  <Search
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
                    size={16}
                  />
                  <input
                    type="text"
                    placeholder="Buscar por nome ou categoria..."
                    className="admin-form-input !pl-9"
                    value={prodSearchQuery}
                    onChange={(e) => setProdSearchQuery(e.target.value)}
                  />
                </div>

                <div className="border border-slate-200/80 rounded-[10px] divide-y divide-slate-100 max-h-72 overflow-y-auto bg-white">
                  {availableProducts.length === 0 ? (
                    <div className="p-4 text-center text-[13px] text-[#64748B]">
                      Nenhum produto disponível encontrado.
                    </div>
                  ) : (
                    availableProducts.map((p) => (
                      <div
                        key={p.id}
                        className="p-2.5 flex items-center justify-between gap-2.5 hover:bg-slate-50 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-[8px] bg-slate-50 border border-slate-200/80 overflow-hidden shrink-0">
                            <ImageWithFallback
                              src={p.image}
                              alt={p.product_name}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#1E293B] truncate">
                              {p.product_name}
                            </p>
                            <p className="text-[12px] text-[#64748B] tabular-nums">
                              {p.category} • {formatCurrency(p.retail_price || 0)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => addProductToCollection(p.id)}
                          className="admin-btn-secondary h-[34px] px-3 rounded-[8px] text-[12px] font-medium shrink-0 cursor-pointer"
                        >
                          Adicionar
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="admin-form-label">Produtos na coleção (reordene manualmente)</label>

                <div className="border border-slate-200/80 rounded-[10px] divide-y divide-slate-100 max-h-[340px] overflow-y-auto bg-white">
                  {getSelectedProducts().length === 0 ? (
                    <div className="p-6 text-center text-[13px] text-[#64748B]">
                      Adicione produtos ao lado para compor a coleção.
                    </div>
                  ) : (
                    getSelectedProducts().map((p, index) => (
                      <div
                        key={p.id}
                        className="p-2.5 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="text-[12px] font-mono text-[#64748B] w-5 text-center shrink-0">
                            #{index + 1}
                          </div>
                          <div className="w-9 h-9 rounded-[8px] bg-slate-50 border border-slate-200/80 overflow-hidden shrink-0">
                            <ImageWithFallback
                              src={p.image}
                              alt={p.product_name}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#1E293B] truncate">
                              {p.product_name}
                            </p>
                            <p className="text-[12px] text-[#64748B] tabular-nums">
                              {formatCurrency(p.retail_price || 0)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={index === 0}
                            onClick={() => moveProductUp(index)}
                            className="w-7 h-7 border border-slate-200/80 rounded-[8px] hover:border-slate-300 disabled:opacity-30 disabled:pointer-events-none text-[#64748B] hover:text-[#1E293B] inline-flex items-center justify-center cursor-pointer"
                          >
                            <ChevronUp size={14} />
                          </button>
                          <button
                            type="button"
                            disabled={index === getSelectedProducts().length - 1}
                            onClick={() => moveProductDown(index)}
                            className="w-7 h-7 border border-slate-200/80 rounded-[8px] hover:border-slate-300 disabled:opacity-30 disabled:pointer-events-none text-[#64748B] hover:text-[#1E293B] inline-flex items-center justify-center cursor-pointer"
                          >
                            <ChevronDown size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeProductFromCollection(p.id)}
                            className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* LIVE PREVIEW PORTLET */}
          <div className="admin-glass-surface p-3 sm:p-4 rounded-[12px] space-y-3">
            <h2 className="text-[16px] font-semibold text-[#1E293B] flex items-center gap-2 whitespace-nowrap">
              <Eye size={16} /> Prévia rápida na vitrine
            </h2>

            <div className="border border-slate-200/80 rounded-[12px] overflow-hidden bg-[#fffdfa] p-4 max-w-3xl mx-auto space-y-4">
              {editingCollection.banner ? (
                <div className="w-full h-28 bg-slate-100 rounded-[10px] overflow-hidden border border-slate-200/80">
                  <ImageWithFallback
                    src={editingCollection.banner}
                    alt="Banner Preview"
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                </div>
              ) : (
                <div className="w-full h-16 bg-slate-50 border border-dashed border-slate-200 rounded-[10px] flex items-center justify-center text-[12px] text-[#64748B]">
                  Sem banner adicionado
                </div>
              )}

              <div className="text-center space-y-1">
                <h3
                  className="text-[20px] font-serif tracking-wider uppercase font-medium"
                  style={{ color: editingCollection.color || "#6d5443" }}
                >
                  {editingCollection.name || "NOME DA COLEÇÃO"}
                </h3>
                <p className="text-[12px] text-[#64748B] max-w-md mx-auto">
                  {editingCollection.description || "Descrição curta e conceito da coleção."}
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {getSelectedProducts().length === 0 ? (
                  [1, 2, 3, 4].map((i) => (
                    <div
                      key={i}
                      className="aspect-square bg-slate-50 border border-slate-200/70 rounded-[10px] flex items-center justify-center text-[11px] text-[#64748B] text-center p-2"
                    >
                      Produto em breve
                    </div>
                  ))
                ) : (
                  getSelectedProducts().slice(0, 4).map((p) => (
                    <div
                      key={p.id}
                      className="bg-white border border-slate-200/80 rounded-[10px] p-2 flex flex-col gap-1.5"
                    >
                      <div className="aspect-square bg-slate-50 rounded-[8px] overflow-hidden border border-slate-100">
                        <ImageWithFallback
                          src={p.image}
                          alt={p.product_name}
                          className="w-full h-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                      <div>
                        <p className="text-[12px] font-semibold text-[#1E293B] truncate">
                          {p.product_name}
                        </p>
                        <p className="text-[11px] text-[#64748B] tabular-nums">
                          {formatCurrency(p.retail_price || 0)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Form Actions Footer */}
          <div className="admin-glass-surface p-3 rounded-[12px] flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIsFormOpen(false);
                setEditingCollection(null);
              }}
              className="admin-btn-secondary h-[38px] px-4 rounded-[10px] text-[13px] font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="admin-btn-primary h-[38px] px-5 rounded-[10px] text-[13px] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <Check size={15} /> {saving ? "Salvando..." : "Salvar coleção"}
            </button>
          </div>
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-300 w-full">
      {/* HEADER SECTION */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center text-[#0F2C59] shrink-0">
            <Layers size={20} strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1E293B] tracking-[-0.015em] leading-tight">
              Coleções de Produtos
            </h1>
            <p className="text-[12px] text-[#64748B] mt-0.5">
              Agrupamentos permanentes do catálogo da vitrine
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenNewForm}
          className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
        >
          <Plus size={16} /> Nova coleção
        </button>
      </div>

      {/* SEARCH BAR */}
      <div className="relative">
        <Search
          className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
          size={16}
        />
        <input
          type="text"
          placeholder="Pesquisar coleção por nome ou descrição..."
          className="admin-form-input !pl-9"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {/* COLLECTIONS LIST (CARDS) */}
      {loading ? (
        <div className="h-44 flex items-center justify-center">
          <div className="w-7 h-7 border-[3px] border-[#0F2C59] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filteredCollections.length === 0 ? (
        <div className="admin-glass-surface rounded-[12px] py-10 px-4 flex flex-col items-center justify-center text-center">
          <Layers size={28} className="text-[#94A3B8] mb-2" />
          <h3 className="text-[15px] font-semibold text-[#1E293B]">
            Nenhuma coleção encontrada
          </h3>
          <p className="text-[12px] text-[#64748B] max-w-sm mt-1">
            Crie sua primeira coleção permanente para agrupar e destacar seus produtos no catálogo.
          </p>
        </div>
      ) : (
        <div className="admin-grid-cards">
          {filteredCollections.map((col) => (
            <motion.div
              layout
              key={col.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="admin-glass-surface rounded-[12px] overflow-hidden hover:border-slate-300 transition-all flex flex-col group relative"
            >
              {/* Cover Image */}
              <div className="relative aspect-[16/10] bg-slate-50 overflow-hidden border-b border-slate-200/80">
                {col.image ? (
                  <ImageWithFallback
                    src={col.image}
                    alt={col.name}
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-[#94A3B8]">
                    <Layers size={26} strokeWidth={1.5} />
                  </div>
                )}
                <div
                  className="absolute bottom-0 left-0 right-0 h-1"
                  style={{ backgroundColor: col.color || "#cca062" }}
                />

                <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-0.5 bg-white/95 rounded-[8px] border border-slate-200/80">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      col.active ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                  <span className="text-[11px] font-semibold text-[#1E293B]">
                    {col.active ? "Ativa" : "Inativa"}
                  </span>
                </div>

                <div className="absolute top-2.5 right-2.5 px-2 py-0.5 bg-white/95 rounded-[8px] border border-slate-200/80 text-[11px] font-semibold text-[#1E293B] tabular-nums">
                  {(col.productIds || []).length} prods
                </div>
              </div>

              {/* Card Body */}
              <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-[14px] font-semibold text-[#1E293B] truncate">
                      {col.name}
                    </h4>
                    <span className="text-[11px] font-mono bg-slate-100 text-[#64748B] px-2 py-0.5 rounded-[6px] shrink-0">
                      Ordem: {col.order ?? 0}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#64748B] line-clamp-2 leading-relaxed">
                    {col.description || "Nenhuma descrição informada."}
                  </p>
                  <div className="flex items-center gap-1 text-[11px] text-[#64748B] pt-0.5">
                    <Calendar size={12} />
                    Criada em: {formatDate(col.createdAt)}
                  </div>
                </div>

                {/* Actions Grid */}
                <div className="grid grid-cols-5 gap-1.5 pt-2.5 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setViewingCollection(col);
                      setIsPreviewOpen(true);
                    }}
                    title="Visualizar prévia"
                    className="admin-btn-secondary h-[36px] rounded-[8px] text-[#64748B] hover:text-[#1E293B] flex items-center justify-center cursor-pointer"
                  >
                    <Eye size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenEditForm(col)}
                    title="Editar coleção"
                    className="admin-btn-secondary h-[36px] rounded-[8px] text-[#64748B] hover:text-[#1E293B] flex items-center justify-center cursor-pointer"
                  >
                    <Edit2 size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDuplicate(col)}
                    title="Duplicar coleção"
                    className="admin-btn-secondary h-[36px] rounded-[8px] text-[#64748B] hover:text-[#1E293B] flex items-center justify-center cursor-pointer"
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleArchive(col)}
                    title={col.active ? "Arquivar coleção" : "Ativar coleção"}
                    className="admin-btn-secondary h-[36px] rounded-[8px] text-[#64748B] hover:text-[#1E293B] flex items-center justify-center cursor-pointer"
                  >
                    <Archive size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(col.id)}
                    title="Excluir coleção"
                    className="h-[36px] bg-rose-50 border border-rose-200/70 rounded-[8px] text-rose-600 hover:bg-rose-100 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* VIEW / PREVIEW MODAL */}
      <AnimatePresence>
        {isPreviewOpen && viewingCollection && (
          <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-xs z-[120] flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ scale: 0.96, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.96, opacity: 0 }}
              className="bg-[#fffdfa] w-full max-w-4xl max-h-[90vh] rounded-[12px] overflow-hidden flex flex-col shadow-2xl relative border border-slate-200"
            >
              <div className="px-4 py-3 bg-white border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#0F2C59]">
                  <Layers size={15} /> Prévia oficial da vitrine
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setIsPreviewOpen(false);
                    setViewingCollection(null);
                  }}
                  className="admin-btn-secondary w-[38px] h-[38px] rounded-[10px] inline-flex items-center justify-center text-[#475569] cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 select-none">
                {viewingCollection.banner ? (
                  <div className="w-full aspect-[21/9] rounded-[12px] overflow-hidden border border-[#e8dcc8] relative bg-slate-100">
                    <ImageWithFallback
                      src={viewingCollection.banner}
                      alt={viewingCollection.name}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                ) : (
                  <div className="w-full aspect-[21/9] rounded-[12px] border border-dashed border-[#e8dcc8] flex flex-col items-center justify-center bg-[#faf8f5] text-center p-4 text-[#8E8E93]">
                    <Layers size={28} className="text-[#cca062]/60 mb-1.5" />
                    <p className="text-[13px] font-semibold text-[#cca062]">
                      Coleção sem banner customizado
                    </p>
                  </div>
                )}

                <div className="text-center space-y-2">
                  <h1
                    className="font-serif text-2xl sm:text-3xl uppercase tracking-wider font-normal"
                    style={{ color: viewingCollection.color || "#6d5443" }}
                  >
                    {viewingCollection.name}
                  </h1>
                  <p className="text-[12px] font-semibold uppercase tracking-widest text-[#cca062]">
                    Coleção Permanente
                  </p>
                  <p className="text-[13px] text-slate-600 max-w-lg mx-auto leading-relaxed">
                    {viewingCollection.description || "Esta coleção permanente agrupa itens costurados e criados à mão para encantar seu evento."}
                  </p>
                </div>

                <div className="space-y-3">
                  <h3 className="text-[14px] font-semibold text-[#cca062] border-b border-[#e8dcc8]/60 pb-2">
                    Produtos vinculados ({(viewingCollection.productIds || []).length})
                  </h3>

                  {getViewingProducts().length === 0 ? (
                    <div className="py-8 text-center text-[13px] text-slate-400">
                      Esta coleção não possui nenhum produto vinculado no momento.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      {getViewingProducts().map((prod) => (
                        <div
                          key={prod.id}
                          className="bg-white rounded-[12px] border border-[#e8dcc8]/60 overflow-hidden flex flex-col p-2.5 space-y-2"
                        >
                          <div className="aspect-square bg-slate-50 border border-[#e8dcc8]/30 rounded-[10px] overflow-hidden relative">
                            <ImageWithFallback
                              src={prod.image}
                              alt={prod.product_name}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                          <div>
                            <h5 className="font-serif text-[13px] text-[#6d5443] truncate">
                              {prod.product_name}
                            </h5>
                            <p className="text-[12px] font-semibold text-[#cca062] tabular-nums">
                              {formatCurrency(prod.retail_price || 0)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
});
