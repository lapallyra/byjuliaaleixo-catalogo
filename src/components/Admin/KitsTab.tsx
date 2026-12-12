import React, { useState, useEffect } from "react";
import { PackagePlus, Edit, Trash2, Plus, X, Search, CheckCircle2, ChevronDown, Layers } from "lucide-react";
import { Product, Insumo, CompanyId, CheckoutAddon } from "../../types";
import { addProduct, updateProduct, deleteProduct, getAddons } from "../../services/firebaseService";
import { ImageUpload } from "./ImageUpload";
import { uploadImage, compressImage } from "../../services/firebaseStorageService";
import { motion, AnimatePresence } from "motion/react";
import { formatCurrency } from "../../lib/currencyUtils";
import { matchesAtelierScope } from "../../services/atelierScopePolicy";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { appConfirm, appToast } from "../AppDialogProvider";

interface KitsTabProps {
  products: Product[];
  insumos: Insumo[];
  companyId?: CompanyId;
}

export const KitsTab: React.FC<KitsTabProps> = ({ products, insumos, companyId }) => {
  const orchestrator = useAdminOrchestrator();
  const [filterAtelier, setFilterAtelier] = useState<string>("all");
  const [addons, setAddons] = useState<CheckoutAddon[]>([]);
  const [selectedAtelierForKit, setSelectedAtelierForKit] = useState<CompanyId>("pallyra");
  const kits = products.filter(p => (filterAtelier === 'all' || matchesAtelierScope(p, filterAtelier as any, 'kits')) && p.isKit);
  const normalProducts = products.filter(p => !p.isKit && (filterAtelier === 'all' || matchesAtelierScope(p, filterAtelier as any, 'produtos')));
  const companyInsumos = insumos;

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  
  const [formData, setFormData] = useState<Partial<Product>>({
    product_name: "",
    description: "",
    image: "",
    isKit: true,
    kitType: "kit_pronto",
    kitItems: [],
    kitDiscountPercentage: 0,
    isVisible: true,
    isFeatured: false,
    category: "Kit",
    subcategory: "",
  });

  const [searchTerm, setSearchTerm] = useState("");
  const [itemTypeToAdd, setItemTypeToAdd] = useState<'product' | 'insumo' | 'addon'>('product');
  const [addingItem, setAddingItem] = useState(false);

  useEffect(() => {
    // fetch addons
    getAddons(selectedAtelierForKit).then(setAddons);
  }, [selectedAtelierForKit]);

  const handleSave = async () => {
    if (!formData.product_name || formData.product_name.length < 3) return orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: 'Nome do kit muito curto',
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: ((typeof window !== 'undefined' && (window as any).companyId) || 'company_1') as any,
      data: { success: true, title: 'Sucesso' }
    });
    if (!formData.image) return orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: 'É obrigatório adicionar uma foto ao kit',
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: ((typeof window !== 'undefined' && (window as any).companyId) || 'company_1') as any,
      data: { success: false, title: 'Aviso' }
    });
    if (!formData.kitItems || formData.kitItems.length === 0) return orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: 'Adicione itens ao kit',
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: ((typeof window !== 'undefined' && (window as any).companyId) || 'company_1') as any,
      data: { success: true, title: 'Sucesso' }
    });

    setSaving(true);
    try {
      const isEditing = !!formData.id;
      
      // Calculate final price automatically!
      const totalRawValue = formData.kitItems.reduce((acc, item) => {
        let val = 0;
        if (item.type === 'product') {
          const p = normalProducts.find(x => x.id === item.id);
          val = p ? p.current_price * item.quantity : 0;
        } else if (item.type === 'insumo') {
          const ins = companyInsumos.find(x => x.id === item.id);
          val = ins ? ins.unitValue * item.quantity : 0;
        } else if (item.type === 'addon') {
          const add = addons.find(x => x.id === item.id);
          val = add ? add.price * item.quantity : 0;
        }
        return acc + val;
      }, 0);

      const discount = (totalRawValue * (formData.kitDiscountPercentage || 0)) / 100;
      const finalPrice = totalRawValue - discount;

      const targetCompany = selectedAtelierForKit || (formData.companyId as CompanyId) || (formData as any)?.company || 'pallyra';

      const kitData = {
        ...formData,
        company: targetCompany,
        companyId: targetCompany,
        isKit: true,
        current_price: finalPrice,
        retail_price: finalPrice,
        original_price: totalRawValue,
        wholesale_price: finalPrice,
        wholesale_min_qty: 1,
        code: formData.code || `KIT-${Math.floor(Math.random() * 10000)}`
      } as any;

      if (isEditing) {
        await updateProduct(kitData.id, kitData);
      } else {
        await addProduct(kitData);
      }
      setIsModalOpen(false);
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: 'Erro ao salvar kit',
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: selectedAtelierForKit as any,
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (kit: Product) => {
    setFormData({ ...kit });
    setSelectedAtelierForKit((kit.companyId as CompanyId) || (kit.company as CompanyId) || 'pallyra');
    setIsModalOpen(true);
  };

  const openNew = () => {
    setSelectedAtelierForKit(filterAtelier !== 'all' ? (filterAtelier as CompanyId) : 'pallyra');
    setFormData({
      product_name: "",
      description: "",
      image: "",
      isKit: true,
      kitType: "kit_pronto",
      kitItems: [],
      kitDiscountPercentage: 0,
      isVisible: true,
      isFeatured: false,
      category: "Kit",
      subcategory: "",
    });
    setIsModalOpen(true);
  };

  const addItemToKit = (type: 'product' | 'insumo' | 'addon', id: string) => {
    const items = [...(formData.kitItems || [])];
    const existing = items.find(i => i.id === id && i.type === type);
    if (existing) {
      existing.quantity += 1;
    } else {
      items.push({ type, id, quantity: 1 });
    }
    setFormData({ ...formData, kitItems: items });
  };

  const updateItemQty = (type: 'product' | 'insumo' | 'addon', id: string, qty: number) => {
    if (qty <= 0) {
      setFormData({ ...formData, kitItems: formData.kitItems?.filter(i => !(i.id === id && i.type === type)) });
    } else {
      setFormData({
        ...formData,
        kitItems: formData.kitItems?.map(i => (i.id === id && i.type === type) ? { ...i, quantity: qty } : i)
      });
    }
  };

  const calcRawTotal = () => {
    return (formData.kitItems || []).reduce((acc, item) => {
      let val = 0;
      if (item.type === 'product') {
        const p = normalProducts.find(x => x.id === item.id);
        val = p ? p.current_price * item.quantity : 0;
      } else if (item.type === 'insumo') {
        const ins = companyInsumos.find(x => x.id === item.id);
        val = ins ? ins.unitValue * item.quantity : 0;
      } else if (item.type === 'addon') {
        const add = addons.find(x => x.id === item.id);
        val = add ? add.price * item.quantity : 0;
      }
      return acc + val;
    }, 0);
  };

  const currentRawTotal = calcRawTotal();
  const currentFinalTotal = currentRawTotal - ((currentRawTotal * (formData.kitDiscountPercentage || 0)) / 100);

  // Render Lists
  let listRender = [];
  if (itemTypeToAdd === 'product') listRender = normalProducts.filter(p => p.product_name.toLowerCase().includes(searchTerm.toLowerCase()));
  if (itemTypeToAdd === 'insumo') listRender = companyInsumos.filter(i => i.name.toLowerCase().includes(searchTerm.toLowerCase()));
  if (itemTypeToAdd === 'addon') listRender = addons.filter(a => a.name.toLowerCase().includes(searchTerm.toLowerCase()));

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title={formData.id ? "Editar Kit" : "Criar Novo Kit"}
        subtitle="Configure os itens e o desconto"
        breadcrumb={formData.id ? "Kits / Editar Kit" : "Kits / Novo Kit"}
        onBack={() => setIsModalOpen(false)}
        icon={<Layers size={18} />}
      >
        <div className="bg-white rounded-2xl border border-[#E5E5EA] shadow-sm overflow-hidden flex flex-col">
          <div className="p-4 sm:p-6 md:p-8 grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Left Column - Essentials */}
            <div className="space-y-6">
              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="text-[10px] font-medium uppercase text-slate-400 tracking-widest ml-1">Ateliê de Destino</label>
                  <select
                    value={selectedAtelierForKit}
                    onChange={(e) => setSelectedAtelierForKit(e.target.value as CompanyId)}
                    className="w-full bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl px-6 py-4 text-sm font-bold focus:border-[#1C1C1E] outline-none transition-all"
                  >
                    <option value="pallyra">La Pallyra</option>
                    <option value="guennita">Guennita</option>
                    <option value="mimada">Mimada</option>
                    <option value="tuttymimo">Tutty Mimo</option>
                    <option value="madrinha">Madrinha</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-medium uppercase text-slate-400 tracking-widest ml-1">Tipo de Kit</label>
                  <div className="p-3 bg-slate-100 rounded-xl text-xs font-bold text-slate-800 flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-600" />
                    Kit Pronto (Seleção de Produtos)
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-medium uppercase text-slate-400 tracking-widest ml-1">Foto Principal</label>
                  <ImageUpload
                    path={`kits/${selectedAtelierForKit}`}
                    currentUrl={formData.image || ""}
                    onUploadComplete={(url) => setFormData({ ...formData, image: url })}
                    onRemove={() => setFormData({ ...formData, image: "" })}
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-[10px] font-medium uppercase text-slate-400 tracking-widest ml-1">Nome do Kit</label>
                  <input
                    type="text"
                    value={formData.product_name}
                    onChange={(e) => setFormData({ ...formData, product_name: e.target.value })}
                    className="w-full bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl px-6 py-4 text-sm font-bold focus:border-[#1C1C1E] outline-none transition-all"
                    placeholder="Ex: Kit Maternidade Luxo"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-[10px] font-medium uppercase text-slate-400 tracking-widest ml-1">Descrição</label>
                  <textarea
                    rows={3}
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    className="w-full bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl px-6 py-4 text-sm font-medium focus:border-[#1C1C1E] outline-none transition-all resize-none"
                    placeholder="Detalhes completos..."
                  />
                </div>

                <div className="flex gap-4 items-center pl-1">
                  <label
                    onClick={() => setFormData({ ...formData, isVisible: !formData.isVisible })}
                    className="flex items-center gap-3 cursor-pointer"
                  >
                    <div className={`w-10 h-6 rounded-full p-1 transition-colors ${formData.isVisible ? 'bg-[#1C1C1E]' : 'bg-slate-300'}`}>
                      <div className={`w-4 h-4 rounded-full bg-white transition-transform ${formData.isVisible ? 'translate-x-4' : 'translate-x-0'}`} />
                    </div>
                    <span className="text-[10px] font-medium text-slate-600 tracking-normal">Kit Visível e Ativo no Catálogo</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Right Column - Items and Price Logic */}
            <div className="space-y-6">
              <div className="bg-[#F5F5F7] p-4 sm:p-6 border border-[#E5E5EA] rounded-2xl">
                <div className="flex justify-between items-center mb-4">
                  <h4 className="text-xs font-medium text-slate-800 tracking-normal">Itens do Kit</h4>
                  <button type="button" onClick={() => setAddingItem(!addingItem)} className="text-[10px] font-medium tracking-normal text-[#1C1C1E] hover:text-[#B48E4D] px-3 py-1 bg-white rounded-lg border border-[#E5E5EA] shadow-sm">
                    + Outros Itens
                  </button>
                </div>

                <div className="mb-4 space-y-2 bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
                  <label className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block">
                    Selecione um Produto Existente para Compor o Kit
                  </label>
                  <div className="flex gap-2">
                    <select
                      className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 outline-none"
                      onChange={(e) => {
                        const selectedId = e.target.value;
                        if (selectedId) {
                          addItemToKit('product', selectedId);
                          e.target.value = "";
                        }
                      }}
                    >
                      <option value="">Selecione um produto da lista...</option>
                      {normalProducts.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.product_name} - {formatCurrency(p.current_price || p.retail_price || 0)}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {addingItem && (
                  <div className="mb-6 bg-white p-4 rounded-xl border border-dashed border-[#1C1C1E]">
                    <div className="flex bg-slate-100 rounded-lg p-1 mb-4">
                      <button type="button" onClick={() => setItemTypeToAdd('product')} className={`flex-1 text-[9px] font-medium tracking-normal py-2 rounded-md ${itemTypeToAdd === 'product' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Produto</button>
                      <button type="button" onClick={() => setItemTypeToAdd('insumo')} className={`flex-1 text-[9px] font-medium tracking-normal py-2 rounded-md ${itemTypeToAdd === 'insumo' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Insumo</button>
                      <button type="button" onClick={() => setItemTypeToAdd('addon')} className={`flex-1 text-[9px] font-medium tracking-normal py-2 rounded-md ${itemTypeToAdd === 'addon' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>Adicional</button>
                    </div>
                    <div className="relative mb-3">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input type="text" placeholder="Pesquisar..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full bg-slate-50 text-xs py-2 pl-9 pr-3 outline-none rounded-lg border border-slate-200" />
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1 custom-scrollbar pr-1">
                      {listRender.slice(0, 20).map((l: any) => (
                        <div key={l.id} className="flex justify-between items-center bg-slate-50 px-3 py-2 rounded-lg border border-slate-100">
                          <div className="truncate pr-2">
                            <p className="text-[10px] font-bold text-slate-800 truncate">{l.product_name || l.name}</p>
                            <p className="text-[9px] font-medium text-[#1C1C1E]">{formatCurrency(l.current_price || l.unitValue || l.price || 0)}</p>
                          </div>
                          <button type="button" onClick={() => addItemToKit(itemTypeToAdd, l.id)} className="w-6 h-6 rounded bg-[#1C1C1E] text-white flex items-center justify-center hover:bg-[#B48E4D] shrink-0">
                            <Plus size={12} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {formData.kitItems?.map((item, idx) => {
                    let name = "Desconhecido"; let price = 0;
                    if (item.type === 'product') { const p = normalProducts.find(x => x.id === item.id); name = p?.product_name || 'Produto Excluído'; price = p?.current_price || 0; }
                    if (item.type === 'insumo') { const p = companyInsumos.find(x => x.id === item.id); name = p?.name || 'Insumo Excluído'; price = p?.unitValue || 0; }
                    if (item.type === 'addon') { const p = addons.find(x => x.id === item.id); name = p?.name || 'Adicional Excluído'; price = p?.price || 0; }

                    return (
                      <div key={`${item.id}-${idx}`} className="flex items-center gap-3 bg-white p-3 rounded-xl border border-slate-100">
                        <div className="flex-1 min-w-0">
                          <p className="text-[10px] font-bold text-slate-800 truncate">{name}</p>
                          <div className="flex items-center gap-2">
                            <p className="text-[9px] font-medium uppercase text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">{item.type}</p>
                            <p className="text-[9px] font-medium text-[#1C1C1E]">{formatCurrency(price)} x {item.quantity}</p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 bg-slate-50 rounded-lg p-1 border border-slate-200">
                          <button type="button" onClick={() => updateItemQty(item.type, item.id, item.quantity - 1)} className="w-5 h-5 flex items-center justify-center text-slate-500 hover:text-slate-900">-</button>
                          <span className="text-[10px] font-medium w-3 text-center">{item.quantity}</span>
                          <button type="button" onClick={() => updateItemQty(item.type, item.id, item.quantity + 1)} className="w-5 h-5 flex items-center justify-center text-slate-500 hover:text-slate-900">+</button>
                        </div>
                      </div>
                    );
                  })}
                  {formData.kitItems?.length === 0 && (
                    <div className="text-center py-6 border border-dashed border-slate-200 rounded-xl bg-white">
                      <p className="text-[10px] font-medium text-slate-400 tracking-normal">Lista de Itens Vazia</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-slate-900 p-6 rounded-2xl text-white shadow-xl">
                <h4 className="text-[9px] font-medium text-slate-400 tracking-normal mb-4 flex items-center gap-2">
                  <CheckCircle2 size={12} className="text-emerald-400" /> Precificação Automática
                </h4>

                <div className="flex justify-between items-center mb-3">
                  <span className="text-[10px] uppercase font-bold tracking-widest">Custo Total (Componentes)</span>
                  <span className="font-mono text-sm">{formatCurrency(currentRawTotal)}</span>
                </div>

                <div className="flex items-center justify-between mb-4 pb-4 border-b border-white/10">
                  <span className="text-[10px] uppercase font-bold tracking-widest text-white/80">Desconto Concedido (%)</span>
                  <div className="w-24">
                    <input
                      type="number"
                      min="0" max="100"
                      value={formData.kitDiscountPercentage}
                      onChange={e => setFormData({ ...formData, kitDiscountPercentage: Number(e.target.value) })}
                      className="w-full bg-white/10 border border-white/20 rounded-lg text-right px-3 py-2 text-sm outline-none focus:border-white"
                    />
                  </div>
                </div>

                <div className="space-y-2 mb-4 pt-2 border-b border-white/10 pb-4">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-slate-400">Lucro Bruto</span>
                    <span className={currentFinalTotal - currentRawTotal >= 0 ? "text-emerald-400" : "text-rose-400"}>
                      {formatCurrency(currentFinalTotal - currentRawTotal)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[10px]">
                    <span className="text-slate-400">Margem</span>
                    <span className={currentFinalTotal - currentRawTotal >= 0 ? "text-emerald-400" : "text-rose-400"}>
                      {currentFinalTotal > 0 ? ((currentFinalTotal - currentRawTotal) / currentFinalTotal * 100).toFixed(1) : "0.0"}%
                    </span>
                  </div>
                </div>

                {currentFinalTotal < currentRawTotal && (
                  <div className="bg-rose-900/40 text-rose-200 text-[9px] font-bold p-3 rounded-lg border border-rose-500/30 mb-4 text-center">
                    ⚠️ PREÇO ABAIXO DO CUSTO: O Kit gerará prejuízo.
                  </div>
                )}

                <div className="flex justify-between items-center pt-2">
                  <div className="space-y-1">
                    <p className="text-[9px] uppercase font-medium tracking-widest text-slate-300">Preço Sugerido / Venda</p>
                  </div>
                  <span className="text-3xl font-medium tracking-tighter text-white">{formatCurrency(currentFinalTotal)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="p-4 sm:p-6 md:p-8 border-t border-[#E5E5EA] bg-slate-50/50 flex flex-wrap justify-end gap-4 shrink-0">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-6 py-4 text-[10px] font-medium tracking-normal text-slate-500 hover:text-slate-900 transition-colors"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="bg-[#0F2C59] text-white px-10 py-4 rounded-2xl text-[10px] font-medium tracking-normal shadow-xl hover:bg-[#091d3d] active:scale-95 transition-all disabled:opacity-50"
            >
              {saving ? "Salvando..." : "Salvar Kit"}
            </button>
          </div>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in">
      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-2xl border border-[#E5E5EA]">
        <div>
          <h2 className="text-xl font-medium text-slate-800 uppercase tracking-tighter flex items-center gap-3">
            <Layers className="text-[#1C1C1E]" /> Gestão de Kits
          </h2>
          <p className="text-[10px] tracking-normal text-[#8E8E93] font-bold mt-1">
            Crie kits promocionais com estoque dinâmico
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 px-3 py-2 rounded-2xl">
            <span className="text-[10px] font-bold text-slate-500 uppercase">Ateliê:</span>
            <select
              value={filterAtelier}
              onChange={(e) => setFilterAtelier(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
            >
              <option value="all">Todos os Ateliês</option>
              <option value="pallyra">La Pallyra</option>
              <option value="guennita">Guennita</option>
              <option value="mimada">Mimada</option>
              <option value="tuttymimo">Tutty Mimo</option>
              <option value="madrinha">Madrinha</option>
            </select>
          </div>
          <button
            onClick={openNew}
            className="flex items-center gap-2 bg-[#1C1C1E] text-white px-6 py-2.5 rounded-2xl text-[10px] font-medium tracking-normal shadow-xl hover:scale-[1.02] active:scale-95 transition-all"
          >
            <Plus size={16} /> Novo Kit
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {kits.map(kit => (
          <div key={kit.id} className="bg-white p-6 rounded-2xl border border-[#E5E5EA] shadow-sm relative group overflow-hidden">
             {kit.kitType === 'monte_seu_kit' && (
               <div className="absolute top-4 left-4 bg-emerald-100 text-emerald-800 text-[8px] px-2 py-1 rounded-full font-medium tracking-normal z-10 shadow-sm border border-emerald-200">
                 Monte seu Kit
               </div>
             )}
             {kit.kitType === 'kit_pronto' && (
               <div className="absolute top-4 left-4 bg-indigo-100 text-indigo-800 text-[8px] px-2 py-1 rounded-full font-medium tracking-normal z-10 shadow-sm border border-indigo-200">
                 Kit Pronto
               </div>
             )}
            <div className="aspect-square mb-4 rounded-xl overflow-hidden relative border border-[#E5E5EA] group-hover:shadow-md transition-shadow">
               <img src={kit.image} className="w-full h-full object-cover" alt="Kit" />
            </div>
            <div>
              <h3 className="font-bold text-slate-800 text-sm uppercase mb-1 truncate">{kit.product_name}</h3>
              <div className="flex gap-2 items-center mb-4">
                 <span className="text-xl font-medium text-[#1C1C1E]">{formatCurrency(kit.current_price)}</span>
                 {kit.kitDiscountPercentage ? <span className="text-[10px] text-slate-400 font-bold bg-slate-100 px-2 py-1 rounded-full line-through">{formatCurrency(kit.original_price)}</span> : null}
              </div>
              <div className="text-[10px] uppercase font-medium text-slate-500 bg-slate-100 p-2 rounded-lg text-center">
                 Estoque: {Math.min(...(kit.kitItems?.map(item => {
                     if (item.type === 'product') {
                         const p = normalProducts.find(x => x.id === item.id);
                         return p ? Math.floor((p.stock || 0) / item.quantity) : 0;
                     }
                     if (item.type === 'insumo') {
                         const i = companyInsumos.find(x => x.id === item.id);
                         return i ? Math.floor((i.quantity || 0) / item.quantity) : 0;
                     }
                     return 999;
                 }) || [0]))} unid.
              </div>
            </div>
            <div className="flex gap-2 mt-4 pt-4 border-t border-[#E5E5EA]">
               <button onClick={() => handleEdit(kit)} className="flex-1 bg-slate-50 text-slate-600 hover:bg-[#F5F5F7] border border-[#E5E5EA] hover:text-[#1C1C1E] py-2 rounded-xl text-[10px] uppercase font-medium tracking-widest transition-all">
                  Editar Kit
               </button>
               <button onClick={() => {
                 setFormData({ ...kit, id: undefined, product_name: `${kit.product_name} (Cópia)` });
                 setIsModalOpen(true);
               }} className="p-2 border border-[#E5E5EA] rounded-xl text-slate-500 hover:bg-slate-50 hover:text-[#1C1C1E] transition-colors">
                  <Layers size={16} />
               </button>
               <button
                 type="button"
                 onClick={async () => {
                 if (await appConfirm({ title: "Excluir kit", message: "Tem certeza que deseja deletar este kit?", danger: true, confirmText: "Excluir" })) {
                   await deleteProduct(kit.id);
                   appToast("Kit excluído com sucesso.", "success");
                 }
               }} className="p-2 border border-rose-100 rounded-xl text-rose-300 hover:bg-rose-50 hover:text-rose-500 transition-colors">
                  <Trash2 size={16} />
               </button>
            </div>
          </div>
        ))}
        {kits.length === 0 && (
          <div className="col-span-full py-20 flex flex-col items-center justify-center text-center bg-white rounded-2xl border border-dashed border-[#E5E5EA]">
             <PackagePlus size={48} className="text-[#E5D5C5] mb-4" />
             <p className="text-slate-500 font-medium text-sm tracking-normal">Nenhum kit criado</p>
             <p className="text-[10px] text-slate-400 tracking-normal mt-2 max-w-sm">Crie kits para oferecer combinações de produtos com desconto aos seus clientes.</p>
          </div>
        )}
      </div>

    </div>
  );
};
