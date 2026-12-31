import React, { useState, useMemo } from "react";
import {
  FolderTree,
  Plus,
  Pencil,
  Check,
  X,
  Trash2,
  Package,
  Eye,
  EyeOff,
  ChevronRight,
  AlertCircle,
  Loader2,
  ExternalLink,
} from "lucide-react";
import type {
  Product,
  ProductCategory,
  ProductSubcategory,
  ProductTaxonomy,
  ProductType,
} from "@lapallyra/contracts";
import {
  canDeleteCategory,
  canDeleteSubcategory,
  canDeleteType,
  getLinkedProductsForCategory,
  getLinkedProductsForSubcategory,
  getLinkedProductsForType,
  getSortedCategories,
  getSubcategoriesForCategory,
  getTypesForSubcategory,
  getUnmigratedLegacyProducts,
  resolveProductClassification,
} from "@lapallyra/domain-rules";
import {
  createProductCategory,
  createProductSubcategory,
  createProductType,
  deleteProductCategory,
  deleteProductSubcategory,
  deleteProductType,
  renameProductCategory,
  renameProductSubcategory,
  renameProductType,
  toggleProductCategoryActive,
  toggleProductSubcategoryActive,
  toggleProductTypeActive,
} from "../../services/productTaxonomyService";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { appToast } from "../AppDialogProvider";
import { ImageWithFallback } from "../ImageWithFallback";

interface ProductClassificationManagerProps {
  taxonomy: ProductTaxonomy;
  products: Product[];
  onBack: () => void;
  onEditProduct: (product: Product) => void;
}

type EditingTarget =
  | { level: "category"; id: string; value: string }
  | { level: "subcategory"; id: string; value: string }
  | { level: "type"; id: string; value: string }
  | null;

type InspectingLinks = {
  title: string;
  subtitle: string;
  products: Product[];
} | null;

