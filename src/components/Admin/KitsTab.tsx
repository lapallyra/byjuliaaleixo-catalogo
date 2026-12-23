import React, { useState, useEffect } from "react";
import { PackagePlus, Edit, Trash2, Plus, X, Search, CheckCircle2, ChevronDown, Layers } from "lucide-react";
import { Product, Insumo, CompanyId, CheckoutAddon } from "../../types";
import { addProduct, updateProduct, deleteProduct, getAddons } from "../../services/firebaseService";
import { ImageUpload } from "./ImageUpload";
import { uploadImage, compressImage } from "../../services/firebaseStorageService";
import { motion, AnimatePresence } from "motion/react";
import { formatCurrency } from "../../lib/currencyUtils";
import { OFFICIAL_COMPANY_ID, preserveOrDefaultCompanyId } from "../../config/company";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";
import { appConfirm, appToast } from "../AppDialogProvider";
import { NumericInput } from "../ui/NumericInput";

interface KitsTabProps {
  products: Product[];
  insumos: Insumo[];
  companyId?: CompanyId;
}

export const KitsTab: React.FC<KitsTabProps> = ({ products, insumos }) => {
  const orchestrator = useAdminOrchestrator();
  const [addons, setAddons] = useState<CheckoutAddon[]>([]);
  const kits = products.filter(p => p.isKit);
  const normalProducts = products.filter(p => !p.isKit);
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
    getAddons(OFFICIAL_COMPANY_ID).then(setAddons);
  }, []);

  const handleSave = async () => {
    if (!formData.product_name || formData.product_name.trim().length < 3) {
      focusFirstFormError(document.getElementById("kit-form-root"), "#kit-name-input");
      return orchestrator.dispatchEvent({
        type: 'FEEDBACK',
        message: 'Nome do kit muito curto (mínimo 3 caracteres).',
        priority: 'HIGH',
        customerName: '',
        productName: '',
        companyId: OFFICIAL_COMPANY_ID,
        data: { success: false, title: 'Aviso' }
      });
    }
    if (!formData.image) return orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: 'É obrigatório adicionar uma foto ao kit',
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Aviso' }
    });
    if (!formData.kitItems || formData.kitItems.length === 0) return orchestrator.dispatchEvent({
      type: 'FEEDBACK',
      message: 'Adicione itens ao kit',
      priority: 'HIGH',
      customerName: '',
      productName: '',
      companyId: OFFICIAL_COMPANY_ID,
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

      const targetCompany = isEditing
        ? preserveOrDefaultCompanyId(formData.companyId || (formData as any)?.company)
        : OFFICIAL_COMPANY_ID;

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
      companyId: OFFICIAL_COMPANY_ID,
      data: { success: false, title: 'Erro' }
    });
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (kit: Product) => {
    setFormData({ ...kit });
    setIsModalOpen(true);
  };

  const openNew = () => {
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
  if (itemTypeToAdd === 'product') listRender = normalProducts.filter(p => String(p?.product_name || "").toLowerCase().includes(searchTerm.toLowerCase()));
  if (itemTypeToAdd === 'insumo') listRender = companyInsumos.filter(i => String(i?.name || "").toLowerCase().includes(searchTerm.toLowerCase()));
  if (itemTypeToAdd === 'addon') listRender = addons.filter(a => String(a?.name || "").toLowerCase().includes(searchTerm.toLowerCase()));

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title={formData.id ? "Editar kit" : "Novo kit"}
        onBack={() => setIsModalOpen(false)}
        icon={<Layers size={18} strokeWidth={1.75} />}
      >
        <div id="kit-form-root" className="w-full flex flex-col">
          {/* 1. Identificação do Kit */}
          <AdminFormSection
            title="Identificação do kit"
            icon={<Layers size={16} strokeWidth={1.75} />}
            tint="rose"
          >
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <div className="lg:col-span-4">
                <label className="admin-form-label">Foto principal</label>
                <ImageUpload
                  path={`kits/${OFFICIAL_COMPANY_ID}`}
                  currentUrl={formData.image || ""}
                  onUploadComplete={(url) => setFormData({ ...formData, image: url })}
                  onRemove={() => setFormData({ ...formData, image: "" })}
                />
              </div>

              <div className="lg:col-span-8 space-y-3.5">
                <div>
                  <label htmlFor="kit-name-input" className="admin-form-label">
                    Nome do kit <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="kit-name-input"
                    type="text"
                    required
                    value={formData.product_name}
                    onChange={(e) =>
                      setFormData({ ...formData, product_name: e.target.value })
                    }
                    className="admin-form-input"
                    placeholder="Ex: Kit Maternidade Luxo"
                  />
                </div>

                <div>
                  <label htmlFor="kit-desc-input" className="admin-form-label">
                    Descrição
                  </label>
                  <textarea
                    id="kit-desc-input"
                    rows={3}
                    value={formData.description}
                    onChange={(e) =>
                      setFormData({ ...formData, description: e.target.value })
                    }
                    className="admin-form-textarea"
                    placeholder="Detalhes completos do kit..."
                  />
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setFormData({ ...formData, isVisible: !formData.isVisible })
                    }
                    className="h-[42px] px-3.5 rounded-[12px] border border-slate-200/85 bg-white inline-flex items-center gap-3 cursor-pointer hover:border-pink-200 transition-colors"
                  >
                    <span
                      className={`w-10 h-5 rounded-full relative transition-colors ${
                        formData.isVisible ? "bg-emerald-500" : "bg-slate-300"
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 w-4 h-4 rounded-full bg-white shadow-xs transition-all ${
                          formData.isVisible ? "left-5" : "left-0.5"
                        }`}
                      />
                    </span>
                    <span className="text-[13px] font-medium text-[#1E293B]">
                      Kit visível e ativo no catálogo
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </AdminFormSection>

          {/* 2. Composição e Itens do Kit */}
          <AdminFormSection
            title={`Itens do kit (${formData.kitItems?.length || 0})`}
            icon={<PackagePlus size={16} strokeWidth={1.75} />}
            tint="lilac"
            rightSlot={
              <button
                type="button"
                onClick={() => setAddingItem(!addingItem)}
                className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium text-[#1E293B] cursor-pointer"
              >
                {addingItem ? "Ocultar busca avançada" : "+ Insumos / Adicionais"}
              </button>
            }
          >
            <div className="space-y-3">
              <div>
                <label htmlFor="kit-select-product" className="admin-form-label">
                  Adicionar produto existente ao kit
                </label>
                <select
                  id="kit-select-product"
                  className="admin-form-select"
                  onChange={(e) => {
                    const selectedId = e.target.value;
                    if (selectedId) {
                      addItemToKit("product", selectedId);
                      e.target.value = "";
                    }
                  }}
                >
                  <option value="">+ Selecione um produto da lista...</option>
                  {normalProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.product_name} — {formatCurrency(p.current_price || p.retail_price || 0)}
                    </option>
                  ))}
                </select>
              </div>

              {addingItem && (
                <div className="p-3 sm:p-4 rounded-[12px] border border-slate-200/85 bg-slate-50/50 space-y-3">
                  <div className="grid grid-cols-3 gap-2">
                    {(["product", "insumo", "addon"] as const).map((typeKey) => (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => setItemTypeToAdd(typeKey)}
                        className={`h-[38px] rounded-[10px] text-[13px] font-medium border cursor-pointer transition-colors ${
                          itemTypeToAdd === typeKey
                            ? "admin-wizard-option-active"
                            : "bg-white border-slate-200/80 text-[#64748B]"
                        }`}
                      >
                        {typeKey === "product"
                          ? "Produto"
                          : typeKey === "insumo"
                          ? "Insumo"
                          : "Adicional"}
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    <Search
                      size={15}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                    />
                    <input
                      type="text"
                      placeholder="Pesquisar item..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="admin-form-input !pl-10"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {listRender.slice(0, 18).map((l: any) => (
                      <div
                        key={l.id}
                        className="flex justify-between items-center bg-white px-3 py-2.5 rounded-[10px] border border-slate-200/80 gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#1E293B] truncate">
                            {l.product_name || l.name}
                          </p>
                          <p className="text-[12px] text-[#64748B] tabular-nums">
                            {formatCurrency(l.current_price || l.unitValue || l.price || 0)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addItemToKit(itemTypeToAdd, l.id)}
                          className="w-8 h-8 rounded-[8px] admin-btn-secondary flex items-center justify-center text-[#DB2777] shrink-0 cursor-pointer"
                        >
                          <Plus size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {formData.kitItems && formData.kitItems.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {formData.kitItems.map((item, idx) => {
                    let name = "Desconhecido";
                    let price = 0;
                    if (item.type === "product") {
                      const p = normalProducts.find((x) => x.id === item.id);
                      name = p?.product_name || "Produto excluído";
                      price = p?.current_price || 0;
                    }
                    if (item.type === "insumo") {
                      const p = companyInsumos.find((x) => x.id === item.id);
                      name = p?.name || "Insumo excluído";
                      price = p?.unitValue || 0;
                    }
                    if (item.type === "addon") {
                      const p = addons.find((x) => x.id === item.id);
                      name = p?.name || "Adicional excluído";
                      price = p?.price || 0;
                    }

                    return (
                      <div
                        key={`${item.id}-${idx}`}
                        className="flex items-center justify-between gap-3 bg-white p-3 rounded-[12px] border border-slate-200/80"
                      >
                        <div className="min-w-0">
                          <p className="text-[14px] font-medium text-[#1E293B] truncate">
                            {name}
                          </p>
                          <p className="text-[12px] text-[#64748B] tabular-nums">
                            {item.type} · {formatCurrency(price)} × {item.quantity}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 bg-slate-50 rounded-[10px] p-1 border border-slate-200/80 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              updateItemQty(item.type, item.id, item.quantity - 1)
                            }
                            className="w-7 h-7 flex items-center justify-center text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                          >
                            -
                          </button>
                          <span className="text-[13px] font-semibold w-5 text-center tabular-nums">
                            {item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateItemQty(item.type, item.id, item.quantity + 1)
                            }
                            className="w-7 h-7 flex items-center justify-center text-[#64748B] hover:text-[#1E293B] cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-6 border border-dashed border-slate-200/90 rounded-[12px] bg-slate-50/40 text-[13px] text-[#64748B]">
                  Nenhum item adicionado ao kit.
                </div>
              )}
            </div>
          </AdminFormSection>

          {/* 3. Precificação Automática */}
          <AdminFormSection
            title="Precificação automática"
            icon={<CheckCircle2 size={16} strokeWidth={1.75} />}
            tint="sky"
          >
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5 items-end">
              <div>
                <label htmlFor="kit-discount" className="admin-form-label">
                  Desconto concedido (%)
                </label>
                <NumericInput
                  id="kit-discount"
                  min="0"
                  max="100"
                  value={formData.kitDiscountPercentage}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      kitDiscountPercentage: Number(e.target.value),
                    })
                  }
                  className="admin-form-input tabular-nums"
                />
              </div>

              <div>
                <span className="admin-form-label">Custo total (itens)</span>
                <div className="h-[42px] px-3.5 rounded-[12px] border border-slate-200/80 bg-slate-50/70 flex items-center text-[15px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(currentRawTotal)}
                </div>
              </div>

              <div>
                <span className="admin-form-label">Lucro / Margem</span>
                <div className="h-[42px] px-3.5 rounded-[12px] border border-slate-200/80 bg-slate-50/70 flex items-center justify-between text-[14px] font-semibold tabular-nums">
                  <span
                    className={
                      currentFinalTotal - currentRawTotal >= 0
                        ? "text-emerald-600"
                        : "text-rose-600"
                    }
                  >
                    {formatCurrency(currentFinalTotal - currentRawTotal)}
                  </span>
                  <span className="text-[12px] text-[#64748B]">
                    {currentFinalTotal > 0
                      ? (
                          ((currentFinalTotal - currentRawTotal) / currentFinalTotal) *
                          100
                        ).toFixed(1)
                      : "0.0"}
                    %
                  </span>
                </div>
              </div>

              <div>
                <span className="admin-form-label">Preço sugerido / venda</span>
                <div className="h-[42px] px-3.5 rounded-[12px] border border-pink-200/80 bg-pink-50/50 flex items-center text-[16px] font-semibold text-[#1E293B] tabular-nums">
                  {formatCurrency(currentFinalTotal)}
                </div>
              </div>
            </div>

            {currentFinalTotal < currentRawTotal && (
              <div className="mt-3 px-3.5 py-2.5 rounded-[12px] bg-rose-50 border border-rose-200/80 text-[13px] font-medium text-rose-700">
                Atenção: preço abaixo da soma dos componentes — o kit gerará prejuízo.
              </div>
            )}
          </AdminFormSection>

          <AdminFormActions
            onCancel={() => setIsModalOpen(false)}
            cancelLabel="Cancelar"
            submitLabel="Salvar kit"
            savingLabel="Salvando..."
            isSaving={saving}
            submitType="button"
            onSubmitClick={handleSave}
          />
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in w-full">
      <header className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-[38px] h-[38px] rounded-[10px] flex items-center justify-center text-[#0F2C59] shrink-0">
            <Layers size={16} strokeWidth={1.85} />
          </div>
          <div className="min-w-0">
            <h1 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#1E293B] tracking-[-0.015em] leading-tight">
              Gestão de Kits
            </h1>
            <p className="text-[12px] text-[#64748B] mt-0.5">
              Crie kits promocionais com estoque dinâmico
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium whitespace-nowrap inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
        >
          <Plus size={16} /> Novo kit
        </button>
      </header>

      <div className="admin-grid-cards">
        {kits.map(kit => (
          <div key={kit.id} className="admin-glass-surface p-3 sm:p-4 rounded-[12px] relative group overflow-hidden flex flex-col justify-between gap-3">
            <div>
              {kit.kitType === 'monte_seu_kit' && (
                <div className="absolute top-2.5 left-2.5 bg-emerald-50 text-emerald-700 text-[11px] px-2 py-0.5 rounded-[8px] font-semibold z-10 border border-emerald-200/80">
                  Monte seu Kit
                </div>
              )}
              {kit.kitType === 'kit_pronto' && (
                <div className="absolute top-2.5 left-2.5 bg-indigo-50 text-indigo-700 text-[11px] px-2 py-0.5 rounded-[8px] font-semibold z-10 border border-indigo-200/80">
                  Kit Pronto
                </div>
              )}
              <div className="aspect-[4/3] mb-3 rounded-[10px] overflow-hidden relative border border-slate-200/80 bg-slate-50">
                <img src={kit.image} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" alt={kit.product_name || "Kit"} />
              </div>
              <h3 className="font-semibold text-[#1E293B] text-[14px] mb-1 truncate">{kit.product_name}</h3>
              <div className="flex gap-2 items-center mb-2.5 tabular-nums">
                <span className="text-[16px] font-semibold text-[#0F2C59]">{formatCurrency(kit.current_price)}</span>
                {kit.kitDiscountPercentage ? <span className="text-[12px] text-[#64748B] bg-slate-100 px-2 py-0.5 rounded-[8px] line-through">{formatCurrency(kit.original_price)}</span> : null}
              </div>
              <div className="text-[12px] font-medium text-[#64748B] bg-slate-50 border border-slate-200/70 px-2.5 py-1.5 rounded-[10px] text-center tabular-nums">
                Estoque disponível: {Math.min(...(kit.kitItems?.map(item => {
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
            <div className="flex gap-2 pt-2.5 border-t border-slate-100">
              <button type="button" onClick={() => handleEdit(kit)} className="flex-1 admin-btn-secondary h-[38px] rounded-[10px] text-[13px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer">
                <Edit size={16} /> Editar
              </button>
              <button
                type="button"
                onClick={() => {
                  setFormData({ ...kit, id: undefined, product_name: `${kit.product_name} (Cópia)` });
                  setIsModalOpen(true);
                }}
                title="Duplicar kit"
                className="w-[38px] h-[38px] admin-btn-secondary rounded-[10px] inline-flex items-center justify-center text-[#64748B] cursor-pointer"
              >
                <Layers size={15} />
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (await appConfirm({ title: "Excluir kit", message: "Tem certeza que deseja deletar este kit?", danger: true, confirmText: "Excluir" })) {
                    await deleteProduct(kit.id);
                    appToast("Kit excluído com sucesso.", "success");
                  }
                }}
                title="Excluir kit"
                className="w-[38px] h-[38px] border border-rose-200/70 bg-rose-50 rounded-[10px] text-rose-600 hover:bg-rose-100 inline-flex items-center justify-center transition-colors cursor-pointer"
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        ))}
        {kits.length === 0 && (
          <div className="col-span-full admin-glass-surface py-10 px-4 flex flex-col items-center justify-center text-center rounded-[12px] border-dashed">
            <PackagePlus size={28} className="text-[#94A3B8] mb-2" />
            <p className="text-[#1E293B] font-semibold text-[15px]">Nenhum kit criado</p>
            <p className="text-[12px] text-[#64748B] mt-1 max-w-sm">Crie kits para oferecer combinações de produtos com desconto aos seus clientes.</p>
          </div>
        )}
      </div>

    </div>
  );
};
