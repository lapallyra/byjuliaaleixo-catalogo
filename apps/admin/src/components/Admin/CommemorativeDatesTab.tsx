import React, { useState, useEffect, useMemo } from "react";
import {
  Calendar,
  Search,
  Plus,
  Trash2,
  Edit2,
  Bell,
  ArrowRight,
  AlertCircle,
  Tag,
  Briefcase,
  Heart,
  Sun,
  Crown,
  Sparkles,
  ShoppingBag,
  Clock,
  ChevronLeft,
  ChevronRight,
  X,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { commemorativeDateService } from "../../services/commemorativeDateService";
import { CommemorativeDate, CategoryId, Product } from "@lapallyra/contracts";
import { subscribeToProducts } from "../../services/firebaseService";
import { formatCurrency } from "@lapallyra/domain-rules";
import {
  format,
  isToday,
  isAfter,
  isBefore,
  addDays,
  startOfToday,
  endOfToday,
  startOfMonth,
  endOfMonth,
} from "date-fns";
import { ptBR } from "date-fns/locale";
import { getMobileDateOccurrence, slugify } from "@lapallyra/domain-rules";
import { HorizontalScroll } from "../shared/HorizontalScroll";
import { ImageUpload } from "./ImageUpload";
import { AdminFormPageShell } from "./AdminFormPageShell";
import { appConfirm, appToast } from "../AppDialogProvider";
import { NumericInput } from "../ui/NumericInput";

const categories: {
  id: CategoryId;
  label: string;
  icon: any;
  color: string;
}[] = [
  { id: "comercial", label: "Comercial", icon: ShoppingBag, color: "#f59e0b" },
  {
    id: "profissional",
    label: "Profissional",
    icon: Briefcase,
    color: "#3b82f6",
  },
  { id: "religiosa", label: "Religiosa", icon: Crown, color: "#a855f7" },
  { id: "sazonal", label: "Sazonal", icon: Sun, color: "#10b981" },
  { id: "marketing", label: "Marketing", icon: Tag, color: "#ec4899" },
  { id: "emocional", label: "Emocional", icon: Heart, color: "#ef4444" },
  { id: "feminina", label: "Feminina", icon: Heart, color: "#db2777" },
  { id: "masculina", label: "Masculina", icon: Briefcase, color: "#1e40af" },
  { id: "infantil", label: "Infantil", icon: Sparkles, color: "#f97316" },
  { id: "escolar", label: "Escolar", icon: Briefcase, color: "#4f46e5" },
  {
    id: "empresarial",
    label: "Empresarial",
    icon: Briefcase,
    color: "#6366f1",
  },
  { id: "casamento", label: "Casamento", icon: Heart, color: "#d946ef" },
  { id: "maternidade", label: "Maternidade", icon: Heart, color: "#f43f5e" },
  { id: "social", label: "Redes Sociais", icon: Sparkles, color: "#06b6d4" },
  { id: "evento", label: "Eventos Madrinha", icon: Calendar, color: "#8b5cf6" },
];

function isValidDayMonth(day: number, month: number): boolean {
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  
  // Months with 30 days: April (4), June (6), September (9), November (11)
  if ([4, 6, 9, 11].includes(month) && day > 30) {
    return false;
  }
  
  // February (2): max 29 days (to account for leap years)
  if (month === 2 && day > 29) {
    return false;
  }
  
  return true;
}

interface CommemorativeDatesTabProps {
  onCreateCampaign?: () => void;
  onViewSuggestions?: () => void;
}

export function CommemorativeDatesTab({ onCreateCampaign, onViewSuggestions }: CommemorativeDatesTabProps = {}) {
  const [dates, setDates] = useState<CommemorativeDate[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productSearchTerm, setProductSearchTerm] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<CategoryId | "all">(
    "all",
  );
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingDate, setEditingDate] =
    useState<Partial<CommemorativeDate> | null>(null);
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [formError, setFormError] = useState<string | null>(null);

  const openModal = (date: Partial<CommemorativeDate> | null) => {
    setEditingDate(date);
    setFormError(null);
    setProductSearchTerm("");
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingDate(null);
    setProductSearchTerm("");
    setFormError(null);
  };

  useEffect(() => {
    const unsub = commemorativeDateService.subscribe(setDates);
    const unsubProducts = subscribeToProducts((loaded) => {
      setProducts(Array.isArray(loaded) ? loaded : []);
    });
    return () => {
      unsub();
      unsubProducts();
    };
  }, []);

  const getFullDate = (
    d: CommemorativeDate,
    year = currentMonth.getFullYear(),
  ) => {
    if (!d) return new Date();
    if (d.year_fixed) {
      return new Date(year, (d.month || 1) - 1, d.day || 1);
    } else if (d.mobile_id) {
      const occurrence = getMobileDateOccurrence(d.mobile_id, year);
      return new Date(year, (occurrence.month || 1) - 1, occurrence.day || 1);
    }
    return new Date(year, (d.month || 1) - 1, d.day || 1);
  };

  const filteredDates = useMemo(() => {
    return dates
      .filter((d) => {
        if (!d) return false;
        const name = d.name || "";
        const description = d.description || "";
        const hashtags = Array.isArray(d.hashtags)
          ? d.hashtags.join(" ")
          : typeof d.hashtags === "string"
            ? d.hashtags
            : "";

        const matchesSearch =
          name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          description.toLowerCase().includes(searchTerm.toLowerCase()) ||
          hashtags.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesCategory =
          selectedCategory === "all" || d.category === selectedCategory;
        return matchesSearch && matchesCategory;
      })
      .sort((a, b) => {
        const dateA = getFullDate(a);
        const dateB = getFullDate(b);
        return dateA.getTime() - dateB.getTime();
      });
  }, [dates, searchTerm, selectedCategory, currentMonth]);

  const todayDates = useMemo(() => {
    const today = startOfToday();
    return dates.filter((d) => {
      const occurrence = getFullDate(d, today.getFullYear());
      return isToday(occurrence);
    });
  }, [dates]);

  const upcomingDates = useMemo(() => {
    const today = startOfToday();
    return dates.filter((d) => {
      const occurrence = getFullDate(d, today.getFullYear());
      return (
        isAfter(occurrence, today) && isBefore(occurrence, addDays(today, 40))
      );
    });
  }, [dates]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!editingDate?.name) return;

    // 1. Name duplication validation (slug)
    const currentSlug = slugify(editingDate.name);
    const isDuplicateSlug = dates.some(
      (d) => d.id !== editingDate?.id && slugify(d.name) === currentSlug
    );
    if (isDuplicateSlug) {
      setFormError(
        `Já existe outra campanha cadastrada com um nome que gera o mesmo endereço/slug ("${currentSlug}").`
      );
      return;
    }

    // 2. Day/Month validation if it is fixed-year (not mobile date)
    if (editingDate.year_fixed) {
      const day = Number(editingDate.day ?? 1);
      const month = Number(editingDate.month ?? 1);
      if (!isValidDayMonth(day, month)) {
        setFormError(`A data informada (${day}/${month}) é inválida para o calendário.`);
        return;
      }
    }

    const data = {
      ...editingDate,
      day: Number(editingDate.day ?? 1),
      month: Number(editingDate.month ?? 1),
      priority: Number(editingDate.priority || 1),
      active: editingDate.active ?? true,
      year_fixed: editingDate.year_fixed ?? true,
      recurrent: editingDate.recurrent ?? true,
      hashtags:
        typeof editingDate.hashtags === "string"
          ? (editingDate.hashtags as string).split(",").map((h) => h.trim())
          : editingDate.hashtags || [],
    } as Omit<CommemorativeDate, "id" | "createdAt" | "updatedAt">;

    try {
      if (editingDate.id) {
        await commemorativeDateService.updateDate(editingDate.id, data);
      } else {
        await commemorativeDateService.addDate(data);
      }
      closeModal();
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Erro ao salvar a data comemorativa.");
    }
  };

  const handleDelete = async (id: string) => {
    if (await appConfirm({ title: "Excluir data", message: "Deseja excluir esta data comemorativa?", danger: true, confirmText: "Excluir" })) {
      await commemorativeDateService.deleteDate(id);
      appToast("Data excluída.", "success");
    }
  };

  if (isModalOpen) {
    return (
      <AdminFormPageShell
        title={editingDate?.id ? "Editar Data Comemorativa" : "Nova Data Comemorativa"}
        subtitle="Configure os parâmetros da data estratégica"
        breadcrumb={editingDate?.id ? "Datas Comemorativas / Editar" : "Datas Comemorativas / Nova Data"}
        onBack={closeModal}
        icon={<Calendar size={18} />}
      >
        <div className="admin-glass-surface w-full rounded-[12px] p-3 sm:p-4">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Nome da Data</label>
                <input
                  type="text"
                  required
                  value={editingDate?.name || ""}
                  onChange={(e) =>
                    setEditingDate({ ...editingDate, name: e.target.value })
                  }
                  className="admin-form-input"
                  placeholder="Ex: Dia do Designer"
                />
              </div>
              <div>
                <label className="admin-form-label">Categoria</label>
                <select
                  value={editingDate?.category}
                  onChange={(e) =>
                    setEditingDate({
                      ...editingDate,
                      category: e.target.value as CategoryId,
                    })
                  }
                  className="admin-form-select"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="admin-form-label">Escopo da Data</label>
                <select
                  value={editingDate?.scope || (editingDate?.is_national ? 'nacional' : 'regional')}
                  onChange={(e) =>
                    setEditingDate({
                      ...editingDate,
                      scope: e.target.value as 'nacional' | 'mundial' | 'regional',
                      is_national: e.target.value === 'nacional'
                    })
                  }
                  className="admin-form-select"
                >
                  <option value="nacional">Nacional (Brasil)</option>
                  <option value="mundial">Mundial / Internacional</option>
                  <option value="regional">Regional / Tradição de Madrinha</option>
                </select>
              </div>
            </div>

            <div>
              <label className="admin-form-label">Descrição / Curiosidade</label>
              <textarea
                value={editingDate?.description || ""}
                onChange={(e) =>
                  setEditingDate({
                    ...editingDate,
                    description: e.target.value,
                  })
                }
                className="admin-form-textarea resize-none"
                placeholder="Descreva brevemente o significado desta data..."
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
              <div>
                <label className="admin-form-label">Dia</label>
                <NumericInput
                  min="1"
                  max="31"
                  disabled={!editingDate?.year_fixed}
                  value={editingDate?.day ?? ""}
                  onChange={(e) =>
                    setEditingDate({
                      ...editingDate,
                      day: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                    })
                  }
                  className="admin-form-input disabled:opacity-40"
                />
              </div>
              <div>
                <label className="admin-form-label">Mês</label>
                <select
                  disabled={!editingDate?.year_fixed}
                  value={editingDate?.month || ""}
                  onChange={(e) =>
                    setEditingDate({
                      ...editingDate,
                      month: parseInt(e.target.value) || 1,
                    })
                  }
                  className="admin-form-select disabled:opacity-40"
                >
                  {Array.from({ length: 12 }).map((_, i) => (
                    <option key={i + 1} value={i + 1}>
                      {format(new Date(2024, i, 1), "MMMM", {
                        locale: ptBR,
                      })}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="admin-form-label">Frase de Marketing Sugerida</label>
              <input
                type="text"
                value={editingDate?.marketing_phrase || ""}
                onChange={(e) =>
                  setEditingDate({
                    ...editingDate,
                    marketing_phrase: e.target.value,
                  })
                }
                className="admin-form-input"
                placeholder="Ex: Presenteie quem te ensina todos os dias..."
              />
            </div>

            {/* Design Section */}
            <div className="border-t border-slate-200/70 pt-4 space-y-3">
              <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Design da Campanha
              </h4>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3">
                <div>
                  <label className="admin-form-label">Cor Temática da Campanha</label>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="color"
                      value={editingDate?.theme_color || "#0F2C59"}
                      onChange={(e) =>
                        setEditingDate({
                          ...editingDate,
                          theme_color: e.target.value,
                        })
                      }
                      className="w-[42px] h-[42px] bg-white border border-slate-300 rounded-[10px] p-1 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={editingDate?.theme_color || "#0F2C59"}
                      onChange={(e) =>
                        setEditingDate({
                          ...editingDate,
                          theme_color: e.target.value,
                        })
                      }
                      placeholder="#0F2C59"
                      className="admin-form-input uppercase font-mono"
                    />
                  </div>
                </div>

                <div>
                  <ImageUpload
                    label="Banner da Campanha"
                    path="datas_comemorativas"
                    currentUrl={editingDate?.banner || ""}
                    onUploadComplete={(url) =>
                      setEditingDate({ ...editingDate, banner: url })
                    }
                    onRemove={() =>
                      setEditingDate({ ...editingDate, banner: "" })
                    }
                  />
                </div>
              </div>
            </div>

            {/* Produto Exclusivo da Edição */}
            <div className="border-t border-slate-200/70 pt-4 space-y-3">
              <div>
                <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] flex items-center gap-2">
                  <Sparkles size={16} className="text-[#D4AF37]" />
                  Produto Exclusivo da Edição
                </h4>
                <p className="text-[12px] text-[#64748B] mt-0.5">
                  Produto destaque exibido na lateral do banner com os selos "Exclusivo" e "Edição {editingDate?.edition_year || new Date().getFullYear()}".
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                <div className="sm:col-span-1">
                  <label className="admin-form-label">Ano da Edição</label>
                  <NumericInput
                    min="2020"
                    max="2040"
                    value={editingDate?.edition_year ?? ""}
                    onChange={(e) =>
                      setEditingDate({
                        ...editingDate,
                        edition_year: e.target.value === "" ? undefined : parseInt(e.target.value, 10),
                      })
                    }
                    className="admin-form-input font-semibold"
                    placeholder="2026"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="admin-form-label">Buscar e Selecionar Produto</label>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" size={16} />
                    <input
                      type="text"
                      placeholder="Digite o nome ou categoria do produto..."
                      value={productSearchTerm}
                      onChange={(e) => setProductSearchTerm(e.target.value)}
                      className="admin-form-input pl-9"
                    />
                  </div>
                </div>
              </div>

              {productSearchTerm.trim() && (
                <div className="bg-white border border-slate-200 rounded-[10px] max-h-56 overflow-y-auto shadow-md divide-y divide-slate-100">
                  {products
                    .filter(p =>
                      p.product_name.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
                      p.id.toLowerCase().includes(productSearchTerm.toLowerCase()) ||
                      (p.category && p.category.toLowerCase().includes(productSearchTerm.toLowerCase()))
                    )
                    .slice(0, 8)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setEditingDate({
                            ...editingDate,
                            exclusive_product_id: p.id,
                            edition_year: editingDate?.edition_year || new Date().getFullYear(),
                          });
                          setProductSearchTerm("");
                        }}
                        className="w-full text-left p-2.5 hover:bg-slate-50 flex items-center justify-between gap-2.5 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-[8px] overflow-hidden bg-slate-100 shrink-0 border border-slate-200">
                            <img src={p.image || p.main_image} alt="" className="w-full h-full object-cover" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium text-[#1B2537] truncate">{p.product_name}</p>
                            <p className="text-[12px] text-[#64748B] truncate">{p.category || p.company} • {formatCurrency(p.current_price || 0)}</p>
                          </div>
                        </div>
                        <span className="text-[12px] font-medium text-[#A88334] bg-[#FCF9F3] px-2.5 py-1 rounded-[8px] border border-[#D4AF37]/30 shrink-0">
                          Selecionar
                        </span>
                      </button>
                    ))}
                </div>
              )}

              {editingDate?.exclusive_product_id && (
                (() => {
                  const selectedProd = products.find(p => p.id === editingDate.exclusive_product_id);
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
                              Edição {editingDate?.edition_year || new Date().getFullYear()}
                            </span>
                          </div>
                          <p className="text-[13px] font-semibold text-[#0F2C59] truncate">{selectedProd.product_name}</p>
                          <p className="text-[12px] text-[#64748B]">{formatCurrency(selectedProd.current_price || 0)}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingDate({ ...editingDate, exclusive_product_id: undefined })}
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

            {/* Status and Rules Section */}
            <div className="border-t border-slate-200/70 pt-4 space-y-3">
              <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59]">
                Controles de Status e Regras
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {[
                  {
                    key: 'active',
                    label: 'Status Ativa',
                    checked: editingDate?.active ?? true,
                    color: 'bg-emerald-500',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditingDate({ ...editingDate, active: e.target.checked })
                  },
                  {
                    key: 'recurrent',
                    label: 'Recorrente Anual',
                    checked: editingDate?.recurrent ?? true,
                    color: 'bg-[#0F2C59]',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditingDate({ ...editingDate, recurrent: e.target.checked })
                  },
                  {
                    key: 'year_fixed',
                    label: 'Data Fixa',
                    checked: editingDate?.year_fixed ?? true,
                    color: 'bg-[#0F2C59]',
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditingDate({ ...editingDate, year_fixed: e.target.checked })
                  }
                ].map((toggle) => (
                  <div key={toggle.key} className="bg-slate-50/80 p-3 rounded-[10px] border border-slate-200/80 flex items-center">
                    <label className="flex items-center gap-3 cursor-pointer">
                      <div
                        className={`w-11 h-6 rounded-full p-0.5 transition-all duration-200 ${toggle.checked ? toggle.color : "bg-slate-300"}`}
                      >
                        <div
                          className={`w-5 h-5 bg-white rounded-full shadow-sm transition-all duration-200 ${toggle.checked ? "translate-x-5" : "translate-x-0"}`}
                        />
                      </div>
                      <input
                        type="checkbox"
                        className="hidden"
                        checked={toggle.checked}
                        onChange={toggle.onChange}
                      />
                      <span className="text-[13px] font-medium text-[#1B2537]">
                        {toggle.label}
                      </span>
                    </label>
                  </div>
                ))}
              </div>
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
                Salvar Configuração
              </button>
            </div>
          </form>
        </div>
      </AdminFormPageShell>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-300">
      {/* Header */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="admin-icon-orb w-9 h-9 rounded-[10px] inline-flex items-center justify-center shrink-0 text-[#0F2C59]">
            <Calendar size={20} strokeWidth={1.75} className="text-[#D4AF37]" />
          </div>
          <div className="min-w-0">
            <h2 className="whitespace-nowrap text-[clamp(1.125rem,2vw,1.25rem)] font-semibold text-[#0F2C59] truncate">
              Datas Comemorativas
            </h2>
            <p className="text-[12px] text-[#64748B] truncate">
              Sua bússola de marketing e planejamento estratégico
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="admin-view-switch inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`px-3 h-[30px] rounded-[7px] text-[13px] font-medium transition-all cursor-pointer ${viewMode === "list" ? "bg-white text-[#0F2C59] shadow-xs" : "text-[#64748B] hover:text-[#0F2C59]"}`}
            >
              Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode("calendar")}
              className={`px-3 h-[30px] rounded-[7px] text-[13px] font-medium transition-all cursor-pointer ${viewMode === "calendar" ? "bg-white text-[#0F2C59] shadow-xs" : "text-[#64748B] hover:text-[#0F2C59]"}`}
            >
              Calendário
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              openModal({
                category: "comercial",
                day: 1,
                month: 1,
                theme_color: "#0F2C59",
                icon: "Calendar",
                active: true,
                recurrent: true,
                year_fixed: true,
              });
            }}
            className="admin-btn-primary inline-flex items-center gap-2 min-h-[44px] md:min-h-[38px] md:h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium cursor-pointer whitespace-nowrap"
          >
            <Plus size={16} />
            <span>Nova Data</span>
          </button>
        </div>
      </div>

      {/* Widget Hoje/Próximos */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
        <div className="lg:col-span-2 bg-gradient-to-br from-[#0F2C59] to-[#1B2537] rounded-[12px] p-4 sm:p-5 text-white relative overflow-hidden">
          <div className="absolute top-0 right-0 p-4 opacity-10 pointer-events-none">
            <Calendar size={120} strokeWidth={1} />
          </div>

          <div className="relative z-10 space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 bg-white/15 rounded-[10px] flex items-center justify-center backdrop-blur-sm">
                <Bell size={18} className="text-[#D4AF37]" />
              </div>
              <span className="text-[12px] font-medium text-[#D4AF37]">
                Radar de Oportunidades
              </span>
            </div>

            {todayDates.length > 0 ? (
              <div className="space-y-3">
                <h3 className="text-[18px] sm:text-[20px] font-semibold leading-snug">
                  Hoje, {format(new Date(), "dd 'de' MMMM", { locale: ptBR })}:{" "}
                  <span className="text-[#D4AF37]">
                    {todayDates.map((d) => d.name).join(" & ")}
                  </span>
                </h3>
                <p className="text-[13px] text-white/80 max-w-lg leading-relaxed">
                  Aproveite para criar campanhas e disparar notificações para seus clientes.
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onCreateCampaign?.()}
                    className="bg-white text-[#0F2C59] h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium hover:bg-slate-50 transition-all inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    Criar Campanha <ArrowRight size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onViewSuggestions?.()}
                    className="bg-white/15 text-white border border-white/20 h-[38px] px-3.5 rounded-[10px] text-[13px] font-medium hover:bg-white/25 transition-all cursor-pointer"
                  >
                    Ver Sugestões
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <h3 className="text-[18px] sm:text-[20px] font-semibold">
                  Nenhuma data oficial para hoje.
                </h3>
                <p className="text-[13px] text-white/80">
                  Que tal planejar os próximos 40 dias? A próxima grande data é{" "}
                  <strong className="text-[#D4AF37] font-semibold">{upcomingDates[0]?.name || "em breve"}</strong>.
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 flex flex-col">
          <h4 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] mb-3 flex items-center gap-2">
            <Clock size={16} className="text-[#D4AF37]" /> Próximos 40 dias
          </h4>
          <div className="space-y-2.5 overflow-y-auto max-h-[210px]">
            {upcomingDates.length > 0 ? (
              upcomingDates.map((d) => (
                <div key={d.id} className="flex items-center gap-2.5 group">
                  <div className="w-10 h-10 rounded-[10px] bg-slate-50 border border-slate-200/80 flex flex-col items-center justify-center text-[#0F2C59] shrink-0">
                    <span className="text-[13px] font-semibold leading-none">
                      {format(getFullDate(d), "dd")}
                    </span>
                    <span className="text-[11px] font-medium text-[#64748B] capitalize">
                      {format(getFullDate(d), "MMM", { locale: ptBR })}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-[#1B2537] truncate">
                      {d.name}
                    </p>
                    <p className="text-[12px] text-[#64748B] truncate">
                      {categories.find((c) => c.id === d.category)?.label}
                    </p>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-6 text-[#64748B]">
                <Calendar size={28} className="mx-auto mb-1.5 opacity-40" strokeWidth={1.5} />
                <p className="text-[12px]">Tranquilo por enquanto</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Busca e Filtros */}
      <div className="admin-glass-surface rounded-[12px] p-3 sm:p-4 space-y-2.5">
        <div className="relative">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]"
            size={16}
          />
          <input
            type="text"
            placeholder="Buscar por nome, descrição ou hashtag..."
            className="admin-form-input pl-9"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <HorizontalScroll className="flex items-center gap-2 pb-1">
          <button
            type="button"
            onClick={() => setSelectedCategory("all")}
            className={`admin-filter-chip whitespace-nowrap shrink-0 cursor-pointer ${selectedCategory === "all" ? "admin-filter-chip-active" : ""}`}
          >
            Todos
          </button>
          {categories.map((cat) => (
            <button
              type="button"
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`admin-filter-chip whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${selectedCategory === cat.id ? "admin-filter-chip-active" : ""}`}
            >
              <cat.icon size={15} style={{ color: cat.color }} />
              {cat.label}
            </button>
          ))}
        </HorizontalScroll>
      </div>

      {/* Visualização de Lista/Cards */}
      <AnimatePresence mode="wait">
        {viewMode === "list" ? (
          <motion.div
            key="list"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="admin-grid-cards"
          >
            {filteredDates.map((date) => {
              const catInfo = categories.find((c) => c.id === date.category);
              const Icon = catInfo?.icon || Calendar;

              return (
                <div
                  key={date.id}
                  className="admin-glass-surface rounded-[12px] p-3 sm:p-4 transition-all group relative overflow-hidden flex flex-col justify-between"
                >
                  {!date.active && (
                    <div className="absolute inset-0 bg-white/65 backdrop-blur-[1px] z-10 flex items-center justify-center">
                      <span className="bg-[#0F2C59] text-white px-3 py-1 rounded-[8px] text-[12px] font-medium">
                        Data Inativa
                      </span>
                    </div>
                  )}

                  <div>
                    <div className="flex justify-between items-start gap-2 mb-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0"
                          style={{ backgroundColor: `${catInfo?.color}18` }}
                        >
                          <Icon size={18} style={{ color: catInfo?.color }} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h4 className="font-semibold text-[#0F2C59] text-[14px] truncate">
                              {date.name}
                            </h4>
                            {date.priority >= 10 && (
                              <Sparkles size={13} className="text-[#D4AF37] shrink-0" />
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                            <span className="text-[12px] text-[#64748B]">
                              {catInfo?.label}
                            </span>
                            <span className="text-[12px] font-medium px-2 py-0.5 rounded-[6px] bg-slate-100 text-[#475569] capitalize">
                              {date.scope || (date.is_national ? 'Nacional' : 'Regional')}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openModal(date)}
                          className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-[#0F2C59] cursor-pointer"
                          title="Editar"
                        >
                          <Edit2 size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(date.id)}
                          className="admin-btn-secondary admin-btn-compact w-8 h-8 rounded-[8px] flex items-center justify-center text-rose-600 hover:bg-rose-50 cursor-pointer"
                          title="Excluir"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    {date.description && (
                      <p className="text-[12px] text-[#64748B] leading-relaxed mb-2.5 line-clamp-2">
                        {date.description}
                      </p>
                    )}

                    {date.hashtags && date.hashtags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2.5">
                        {date.hashtags.map((tag, i) => (
                          <span
                            key={`tag-${tag}-${i}`}
                            className="text-[12px] font-medium text-[#64748B] lowercase"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-slate-200/70">
                    <div className="flex items-center gap-1.5">
                      <Calendar size={14} className="text-[#64748B]" />
                      <span className="text-[13px] font-medium text-[#1B2537] capitalize">
                        {format(getFullDate(date), "dd 'de' MMMM", {
                          locale: ptBR,
                        })}
                      </span>
                    </div>
                    {date.year_fixed ? (
                      <span className="text-[12px] text-[#64748B]">
                        Data fixa
                      </span>
                    ) : (
                      <div className="flex items-center gap-1">
                        <span className="w-1.5 h-1.5 bg-[#0F2C59] rounded-full" />
                        <span className="text-[12px] font-medium text-[#0F2C59]">
                          Móvel
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </motion.div>
        ) : (
          <motion.div
            key="calendar"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="admin-glass-surface rounded-[12px] overflow-hidden"
          >
            <div className="p-3 sm:p-4 border-b border-slate-200/70 flex items-center justify-between gap-3">
              <h3 className="whitespace-nowrap text-[16px] font-semibold text-[#0F2C59] capitalize">
                {format(currentMonth, "MMMM yyyy", { locale: ptBR })}
              </h3>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setCurrentMonth(addDays(startOfMonth(currentMonth), -1))
                  }
                  className="admin-btn-secondary admin-btn-compact w-9 h-9 rounded-[10px] flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCurrentMonth(addDays(endOfMonth(currentMonth), 1))
                  }
                  className="admin-btn-secondary admin-btn-compact w-9 h-9 rounded-[10px] flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <div className="min-w-[640px]">
                <div className="grid grid-cols-7 bg-slate-50/70 border-b border-slate-200/70">
                  {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((d) => (
                    <div
                      key={d}
                      className="p-2.5 text-center text-[12px] font-semibold text-[#64748B] border-r border-slate-200/60 last:border-0"
                    >
                      {d}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7">
                  {(() => {
                    const firstDay = startOfMonth(currentMonth);
                    const lastDay = endOfMonth(currentMonth);
                    const emptyDays = firstDay.getDay();
                    const totalDays = lastDay.getDate();

                    const cells = [];

                    for (let i = 0; i < emptyDays; i++) {
                      cells.push(
                        <div
                          key={`empty-${i}`}
                          className="p-2.5 border-r border-b border-slate-200/60 bg-slate-50/30 min-h-[96px]"
                        />,
                      );
                    }

                    for (let d = 1; d <= totalDays; d++) {
                      const cellDate = new Date(
                        currentMonth.getFullYear(),
                        currentMonth.getMonth(),
                        d,
                      );
                      const dayEvents = dates.filter((date) => {
                        const occ = getFullDate(date, currentMonth.getFullYear());
                        return (
                          occ.getDate() === d &&
                          occ.getMonth() === currentMonth.getMonth()
                        );
                      });

                      cells.push(
                        <div
                          key={d}
                          className={`p-2.5 border-r border-b border-slate-200/60 relative group hover:bg-slate-50/50 transition-colors min-h-[96px] ${isToday(cellDate) ? "bg-[#0F2C59]/5" : ""}`}
                        >
                          <span
                            className={`text-[12px] font-semibold ${isToday(cellDate) ? "text-[#0F2C59]" : "text-[#64748B] group-hover:text-[#0F2C59]"}`}
                          >
                            {d}
                          </span>

                          <div className="mt-1.5 space-y-1">
                            {dayEvents.map((event) => (
                              <div
                                key={event.id}
                                className="px-1.5 py-0.5 rounded-[6px] text-[11px] font-medium truncate text-white"
                                style={{
                                  backgroundColor:
                                    categories.find((c) => c.id === event.category)
                                      ?.color || "#0F2C59",
                                }}
                                title={event.name}
                              >
                                {event.name}
                              </div>
                            ))}
                          </div>
                        </div>,
                      );
                    }

                    return cells;
                  })()}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

    </div>
  );
}