export const ProductClassificationManager: React.FC<ProductClassificationManagerProps> = ({
  taxonomy,
  products,
  onBack,
  onEditProduct,
}) => {
  const categories = useMemo(() => getSortedCategories(taxonomy), [taxonomy]);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    () => categories[0]?.id || null
  );
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string | null>(null);

  const effectiveCategoryId = useMemo(() => {
    if (selectedCategoryId && categories.some((c) => c.id === selectedCategoryId)) {
      return selectedCategoryId;
    }
    return categories[0]?.id || null;
  }, [categories, selectedCategoryId]);

  const subcategories = useMemo(
    () => getSubcategoriesForCategory(taxonomy, effectiveCategoryId),
    [taxonomy, effectiveCategoryId]
  );

  const effectiveSubcategoryId = useMemo(() => {
    if (
      selectedSubcategoryId &&
      subcategories.some((s) => s.id === selectedSubcategoryId)
    ) {
      return selectedSubcategoryId;
    }
    return subcategories[0]?.id || null;
  }, [subcategories, selectedSubcategoryId]);

  const types = useMemo(
    () => getTypesForSubcategory(taxonomy, effectiveSubcategoryId),
    [taxonomy, effectiveSubcategoryId]
  );

  const selectedCategory = categories.find((c) => c.id === effectiveCategoryId) || null;
  const selectedSubcategory =
    subcategories.find((s) => s.id === effectiveSubcategoryId) || null;

  const [newCategoryName, setNewCategoryName] = useState("");
  const [newSubcategoryName, setNewSubcategoryName] = useState("");
  const [newTypeName, setNewTypeName] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditingTarget>(null);
  const [inspectingLinks, setInspectingLinks] = useState<InspectingLinks>(null);
  const [showLegacyList, setShowLegacyList] = useState(false);

  const legacyProducts = useMemo(
    () => getUnmigratedLegacyProducts(products, taxonomy),
    [products, taxonomy]
  );

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    setBusyKey("create-category");
    try {
      const created = await createProductCategory(newCategoryName, taxonomy);
      setNewCategoryName("");
      setSelectedCategoryId(created.id);
      setSelectedSubcategoryId(null);
      appToast(`Categoria "${created.name}" criada.`, "success");
    } catch (err: any) {
      appToast(err?.message || "Erro ao criar categoria.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateSubcategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCategoryId || !newSubcategoryName.trim()) return;
    setBusyKey("create-subcategory");
    try {
      const created = await createProductSubcategory(
        effectiveCategoryId,
        newSubcategoryName,
        taxonomy
      );
      setNewSubcategoryName("");
      setSelectedSubcategoryId(created.id);
      appToast(`Subcategoria "${created.name}" criada.`, "success");
    } catch (err: any) {
      appToast(err?.message || "Erro ao criar subcategoria.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCategoryId || !effectiveSubcategoryId || !newTypeName.trim()) return;
    setBusyKey("create-type");
    try {
      const created = await createProductType(
        effectiveCategoryId,
        effectiveSubcategoryId,
        newTypeName,
        taxonomy
      );
      setNewTypeName("");
      appToast(`Tipo "${created.name}" criado.`, "success");
    } catch (err: any) {
      appToast(err?.message || "Erro ao criar tipo.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveRename = async () => {
    if (!editing || !editing.value.trim()) return;
    setBusyKey(`rename-${editing.id}`);
    try {
      if (editing.level === "category") {
        const target = categories.find((c) => c.id === editing.id);
        if (target) {
          await renameProductCategory(target, editing.value, products, taxonomy);
          appToast("Categoria renomeada e produtos atualizados.", "success");
        }
      } else if (editing.level === "subcategory") {
        const target = subcategories.find((s) => s.id === editing.id);
        if (target) {
          await renameProductSubcategory(target, editing.value, products, taxonomy);
          appToast("Subcategoria renomeada e produtos atualizados.", "success");
        }
      } else {
        const target = types.find((t) => t.id === editing.id);
        if (target) {
          await renameProductType(target, editing.value, products, taxonomy);
          appToast("Tipo renomeado e produtos atualizados.", "success");
        }
      }
      setEditing(null);
    } catch (err: any) {
      appToast(err?.message || "Erro ao renomear opção.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleActive = async (
    level: "category" | "subcategory" | "type",
    id: string,
    nextActive: boolean
  ) => {
    setBusyKey(`toggle-${id}`);
    try {
      if (level === "category") {
        await toggleProductCategoryActive(id, nextActive);
      } else if (level === "subcategory") {
        await toggleProductSubcategoryActive(id, nextActive);
      } else {
        await toggleProductTypeActive(id, nextActive);
      }
      appToast(
        nextActive ? "Opção ativada com sucesso." : "Opção desativada com sucesso.",
        "success"
      );
    } catch (err: any) {
      appToast(err?.message || "Erro ao alterar status.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteCategory = async (category: ProductCategory) => {
    const guard = canDeleteCategory(category, products, taxonomy);
    if (!guard.allowed) {
      appToast(guard.reason || "Exclusão bloqueada por vínculos existentes.", "error");
      return;
    }
    setBusyKey(`delete-${category.id}`);
    try {
      await deleteProductCategory(category, products, taxonomy);
      appToast(`Categoria "${category.name}" excluída.`, "success");
    } catch (err: any) {
      appToast(err?.message || "Não foi possível excluir a categoria.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteSubcategory = async (subcategory: ProductSubcategory) => {
    const guard = canDeleteSubcategory(subcategory, products, taxonomy);
    if (!guard.allowed) {
      appToast(guard.reason || "Exclusão bloqueada por vínculos existentes.", "error");
      return;
    }
    setBusyKey(`delete-${subcategory.id}`);
    try {
      await deleteProductSubcategory(subcategory, products, taxonomy);
      appToast(`Subcategoria "${subcategory.name}" excluída.`, "success");
    } catch (err: any) {
      appToast(err?.message || "Não foi possível excluir a subcategoria.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteType = async (typeItem: ProductType) => {
    const guard = canDeleteType(typeItem, products, taxonomy);
    if (!guard.allowed) {
      appToast(guard.reason || "Exclusão bloqueada por vínculos existentes.", "error");
      return;
    }
    setBusyKey(`delete-${typeItem.id}`);
    try {
      await deleteProductType(typeItem, products, taxonomy);
      appToast(`Tipo "${typeItem.name}" excluído.`, "success");
    } catch (err: any) {
      appToast(err?.message || "Não foi possível excluir o tipo.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <AdminFormPageShell
      title="Classificações de produtos"
      backLabel="Voltar para produtos"
      icon={<FolderTree size={18} strokeWidth={1.75} />}
      onBack={onBack}
    >
      <div className="space-y-4">
        {/* Three-level hierarchy columns */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* LEVEL 1: CATEGORIAS */}
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col min-h-[280px]">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
              <div>
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                  1. Categorias
                </h2>
                <p className="text-[12px] text-[#64748B]">
                  {categories.length}{" "}
                  {categories.length === 1 ? "cadastrada" : "cadastradas"}
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateCategory} className="mt-3 admin-field-with-action">
              <input
                type="text"
                maxLength={80}
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Nova categoria..."
                className="admin-form-input flex-1"
              />
              <button
                type="submit"
                disabled={busyKey === "create-category" || !newCategoryName.trim()}
                className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
              >
                {busyKey === "create-category" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Plus size={16} />
                )}
                <span>Criar</span>
              </button>
            </form>

            <div className="mt-3 space-y-2 flex-1 overflow-y-auto max-h-[460px] pr-0.5">
              {categories.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-[12px] border border-dashed border-slate-200 bg-slate-50/40 text-[13px] text-[#64748B]">
                  Nenhuma categoria cadastrada ainda. Crie sua primeira categoria acima.
                </div>
              ) : (
                categories.map((cat) => {
                  const isSelected = cat.id === effectiveCategoryId;
                  const linked = getLinkedProductsForCategory(products, cat, taxonomy);
                  const guard = canDeleteCategory(cat, products, taxonomy);
                  const isEditingThis =
                    editing?.level === "category" && editing.id === cat.id;

                  return (
                    <div
                      key={cat.id}
                      onClick={() => {
                        setSelectedCategoryId(cat.id);
                        setSelectedSubcategoryId(null);
                      }}
                      className={`rounded-[12px] border px-3 py-2.5 transition-all cursor-pointer ${
                        isSelected
                          ? "border-pink-300 bg-pink-50/55"
                          : "border-slate-200/80 bg-white hover:border-slate-300"
                      }`}
                    >
                      {isEditingThis ? (
                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            maxLength={80}
                            autoFocus
                            value={editing.value}
                            onChange={(e) =>
                              setEditing({ ...editing, value: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSaveRename();
                              } else if (e.key === "Escape") {
                                setEditing(null);
                              }
                            }}
                            className="flex-1 h-[34px] px-2.5 rounded-[9px] border border-pink-300 bg-white text-[13.5px] text-[#1E293B] outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleSaveRename}
                            disabled={busyKey === `rename-${cat.id}`}
                            className="w-8 h-8 rounded-[9px] bg-emerald-600 text-white flex items-center justify-center cursor-pointer"
                            title="Salvar nome"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="w-8 h-8 rounded-[9px] border border-slate-200 bg-white text-[#64748B] flex items-center justify-center cursor-pointer"
                            title="Cancelar"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                cat.active !== false ? "bg-emerald-500" : "bg-slate-300"
                              }`}
                            />
                            <span
                              className={`text-[13.5px] font-medium truncate ${
                                cat.active !== false
                                  ? "text-[#1E293B]"
                                  : "text-[#94A3B8] line-through"
                              }`}
                            >
                              {cat.name}
                            </span>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setInspectingLinks({
                                  title: cat.name,
                                  subtitle: "Produtos vinculados à categoria",
                                  products: linked,
                                })
                              }
                              title="Consultar produtos vinculados"
                              className="h-7 px-2 rounded-[8px] border border-slate-200/90 bg-white hover:bg-slate-50 text-[11.5px] font-medium text-[#475569] inline-flex items-center gap-1 tabular-nums cursor-pointer"
                            >
                              <Package size={12} />
                              <span>{linked.length}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditing({
                                  level: "category",
                                  id: cat.id,
                                  value: cat.name,
                                })
                              }
                              title="Renomear"
                              className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-white flex items-center justify-center cursor-pointer"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `toggle-${cat.id}`}
                              onClick={() =>
                                handleToggleActive("category", cat.id, cat.active === false)
                              }
                              title={cat.active !== false ? "Desativar" : "Ativar"}
                              className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-white flex items-center justify-center cursor-pointer"
                            >
                              {cat.active !== false ? (
                                <Eye size={13} />
                              ) : (
                                <EyeOff size={13} />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `delete-${cat.id}`}
                              onClick={() => handleDeleteCategory(cat)}
                              title={
                                guard.allowed
                                  ? "Excluir categoria"
                                  : guard.reason || "Possui vínculos"
                              }
                              className={`w-7 h-7 rounded-[8px] flex items-center justify-center cursor-pointer ${
                                guard.allowed
                                  ? "text-rose-500 hover:bg-rose-50"
                                  : "text-slate-300 hover:text-amber-600 hover:bg-amber-50"
                              }`}
                            >
                              <Trash2 size={13} />
                            </button>
                            <ChevronRight
                              size={14}
                              className={isSelected ? "text-[#DB2777]" : "text-slate-300"}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* LEVEL 2: SUBCATEGORIAS */}
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col min-h-[280px]">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
              <div className="min-w-0">
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                  2. Subcategorias
                </h2>
                <p className="text-[12px] text-[#64748B] truncate">
                  {selectedCategory
                    ? `Vinculadas a ${selectedCategory.name}`
                    : "Selecione uma categoria"}
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateSubcategory} className="mt-3 admin-field-with-action">
              <input
                type="text"
                maxLength={80}
                disabled={!selectedCategory}
                value={newSubcategoryName}
                onChange={(e) => setNewSubcategoryName(e.target.value)}
                placeholder={
                  selectedCategory
                    ? "Nova subcategoria..."
                    : "Selecione uma categoria..."
                }
                className="admin-form-input flex-1 disabled:opacity-55"
              />
              <button
                type="submit"
                disabled={
                  !selectedCategory ||
                  busyKey === "create-subcategory" ||
                  !newSubcategoryName.trim()
                }
                className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
              >
                {busyKey === "create-subcategory" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Plus size={16} />
                )}
                <span>Criar</span>
              </button>
            </form>

            <div className="mt-3 space-y-2 flex-1 overflow-y-auto max-h-[460px] pr-0.5">
              {!selectedCategory ? (
                <div className="py-10 px-4 text-center rounded-[12px] border border-dashed border-slate-200 bg-slate-50/40 text-[13px] text-[#64748B]">
                  Selecione ou crie uma categoria à esquerda para gerenciar suas subcategorias.
                </div>
              ) : subcategories.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-[12px] border border-dashed border-slate-200 bg-slate-50/40 text-[13px] text-[#64748B]">
                  Nenhuma subcategoria em <strong>{selectedCategory.name}</strong>.
                </div>
              ) : (
                subcategories.map((sub) => {
                  const isSelected = sub.id === effectiveSubcategoryId;
                  const linked = getLinkedProductsForSubcategory(products, sub, taxonomy);
                  const guard = canDeleteSubcategory(sub, products, taxonomy);
                  const isEditingThis =
                    editing?.level === "subcategory" && editing.id === sub.id;

                  return (
                    <div
                      key={sub.id}
                      onClick={() => setSelectedSubcategoryId(sub.id)}
                      className={`rounded-[12px] border px-3 py-2.5 transition-all cursor-pointer ${
                        isSelected
                          ? "border-pink-300 bg-pink-50/55"
                          : "border-slate-200/80 bg-white hover:border-slate-300"
                      }`}
                    >
                      {isEditingThis ? (
                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            maxLength={80}
                            autoFocus
                            value={editing.value}
                            onChange={(e) =>
                              setEditing({ ...editing, value: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSaveRename();
                              } else if (e.key === "Escape") {
                                setEditing(null);
                              }
                            }}
                            className="flex-1 h-[34px] px-2.5 rounded-[9px] border border-pink-300 bg-white text-[13.5px] text-[#1E293B] outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleSaveRename}
                            disabled={busyKey === `rename-${sub.id}`}
                            className="w-8 h-8 rounded-[9px] bg-emerald-600 text-white flex items-center justify-center cursor-pointer"
                            title="Salvar nome"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="w-8 h-8 rounded-[9px] border border-slate-200 bg-white text-[#64748B] flex items-center justify-center cursor-pointer"
                            title="Cancelar"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                sub.active !== false ? "bg-emerald-500" : "bg-slate-300"
                              }`}
                            />
                            <span
                              className={`text-[13.5px] font-medium truncate ${
                                sub.active !== false
                                  ? "text-[#1E293B]"
                                  : "text-[#94A3B8] line-through"
                              }`}
                            >
                              {sub.name}
                            </span>
                          </div>

                          <div
                            className="flex items-center gap-1 shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setInspectingLinks({
                                  title: `${selectedCategory.name} > ${sub.name}`,
                                  subtitle: "Produtos vinculados à subcategoria",
                                  products: linked,
                                })
                              }
                              title="Consultar produtos vinculados"
                              className="h-7 px-2 rounded-[8px] border border-slate-200/90 bg-white hover:bg-slate-50 text-[11.5px] font-medium text-[#475569] inline-flex items-center gap-1 tabular-nums cursor-pointer"
                            >
                              <Package size={12} />
                              <span>{linked.length}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditing({
                                  level: "subcategory",
                                  id: sub.id,
                                  value: sub.name,
                                })
                              }
                              title="Renomear"
                              className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-white flex items-center justify-center cursor-pointer"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `toggle-${sub.id}`}
                              onClick={() =>
                                handleToggleActive("subcategory", sub.id, sub.active === false)
                              }
                              title={sub.active !== false ? "Desativar" : "Ativar"}
                              className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-white flex items-center justify-center cursor-pointer"
                            >
                              {sub.active !== false ? (
                                <Eye size={13} />
                              ) : (
                                <EyeOff size={13} />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `delete-${sub.id}`}
                              onClick={() => handleDeleteSubcategory(sub)}
                              title={
                                guard.allowed
                                  ? "Excluir subcategoria"
                                  : guard.reason || "Possui vínculos"
                              }
                              className={`w-7 h-7 rounded-[8px] flex items-center justify-center cursor-pointer ${
                                guard.allowed
                                  ? "text-rose-500 hover:bg-rose-50"
                                  : "text-slate-300 hover:text-amber-600 hover:bg-amber-50"
                              }`}
                            >
                              <Trash2 size={13} />
                            </button>
                            <ChevronRight
                              size={14}
                              className={isSelected ? "text-[#DB2777]" : "text-slate-300"}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* LEVEL 3: TIPOS */}
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col min-h-[280px]">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
              <div className="min-w-0">
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B]">
                  3. Tipos
                </h2>
                <p className="text-[12px] text-[#64748B] truncate">
                  {selectedCategory && selectedSubcategory
                    ? `${selectedCategory.name} > ${selectedSubcategory.name}`
                    : "Selecione uma subcategoria"}
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateType} className="mt-3 admin-field-with-action">
              <input
                type="text"
                maxLength={80}
                disabled={!selectedSubcategory}
                value={newTypeName}
                onChange={(e) => setNewTypeName(e.target.value)}
                placeholder={
                  selectedSubcategory
                    ? "Novo tipo (Ex: Simples, Luxo, A5)..."
                    : "Selecione uma subcategoria..."
                }
                className="admin-form-input flex-1 disabled:opacity-55"
              />
              <button
                type="submit"
                disabled={
                  !selectedSubcategory ||
                  busyKey === "create-type" ||
                  !newTypeName.trim()
                }
                className="admin-btn-primary h-[38px] px-3.5 rounded-[10px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
              >
                {busyKey === "create-type" ? (
                  <Loader2 size={15} className="animate-spin" />
                ) : (
                  <Plus size={16} />
                )}
                <span>Criar</span>
              </button>
            </form>

            <div className="mt-3 space-y-2 flex-1 overflow-y-auto max-h-[460px] pr-0.5">
              {!selectedSubcategory ? (
                <div className="py-10 px-4 text-center rounded-[12px] border border-dashed border-slate-200 bg-slate-50/40 text-[13px] text-[#64748B]">
                  Selecione ou crie uma subcategoria para gerenciar seus tipos.
                </div>
              ) : types.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-[12px] border border-dashed border-slate-200 bg-slate-50/40 text-[13px] text-[#64748B]">
                  Nenhum tipo cadastrado em <strong>{selectedSubcategory.name}</strong>.
                </div>
              ) : (
                types.map((typ) => {
                  const linked = getLinkedProductsForType(products, typ, taxonomy);
                  const guard = canDeleteType(typ, products, taxonomy);
                  const isEditingThis =
                    editing?.level === "type" && editing.id === typ.id;

                  return (
                    <div
                      key={typ.id}
                      className="rounded-[12px] border border-slate-200/80 bg-white px-3 py-2.5 transition-all hover:border-slate-300"
                    >
                      {isEditingThis ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={80}
                            autoFocus
                            value={editing.value}
                            onChange={(e) =>
                              setEditing({ ...editing, value: e.target.value })
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleSaveRename();
                              } else if (e.key === "Escape") {
                                setEditing(null);
                              }
                            }}
                            className="flex-1 h-[34px] px-2.5 rounded-[9px] border border-pink-300 bg-white text-[13.5px] text-[#1E293B] outline-none"
                          />
                          <button
                            type="button"
                            onClick={handleSaveRename}
                            disabled={busyKey === `rename-${typ.id}`}
                            className="w-8 h-8 rounded-[9px] bg-emerald-600 text-white flex items-center justify-center cursor-pointer"
                            title="Salvar nome"
                          >
                            <Check size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="w-8 h-8 rounded-[9px] border border-slate-200 bg-white text-[#64748B] flex items-center justify-center cursor-pointer"
                            title="Cancelar"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                typ.active !== false ? "bg-emerald-500" : "bg-slate-300"
                              }`}
                            />
                            <span
                              className={`text-[13.5px] font-medium truncate ${
                                typ.active !== false
                                  ? "text-[#1E293B]"
                                  : "text-[#94A3B8] line-through"
                              }`}
                            >
                              {typ.name}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectingLinks({
                                  title: `${selectedCategory?.name || ""} > ${
                                    selectedSubcategory.name
                                  } > ${typ.name}`,
                                  subtitle: "Produtos vinculados ao tipo",
                                  products: linked,
                                })
                              }
                              title="Consultar produtos vinculados"
                              className="h-7 px-2 rounded-[8px] border border-slate-200/90 bg-white hover:bg-slate-50 text-[11.5px] font-medium text-[#475569] inline-flex items-center gap-1 tabular-nums cursor-pointer"
                            >
                              <Package size={12} />
                              <span>{linked.length}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setEditing({
                                  level: "type",
                                  id: typ.id,
                                  value: typ.name,
                                })
                              }
                              title="Renomear"
                              className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `toggle-${typ.id}`}
                              onClick={() =>
                                handleToggleActive("type", typ.id, typ.active === false)
                              }
                              title={typ.active !== false ? "Desativar" : "Ativar"}
                              className="w-7 h-7 rounded-[8px] text-[#64748B] hover:text-[#1E293B] hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                            >
                              {typ.active !== false ? (
                                <Eye size={13} />
                              ) : (
                                <EyeOff size={13} />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `delete-${typ.id}`}
                              onClick={() => handleDeleteType(typ)}
                              title={
                                guard.allowed
                                  ? "Excluir tipo"
                                  : guard.reason || "Possui produtos vinculados"
                              }
                              className={`w-7 h-7 rounded-[8px] flex items-center justify-center cursor-pointer ${
                                guard.allowed
                                  ? "text-rose-500 hover:bg-rose-50"
                                  : "text-slate-300 hover:text-amber-600 hover:bg-amber-50"
                              }`}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Linked products inspection panel */}
        {inspectingLinks && (
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-3">
            <div className="flex items-center justify-between gap-3 pb-2.5 border-b border-slate-200/70">
              <div className="min-w-0">
                <h2 className="whitespace-nowrap text-[16px] font-semibold text-[#1E293B] truncate">
                  {inspectingLinks.title}
                </h2>
                <p className="text-[12px] text-[#64748B]">
                  {inspectingLinks.subtitle} ({inspectingLinks.products.length})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingLinks(null)}
                className="w-8 h-8 rounded-[10px] border border-slate-200 bg-white text-[#64748B] hover:text-[#1E293B] flex items-center justify-center cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {inspectingLinks.products.length === 0 ? (
              <p className="text-[13px] text-[#64748B] py-4 text-center">
                Nenhum produto vinculado a esta opção no momento.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {inspectingLinks.products.map((prod) => {
                  const resolved = resolveProductClassification(prod, taxonomy);
                  return (
                    <div
                      key={prod.id}
                      className="rounded-[10px] border border-slate-200/80 bg-white p-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-[10px] bg-slate-100 overflow-hidden shrink-0 border border-slate-200/60">
                          <ImageWithFallback
                            src={prod.image || prod.main_image || ""}
                            alt={prod.product_name}
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-[#1E293B] truncate">
                            {prod.product_name}
                          </p>
                          <p className="text-[12px] text-[#64748B] truncate">
                            {resolved.formattedPath || "Sem classificação"}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onEditProduct(prod)}
                        className="h-8 px-2.5 rounded-[10px] border border-slate-200 hover:border-pink-300 hover:bg-pink-50/60 text-[12px] font-medium text-[#1E293B] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <span>Editar</span>
                        <ExternalLink size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Gradual migration helper for legacy unlinked products */}
        {legacyProducts.length > 0 && (
          <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle size={16} className="text-amber-600 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium text-[#1E293B]">
                    {legacyProducts.length}{" "}
                    {legacyProducts.length === 1
                      ? "produto usa classificação anterior"
                      : "produtos usam classificação anterior"}
                  </p>
                  <p className="text-[12px] text-[#64748B]">
                    Seus dados originais permanecem preservados. Atualize os vínculos gradualmente quando desejar.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLegacyList((prev) => !prev)}
                className="admin-btn-secondary h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer"
              >
                {showLegacyList ? "Ocultar lista" : "Ver produtos"}
              </button>
            </div>

            {showLegacyList && (
              <div className="mt-3 pt-3 border-t border-slate-200/70 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                {legacyProducts.map((prod) => (
                  <div
                    key={prod.id}
                    className="rounded-[12px] border border-slate-200/80 bg-white p-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-[#1E293B] truncate">
                        {prod.product_name}
                      </p>
                      <p className="text-[11.5px] text-[#64748B] truncate">
                        Atual:{" "}
                        {[prod.category, prod.subcategory, prod.productType]
                          .filter(Boolean)
                          .join(" > ") || "Sem categoria"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onEditProduct(prod)}
                      className="h-8 px-2.5 rounded-[9px] border border-pink-200 bg-pink-50/70 hover:bg-pink-100/70 text-[12px] font-medium text-[#BE185D] shrink-0 cursor-pointer"
                    >
                      Atualizar vínculo
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </AdminFormPageShell>
  );
};
