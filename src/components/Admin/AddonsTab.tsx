import React, { useState, useEffect, useMemo } from "react";
import {
  Sparkles,
  Plus,
  Search,
  Trash2,
  Edit2,
  Package,
  Wrench,
  Link2,
} from "lucide-react";
import { motion } from "motion/react";
import { CompanyId, CheckoutAddon, Product, Insumo, AddonChargeMode } from "../../types";
import {
  subscribeToAddons,
  saveAddon,
  deleteAddon,
} from "../../services/firebaseService";
import {
  normalizeAddonSourceType,
  normalizeAddonChargeMode,
  getAddonChargeModeLabel,
} from "../../utils/addons";
import { ImageUpload } from "./ImageUpload";
import { formatCurrency } from "../../lib/currencyUtils";
import {
  AdminFormPageShell,
  AdminFormSection,
  AdminFormActions,
  focusFirstFormError,
} from "./AdminFormPageShell";

import { useAdminOrchestrator } from "../AdminOrchestratorSystem";
import { appConfirm, appToast } from "../AppDialogProvider";

type AddonFilter = "all" | "stock" | "service" | "active" | "inactive";

interface AddonsTabProps {
  companyId?: CompanyId;
  products?: Product[];
  insumos?: Insumo[];
}

export const AddonsTab: React.FC<AddonsTabProps> = React.memo(({ products = [], insumos = [] }) => {
  const orchestrator = useAdminOrchestrator();
  const [addons, setAddons] = useState<CheckoutAddon[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<AddonFilter>("all");
  const [editingAddon, setEditingAddon] =
    useState<Partial<CheckoutAddon> | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const unsub = subscribeToAddons((data) => {
      setAddons(data as CheckoutAddon[]);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const linkedProductCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of products) {
      const ids = Array.isArray(product?.availableAddonIds) ? product.availableAddonIds : [];
      for (const id of ids) {
        if (!id) continue;
        counts.set(id, (counts.get(id) || 0) + 1);
      }
    }
    return counts;
  }, [products]);

  const insumosMap = useMemo(() => {
    const map = new Map<string, Insumo>();
    for (const item of insumos) {
      if (item?.id) map.set(item.id, item);
    }
    return map;
  }, [insumos]);

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formEl = e.currentTarget;
    if (!editingAddon?.name?.trim()) {
      appToast("Informe o nome do adicional.", "warning");
      focusFirstFormError(formEl, '[data-field="addon-name"]');
      return;
    }
    if (
      editingAddon?.price === undefined ||
      editingAddon?.price === null ||
      Number.isNaN(editingAddon.price) ||
      editingAddon.price <= 0
    ) {
      appToast("Informe um valor de venda maior que zero.", "warning");
      focusFirstFormError(formEl, '[data-field="addon-price"]');
      return;
    }
    setSaving(true);
    try {
      const sourceType = normalizeAddonSourceType(editingAddon);
      const chargeMode = normalizeAddonChargeMode(editingAddon.chargeMode);
      await saveAddon({
        ...editingAddon,
        name: editingAddon.name.trim(),
        description: (editingAddon.description || "").trim(),
        price: Number(editingAddon.price),
        sourceType,
        chargeMode,
        companyId: editingAddon.id ? (editingAddon.companyId || "madrinha") : "madrinha",
        active: editingAddon.active ?? true,
      });
      setIsModalOpen(false);
      setEditingAddon(null);
      appToast(
        sourceType === "stock"
          ? "Adicional atualizado e sincronizado com o Estoque!"
          : "Serviço adicional salvo com sucesso!",
        "success"
      );
    } catch (err) {
      console.error(err);
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao salvar adicional",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: "madrinha",
        data: { success: false, title: "Erro" },
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteOrPause = async (addon: CheckoutAddon) => {
    const sourceType = normalizeAddonSourceType(addon);
    const linkedCount = linkedProductCountMap.get(addon.id) || 0;

    if (sourceType === "stock") {
      const confirmed = await appConfirm({
        title: addon.active ? "Pausar Adicional de Estoque?" : "Reativar Adicional de Estoque?",
        message: addon.active
          ? "Este adicional vem do Estoque. Pausá-lo irá desativar a opção \"Disponível como adicional?\" no cadastro do insumo/componente, preservando o estoque e os pedidos antigos."
          : "Reativar este adicional irá disponibilizá-lo novamente no Estoque e nos produtos vinculados.",
        confirmLabel: addon.active ? "Pausar" : "Reativar",
        destructive: addon.active,
      });
      if (!confirmed) return;
      try {
        await saveAddon({ ...addon, active: !addon.active, sourceType: "stock" });
        appToast(
          addon.active ? "Adicional pausado e sincronizado com o Estoque." : "Adicional reativado!",
          "success"
        );
      } catch {
        appToast("Erro ao atualizar status do adicional.", "error");
      }
      return;
    }

    const warningExtra =
      linkedCount > 0
        ? ` Ele está vinculado a ${linkedCount} ${linkedCount === 1 ? "produto" : "produtos"}. Considere apenas pausá-lo se quiser preservar o histórico de configuração.`
        : "";

    const confirmed = await appConfirm({
      title: "Excluir Serviço Adicional?",
      message: `Deseja realmente excluir "${addon.name}"?${warningExtra} Pedidos antigos permanecerão preservados.`,
      confirmLabel: "Sim, Excluir",
      destructive: true,
    });
    if (!confirmed) return;
    try {
      await deleteAddon(addon.id);
      appToast("Adicional excluído com sucesso!", "success");
    } catch {
      orchestrator.dispatchEvent({
        type: "FEEDBACK",
        message: "Erro ao excluir",
        priority: "HIGH",
        customerName: "",
        productName: "",
        companyId: "madrinha",
        data: { success: false, title: "Erro" },
      });
    }
  };

  const filteredAddons = useMemo(() => {
    const q = search.trim().toLowerCase();
    return addons
      .filter((a) => {
        const src = normalizeAddonSourceType(a);
        if (filter === "stock" && src !== "stock") return false;
        if (filter === "service" && src !== "service") return false;
        if (filter === "active" && a.active === false) return false;
        if (filter === "inactive" && a.active !== false) return false;
        if (!q) return true;
        return (
          (a.name || "").toLowerCase().includes(q) ||
          (a.description || "").toLowerCase().includes(q) ||
          (a.sourceCode || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", "pt-BR"));
  }, [addons, filter, search]);

  const counts = useMemo(() => {
    let stock = 0;
    let service = 0;
    let active = 0;
    let inactive = 0;
    for (const a of addons) {
      if (normalizeAddonSourceType(a) === "stock") stock++;
      else service++;
      if (a.active === false) inactive++;
      else active++;
    }
    return { all: addons.length, stock, service, active, inactive };
  }, [addons]);

  const closeForm = () => {
    setIsModalOpen(false);
    setEditingAddon(null);
  };

  if (isModalOpen) {
    const isStockSource = normalizeAddonSourceType(editingAddon) === "stock";
    const linkedStockItem = editingAddon?.sourceInsumoId
      ? insumosMap.get(editingAddon.sourceInsumoId)
      : undefined;
    const chargeMode: AddonChargeMode = normalizeAddonChargeMode(editingAddon?.chargeMode);

    return (
      <AdminFormPageShell
        title={
          editingAddon?.id
            ? isStockSource
              ? "Editar adicional de estoque"
              : "Editar serviço adicional"
            : "Novo serviço adicional"
        }
        onBack={closeForm}
        icon={isStockSource ? <Package size={18} strokeWidth={1.75} /> : <Wrench size={18} strokeWidth={1.75} />}
      >
        <form onSubmit={handleSave} noValidate className="w-full flex flex-col">
          {isStockSource && (
            <div className="mb-3 px-4 py-3 rounded-[14px] bg-blue-50/80 border border-blue-200/70 text-[12px] text-[#0F2C59] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Package size={15} className="shrink-0" />
                <span>
                  Origem no Estoque: <strong>{editingAddon?.sourceCode || linkedStockItem?.code || "Vinculado"}</strong>
                  {" "}— Alterações de valor de venda, descrição e status são sincronizadas automaticamente com o cadastro do item no Estoque (sem alterar o custo interno ou saldo).
                </span>
              </div>
              {linkedStockItem && (
                <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-white border border-blue-200/70">
                  Saldo atual: {linkedStockItem.quantity} {linkedStockItem.unit}
                </span>
              )}
            </div>
          )}

          {!editingAddon?.id && (
            <div className="mb-3 px-4 py-3 rounded-[14px] bg-amber-50/70 border border-amber-200/70 text-[12px] text-amber-900 flex items-center gap-2">
              <Wrench size={15} className="shrink-0" />
              <span>
                Este cadastro cria um <strong>serviço adicional</strong> (sem baixa de estoque). Para criar adicionais físicos vinculados ao estoque, ative a opção <strong>&ldquo;Disponível como adicional?&rdquo;</strong> no cadastro do insumo ou componente.
              </span>
            </div>
          )}

          <AdminFormSection title="Identificação e descrição" tint="lilac">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="admin-form-label">Nome do adicional *</label>
                  <input
                    data-field="addon-name"
                    required
                    type="text"
                    readOnly={isStockSource}
                    placeholder="Ex: Aplicação de arte exclusiva na alça"
                    className={`admin-form-input ${isStockSource ? "bg-slate-50 text-slate-600 cursor-not-allowed" : ""}`}
                    value={editingAddon?.name || ""}
                    onChange={(e) =>
                      setEditingAddon((prev) => ({
                        ...prev,
                        name: e.target.value,
                      }))
                    }
                  />
                  {isStockSource && (
                    <p className="text-[11px] text-slate-500">
                      O nome segue o cadastro principal do insumo/componente no Estoque.
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <label className="admin-form-label">Descrição</label>
                  <textarea
                    rows={3}
                    placeholder="Descreva o acabamento, detalhe ou condição deste adicional..."
                    className="admin-form-input resize-y min-h-[82px] py-2.5"
                    value={editingAddon?.description || ""}
                    onChange={(e) =>
                      setEditingAddon((prev) => ({
                        ...prev,
                        description: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>

              <div>
                <ImageUpload
                  label="Foto ou ícone (opcional)"
                  path="addons/madrinha"
                  currentUrl={editingAddon?.image}
                  onUploadComplete={(url) =>
                    setEditingAddon((prev) => ({ ...prev, image: url }))
                  }
                  onRemove={() =>
                    setEditingAddon((prev) => ({ ...prev, image: "" }))
                  }
                />
              </div>
            </div>
          </AdminFormSection>

          <AdminFormSection title="Precificação, cobrança e status" tint="rose">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="admin-form-label">Valor de venda (R$) *</label>
                <input
                  data-field="addon-price"
                  required
                  type="number"
                  min="0.01"
                  step="0.01"
                  className="admin-form-input"
                  value={editingAddon?.price ?? ""}
                  onChange={(e) =>
                    setEditingAddon((prev) => ({
                      ...prev,
                      price: e.target.value === "" ? 0 : parseFloat(e.target.value),
                    }))
                  }
                />
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Regra de cobrança</label>
                <select
                  className="admin-form-input"
                  value={chargeMode}
                  onChange={(e) =>
                    setEditingAddon((prev) => ({
                      ...prev,
                      chargeMode: e.target.value === "per_item" ? "per_item" : "per_unit",
                    }))
                  }
                >
                  <option value="per_unit">Por unidade do produto</option>
                  <option value="per_item">Valor fixo por item do pedido</option>
                </select>
                <p className="text-[11px] text-slate-500">
                  {chargeMode === "per_item"
                    ? "Cobrado 1 vez por linha do item (multiplica apenas pela qtd. do adicional)."
                    : "Multiplica pela quantidade do adicional e pela quantidade do produto."}
                </p>
              </div>

              <div className="space-y-1">
                <label className="admin-form-label">Status</label>
                <button
                  type="button"
                  onClick={() =>
                    setEditingAddon((prev) => ({
                      ...prev,
                      active: !prev?.active,
                    }))
                  }
                  className={`w-full h-[42px] px-4 rounded-[12px] text-[13px] font-medium border transition-colors ${
                    editingAddon?.active
                      ? "bg-emerald-50/80 border-emerald-200/80 text-emerald-700"
                      : "bg-slate-50 border-slate-200 text-rose-600"
                  }`}
                >
                  {editingAddon?.active ? "Ativo" : "Inativo"}
                </button>
              </div>
            </div>
          </AdminFormSection>

          <AdminFormActions
            onCancel={closeForm}
            submitLabel="Salvar adicional"
            savingLabel="Salvando..."
            isSaving={saving}
          />
        </form>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-5 animate-in fade-in duration-500 pb-6 w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-2xl bg-[#0F2C59]/10 text-[#0F2C59]">
            <Sparkles size={22} />
          </div>
          <div>
            <h3 className="text-[clamp(1.1rem,2vw,1.35rem)] font-bold text-[#0F2C59] whitespace-nowrap">
              Adicionais e Serviços
            </h3>
            <p className="text-[11px] text-slate-500 font-medium">
              Itens físicos sincronizados do Estoque e serviços avulsos sem baixa de estoque
            </p>
          </div>
        </div>

        <button
          onClick={() => {
            setEditingAddon({
              name: "",
              description: "",
              price: 0,
              image: "",
              active: true,
              sourceType: "service",
              chargeMode: "per_unit",
            });
            setIsModalOpen(true);
          }}
          className="flex items-center justify-center gap-2 px-5 py-2.5 bg-[#0F2C59] text-white rounded-xl font-semibold text-xs hover:bg-[#1a3d75] transition-colors shadow-sm"
        >
          <Plus size={16} /> Novo serviço adicional
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
        <div className="relative flex-1">
          <Search
            className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
            size={16}
          />
          <input
            type="text"
            placeholder="Buscar por nome, descrição ou código (INS/CMP)..."
            className="w-full bg-white border border-slate-200 rounded-xl pl-11 pr-4 py-2.5 text-sm outline-none focus:border-[#0F2C59] transition-colors"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {([
            { id: "all", label: `Todos (${counts.all})` },
            { id: "stock", label: `Físicos (${counts.stock})` },
            { id: "service", label: `Serviços (${counts.service})` },
            { id: "active", label: `Ativos (${counts.active})` },
            { id: "inactive", label: `Inativos (${counts.inactive})` },
          ] as Array<{ id: AddonFilter; label: string }>).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                filter === chip.id
                  ? "bg-[#0F2C59] text-white border-[#0F2C59]"
                  : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="h-52 flex items-center justify-center">
          <div className="w-8 h-8 border-4 border-[#0F2C59] border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredAddons.map((addon, idx) => {
            const sourceType = normalizeAddonSourceType(addon);
            const isStock = sourceType === "stock";
            const chargeMode = normalizeAddonChargeMode(addon.chargeMode);
            const linkedCount = linkedProductCountMap.get(addon.id) || 0;
            const linkedStockItem = addon.sourceInsumoId
              ? insumosMap.get(addon.sourceInsumoId)
              : undefined;

            return (
              <motion.div
                layout
                key={addon.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(idx * 0.02, 0.2) }}
                className="bg-white rounded-xl border border-slate-200/90 p-3.5 flex flex-col md:flex-row md:items-center gap-4 hover:border-[#0F2C59]/30 hover:shadow-sm transition-all"
              >
                <div className="w-14 h-14 rounded-lg bg-slate-50 overflow-hidden shrink-0 border border-slate-100 flex items-center justify-center">
                  {addon.image && addon.image.length > 5 ? (
                    <img
                      src={addon.image}
                      alt={addon.name}
                      className="w-full h-full object-cover"
                    />
                  ) : isStock ? (
                    <Package size={22} className="text-[#0F2C59]/60" />
                  ) : (
                    <Wrench size={22} className="text-[#A88334]" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900 truncate">
                      {addon.name}
                    </h4>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                        isStock
                          ? "bg-blue-50 text-[#0F2C59] border-blue-200/80"
                          : "bg-amber-50 text-amber-800 border-amber-200/80"
                      }`}
                    >
                      {isStock ? (
                        <>
                          <Package size={10} /> Físico
                          {addon.sourceCode || linkedStockItem?.code
                            ? ` • ${addon.sourceCode || linkedStockItem?.code}`
                            : ""}
                        </>
                      ) : (
                        <>
                          <Wrench size={10} /> Serviço
                        </>
                      )}
                    </span>
                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 text-slate-700">
                      {getAddonChargeModeLabel(chargeMode, true)}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                        addon.active !== false
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-slate-100 text-slate-500"
                      }`}
                    >
                      {addon.active !== false ? "Ativo" : "Inativo"}
                    </span>
                  </div>

                  {addon.description && (
                    <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                      {addon.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Link2 size={11} />
                      {linkedCount}{" "}
                      {linkedCount === 1 ? "produto vinculado" : "produtos vinculados"}
                    </span>
                    {isStock && linkedStockItem && (
                      <span>
                        Saldo: <strong className="text-slate-700">{linkedStockItem.quantity} {linkedStockItem.unit}</strong>
                      </span>
                    )}
                    {!isStock && <span>Sem baixa de estoque</span>}
                  </div>
                </div>

                <div className="flex items-center justify-between md:justify-end gap-4 shrink-0">
                  <div className="text-left md:text-right">
                    <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">
                      Venda
                    </p>
                    <p className="text-base font-bold text-[#0F2C59]">
                      {formatCurrency(addon.price)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAddon({
                          ...addon,
                          sourceType,
                          chargeMode,
                        });
                        setIsModalOpen(true);
                      }}
                      className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 text-slate-700 rounded-lg hover:bg-[#0F2C59] hover:text-white transition-colors text-[11px] font-semibold border border-slate-200"
                    >
                      <Edit2 size={13} /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteOrPause(addon)}
                      className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 text-slate-600 rounded-lg hover:bg-rose-600 hover:text-white transition-colors text-[11px] font-semibold border border-slate-200"
                    >
                      <Trash2 size={13} /> {isStock ? (addon.active !== false ? "Pausar" : "Ativar") : "Excluir"}
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })}

          {filteredAddons.length === 0 && (
            <div className="py-16 text-center rounded-2xl bg-white border-2 border-dashed border-slate-200 flex flex-col items-center justify-center px-4">
              <Sparkles size={32} className="mb-3 text-slate-300" />
              <p className="text-sm font-semibold text-slate-600">
                Nenhum adicional encontrado
              </p>
              <p className="text-xs text-slate-400 mt-1 max-w-md">
                Ative &ldquo;Disponível como adicional?&rdquo; em insumos ou componentes no Estoque, ou cadastre um serviço adicional acima.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
